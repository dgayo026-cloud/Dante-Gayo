"""Ubicación automática de eventos con el módulo de visión de verdad, contra la posición verdadera de la simulación.

Acredita el enganche entre eventos, pistas y calibración con una cámara simulada; no la precisión en vídeo de grada."""

from __future__ import annotations

import numpy as np
from verdad import make_view, seed_players, seed_run

from entrelineas import db, geometry
from entrelineas.domain import events
from entrelineas.vision import calibration


def test_ubicacion_desde_pista_y_calibracion_reales(conn, settings, make):
    view = make_view(12)
    m = make.match()
    mid, asset = m.match["id"], m.asset["id"]
    players = seed_players(conn, make, m)
    seeded = seed_run(conn, m, view, ball=False)
    refs = calibration.references(geometry.FORMATS["F11"], 105.0, 68.0)
    calibration.create(conn, settings, asset, {"t_ref": 5.0, "t_start": 0.0, "t_end": 12.0, "points": view.points(5, refs, noise_px=1, checks=3), "compensate_motion": False})

    k = next(iter(seeded.tracks))
    unknown = events.create(conn, mid, {"type": "touch", "t": 6.0, "player_id": players[k]})
    assert unknown["field_x"] is None, "sin decir quién es la pista no se ubica"
    for tr in seeded.tracks[k]:
        db.insert(conn, "identity_links", {"match_id": mid, "asset_id": asset, "track_id": tr["id"], "player_id": players[k], "t_start": tr["t_start"], "t_end": tr["t_end"]})

    for t in (3.0, 6.0, 9.0):
        e = events.create(conn, mid, {"type": "touch", "t": t, "player_id": players[k]})
        true = view.world.at(t)[0][k]
        assert e["location_source"] == "calibrated" and np.hypot(e["field_x"] - true[0], e["field_y"] - true[1]) < 1.5
        box = view.boxes(t)[0][k]
        foot = {"img_x": float(box[0] + box[2] / 2), "img_y": float(box[1] + box[3])}
        marked = events.create(conn, mid, {"type": "touch", "t": t, **foot})
        assert np.hypot(marked["field_x"] - true[0], marked["field_y"] - true[1]) < 1.5
    assert events.create(conn, mid, {"type": "touch", "t": 60.0, "player_id": players[k]})["field_x"] is None, "fuera del rango calibrado no se inventa"
