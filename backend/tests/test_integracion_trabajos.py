"""Cola, procesos y mensajes: lo que solo se ve con las piezas juntas."""

from __future__ import annotations

import os
import subprocess
import time

import pytest

from entrelineas import cli, db
from entrelineas.errors import AppError
from entrelineas.jobs import core
from entrelineas.vision import teams


@pytest.fixture
def kind(monkeypatch):
    """Registra un trabajo de prueba en el carril de medios."""
    def register(func, name="de_prueba"):
        monkeypatch.setitem(core._REGISTRY, name, core.JobSpec(name, "media", func))
        monkeypatch.setitem(core.LANES, "media", (*core.LANES["media"], name))
        return name
    return register


def test_un_trabajo_largo_y_callado_sigue_latiendo(conn, settings, kind, monkeypatch):
    monkeypatch.setattr(core, "HEARTBEAT_EVERY_S", .05)
    seen = []

    def silent(ctx):
        before = db.get(ctx.conn, "jobs", ctx.id)["heartbeat_at"]
        time.sleep(.4)      # sin llamar a `progress` ni a `check`
        seen.append(db.get(ctx.conn, "jobs", ctx.id)["heartbeat_at"] - before)
        assert core.recover_stale(ctx.conn, now=before + core.STALE_AFTER_S + .2) == 0

    core.enqueue(conn, kind(silent))
    assert [r["status"] for r in core.run_pending(conn, settings, "media")] == ["done"]
    assert seen[0] > .2


def test_si_el_proceso_ya_no_existe_se_recupera_sin_esperar(conn, kind):
    gone = subprocess.Popen(["true"])
    gone.wait()
    row = core.enqueue(conn, kind(lambda ctx: None))
    core.claim_next(conn, f"media-{gone.pid}", core.LANES["media"])
    assert core.recover_stale(conn) == 1 and db.get(conn, "jobs", row["id"])["status"] == "queued"
    core.claim_next(conn, f"media-{os.getpid()}", core.LANES["media"])
    assert core.recover_stale(conn) == 0, "el proceso vive: hay que respetar su trabajo"


def test_borrar_el_partido_en_marcha_no_tumba_el_proceso(conn, settings, kind, make):
    m = make.match()

    def deleted(ctx):
        ctx.conn.execute("DELETE FROM jobs WHERE id=?", (ctx.id,))
        ctx.check(force=True)

    core.enqueue(conn, kind(deleted), match_id=m.match["id"])
    core.enqueue(conn, kind(lambda ctx: {"ok": 1}, "otro"))
    assert [r["status"] for r in core.run_pending(conn, settings, "media")] == ["canceled", "done"]


def status(client, m) -> str:
    return client.get(f"/api/matches/{m.match['id']}").json()["status"]


def test_importacion_interrumpida_sin_mas_intentos_deja_el_video_en_error(client, conn, make):
    m = make.match()
    conn.execute("UPDATE video_assets SET status='processing' WHERE id=?", (m.asset["id"],))
    row = core.enqueue(conn, "ingest", {"asset_id": m.asset["id"]}, match_id=m.match["id"], asset_id=m.asset["id"])
    for left in range(row["max_attempts"] - 1, -1, -1):
        assert core.claim_next(conn, "x", ("ingest",))["id"] == row["id"]
        core.recover_stale(conn, now=time.time() + core.STALE_AFTER_S + 1)
        asset = db.get(conn, "video_assets", m.asset["id"])
        assert asset["status"] == ("processing" if left else "error")
    assert asset["error"]["code"] == "proceso_interrumpido" and "reintentarlo" in asset["error"]["message"]
    assert status(client, m) == "error"


def test_no_encontrar_los_cambios_de_plano_no_estropea_el_partido(client, conn, make):
    m = make.match()
    before = status(client, m)
    row = core.enqueue(conn, "cuts", {"asset_id": m.asset["id"]}, match_id=m.match["id"], asset_id=m.asset["id"])
    conn.execute("UPDATE jobs SET status='error', error=? WHERE id=?", ({"code": "x", "message": "x"}, row["id"]))
    assert status(client, m) == before != "error"


def test_salud_de_un_proceso_que_murio_sin_trabajo(client, settings):
    def alive():
        return {w["lane"]: w["alive"] for w in client.get("/api/health").json()["workers"]}

    for lane in core.LANES:
        core.alive_file(settings, lane).touch()
    assert set(alive().values()) == {True}
    old = time.time() - core.STALE_AFTER_S - 5
    os.utime(core.alive_file(settings, "analysis"), (old, old))
    assert alive() == {"export": True, "media": True, "cuts": True, "analysis": False}


def test_exportar_e_importar_no_esperan_a_que_se_busquen_los_planos(client, conn, settings, make):
    """Buscar los planos de un partido entero tarda como verlo un cuarto y empieza solo: lo que se pide después no puede ir detrás."""
    m = make.match()
    for kind in ("cuts", "tracking", "backup", "export_clip", "ingest", "calibration_motion"):
        core.enqueue(conn, kind, {}, match_id=m.match["id"], asset_id=m.asset["id"])
    first = {lane: (core.claim_next(conn, f"{lane}-1", kinds) or {}).get("kind") for lane, kinds in core.LANES.items()}
    assert first == {"export": "export_clip", "media": "backup", "cuts": "cuts", "analysis": "tracking"}
    for lane, kinds in core.LANES.items():
        assert {core.load_registry()[k].lane for k in kinds} == {lane}, "lo que dice cada trabajo y lo que hace el proceso es lo mismo"
    assert {k for kinds in core.LANES.values() for k in kinds} == set(core.load_registry())


def test_la_linea_de_ordenes_explica_el_error_sin_volcado(monkeypatch, capsys):
    def boom(*_a, **_k):
        raise AppError("x", "No hay espacio en el disco.")

    monkeypatch.setattr(cli, "_run", boom)
    assert cli.main() == 1
    text = capsys.readouterr()
    assert "No hay espacio en el disco." in text.out + text.err and "Traceback" not in text.out + text.err


def test_los_datos_no_validos_se_explican_en_espanol(client):
    r = client.post("/api/projects", json={"name": 7, "sobra": 1})
    assert r.status_code == 422
    text = r.text
    assert "Tiene que ser un texto." in text
    assert not any(w in text for w in ("should be", "Input", "permitted"))


@pytest.mark.parametrize("votes,expected", [
    ({0: {"A": 30.0}, 1: {"B": 20.0}}, {0: "A", 1: "B"}),
    ({0: {"B": 12.0}}, {0: "B", 1: "A"}),
    ({0: {"A": 40.0}, 1: {"A": 4.0}}, {0: "A", 1: "B"}),            # una pista contaminada no lo echa todo a perder
    ({0: {"A": 10.0}, 1: {"A": 9.0}}, {}),                          # empate: mejor preguntar
    ({}, {}),
])
def test_que_equipo_es_cada_color_pesa_los_segundos_asociados(votes, expected):
    assert teams._decide(votes, {}, [0, 1], ["A", "B"]) == expected


def test_con_un_solo_equipo_declarado_solo_se_nombra_ese():
    assert teams._decide({1: {"A": 10.0}}, {}, [0, 1], ["A"]) == {1: "A"}
