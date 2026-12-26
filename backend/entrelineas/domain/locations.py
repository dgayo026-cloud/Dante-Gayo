"""Posición en el campo de los eventos, deducida de la calibración.

`location_source='calibrated'` es un dato derivado: sale del punto marcado en la imagen, o de la pista confirmada del
jugador en ese instante, proyectado con la calibración vigente. Por eso no se apunta en el diario de cambios: se vuelve a
calcular cuando cambia algo de lo que depende (calibrar, corregir quién es quién, deshacer…). Así da igual si la persona
etiqueta primero y calibra después. Lo puesto a mano (`manual`) no se toca nunca.
"""

from __future__ import annotations

import sqlite3
from typing import Any

import numpy as np

from .. import db, intervals, journal
from ..clocks import Timeline
from ..intervals import EPS

NEAR_S = 0.5                    # muestra de la pista más lejana que sirve para situar un evento
DERIVED = ("field_x", "field_y", "location_source", "calibration_id")
Place = tuple[float, float, str]


def compute(conn: sqlite3.Connection, match_id: str, asset_id: str | None, rows: list[dict[str, Any]]) -> list[Place | None]:
    """(x, y, calibración) de cada fila, o None si ahí no hay calibración válida o no se sabe dónde estaba el jugador."""
    from ..vision import calibration, paths
    from ..vision import samples as smp

    out: list[Place | None] = [None] * len(rows)
    if asset_id is None or not rows:
        return out
    field = calibration.FieldMap.load(conn, asset_id)
    if not field:
        return out
    cals = db.rows(conn, "SELECT id, t_start, t_end FROM calibrations WHERE asset_id=? AND status='valid' ORDER BY version DESC, created_at DESC", (asset_id,))
    t = np.array([r["t"] for r in rows], float)
    feet = np.full((len(rows), 2), np.nan)
    at = t.copy()               # instante de la muestra usada: con la cámara en movimiento, cada una lleva su homografía
    by_player: dict[str, list[int]] = {}
    for i, r in enumerate(rows):
        if r["img_x"] is not None:
            feet[i] = r["img_x"], r["img_y"]
        elif r["player_id"] is not None:
            by_player.setdefault(r["player_id"], []).append(i)
    if by_player:
        blocked = Timeline.load(conn, match_id).blocked.get(asset_id, [])
    for player_id, wanted in by_player.items():
        spans = paths.spans_of(paths.links_of(conn, asset_id, player_id))
        spans = [s for s in spans if any(s["t_start"] - EPS <= t[i] <= s["t_end"] + EPS for i in wanted)]
        if not spans:
            continue
        data = smp.read_tracks(conn, sorted({s["track_id"] for s in spans}), float(t[wanted].min()) - NEAR_S, float(t[wanted].max()) + NEAR_S)
        for s in spans:
            part = paths.cut(data.get(s["track_id"], smp.empty()), s["t_start"], s["t_end"], s["whole_end"])
            part = part[paths.usable_feet(part)]
            if not len(part):
                continue
            for i in wanted:
                if s["t_start"] - EPS <= t[i] <= s["t_end"] + EPS and not intervals.contains(blocked, float(t[i])):
                    k = int(np.abs(part["t"] - t[i]).argmin())
                    if abs(float(part["t"][k]) - t[i]) <= NEAR_S:
                        feet[i], at[i] = paths.feet(part[k:k + 1])[0], part["t"][k]
    known = np.flatnonzero(np.isfinite(feet[:, 0]))
    if not len(known):
        return out
    xy, _ = field.project(at[known], feet[known])
    for i, (x, y), ok in zip(known, xy, paths.inside(xy, field.length, field.width), strict=True):
        used = next((c["id"] for c in cals if c["t_start"] - EPS <= t[i] < c["t_end"] + EPS), None)
        if ok and used:
            out[i] = (round(float(x), 2), round(float(y), 2), used)
    return out


def refresh(conn: sqlite3.Connection, match_id: str, asset_id: str | None = None) -> int:
    """Pone al día las posiciones calculadas del partido, o de un vídeo. Devuelve cuántas han cambiado."""
    with db.tx(conn):
        rows = db.rows(conn, """SELECT id, asset_id, t, player_id, img_x, img_y, field_x, field_y, location_source, calibration_id FROM events
            WHERE match_id=? AND asset_id IS NOT NULL AND (? IS NULL OR asset_id=?) AND (location_source='calibrated'
            OR (location_source IS NULL AND field_x IS NULL AND (img_x IS NOT NULL OR player_id IS NOT NULL)))""", (match_id, asset_id, asset_id))
        groups: dict[str, list[dict[str, Any]]] = {}
        for r in rows:
            groups.setdefault(r["asset_id"], []).append(r)
        n = 0
        for aid, items in groups.items():
            for r, place in zip(items, compute(conn, match_id, aid, items), strict=True):
                new = (place[0], place[1], "calibrated", place[2]) if place else (None,) * 4
                if new != tuple(r[k] for k in DERIVED):
                    conn.execute("UPDATE events SET field_x=?, field_y=?, location_source=?, calibration_id=? WHERE id=?", (*new, r["id"]))
                    n += 1
        if n:
            journal.bump(conn, match_id)
    return n


def same_apart_from_place(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """¿Es el mismo evento, sin contar la posición que calcula la aplicación?"""
    derived = all(x.get("location_source") in (None, "calibrated") for x in (a, b))
    skip = {"updated_at", *(DERIVED if derived else ())}
    return all(a.get(k) == v for k, v in b.items() if k not in skip)
