"""Biblioteca: proyectos, equipos, jugadores, partidos, estado calculado y borrado de verdad."""

from __future__ import annotations

import sqlite3
import threading
import time

import pytest

from entrelineas import db
from entrelineas.domain import events, sharing
from entrelineas.errors import AppError


@pytest.fixture
def pid(client):
    return client.get("/api/projects").json()[0]["id"]


def new(client, pid, **kw):
    r = client.post("/api/matches", json={"project_id": pid, "title": "Partido", **kw})
    assert r.status_code == 201, r.text
    return r.json()


def test_primer_arranque_crea_un_proyecto(client):
    first = client.get("/api/projects").json()
    assert [p["name"] for p in first] == ["Mi fútbol"] and client.get("/api/projects").json() == first


def test_ajustes_se_fusionan_y_los_criterios_se_validan(client, pid):
    url = f"/api/projects/{pid}"
    client.patch(url, json={"settings": {"hotkeys": {"a": "b"}}})
    assert client.patch(url, json={"settings": {"criteria": {"clip_before_s": 8}}}).json()["settings"] == {"hotkeys": {"a": "b"}, "criteria": {"clip_before_s": 8}}
    assert client.patch(url, json={"settings": {"criteria": {"clip_before_s": "mucho"}}}).status_code == 422
    assert client.patch(url, json={"settings": {"hotkeys": None}, "name": "Otro"}).json()["settings"] == {"criteria": {"clip_before_s": 8}}


def test_crear_partido_reutiliza_equipos_y_pone_las_partes(client, pid):
    a = new(client, pid, home_team_name="Atlético Ejemplo", away_team_name="Rival", own_side="home", format="F7", date="2026-03-01", field_length_m=60, field_width_m=40)
    b = new(client, pid, home_team_name="atletico  EJEMPLO", away_team_name="Otro", kind="training")
    assert a["home_team_id"] == b["home_team_id"] and a["home_team_name"] == b["home_team_name"] == "Atlético Ejemplo"
    teams = {t["name"]: t for t in client.get("/api/teams", params={"project_id": pid}).json()}
    assert set(teams) == {"Atlético Ejemplo", "Rival", "Otro"} and teams["Atlético Ejemplo"]["n_matches"] == 2
    assert teams["Atlético Ejemplo"]["is_own"] and not teams["Rival"]["is_own"]
    assert [(p["kind"], p["nominal_s"], p["clock_start_s"]) for p in a["periods"]] == [("H1", 1800, 0), ("H2", 1800, 1800)]
    assert [p["kind"] for p in b["periods"]] == ["BLOCK"], "un entrenamiento no tiene partes"
    assert a["field_source"] == "declared" and b["field_source"] == "default" and b["field_length_m"] is None
    assert (a["status"], a["duration_s"], a["origin"], a["poster_url"], a["n_events"]) == ("pending", None, None, None, 0)
    assert client.post("/api/matches", json={"project_id": pid, "title": "  "}).status_code == 422
    assert client.post("/api/matches", json={"project_id": pid, "title": "x", "home_team_name": "Uno", "away_team_name": "uno"}).status_code == 422


def test_cambiar_formato_cambia_partes_intactas(client, conn, pid, make):
    m = new(client, pid)
    url = f"/api/matches/{m['id']}"
    assert [p["kind"] for p in client.patch(url, json={"format": "sala"}).json()["periods"]] == ["H1", "H2"]
    assert client.get(url).json()["periods"][0]["nominal_s"] == 1200
    client.patch(f"/api/periods/{client.get(url).json()['periods'][0]['id']}", json={"home_attacks": "left"})
    kept = client.patch(url, json={"format": "F11"}).json()["periods"]
    assert kept[0]["home_attacks"] == "left" and kept[0]["nominal_s"] == 1200, "lo que ya se tocó no se pisa"


def test_un_solo_yo_y_homonimos(client, pid):
    def add(**kw):
        return client.post("/api/players", json={"project_id": pid, "name": "Álex Ruiz", **kw}).json()

    a, b = add(is_me=True, default_number=8), add()
    assert a["id"] != b["id"]
    assert client.patch(f"/api/players/{b['id']}", json={"is_me": True}).json()["is_me"]
    found = client.get("/api/players", params={"project_id": pid, "q": "alex ruiz"}).json()
    assert [(p["id"], p["is_me"]) for p in found] == [(b["id"], True), (a["id"], False)]
    assert [p["id"] for p in client.get("/api/players", params={"project_id": pid, "q": "ruiz 8"}).json()] == [a["id"]]


def test_filtros_y_busqueda_sin_tildes(client, pid):
    a = new(client, pid, title="Jornada 3", home_team_name="Propio", away_team_name="Peñarol B", own_side="home", season="2025-26", competition="Liga Señor", tags=["lluvia"], date="2026-01-10")
    b = new(client, pid, title="Amistoso", home_team_name="Peñarol B", away_team_name="Propio", own_side="home", season="2024-25", date="2025-01-10")
    client.post(f"/api/matches/{b['id']}/participations", json={"player_name": "Íñigo", "number": 5, "team_id": b["home_team_id"]})
    teams = {t["name"]: t["id"] for t in client.get("/api/teams", params={"project_id": pid}).json()}
    player = client.get("/api/players", params={"project_id": pid}).json()[0]["id"]

    def ids(**q):
        return [m["id"] for m in client.get("/api/matches", params={"project_id": pid, **q}).json()]

    assert ids() == [a["id"], b["id"]], "más recientes primero"
    assert ids(q="penarol") == [a["id"], b["id"]] and ids(q="liga SENOR") == [a["id"]] and ids(q="inigo") == [b["id"]] and ids(q="xyz") == []
    assert ids(season="2024-25") == [b["id"]] and ids(tag="lluvia") == [a["id"]] and ids(player_id=player) == [b["id"]]
    assert ids(team_id=teams["Peñarol B"]) == [a["id"], b["id"]] and ids(rival_id=teams["Peñarol B"]) == [a["id"]]
    assert ids(status="pending") == [a["id"], b["id"]] and ids(status="ready") == []


def test_estado_calculado(client, conn, make):
    m = make.match(periods=False)
    mid = m.match["id"]

    def status():
        found = client.get("/api/matches").json()[0]
        assert client.get(f"/api/matches/{mid}").json()["status"] == found["status"]
        return found["status"], found["status_detail"]

    assert status() == ("to_review", "Falta marcar dónde empieza y acaba cada parte.")
    job = db.insert(conn, "jobs", {"kind": "tracking", "match_id": mid, "asset_id": m.asset["id"], "status": "running", "progress": 0.42})["id"]
    assert status() == ("processing", "Seguimiento: 42 %")
    db.update(conn, "jobs", job, {"status": "error", "error": {"code": "x", "message": "Sin memoria."}})
    assert status() == ("error", "Seguimiento: Sin memoria.")
    db.insert(conn, "jobs", {"kind": "tracking", "match_id": mid, "asset_id": m.asset["id"], "status": "done"})
    assert status()[0] == "to_review", "si el reintento terminó bien, el fallo anterior ya no cuenta"
    db.insert(conn, "jobs", {"kind": "export_clip", "match_id": mid, "status": "running"})
    assert status()[0] == "to_review", "exportar no es analizar"
    db.update(conn, "video_assets", m.asset["id"], {"status": "processing"})
    assert status() == ("processing", "Preparando el vídeo.")
    db.update(conn, "video_assets", m.asset["id"], {"status": "ready"})
    run = db.insert(conn, "analysis_runs", {"match_id": mid, "asset_id": m.asset["id"], "kind": "tracking", "config_hash": "x", "t_start": 0, "t_end": 1})
    for key in "ab":
        db.insert(conn, "review_items", {"dedupe_key": key, "t_start": 0, "t_end": 1, "match_id": mid, "asset_id": m.asset["id"], "run_id": run["id"], "kind": "identity", "question": "¿?"})
    assert status() == ("to_review", "2 cosas por revisar.")
    client.patch(f"/api/matches/{mid}", json={"review_state": "ready"})
    assert status()[0] == "ready"


def test_ficha_en_pocas_consultas(conn, make):
    from entrelineas.domain import matches

    ids = [make.match().match["id"] for _ in range(12)]
    queries: list[str] = []
    conn.set_trace_callback(queries.append)
    assert len(matches.search(conn)) == 12
    listing = len(queries)
    queries.clear()
    detail = matches.detail(conn, ids[0])
    conn.set_trace_callback(None)
    assert listing <= 6 and len(queries) <= 16
    assert detail["duration_s"] == 6600.0 and [s["period_start_s"] for s in detail["segments"]] == [0.0, 0.0]


# ── Participaciones ──────────────────────────────────────────────────────────────────────────


def test_participaciones_con_cambios(client, make):
    m = make.match()
    url = f"/api/matches/{m.match['id']}/participations"
    p = client.post(url, json={"player_name": "Ada", "team_id": m.home["id"], "number": 8, "role": "midfielder", "starter": True}).json()
    assert (p["player_name"], p["number"], p["starter"], p["stints"], p["minutes_declared"]) == ("Ada", 8, True, [], None)
    assert client.post(url, json={"player_id": p["player_id"]}).status_code == 409
    twin = client.post(url, json={"player_name": "ada", "team_id": m.home["id"], "number": 9}).json()
    assert twin["player_id"] != p["player_id"], "otra persona con el mismo nombre en el mismo partido"

    one = f"/api/participations/{p['id']}"
    stints = [{"period_id": m.h2["id"], "start_s": 0, "end_s": 900}, {"period_id": m.h1["id"], "start_s": 0, "end_s": None, "role": "winger"}]
    r = client.patch(one, json={"stints": stints, "minutes_declared": 60}).json()
    assert [s["period_id"] for s in r["stints"]] == [m.h1["id"], m.h2["id"]] and r["minutes_declared"] == 60
    for bad in ([{"period_id": m.h1["id"], "start_s": 0, "end_s": 100}, {"period_id": m.h1["id"], "start_s": 90}],
                [{"period_id": m.h1["id"], "start_s": 50, "end_s": 40}], [{"period_id": "per_no", "start_s": 0}]):
        assert client.patch(one, json={"stints": bad}).status_code == 422
    assert client.patch(one, json={"minutes_declared": None}).json()["minutes_declared"] is None
    client.delete(one)
    client.post(f"/api/matches/{m.match['id']}/undo")
    assert {x["id"] for x in client.get(f"/api/matches/{m.match['id']}").json()["participations"]} == {p["id"], twin["id"]}


def test_jugador_principal_queda_en_la_lista(client, conn, make):
    m = make.match()
    p = make.player(m.project_id, "Ada", team_id=m.home["id"], default_number=8, role="forward")
    d = client.patch(f"/api/matches/{m.match['id']}", json={"main_player_id": p["id"]}).json()
    assert d["main_player_name"] == "Ada" and [(x["player_id"], x["number"], x["team_id"], x["role"]) for x in d["participations"]] == [(p["id"], 8, m.home["id"], "forward")]


def test_corregir_el_equipo_se_lleva_sus_eventos(client, conn, make):
    m = make.match()
    mid = m.match["id"]
    e = events.create(conn, mid, {"type": "touch", "t": 100.0, "team_id": m.away["id"]})
    client.patch(f"/api/matches/{mid}", json={"away_team_name": "Rival de verdad"})
    assert events.load(conn, ids=[e["id"]])[0]["team_name"] == "Rival de verdad"


# ── Borrar ───────────────────────────────────────────────────────────────────────────────────


def test_borrar_con_datos_pide_confirmacion(client, conn, make):
    m = make.match()
    p = make.player(m.project_id, "Ada", team_id=m.home["id"])
    q = make.player(m.project_id, "Bea", team_id=m.home["id"])
    e = events.create(conn, m.match["id"], {"type": "pass", "t": 100.0, "player_id": p["id"], "participants": [{"player_id": q["id"], "role": "receiver"}]})
    r = client.delete(f"/api/teams/{m.home['id']}")
    assert r.status_code == 409 and "1 partido." in r.json()["error"]["message"]
    r = client.delete(f"/api/players/{p['id']}")
    assert r.status_code == 409 and r.json()["error"]["detail"] == {"n_events": 1}
    assert client.delete(f"/api/players/{q['id']}").status_code == 204
    assert client.get(f"/api/events/{e['id']}").json()["participants"] == []
    assert client.delete(f"/api/players/{p['id']}", params={"force": True}).status_code == 204
    assert client.get(f"/api/events/{e['id']}").json()["player_id"] is None


@pytest.fixture
def files(conn, settings, tmp_path, make):
    """Partido con un vídeo copiado, otro enlazado, derivados, exportaciones y temporales; y otro partido al lado."""
    m, other = make.match(), make.match()
    mid = m.match["id"]
    linked = tmp_path / "fuera" / "original.mp4"
    linked.parent.mkdir()
    linked.write_bytes(b"x" * 1000)
    make.asset(mid, 100.0, ord=1, filename="original.mp4", original_path=str(linked), storage="linked")
    job = db.insert(conn, "jobs", {"kind": "ingest", "match_id": mid, "asset_id": m.asset["id"], "status": "done"})
    export = db.insert(conn, "exports", {"project_id": m.project_id, "match_id": mid, "kind": "clip", "filename": "c.mp4", "path": "exportaciones/c.mp4", "status": "ready"})
    sizes = {f"media/{mid}/prueba.mp4": 500, f"media/{mid}/{m.asset['id']}/proxy.mp4": 300, "exportaciones/c.mp4": 200, f"tmp/{job['id']}/trozo": 50,
             f"media/{other.match['id']}/prueba.mp4": 70}
    for name, size in sizes.items():
        path = settings.data_dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x" * size)
    return m, other, linked, export


def test_almacenamiento(client, files):
    m, other, _, _ = files
    s = client.get("/api/storage").json()
    by_match = {x["match_id"]: x for x in s["matches"]}
    assert {k: v for k, v in by_match[m.match["id"]].items() if k.endswith("bytes")} == {"originals_bytes": 500, "derived_bytes": 300, "exports_bytes": 200}
    assert by_match[other.match["id"]]["originals_bytes"] == 70
    assert (s["originals_bytes"], s["derived_bytes"], s["exports_bytes"]) == (570, 300, 200), "lo enlazado no ocupa en la aplicación"
    assert s["db_bytes"] > 0 and s["free_bytes"] > 0


def test_borrar_partido_no_toca_lo_enlazado(client, conn, settings, files):
    m, other, linked, export = files
    mid = m.match["id"]
    events.create(conn, mid, {"type": "touch", "t": 100.0, "asset_id": m.asset["id"]})
    assert client.delete(f"/api/matches/{mid}").status_code == 204
    assert client.get(f"/api/matches/{mid}").status_code == 404
    assert linked.read_bytes() == b"x" * 1000, "el vídeo de la persona sigue en su sitio"
    left = {p.relative_to(settings.data_dir).as_posix() for d in ("media", "exportaciones", "tmp") for p in (settings.data_dir / d).rglob("*") if p.is_file()}
    assert left == {f"media/{other.match['id']}/prueba.mp4"}
    tables = [r["name"] for r in db.rows(conn, "SELECT name FROM sqlite_master WHERE type='table'")]
    with_match = [t for t in tables if any(c["name"] == "match_id" for c in db.rows(conn, f"PRAGMA table_info({t})"))]
    assert "events" in with_match and "change_groups" in with_match
    assert {t: n for t in with_match if (n := db.one(conn, f"SELECT count(*) AS n FROM {t} WHERE match_id=?", (mid,))["n"])} == {}
    assert db.find(conn, "exports", export["id"]) is None


def test_lo_que_reunia_varios_partidos_se_va_con_el_ultimo(client, conn, settings, files):
    m, other, _, _ = files
    ids = [m.match["id"], other.match["id"]]
    clips = [db.insert(conn, "clips", {"match_id": x.match["id"], "asset_id": x.asset["id"], "title": "x", "t_start": 1.0, "t_end": 2.0})["id"] for x in (m, other)]
    db.insert(conn, "exports", {"project_id": m.project_id, "kind": "montage", "path": "exportaciones/mezcla.mp4", "status": "done", "params": {"clip_ids": clips},
                                "source_revisions": dict.fromkeys(ids, 1)})
    db.insert(conn, "reports", {"series_id": "s", "project_id": m.project_id, "kind": "team", "title": "Dos partidos", "match_ids": ids, "content": {}})
    montage = settings.exports_dir / "mezcla.mp4"
    montage.write_bytes(b"x")
    assert client.delete(f"/api/matches/{ids[0]}").status_code == 204
    assert montage.exists() and len(db.rows(conn, "SELECT id FROM reports")) == 1, "queda un partido al que pertenecen"
    assert client.delete(f"/api/matches/{ids[1]}").status_code == 204
    assert not montage.exists() and db.rows(conn, "SELECT id FROM exports") == [] and db.rows(conn, "SELECT id FROM reports") == []


def test_borrar_con_un_trabajo_en_marcha_espera_a_que_pare(conn, settings, files):
    m, _, _, _ = files
    job = db.insert(conn, "jobs", {"kind": "tracking", "match_id": m.match["id"], "asset_id": m.asset["id"], "status": "running", "heartbeat_at": time.time()})["id"]
    working = settings.media_dir / m.match["id"] / "a_medias.bin"
    seen: list[bool] = []

    def worker():
        """Escribe hasta que ve la cancelación, como un trabajo de verdad."""
        c = db.connect(settings.db_path)
        while not db.get(c, "jobs", job)["cancel_requested"]:
            time.sleep(0.01)
        working.write_bytes(b"x")
        seen.append(True)
        db.update(c, "jobs", job, {"status": "canceled"})
        c.close()

    t = threading.Thread(target=worker)
    t.start()
    sharing.delete_match(conn, settings, m.match["id"])
    t.join(5)
    assert seen == [True] and not working.exists(), "los archivos se borran cuando el proceso ya ha soltado"
    assert db.get(conn, "jobs", job)["status"] == "canceled"


def test_borrar_avisa_si_quedan_archivos(conn, settings, files, monkeypatch):
    m, _, _, _ = files
    monkeypatch.setattr(sharing.shutil, "rmtree", lambda p: (_ for _ in ()).throw(PermissionError()))
    with pytest.raises(AppError) as exc:
        sharing.delete_match(conn, settings, m.match["id"])
    assert exc.value.code == "borrado_incompleto" and db.find(conn, "matches", m.match["id"]) is None


def test_borrar_proyecto(client, conn, settings, files):
    m, other, linked, _ = files
    assert client.delete(f"/api/projects/{m.project_id}").status_code == 204
    assert not (settings.media_dir / m.match["id"]).exists() and (settings.media_dir / other.match["id"]).exists() and linked.exists()
    assert [p["id"] for p in client.get("/api/projects").json()] == [other.project_id]


def test_leer_mientras_se_borra_un_partido(client, settings, make, monkeypatch):
    """La biblioteca se calcula con varias consultas: si entre dos de ellas alguien borra un partido, la respuesta sigue siendo la de antes."""
    from entrelineas.domain import matches

    kept, gone = make.match().match["id"], make.match().match["id"]
    original = matches._grouped

    def mid_read(conn, ids, sql):
        found = original(conn, ids, sql)
        other = db.connect(settings.db_path)
        other.execute("DELETE FROM matches WHERE id=?", (gone,))
        other.close()
        return found

    monkeypatch.setattr(matches, "_grouped", mid_read)
    during = client.get("/api/matches")
    assert during.status_code == 200, during.text
    assert {m["id"] for m in during.json()} == {kept, gone}
    assert [m["id"] for m in client.get("/api/matches").json()] == [kept]


def test_una_lectura_no_puede_escribir(settings, client):
    from types import SimpleNamespace

    from entrelineas.api.deps import read_dep

    reading = read_dep(SimpleNamespace(app=client.app))
    with pytest.raises(sqlite3.OperationalError, match="readonly"):
        next(reading).execute("DELETE FROM matches")
    reading.close()
