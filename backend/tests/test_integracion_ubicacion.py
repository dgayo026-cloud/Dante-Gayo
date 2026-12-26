"""La posición de una jugada se deduce de la calibración y de las pistas: tiene que seguirlas cuando cambian."""

import numpy as np
import pytest

from entrelineas import db, journal
from entrelineas.domain import events, locations
from entrelineas.vision import calibration, identity, samples

LENGTH, WIDTH = 105.0, 68.0


def _track(conn, m, x, *, a=0.0, b=100.0, run=None):
    """Jugador quieto con los pies en (x, 0.5) de la imagen."""
    aid = m.asset["id"]
    run = run or db.insert(conn, "analysis_runs", {"match_id": m.id, "asset_id": aid, "kind": "tracking", "config_hash": f"{x}", "t_start": 0, "t_end": 100, "status": "done", "is_active": True})["id"]
    t = np.arange(a, b, .1)
    row = db.insert(conn, "tracks", {"run_id": run, "match_id": m.id, "asset_id": aid, "cls": "player", "t_start": float(t[0]), "t_end": float(t[-1]), "n": len(t), "mean_conf": .9})
    samples.write_track(conn, row["id"], samples.make_samples(t, np.tile([x - .01, .42, .02, .08], (len(t), 1))))
    return row["id"]


def _calibrate(conn, m, scale=1.0, t=(0.0, 100.0)):
    """Imagen plana: x de la imagen × largo × escala."""
    db.update(conn, "matches", m.id, {"field_length_m": LENGTH, "field_width_m": WIDTH, "field_source": "declared"})
    with journal.change(conn, m.id, "Calibrar el campo") as ch:
        row = ch.insert("calibrations", {"asset_id": m.asset["id"], "t_start": t[0], "t_end": t[1], "t_ref": 10.0, "points": [], "field_length_m": LENGTH, "field_width_m": WIDTH,
                                         "status": "valid", "h": [[LENGTH * scale, 0, 0], [0, WIDTH, 0], [0, 0, 1]]})
    locations.refresh(conn, m.id)
    return row["id"]


def _place(conn, event_id):
    e = db.get(conn, "events", event_id)
    return e["field_x"], e["field_y"], e["location_source"], e["calibration_id"]


@pytest.fixture
def m(conn, make):
    out = make.match(periods=False)
    out.id = out.match["id"]
    out.me = make.player(out.project_id, "Yo", team_id=out.home["id"], is_me=True)
    return out


def test_se_etiqueta_primero_y_se_calibra_despues(conn, m):
    track = _track(conn, m, .4)
    identity.link(conn, m.asset["id"], {"track_id": track, "player_id": m.me["id"]})
    by_track = events.create(conn, m.id, {"type": "touch", "t": 50.0, "player_id": m.me["id"]})
    by_point = events.create(conn, m.id, {"type": "touch", "t": 60.0, "img_x": .6, "img_y": .25})
    by_hand = events.create(conn, m.id, {"type": "touch", "t": 70.0, "player_id": m.me["id"], "field_x": 5.0, "field_y": 6.0})
    nothing = events.create(conn, m.id, {"type": "touch", "t": 80.0})
    assert _place(conn, by_track["id"]) == (None,) * 4
    cal = _calibrate(conn, m)
    assert _place(conn, by_track["id"]) == (42.0, 34.0, "calibrated", cal)
    assert _place(conn, by_point["id"]) == (63.0, 17.0, "calibrated", cal)
    assert _place(conn, by_hand["id"]) == (5.0, 6.0, "manual", None)
    assert _place(conn, nothing["id"]) == (None,) * 4
    # Una etiqueta nueva sale ya situada igual, y repetir el cálculo no cambia nada.
    assert events.create(conn, m.id, {"type": "touch", "t": 51.0, "player_id": m.me["id"]})["field_x"] == 42.0
    revision = db.get(conn, "matches", m.id)["revision"]
    assert locations.refresh(conn, m.id) == 0
    assert db.get(conn, "matches", m.id)["revision"] == revision


def test_mover_el_evento_lo_recoloca_y_borrar_la_calibracion_lo_deja_sin_sitio(conn, m):
    run = _track(conn, m, .2, b=50)
    run_id = db.get(conn, "tracks", run)["run_id"]
    other = _track(conn, m, .8, a=50, run=run_id)
    for t in (run, other):
        identity.link(conn, m.asset["id"], {"track_id": t, "player_id": m.me["id"]})
    cal = _calibrate(conn, m)
    e = events.create(conn, m.id, {"type": "touch", "t": 20.0, "player_id": m.me["id"]})
    assert e["field_x"] == 21.0
    assert events.update(conn, e["id"], {"t": 70.0})["field_x"] == 84.0
    assert events.update(conn, e["id"], {"field_x": 1.0, "field_y": 2.0})["location_source"] == "manual"
    f = events.create(conn, m.id, {"type": "touch", "t": 20.0, "player_id": m.me["id"]})
    calibration.delete(conn, cal)
    assert _place(conn, f["id"]) == (None,) * 4
    assert _place(conn, e["id"])[:3] == (1.0, 2.0, "manual")


def test_corregir_quien_es_y_deshacer_mueven_la_jugada(client, conn, m):
    mine = _track(conn, m, .2)
    right = _track(conn, m, .9, run=db.get(conn, "tracks", mine)["run_id"])
    aid = m.asset["id"]
    _calibrate(conn, m)
    assert client.post(f"/api/assets/{aid}/identity", json={"track_id": mine, "player_id": m.me["id"]}).status_code == 201
    e = events.create(conn, m.id, {"type": "touch", "t": 30.0, "player_id": m.me["id"]})
    assert e["field_x"] == 21.0
    # No era esa persona: se le quita y se señala la otra.
    link = db.one(conn, "SELECT id FROM identity_links WHERE track_id=? AND status='confirmed'", (mine,))["id"]
    assert client.delete(f"/api/identity/{link}").status_code == 204
    assert _place(conn, e["id"]) == (None,) * 4
    client.post(f"/api/assets/{aid}/identity", json={"track_id": right, "player_id": m.me["id"]})
    assert _place(conn, e["id"])[0] == 94.5
    client.post(f"/api/matches/{m.id}/undo")
    client.post(f"/api/matches/{m.id}/undo")
    assert _place(conn, e["id"])[0] == 21.0
    client.post(f"/api/matches/{m.id}/redo")
    client.post(f"/api/matches/{m.id}/redo")
    assert _place(conn, e["id"])[0] == 94.5


def test_deshacer_un_borrado_devuelve_el_clip_a_su_jugada(client, conn, m):
    e = events.create(conn, m.id, {"type": "touch", "t": 30.0, "player_id": m.me["id"]})
    clip = db.insert(conn, "clips", {"match_id": m.id, "asset_id": m.asset["id"], "event_id": e["id"], "title": "Uno", "t_start": 25, "t_end": 35})["id"]
    client.delete(f"/api/events/{e['id']}")
    assert db.get(conn, "clips", clip)["event_id"] is None
    db.update(conn, "clips", clip, {"title": "Otro título"})
    client.post(f"/api/matches/{m.id}/undo")
    row = db.get(conn, "clips", clip)
    assert (row["event_id"], row["title"]) == (e["id"], "Otro título")
    # Si el clip ya no existe, deshacer el evento no lo resucita ni falla.
    client.post(f"/api/matches/{m.id}/redo")
    db.delete(conn, "clips", clip)
    assert client.post(f"/api/matches/{m.id}/undo").status_code == 200
    assert db.find(conn, "clips", clip) is None and db.find(conn, "events", e["id"])


def test_cambiar_el_limite_de_error_revisa_las_calibraciones(client, conn, m):
    _track(conn, m, .4)
    cal = _calibrate(conn, m)
    pts = [{"name": str(i), "img": [x, y], "field": [x * LENGTH + (2.0 if i > 3 else 0), y * WIDTH], "use": "check" if i > 3 else "fit"}
           for i, (x, y) in enumerate([(.1, .1), (.9, .1), (.9, .9), (.1, .9), (.5, .5), (.4, .6)])]
    db.update(conn, "calibrations", cal, {"points": pts, "check_rms_m": 2.0, "check_max_m": 2.0, "fit_rms_m": 0.0, "fit_max_m": 0.0})
    project = db.get(conn, "matches", m.id)["project_id"]
    e = events.create(conn, m.id, {"type": "touch", "t": 30.0, "img_x": .5, "img_y": .5})
    assert e["field_x"] == 52.5
    client.patch(f"/api/projects/{project}", json={"settings": {"criteria": {"calib_check_max_m": 1.0}}}).raise_for_status()
    assert db.get(conn, "calibrations", cal)["status"] == "low_quality"
    assert _place(conn, e["id"]) == (None,) * 4
    client.patch(f"/api/projects/{project}", json={"settings": {"criteria": {}}}).raise_for_status()
