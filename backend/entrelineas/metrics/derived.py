"""Atributos que salen de las coordenadas: progresivo, al último tercio, al área, dirección, zona…

Se calculan al leer, con los criterios vigentes y el sentido de ataque de cada parte. Si la persona marcó el
atributo a mano, manda lo marcado. Sin ubicación o sin sentido de ataque el resultado es None, nunca False.
"""

from __future__ import annotations

from math import atan2, degrees, hypot

from .. import geometry
from ..clocks import Timeline
from ..db import Row

THIRDS = {"own_third": "Tercio propio", "middle_third": "Tercio medio", "final_third": "Último tercio"}
LANES = {"left": "Banda izquierda", "half_left": "Intermedio izquierdo", "center": "Centro",
         "half_right": "Intermedio derecho", "right": "Banda derecha"}
# Zonas del filtro `zone`: tercios, mitades, áreas y carriles, siempre con el equipo atacando hacia la derecha.
ZONES = {
    **THIRDS,
    "own_half": "Campo propio", "opp_half": "Campo rival", "own_box": "Área propia", "opp_box": "Área rival",
    **{f"lane_{k}": f"Carril: {v.lower()}" for k, v in LANES.items()},
}
DERIVED_KEYS = ("progressive", "switch", "final_third", "into_box", "direction", "zone", "lane", "end_lane", "length")


def attack_points(event: Row, match: Row, timeline: Timeline) -> tuple[tuple[float, float] | None, tuple[float, float] | None]:
    """Inicio y fin de la acción con el equipo atacando hacia x = largo. None donde falte ubicación o sentido."""
    dims = geometry.field_dims(match)
    if dims is None or event.get("field_x") is None or event.get("field_y") is None:
        return None, None
    clock = event.get("clock")
    period_id = clock["period_id"] if clock else timeline.locate(event.get("asset_id"), event["t"], event.get("period_id")).period_id
    right = timeline.attacks_right(event.get("team_id"), period_id)
    if right is None:
        return None, None
    start = geometry.to_attack(event["field_x"], event["field_y"], *dims, right)
    if event.get("field_end_x") is None or event.get("field_end_y") is None:
        return start, None
    return start, geometry.to_attack(event["field_end_x"], event["field_end_y"], *dims, right)


def third(x: float, length: float, criteria: Row) -> str:
    if x < criteria["third_own_end"] * length:
        return "own_third"
    return "final_third" if x >= criteria["third_final_start"] * length else "middle_third"


def lane(y: float, width: float, criteria: Row) -> str:
    # Atacando hacia la derecha en pantalla, la izquierda del jugador es la banda lejana (y = 0).
    f = y / width
    outer, half = criteria["lane_outer"], criteria["lane_half"]
    if f < outer:
        return "left"
    if f < half:
        return "half_left"
    if f <= 1 - half:
        return "center"
    return "half_right" if f <= 1 - outer else "right"


def in_box(x: float, y: float, match: Row, dims: tuple[float, float], *, own: bool = False) -> bool | None:
    f = geometry.FORMATS.get(match["format"], geometry.FORMATS["custom"])
    if f["area_depth_m"] is None:
        return None
    length, width = dims
    depth_ok = x <= f["area_depth_m"] if own else x >= length - f["area_depth_m"]
    return depth_ok and abs(y - width / 2) <= f["area_width_m"] / 2


def in_zone(zone: str, x: float, y: float, match: Row, dims: tuple[float, float], criteria: Row) -> bool | None:
    """¿Está el punto (ya orientado al ataque) en una de ZONES?"""
    length, width = dims
    if zone in THIRDS:
        return third(x, length, criteria) == zone
    if zone.startswith("lane_"):
        return f"lane_{lane(y, width, criteria)}" == zone
    if zone in ("own_half", "opp_half"):
        return (x >= length / 2) == (zone == "opp_half")
    return in_box(x, y, match, dims, own=zone == "own_box")


def goal_gain(start: tuple[float, float], end: tuple[float, float], dims: tuple[float, float]) -> tuple[float, float]:
    """(metros que el balón se acerca al centro de la portería rival, distancia al salir)."""
    length, width = dims
    before = hypot(length - start[0], width / 2 - start[1])
    return before - hypot(length - end[0], width / 2 - end[1]), before


def is_progressive(start: tuple[float, float], end: tuple[float, float], dims: tuple[float, float], criteria: Row) -> bool:
    gain, before = goal_gain(start, end, dims)
    needed = criteria[f"progressive_{third(start[0], dims[0], criteria)}"] * dims[0]
    return gain >= needed and gain >= criteria["progressive_min_fraction"] * before


def direction(start: tuple[float, float], end: tuple[float, float], criteria: Row) -> str | None:
    dx, dy = end[0] - start[0], end[1] - start[1]
    if hypot(dx, dy) < 1e-6:
        return None
    angle = abs(degrees(atan2(dy, dx)))
    if angle <= criteria["direction_angle_deg"]:
        return "forward"
    return "back" if angle >= 180 - criteria["direction_angle_deg"] else "side"


def shot_geometry(x: float, y: float, match: Row, dims: tuple[float, float]) -> tuple[float, float] | None:
    """Distancia al centro de la portería (m) y ángulo de tiro entre los dos postes (grados)."""
    goal = geometry.FORMATS.get(match["format"], geometry.FORMATS["custom"])["goal_width_m"]
    if goal is None:
        return None
    dx, dy = dims[0] - x, dims[1] / 2 - y
    a, b = atan2(dy + goal / 2, dx), atan2(dy - goal / 2, dx)
    return hypot(dx, dy), degrees(abs(a - b)) if dx > 0 else 0.0


def derive(event: Row, match: Row, timeline: Timeline, criteria: Row) -> dict[str, bool | str | None]:
    attrs = event.get("attrs") or {}
    out: dict[str, bool | str | None] = dict.fromkeys(DERIVED_KEYS)
    start, end = attack_points(event, match, timeline)
    dims = geometry.field_dims(match)
    if start and dims:
        out["zone"] = third(start[0], dims[0], criteria)
        out["lane"] = lane(start[1], dims[1], criteria)
    if start and end and dims:
        length_m = hypot(end[0] - start[0], end[1] - start[1])
        out["progressive"] = is_progressive(start, end, dims, criteria)
        out["switch"] = abs(end[1] - start[1]) >= criteria["switch_min_width"] * dims[1]
        out["final_third"] = third(end[0], dims[0], criteria) == "final_third" and out["zone"] != "final_third"
        into, already = in_box(*end, match, dims), in_box(*start, match, dims)
        out["into_box"] = None if into is None else into and not already
        out["direction"] = direction(start, end, criteria)
        out["end_lane"] = lane(end[1], dims[1], criteria)
        out["length"] = ("short" if length_m <= criteria["short_pass_length"] * dims[0]
                         else "long" if length_m >= criteria["long_pass_length"] * dims[0] else "medium")
    for key in ("progressive", "switch", "final_third", "into_box", "direction", "zone"):
        if attrs.get(key) not in (None, "", "unknown"):
            out[key] = attrs[key]
    return out
