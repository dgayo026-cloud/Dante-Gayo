"""Copias de seguridad, restauración y migraciones que conservan el trabajo de la persona."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import time
import zipfile
from contextlib import closing
from pathlib import Path

import pytest

from entrelineas import backup, db
from entrelineas.cli import main
from entrelineas.config import Settings, get_settings
from entrelineas.domain import events
from entrelineas.errors import AppError
from entrelineas.jobs import core
from entrelineas.media import folders

# Una migración de las que recrean la tabla, que es la forma de cambiar una columna en SQLite.
NEXT = """
CREATE TABLE players_new AS SELECT * FROM players;
ALTER TABLE matches ADD COLUMN pitch_surface TEXT NOT NULL DEFAULT 'sin indicar';
UPDATE matches SET pitch_surface = 'césped' WHERE venue = 'Campo 1';
DROP TABLE players_new;
"""


def digest(folder) -> dict[str, str]:
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for d in ("media", "exportaciones") for p in (folder / d).rglob("*") if p.is_file()}


def dump(path) -> dict[str, list]:
    """Todo el contenido de la base, tabla por tabla."""
    with closing(sqlite3.connect(path)) as c:
        tables = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        return {t: sorted(map(repr, c.execute(f"SELECT * FROM {t}"))) for t in tables}


@pytest.fixture
def work(conn, settings, make, tmp_path):
    """Un partido trabajado: propuesta corregida, borrado con deshacer disponible, clip exportado, informe y vídeo enlazado."""
    m = make.match(venue="Campo 1")
    mid = m.match["id"]
    player = make.player(m.project_id, "Ada", team_id=m.home["id"])
    e = events.create(conn, mid, {"type": "pass", "t": 100.0, "source": "auto", "confidence": 0.5, "player_id": player["id"]})
    events.update(conn, e["id"], {"t": 101.25, "outcome": "success"})
    events.delete(conn, events.create(conn, mid, {"type": "touch", "t": 5.0})["id"])
    linked = tmp_path / "enlazado.mp4"
    linked.write_bytes(b"original de la persona")
    make.asset(mid, 50.0, ord=1, filename="enlazado.mp4", original_path=str(linked), storage="linked")
    export = db.insert(conn, "exports", {"project_id": m.project_id, "match_id": mid, "kind": "clip", "filename": "clip.mp4", "path": "exportaciones/clip.mp4", "status": "ready"})
    for name, data in {f"media/{mid}/prueba.mp4": os.urandom(5000), f"media/{mid}/{m.asset['id']}/poster.jpg": b"jpg", "exportaciones/clip.mp4": os.urandom(3000),
                       "exportaciones/informe.html": b"<h1>hola</h1>", "tmp/job/basura": b"no", "media/partido_borrado/resto.mp4": b"no"}.items():
        path = settings.data_dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    m.id, m.event, m.export, m.linked = mid, e["id"], export["id"], linked
    return m


def elsewhere(tmp_path) -> Settings:
    return Settings(data_dir=tmp_path / "otro-equipo" / "datos")


def test_copia_y_restauracion_completas(client, conn, settings, work, tmp_path):
    path = backup.create(tmp_path / "copia.zip", settings=settings)
    assert path == tmp_path / "copia.zip" and not list(tmp_path.glob("*.parcial"))
    with zipfile.ZipFile(path) as z:
        manifest = json.loads(z.read("manifiesto.json"))
        assert {f["path"] for f in manifest["files"]} == {"entrelineas.sqlite", f"media/{work.id}/prueba.mp4", f"media/{work.id}/{work.asset['id']}/poster.jpg",
                                                          "exportaciones/clip.mp4", "exportaciones/informe.html"}, "ni temporales ni restos de partidos borrados"
        assert manifest["includes_video"] and len(manifest["linked_videos"]) == 1
        assert str(tmp_path) not in json.dumps(manifest), "el manifiesto no lleva rutas del equipo"

    target = elsewhere(tmp_path)
    result = backup.restore(path, settings=target)
    assert result.previous is None and "Vídeos enlazados: 1" in str(result)
    assert dump(target.db_path) == dump(settings.db_path)
    expected = digest(settings.data_dir)
    del expected["media/partido_borrado/resto.mp4"]
    assert digest(target.data_dir) == expected
    with closing(db.connect(target.db_path)) as c:
        found = events.load(c, match_ids=[work.id])
        assert [(e["id"], e["t"], e["review_status"], e["player_name"], e["clock"]["label"]) for e in found] == [(work.event, 101.25, "corrected", "Ada", "00:41")]
        from entrelineas import journal

        journal.undo(c, work.id)
        assert len(events.load(c, match_ids=[work.id])) == 2, "el historial también vuelve"
    assert work.linked.read_bytes() == b"original de la persona"


def test_copia_mientras_se_escribe_es_coherente(conn, settings, work):
    """Una transacción abierta en otra conexión no entra a medias en la copia."""
    with db.tx(conn):
        conn.execute("UPDATE events SET notes='a medias' WHERE id=?", (work.event,))
        path = backup.snapshot_db("Antes de migrar", settings=settings)
    assert path.parent == settings.backups_dir and path.name.startswith("base-antes-de-migrar-") and path.suffix == ".sqlite"
    with closing(db.connect(path)) as c:
        assert db.get(c, "events", work.event)["notes"] == ""
    assert backup.snapshot_db("Antes de migrar", settings=settings) != path, "una copia nunca pisa a otra"


def test_sin_video(client, settings, work, tmp_path):
    made = client.post("/api/backups", json={"include_video": False}).json()
    assert made["includes_video"] is False and made["name"].endswith("-sin-video.zip")
    with zipfile.ZipFile(settings.backups_dir / made["name"]) as z:
        assert set(z.namelist()) == {"manifiesto.json", "entrelineas.sqlite", "exportaciones/informe.html"}
    assert client.get("/api/backups").json() == [made]
    r = client.get(made["url"])
    assert r.status_code == 200 and len(r.content) == made["size_bytes"]
    assert "sin vídeos" in str(backup.restore(settings.backups_dir / made["name"], settings=elsewhere(tmp_path)))
    (settings.backups_dir / "ajeno.zip").write_bytes(b"no soy un zip")
    assert client.get("/api/backups").json() == [made]
    for name in ("ajeno.zip", "..%2Fentrelineas.sqlite", "no.zip"):
        assert client.get(f"/api/backups/{name}").status_code == 404


def test_copia_en_segundo_plano_con_avance(client, conn, settings, work, tmp_path, monkeypatch):
    asked = client.post("/api/backups", json={"include_video": True, "background": True})
    job = asked.json()
    assert asked.status_code == 202 and (job["kind"], job["status"]) == ("backup", "queued")
    assert client.post("/api/backups", json={"background": True}).json()["id"] == job["id"], "pulsar dos veces no hace dos copias"
    seen = []
    real = core.JobContext.progress
    monkeypatch.setattr(core.JobContext, "progress", lambda self, f, m=None, force=False: (seen.append((f, m)), real(self, f, m, force))[1])
    core.run_pending(conn, settings, "media")
    done = client.get(f"/api/jobs/{job['id']}").json()
    assert done["status"] == "done" and client.get("/api/backups").json() == [done["result"]] and done["result"]["includes_video"]
    fractions = [f for f, _ in seen]
    assert fractions == sorted(fractions) and fractions[-1] == 1.0 and {m for _, m in seen} == {"Escribiendo la copia", "Comprobando la copia"}
    target = elsewhere(tmp_path)
    backup.restore(settings.backups_dir / done["result"]["name"], settings=target)
    with closing(db.connect(target.db_path)) as c:
        assert db.rows(c, "SELECT id FROM jobs WHERE kind='backup'") == [], "restaurar no vuelve a lanzar la copia"


def test_cancelar_una_copia_no_deja_nada(client, conn, settings, work, monkeypatch):
    job = client.post("/api/backups", json={"background": True}).json()
    real = backup._extract

    def cancel_first(*args):
        client.post(f"/api/jobs/{job['id']}/cancel")
        time.sleep(0.5)
        return real(*args)

    monkeypatch.setattr(backup, "_extract", cancel_first)
    core.run_pending(conn, settings, "media")
    assert client.get(f"/api/jobs/{job['id']}").json()["status"] == "canceled"
    assert list(settings.backups_dir.iterdir()) == [] and client.get("/api/backups").json() == []


def test_cancelar_en_el_ultimo_momento_tampoco_deja_la_copia(client, conn, settings, work, monkeypatch):
    """Cuando ya se ha comprobado y tiene su nombre, pero la pantalla aún enseña «Cancelar»."""
    job, describe = client.post("/api/backups", json={"background": True}).json(), backup.describe

    def cancel_first(path):
        assert path.exists()
        client.post(f"/api/jobs/{job['id']}/cancel")
        return describe(path)

    with monkeypatch.context() as patch:
        patch.setattr(backup, "describe", cancel_first)
        core.run_pending(conn, settings, "media")
    assert client.get(f"/api/jobs/{job['id']}").json()["status"] == "canceled"
    assert list(settings.backups_dir.iterdir()) == [] and client.get("/api/backups").json() == []


def test_lo_borrado_no_viaja_en_la_copia(client, conn, settings, work, tmp_path):
    secret = "Fulanito Borrado Pérez"
    ghost = client.post("/api/players", json={"project_id": work.project_id, "name": secret, "notes": f"{secret}. " * 400}).json()
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    assert secret.encode() in settings.db_path.read_bytes()
    assert client.delete(f"/api/players/{ghost['id']}").status_code == 204
    path = backup.create(include_video=False, settings=settings)
    with zipfile.ZipFile(path) as z:
        assert secret.encode() not in z.read("entrelineas.sqlite")
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    assert secret.encode() not in settings.db_path.read_bytes(), "tampoco se queda en la base"


def test_restaurar_no_borra_lo_que_hay(conn, settings, work, tmp_path):
    path = backup.create(settings=settings)
    events.update(conn, work.event, {"notes": "posterior a la copia"})
    (settings.models_dir / "detector.onnx").write_bytes(b"pesos")
    conn.close()
    with pytest.raises(AppError) as exc:
        backup.restore(path, settings=settings)
    assert exc.value.code == "ya_hay_datos" and "--forzar" in exc.value.message
    result = backup.restore(path, force=True, settings=settings)
    assert result.previous.name.startswith("datos-anterior-")
    with closing(db.connect(settings.db_path)) as now, closing(db.connect(result.previous / "entrelineas.sqlite")) as old:
        assert db.get(now, "events", work.event)["notes"] == "" and db.get(old, "events", work.event)["notes"] == "posterior a la copia"
    assert path.exists() and (settings.models_dir / "detector.onnx").exists(), "las copias y los modelos siguen a mano"
    assert (result.previous / "media" / work.id / "prueba.mp4").exists()
    assert [p for p in tmp_path.iterdir() if "restaurando" in p.name] == []


def test_las_carpetas_de_videos_son_de_este_equipo(client, settings, work, tmp_path):
    """Restaurar los datos en otro ordenador no le abre carpetas elegidas en este, y restaurarlos aquí no olvida las que hay."""
    mine = tmp_path / "vídeos"
    mine.mkdir()
    client.put("/api/system/import-dirs", json={"paths": [str(mine)]})
    path = backup.create(settings=settings)
    target = elsewhere(tmp_path)
    backup.restore(path, settings=target)
    assert folders.added(target) == []
    result = backup.restore(path, force=True, settings=settings)
    assert folders.added(settings) == [mine] and not (result.previous / settings.folders_path.name).exists()


def test_restaurar_con_un_trabajo_en_marcha(conn, settings, work):
    path = backup.create(settings=settings)
    db.insert(conn, "jobs", {"kind": "ingest", "match_id": work.id, "status": "running", "heartbeat_at": time.time()})
    with pytest.raises(AppError) as exc:
        backup.restore(path, force=True, settings=settings)
    assert exc.value.code == "en_uso"


def test_restaurar_con_la_aplicacion_abierta_sin_trabajos(conn, settings, work):
    path = backup.create(settings=settings)
    core.sign_of_life(settings, "media")
    with pytest.raises(AppError, match="Ciérrala antes de restaurar") as exc:
        backup.restore(path, force=True, settings=settings)
    assert exc.value.code == "en_uso" and settings.db_path.is_file()
    core.alive_file(settings, "media").write_text("media-999999999", encoding="ascii")   # el proceso ya no existe: se cerró a la fuerza
    assert backup.restore(path, force=True, settings=settings).previous


def test_base_estropeada_se_puede_restaurar(conn, settings, work):
    path = backup.create(settings=settings)
    conn.close()
    for f in settings.data_dir.glob("entrelineas.sqlite*"):
        f.unlink()
    settings.db_path.write_bytes(b"esto no es una base" * 100)
    with pytest.raises(AppError, match="Ya hay partidos"):
        backup.restore(path, settings=settings)
    result = backup.restore(path, force=True, settings=settings)
    assert (result.previous / "entrelineas.sqlite").read_bytes().startswith(b"esto no")
    with closing(db.connect(settings.db_path)) as c:
        assert db.find(c, "matches", work.id)


# ── Copias dañadas o manipuladas ─────────────────────────────────────────────────────────────


def tampered(source, target, change):
    """Reescribe la copia pasando por `change(nombre, contenido) -> [(nombre, contenido)]`."""
    with zipfile.ZipFile(source) as a, zipfile.ZipFile(target, "w") as b:
        for name in a.namelist():
            for n, data in change(name, a.read(name)):
                b.writestr(n, data)
    return target


def add_entry(name: str):
    def change(n, data):
        if n != "manifiesto.json":
            return [(n, data)]
        m = json.loads(data)
        m["files"].append({"path": name, "size": 1, "sha256": hashlib.sha256(b"x").hexdigest()})
        return [(n, json.dumps(m)), (name, b"x")]
    return change


def without(key: str):
    return lambda n, d: [(n, json.dumps({k: v for k, v in json.loads(d).items() if k != key}))] if n == "manifiesto.json" else [(n, d)]


@pytest.mark.parametrize(("change", "words"), [
    (add_entry("../fuera.txt"), "ruta no permitida"), (add_entry("/tmp/fuera.txt"), "ruta no permitida"), (add_entry("media/../../fuera.txt"), "ruta no permitida"),
    (add_entry("media\\..\\fuera.txt"), "ruta no permitida"), (add_entry("otra/cosa.txt"), "ruta no permitida"), (add_entry("suelto.txt"), "ruta no permitida"),
    (lambda n, d: [(n, d), ("media/colado.txt", b"x")] if n == "manifiesto.json" else [(n, d)], "no coincide con su manifiesto"),
    (lambda n, d: [] if n.endswith("clip.mp4") else [(n, d)], "no coincide con su manifiesto"),
    (lambda n, d: [(n, d[:-1] + b"?")] if n.endswith("clip.mp4") else [(n, d)], "no coincide con su huella"),
    (lambda n, d: [(n, d + b"mas")] if n.endswith("clip.mp4") else [(n, d)], "no coincide con su huella"),
    (lambda n, d: [] if n == "manifiesto.json" else [(n, d)], "le falta el manifiesto"),
    (lambda n, d: [(n, json.dumps({**json.loads(d), "schema": 999}))] if n == "manifiesto.json" else [(n, d)], "versión más nueva"),
    (lambda n, d: [(n, json.dumps({**json.loads(d), "files": [{"path": 3}]}))] if n == "manifiesto.json" else [(n, d)], "no es una copia"),
    (without("schema"), "no es una copia"), (without("version"), "no es una copia"), (without("created_at"), "no es una copia"),
])
def test_copias_rechazadas_sin_dejar_rastro(settings, work, tmp_path, change, words):
    bad = tampered(backup.create(settings=settings), tmp_path / "mala.zip", change)
    target = elsewhere(tmp_path)
    before = {p.name for p in tmp_path.iterdir()}
    with pytest.raises(AppError) as exc:
        backup.restore(bad, settings=target)
    assert exc.value.code == "copia_no_valida" and words in exc.value.message
    assert not target.data_dir.exists() and list(target.data_dir.parent.iterdir()) == []
    assert {p.name for p in tmp_path.iterdir()} == before | {"otro-equipo"}


def test_una_copia_ajena_no_rompe_la_lista(client, settings, work):
    good = client.post("/api/backups", json={"include_video": False}).json()
    source = settings.backups_dir / good["name"]
    for key in ("schema", "version", "created_at"):
        tampered(source, settings.backups_dir / f"sin-{key}.zip", without(key))
    locked = bytearray(source.read_bytes())
    for mark, at in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):          # marca de cifrado en cada entrada
        i = locked.find(mark)
        while i >= 0:
            locked[i + at] |= 1
            i = locked.find(mark, i + 4)
    (settings.backups_dir / "cifrada.zip").write_bytes(locked)
    assert client.get("/api/backups").json() == [good]
    with pytest.raises(AppError) as exc:
        backup.restore(settings.backups_dir / "cifrada.zip", force=True, settings=settings)
    assert exc.value.code == "copia_no_valida"


def test_archivo_que_no_es_una_copia(settings, tmp_path):
    (tmp_path / "x.zip").write_bytes(b"nada")
    for path, code in ((tmp_path / "x.zip", "copia_no_valida"), (tmp_path / "no-existe.zip", "copia_no_encontrada"), (Path("no-existe.zip"), "copia_no_encontrada")):
        with pytest.raises(AppError) as exc:
            backup.restore(path, settings=elsewhere(tmp_path))
        assert exc.value.code == code and path.name in exc.value.message


def test_restaurar_por_el_nombre_que_ensena_la_pantalla(client, settings, work, tmp_path, monkeypatch, capsys):
    """El comando se escribe desde `backend`, no desde la carpeta de copias."""
    made = client.post("/api/backups", json={"include_video": False}).json()
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ENTRELINEAS_DATOS", str(settings.data_dir))
    get_settings.cache_clear()
    try:
        assert main(["restaurar", made["name"], "--forzar"]) == 0
        assert main(["restaurar", "otra.zip", "--forzar"]) == 1
    finally:
        get_settings.cache_clear()
    err = capsys.readouterr().err
    assert "«otra.zip»" in err and str(settings.backups_dir) in err
    with closing(db.connect(settings.db_path)) as c:
        assert db.get(c, "events", work.event)


def test_sin_espacio_no_se_escribe_nada(settings, work, tmp_path, monkeypatch):
    monkeypatch.setattr(backup.shutil, "disk_usage", lambda p: type("U", (), {"free": 1000})())
    with pytest.raises(AppError) as exc:
        backup.create(tmp_path / "copia.zip", settings=settings)
    assert exc.value.code == "sin_espacio" and not list(tmp_path.glob("copia*"))


# ── Migraciones ──────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def newer(monkeypatch):
    current = db.available_migrations()
    version = current[-1][0] + 1
    monkeypatch.setattr(db, "available_migrations", lambda: [*current, (version, f"{version:04d}_prueba.sql", NEXT)])
    return version


def test_restaurar_una_copia_antigua_la_migra(settings, work, tmp_path, request):
    path = backup.create(tmp_path / "vieja.zip", settings=settings)
    version = request.getfixturevalue("newer")
    target = elsewhere(tmp_path)
    backup.restore(path, settings=target)
    with closing(db.connect(target.db_path)) as c:
        assert db.schema_version(c) == version and db.get(c, "matches", work.id)["pitch_surface"] == "césped"
        assert events.load(c, ids=[work.event])[0]["review_status"] == "corrected"


def test_datos_de_una_version_mas_nueva_no_se_abren(conn, settings, work, monkeypatch):
    from entrelineas import server

    monkeypatch.setattr(server, "get_settings", lambda: settings)
    conn.execute("INSERT INTO schema_migrations VALUES (999, '0999_futura.sql', '2030-01-01')")
    before = dump(settings.db_path)
    with pytest.raises(AppError, match="versión más nueva"):
        server.prepare()
    assert dump(settings.db_path) == before


def test_migrar_conserva_correcciones_y_exportaciones(conn, settings, work, monkeypatch, request):
    """El arranque hace copia antes de migrar, y después sigue estando todo."""
    from entrelineas import server

    before, files = dump(settings.db_path), digest(settings.data_dir)
    version = request.getfixturevalue("newer")
    monkeypatch.setattr(server, "get_settings", lambda: settings)
    monkeypatch.setattr(backup, "get_settings", lambda: settings)
    assert server.prepare() == [f"{version:04d}_prueba.sql"]
    snapshot = next(settings.backups_dir.glob("base-antes-de-migrar-*.sqlite"))
    assert dump(snapshot) == before
    after = dump(settings.db_path)
    changed = {t for t in before if after[t] != before[t]}
    assert changed == {"matches", "schema_migrations"} and set(after) == set(before)
    assert digest(settings.data_dir) == files
    assert db.get(conn, "matches", work.id)["pitch_surface"] == "césped"
    assert db.get(conn, "exports", work.export)["path"] == "exportaciones/clip.mp4"
    assert server.prepare() == [] and len(list(settings.backups_dir.glob("base-*"))) == 1
