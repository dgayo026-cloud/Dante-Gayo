"""Trayectorias llevadas a reloj de periodo y a sentido de ataque. Dos cámaras del mismo instante cuentan una vez."""

from __future__ import annotations

from dataclasses import dataclass
from math import ceil

import numpy as np

from .. import geometry, intervals
from ..db import rows
from ..errors import AppError
from . import load
from .scope import MatchScope, PeriodTime, pt_and, pt_union

POSITION_HZ = 5.0
SHAPE_CHUNK_S = 60.0


@dataclass(frozen=True)
class Points:
    """Posiciones de un jugador: fracción del campo con el ataque hacia la derecha y segundos que representa cada una."""

    period: np.ndarray
    period_s: np.ndarray
    fx: np.ndarray
    fy: np.ndarray
    weight_s: np.ndarray

    @property
    def seconds(self) -> float:
        return float(self.weight_s.sum())


def requirement(part: MatchScope, *, metres: bool) -> str | None:
    """Qué falta para tener posiciones de este jugador, o None."""
    title = part.match["title"]
    if metres and not part.dims_known:
        return f"{title}: falta declarar el largo y el ancho reales del campo. Sin ellos no hay metros."
    if not part.has_identity:
        return f"{title}: nadie ha identificado al jugador en el vídeo."
    if not part.calibrated_assets:
        return f"{title}: no hay ninguna calibración válida del campo."
    return None


def _to_period(part: MatchScope, asset_id: str, t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Parte y reloj de periodo de cada instante. '' fuera de juego."""
    period, clock = np.full(len(t), "", dtype=object), np.full(len(t), np.nan)
    for i, x in enumerate(t):
        loc = part.tl.locate(asset_id, float(x))
        if loc.period_id and loc.observed and loc.period_s is not None:
            period[i], clock[i] = loc.period_id, loc.period_s
    return period, clock


def _usable(part: MatchScope) -> PeriodTime:
    return part.window if part.stints is None else pt_and(part.window, part.stints)


def player_points(part: MatchScope) -> Points:
    """Posiciones calibradas del jugador en la ventana de la consulta. Sin sentido de ataque marcado no entran.

    Cada muestra representa el tiempo hasta la siguiente, y nunca más allá de sus minutos calibrados: el mapa y la exposición suman lo mismo."""
    from ..vision import paths

    area, used = pt_and(_usable(part), (part.seen or {}).get("calibrated", {})), {}
    cols: list[tuple] = []
    max_gap = part.criteria["track_max_gap_s"] + 1 / POSITION_HZ
    for asset_id in part.calibrated_assets:
        found = paths.positions(part.conn, part.id, asset_id, 0.0, _duration(part, asset_id), player_id=part.player_id, hz=POSITION_HZ)
        if not found:
            continue
        t = np.array([p["t"] for p in found])
        period, clock = _to_period(part, asset_id, t)
        step = np.r_[np.diff(t), 0.0]
        step[step > max_gap] = 0.0
        for pid in {*period} - {""}:
            here = period == pid
            step[here] = _inside(clock[here], step[here], intervals.subtract(area.get(pid, []), used.get(pid, [])))
        seen: PeriodTime = {}
        for p, pid, s, w in zip(found, period, clock, step, strict=True):
            right = part.tl.attacks_right(part.team_id, pid) if pid else None
            if right is None or w <= 0:
                continue
            x, y = geometry.to_attack(p["x"], p["y"], *part.dims, right)
            cols.append((pid, s, min(max(x / part.dims[0], 0.0), 1.0), min(max(y / part.dims[1], 0.0), 1.0), w))
            seen.setdefault(pid, []).append((s, s + w))
        used = pt_union([used, seen])
    a = list(zip(*cols, strict=True)) if cols else [[]] * 5
    return Points(np.array(a[0], dtype=object), *(np.array(c, dtype=float) for c in a[1:]))


def _inside(t: np.ndarray, step: np.ndarray, spans: list[intervals.Interval]) -> np.ndarray:
    """Parte de [t, t + step) dentro del tramo en que empieza cada muestra. 0 si empieza fuera."""
    if not spans:
        return np.zeros(len(t))
    starts, ends = np.array(spans).T
    i = np.searchsorted(starts, t + intervals.EPS, side="right") - 1
    return np.where(i >= 0, np.clip(np.minimum(step, ends[i] - t), 0.0, None), 0.0)


def _duration(part: MatchScope, asset_id: str) -> float:
    duration = part.tl.assets[asset_id]["duration_s"]
    if duration is None:
        raise AppError("video_sin_duracion", "Un vídeo de este partido todavía no se ha procesado. Espera a que termine la importación.")
    return duration


def player_stretches(part: MatchScope) -> list[load.Stretch]:
    """Tramos continuos en metros listos para integrar."""
    from ..vision import paths

    order = {a: i for i, a in enumerate(part.calibrated_assets)}
    raw = [r for r in paths.player_track_metric(part.conn, part.id, part.player_id) if r["asset_id"] in order]
    raw.sort(key=lambda r: (order[r["asset_id"]], r["t"][0]))
    area, used = _usable(part), {}
    out: list[load.Stretch] = []
    asset_id, pending = None, {}
    for r in raw:
        if r["asset_id"] != asset_id:           # lo que ya midió una cámara no lo vuelve a sumar otra
            used, pending, asset_id = pt_union([used, pending]), {}, r["asset_id"]
        for pid, spans in part.tl.video_to_period(asset_id, [(float(r["t"][0]), float(r["t"][-1]))]).items():
            _, clock = _to_period(part, asset_id, r["t"])
            for a, b in intervals.subtract(intervals.intersect(spans, area.get(pid, [])), used.get(pid, [])):
                inside = (clock >= a - 1e-6) & (clock <= b + 1e-6)
                if inside.sum() < 2:
                    continue
                out += load.stretches(pid, clock[inside], r["x"][inside], r["y"][inside], part.criteria)
                pending.setdefault(pid, []).append((a, b))
    return out


# ── Estructura de equipo ─────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Shape:
    frames: list[np.ndarray]    # jugadores de campo (x, y) en metros, con el ataque hacia la derecha, uno por segundo válido
    calibrated_s: int           # segundos en que se vio a alguien del equipo con calibración
    visible: list[int]          # jugadores del equipo vistos en cada uno de esos segundos
    needed: int
    outfield: int
    period: list[tuple[str, int]]


def _windows(part: MatchScope, asset_id: str) -> list[tuple[float, float]]:
    """Trozos de vídeo calibrados y con juego. Se leen de minuto en minuto para no cargar 22 pistas de un partido a la vez."""
    from ..vision.calibration import FieldMap

    field = FieldMap.load(part.conn, asset_id)
    spans = intervals.intersect(field.intervals(), part.observable(asset_id)) if field else []
    return [(a + i * SHAPE_CHUNK_S, min(b, a + (i + 1) * SHAPE_CHUNK_S)) for a, b in spans for i in range(ceil((b - a) / SHAPE_CHUNK_S))]


def team_shape(part: MatchScope) -> Shape:
    """Posiciones del equipo una vez por segundo. Solo valen los segundos en que se ve a suficientes jugadores."""
    from ..vision import paths

    c = part.criteria
    players = geometry.FORMATS[part.match["format"]]["players"]
    needed = ceil(c["shape_min_visible"] * players)
    keepers = {r["id"] for r in rows(part.conn, "SELECT id FROM tracks WHERE match_id=? AND cls='goalkeeper'", (part.id,))}
    seconds: dict[tuple[str, int], dict[str, tuple[float, float, bool]]] = {}
    for asset_id in part.calibrated_assets:
        mine: dict[tuple[str, int], dict[str, tuple[float, float, bool]]] = {}
        for a, b in _windows(part, asset_id):
            for p in paths.positions(part.conn, part.id, asset_id, a, b, hz=1.0):
                if p["team_id"] != part.team_id:
                    continue
                loc = part.tl.locate(asset_id, p["t"])
                right = part.tl.attacks_right(part.team_id, loc.period_id)
                if right is None or loc.period_s is None or not loc.observed or not intervals.contains(part.window.get(loc.period_id, []), loc.period_s):
                    continue
                key = (loc.period_id, int(loc.period_s))
                keeper = p["track_id"] in keepers or part.role_of(p["player_id"]) == "goalkeeper"
                mine.setdefault(key, {})[p["player_id"] or p["track_id"]] = (*geometry.to_attack(p["x"], p["y"], *part.dims, right), keeper)
        for key, who in mine.items():
            seconds.setdefault(key, who)
    frames, keys, visible = [], [], []
    for key in sorted(seconds):
        who = seconds[key]
        visible.append(len(who))
        if len(who) < needed:
            continue
        field = np.array(sorted((x, y) for x, y, keeper in who.values() if not keeper))
        if len(field) == len(who) and len(field) > 2 and field[1, 0] - field[0, 0] > c["keeper_gap_m"]:
            field = field[1:]                   # portero sin identificar: el último, muy separado del resto
        frames.append(field)
        keys.append(key)
    return Shape(frames, len(seconds), visible, needed, players - 1, keys)
