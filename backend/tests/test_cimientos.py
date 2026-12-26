"""Relojes, intervalos, geometría, diario de cambios, migraciones y cola de trabajos."""

from __future__ import annotations

import time

import numpy as np
import pytest

from entrelineas import db, geometry, intervals, journal
from entrelineas.clocks import Timeline
from entrelineas.errors import AppError
from entrelineas.jobs import core


def test_algebra_de_intervalos():
    assert intervals.union([(5, 6), (0, 2), (1, 3)]) == [(0, 3), (5, 6)]
    assert intervals.subtract([(0, 10)], [(2, 3), (9, 12)]) == [(0, 2), (3, 9)]
    assert intervals.intersect([(0, 5), (8, 9)], [(4, 8.5)]) == [(4, 5), (8, 8.5)]
    assert intervals.total([(0, 2), (1, 3)]) == 3


def test_relojes_y_descuento(conn, make):
    m = make.match()
    tl = Timeline.load(conn, m.match["id"])
    a = m.asset["id"]
    assert tl.locate(a, 60 + 754).label == "12:34"
    assert tl.locate(a, 3600 + 1092).label == "63:12"
    assert tl.locate(a, 30).label == "vídeo 00:30" and tl.locate(a, 30).period_id is None
    # El tramo de la primera parte dura justo 45'; con descuento se alarga.
    with journal.change(conn, m.match["id"], "Alargar") as ch:
        seg = db.one(conn, "SELECT id FROM segments WHERE period_id=?", (m.h1["id"],))
        ch.update("segments", seg["id"], {"t_end": 2960})
    assert Timeline.load(conn, m.match["id"]).locate(a, 60 + 2700 + 130).label == "45+02:10"
    assert tl.to_video(m.h2["id"], 10) == (a, 3610)


def test_convencion_por_parte_y_inicio_fuera_de_plano(conn, make):
    m = make.match(clock_convention="per_period")
    seg = db.one(conn, "SELECT * FROM segments WHERE period_id=?", (m.h2["id"],))
    db.update(conn, "segments", seg["id"], {"period_start_s": 180.0})  # la grabación empieza en el minuto 3
    tl = Timeline.load(conn, m.match["id"])
    assert tl.locate(m.asset["id"], 3600).label == "2ª parte 03:00"
    assert tl.to_video(m.h2["id"], 100) is None


def test_cobertura_descuenta_repeticiones_y_no_duplica_camaras(conn, make):
    m = make.match()
    mid, a = m.match["id"], m.asset["id"]
    db.insert(conn, "segments", {"match_id": mid, "asset_id": a, "kind": "replay", "t_start": 100, "t_end": 130})
    db.insert(conn, "segments", {"match_id": mid, "asset_id": a, "kind": "closeup", "t_start": 200, "t_end": 210, "review_status": "proposed"})
    b = make.asset(mid, 500.0, ord=1, sync_ref_asset_id=a, sync_offset_s=60.0)
    tl = Timeline.load(conn, mid)
    rec = tl.recorded()
    # La segunda cámara cubre la repetición de la primera; el primer plano solo propuesto no resta.
    assert intervals.total(rec[m.h1["id"]]) == pytest.approx(2700)
    assert intervals.total(tl.video_to_period(a, tl.observed_video(a))[m.h1["id"]]) == pytest.approx(2670)
    assert tl.locate(b["id"], 10).label == "00:10"
    assert tl.locate(a, 110).in_replay and not tl.locate(a, 110).observed


def test_sentido_de_ataque(conn, make):
    m = make.match()
    tl = Timeline.load(conn, m.match["id"])
    assert tl.attacks_right(m.home["id"], m.h1["id"]) is True
    assert tl.attacks_right(m.home["id"], m.h2["id"]) is False
    assert tl.attacks_right(m.away["id"], m.h2["id"]) is True
    assert geometry.to_attack(30, 10, 105, 68, False) == (75, 58)


def test_homografia():
    h = np.array([[100, 5, 2], [3, 60, 1], [0.1, 0.2, 1]])
    p = np.array([[.2, .4], [.9, .8]])
    assert np.allclose(geometry.apply_h(np.linalg.inv(h), geometry.apply_h(h, p)), p)


def test_diario_deshace_y_rehace_con_cascada(conn, make):
    m = make.match()
    mid = m.match["id"]
    base = {"asset_id": m.asset["id"], "family": "pass", "type": "pass"}
    with journal.change(conn, mid, "Crear") as ch:
        e1, e2 = ch.insert("events", {**base, "t": 100.0}), ch.insert("events", {**base, "t": 101.0, "attrs": {"key": True}})
        link = ch.insert("event_links", {"from_id": e1["id"], "to_id": e2["id"], "kind": "same_play"})
    with journal.change(conn, mid, "Borrar") as ch:
        ch.delete("events", e1["id"])
    assert db.find(conn, "event_links", link["id"]) is None
    rev = db.get(conn, "matches", mid)["revision"]
    assert journal.undo(conn, mid)["label"] == "Borrar"
    assert db.get(conn, "events", e1["id"]) == e1 and db.find(conn, "event_links", link["id"])
    assert db.get(conn, "events", e2["id"])["attrs"] == {"key": True}
    assert db.get(conn, "matches", mid)["revision"] == rev + 1
    journal.redo(conn, mid)
    assert db.find(conn, "events", e1["id"]) is None
    journal.undo(conn, mid)
    with journal.change(conn, mid, "Otro") as ch:
        ch.update("events", e2["id"], {"notes": "x"})
    assert journal.redo(conn, mid) is None  # un cambio nuevo invalida lo rehacible


def test_un_cambio_que_falla_no_deja_rastro(conn, make):
    m = make.match()
    with pytest.raises(ZeroDivisionError), journal.change(conn, m.match["id"], "Mal") as ch:
        ch.insert("events", {"asset_id": m.asset["id"], "family": "pass", "type": "pass", "t": 1.0})
        1 / 0  # noqa: B018
    assert not db.rows(conn, "SELECT id FROM events") and not journal.history(conn, m.match["id"])


def _enqueue(conn, monkeypatch, func, **kw):
    monkeypatch.setitem(core._REGISTRY, "ingest", core.JobSpec("ingest", "media", func))
    monkeypatch.setattr(core, "load_registry", lambda: core._REGISTRY)
    return core.enqueue(conn, "ingest", **kw)


def test_cola_no_duplica_y_guarda_error(conn, settings, monkeypatch):
    def boom(ctx):
        raise AppError("prueba", "No se puede")
    j = _enqueue(conn, monkeypatch, boom, dedupe_key="a")
    assert core.enqueue(conn, "ingest", dedupe_key="a")["id"] == j["id"]
    done = core.run_pending(conn, settings)[0]
    assert done["status"] == "error" and done["error"]["code"] == "prueba"
    assert core.retry(conn, j["id"])["status"] == "queued"


def test_cancelar_en_marcha_y_recuperar_interrumpido(conn, settings, monkeypatch):
    seen = []

    def work(ctx):
        with ctx.stage("una", 0, .5) as done:
            seen.append(("una", done))
        with ctx.stage("dos", .5, 1) as done:
            seen.append(("dos", done))
            if len(seen) == 2:
                raise KeyboardInterrupt  # el proceso muere a mitad
    j = _enqueue(conn, monkeypatch, work)
    row = core.claim_next(conn, "w", ("ingest",))
    with pytest.raises(KeyboardInterrupt):
        core.run_claimed(conn, settings, row)
    assert core.recover_stale(conn, now=time.time() + 100) == 1
    assert core.run_pending(conn, settings)[0]["status"] == "done"
    assert seen == [("una", False), ("dos", False), ("una", True), ("dos", False)]

    def forever(ctx):
        core.cancel(conn, ctx.id)
        ctx.check(force=True)
    j = _enqueue(conn, monkeypatch, forever)
    assert core.run_pending(conn, settings)[0]["status"] == "canceled" and j


def test_peticiones_de_otras_webs_bloqueadas(client):
    assert client.get("/api/openapi.json").status_code == 200
    assert client.get("/api/openapi.json", headers={"host": "malo.example"}).status_code == 403
    assert client.post("/api/projects", json={}, headers={"origin": "https://malo.example"}).status_code == 403
