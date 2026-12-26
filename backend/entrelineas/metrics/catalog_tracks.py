"""Métricas que salen de posiciones: carga observada, espacio, estructura de equipo y distancia al rival."""

from __future__ import annotations

from collections.abc import Callable
from math import hypot
from statistics import median

import numpy as np
from scipy.spatial import ConvexHull

from ..db import Row
from . import derived, load, tracks
from .catalog_events import NO_DIMS
from .catalog_play import control_time
from .model import TIME_FILTERS, Metric, Result, add, gaps, metric, reviewed_self
from .scope import MatchScope, Scope, pt_union

# Ninguna medición se ha contrastado todavía con un recorrido real conocido en vídeo de grada. Mientras siga así,
# la carga se enseña siempre como estimación parcial. Cámbialo solo con ese contraste documentado en docs/.
LOAD_IS_VALIDATED = False
NOT_VALIDATED = "Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada."
SMOOTHING = ("smooth_window_s", "track_max_gap_s", "track_min_s", "max_speed_ms", "jump_tolerance_m")


# ── Carga observada ──────────────────────────────────────────────────────────────────────────


def _load(id: str, name: str, unit: str, definition: str, measure: Callable[[list[load.Stretch], Row], tuple[float | None, int, list[Row]]], *criteria: str, rate: bool = True) -> None:
    """`measure` devuelve (valor, tamaño de muestra, desglose) a partir de los tramos válidos. `rate`: es un total que crece con los minutos."""
    def compute(s: Scope) -> Result:
        missing = [r for p in s.parts if (r := tracks.requirement(p, metres=True))]
        parts = [p for p in s.parts if tracks.requirement(p, metres=True) is None]
        if missing and not parts:
            return Result(None, missing=" ".join(missing))
        by_match = {p.id: p.once("stretches", tracks.player_stretches) for p in parts}
        items = [x for found in by_match.values() for x in found]
        if parts and not items:
            return Result(None, missing=f"No hay ningún tramo continuo calibrado de al menos {s.criteria['track_min_s']:g} s con la identidad confirmada.")
        value, n, detail = measure(items, s.criteria) if items else (None, 0, [])
        times = {k: pt_union({x.key: [(x.t0, x.t0 + x.seconds)]} for x in found) for k, found in by_match.items()}
        if items:
            residual = float(np.sqrt(np.average([x.residual_m**2 for x in items], weights=[x.seconds for x in items])))
            detail = [*detail, {"key": "residual", "label": "Diferencia típica entre muestra y trayectoria suavizada (m)", "value": residual, "n": len(items)},
                      {"key": "stretches", "label": "Tramos continuos usados", "value": len(items), "n": len(items)}]
        doubts = [*(missing or []), *([] if LOAD_IS_VALIDATED else [NOT_VALIDATED])]
        return Result(value, n=n, observed=bool(items), breakdown=detail, doubt=" ".join(doubts) or None, coverage=s.coverage_of(times, tracked=True))

    text = (f"{definition} Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. "
            "Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. " + ("" if LOAD_IS_VALIDATED else NOT_VALIDATED)).strip()
    add(Metric(id, "load", name, unit, text, compute, inputs=("identidad confirmada", "calibración válida", "largo y ancho reales del campo"), source="Seguimiento proyectado al campo",
               filters=TIME_FILTERS, criteria=(*SMOOTHING, *criteria), subjects=("player",), rate=rate))


def _seconds(items: list[load.Stretch]) -> float:
    return sum(x.seconds for x in items)


def _distance(items: list[load.Stretch], c: Row) -> tuple[float, int, list[Row]]:
    return sum(load.distance(x, c) for x in items), len(items), []


def _average(items: list[load.Stretch], c: Row) -> tuple[float, int, list[Row]]:
    ms = sum(load.distance(x, c) for x in items) / _seconds(items)
    return ms * 3.6, len(items), [{"key": "per_min", "label": "Metros por minuto observado", "value": ms * 60, "n": len(items)}]


def _peak(items: list[load.Stretch], c: Row) -> tuple[float | None, int, list[Row]]:
    peaks = [v for x in items if (v := load.peak(x, c)) is not None]
    return max(peaks) * 3.6 if peaks else None, len(peaks), []


def _bands(items: list[load.Stretch], c: Row) -> tuple[float, int, list[Row]]:
    found = load.by_band(items, c)
    fast = sum(m for key, _, m, _ in found if key in ("fast", "sprint"))
    detail = [{"key": key, "label": f"{label} (m)", "value": metres, "n": round(seconds)} for key, label, metres, seconds in found]
    return fast, len(items), detail


def _efforts(field: str, threshold: str, duration: str, sign: int = 1) -> Callable:
    def measure(items: list[load.Stretch], c: Row) -> tuple[int, int, list[Row]]:
        n = sum(load.runs_above(sign * getattr(x, field), c[threshold], c[duration]) for x in items)
        return n, n, []
    return measure


_load("distance", "Distancia rastreada", "m", "Metros recorridos en los tramos en que se le puede seguir.", _distance, "still_speed_ms")
_load("average_speed", "Velocidad media del tramo válido", "km/h", "Distancia rastreada entre la duración de esos mismos tramos.", _average, "still_speed_ms", rate=False)
_load("peak_speed", "Pico de velocidad", "km/h", "Mayor velocidad media mantenida durante la ventana fijada, para que una muestra suelta no cree un récord.", _peak, "peak_window_s", rate=False)
_load("speed_bands", "Distancia a alta velocidad", "m", "Metros por encima del inicio de carrera rápida. El desglose reparte toda la distancia por bandas; su tamaño de muestra son segundos.", _bands,
      "band_jog_ms", "band_run_ms", "band_fast_ms", "band_sprint_ms", "still_speed_ms")
_load("fast_runs", "Carreras rápidas", "carreras", "Veces que mantiene al menos la velocidad de carrera rápida el tiempo mínimo. Incluye los sprints.", _efforts("speed", "band_fast_ms", "run_min_duration_s"), "band_fast_ms", "run_min_duration_s")
_load("sprints", "Sprints", "sprints", "Veces que mantiene al menos la velocidad de sprint el tiempo mínimo. El umbral es un criterio de la aplicación.", _efforts("speed", "band_sprint_ms", "run_min_duration_s"), "band_sprint_ms", "run_min_duration_s")
_load("accelerations", "Aceleraciones", "acciones", "Veces que acelera por encima del umbral el tiempo mínimo.", _efforts("accel", "accel_min_ms2", "accel_min_duration_s"), "accel_min_ms2", "accel_min_duration_s")
_load("decelerations", "Desaceleraciones", "acciones", "Veces que frena por encima del umbral el tiempo mínimo.", _efforts("accel", "accel_min_ms2", "accel_min_duration_s", -1), "accel_min_ms2", "accel_min_duration_s")


# ── Espacio ──────────────────────────────────────────────────────────────────────────────────

SPACE = {"inputs": ("identidad confirmada", "calibración válida", "sentido de ataque"), "source": "Seguimiento proyectado al campo", "filters": TIME_FILTERS, "subjects": ("player",)}


def points_of(s: Scope) -> tuple[list[tuple[MatchScope, tracks.Points]], str | None]:
    """Posiciones de cada partido y el motivo si no hay ninguna."""
    out, missing = [], []
    for part in s.parts:
        reason = tracks.requirement(part, metres=False)
        if reason:
            missing.append(reason)
            continue
        pts = part.once("points", tracks.player_points)
        if pts.seconds > 0:
            out.append((part, pts))
        else:
            missing.append(f"{part.match['title']}: no hay posiciones calibradas con el sentido de ataque marcado.")
    return out, " ".join(missing) or None


def _weighted_median(values: np.ndarray, weights: np.ndarray) -> float:
    order = np.argsort(values)
    total = np.cumsum(weights[order])
    return float(values[order][np.searchsorted(total, total[-1] / 2)])


def _space_result(s: Scope, value: float | None, breakdown: list[Row], used: list, missing: str | None) -> Result:
    times = {}
    for part, pts in used:
        spans: dict[str, list] = {}
        for pid, t, w in zip(pts.period, pts.period_s, pts.weight_s, strict=True):
            spans.setdefault(pid, []).append((t, t + w))
        times[part.id] = pt_union([spans])
    if not used:
        return Result(None, missing=missing) if missing else Result(None)
    return Result(value, n=0, observed=True, breakdown=breakdown, coverage=s.coverage_of(times, tracked=True), doubt=missing)


@metric("typical_position", "space", "Posición observada típica", "% del campo",
        "Altura mediana en el campo durante los minutos calibrados: 0 es su portería y 100 la rival. El desglose da también la mediana a lo ancho (0 banda izquierda, 100 derecha).", **SPACE)
def _typical_position(s: Scope) -> Result:
    used, missing = points_of(s)
    if not used:
        return _space_result(s, None, [], used, missing)
    fx, fy, w = (np.concatenate([getattr(p, k) for _, p in used]) for k in ("fx", "fy", "weight_s"))
    x, y = 100 * _weighted_median(fx, w), 100 * _weighted_median(fy, w)
    return _space_result(s, x, [{"key": "x", "label": "Altura (% del largo)", "value": x, "n": 0}, {"key": "y", "label": "Anchura (% del ancho, desde la izquierda)", "value": y, "n": 0}], used, missing)


def _occupancy(kind: str) -> Callable[[Scope], Result]:
    def compute(s: Scope) -> Result:
        used, missing = points_of(s)
        labels = derived.THIRDS if kind == "third" else derived.LANES
        minutes = dict.fromkeys(labels, 0.0)
        for _, pts in used:
            for fx, fy, w in zip(pts.fx, pts.fy, pts.weight_s, strict=True):
                minutes[derived.third(fx, 1.0, s.criteria) if kind == "third" else derived.lane(fy, 1.0, s.criteria)] += w / 60
        total = sum(minutes.values())
        share = 100 * (minutes["final_third"] if kind == "third" else minutes["center"]) / total if total else None
        result = _space_result(s, share, [{"key": k, "label": f"{v} (min)", "value": minutes[k], "n": 0} for k, v in labels.items()] if total else [], used, missing)
        if total:
            result.numerator, result.denominator = share * total / 100, total
        return result
    return compute


for _id, _name, _kind, _text, _criteria in (
    ("occupancy_thirds", "Ocupación por tercios", "third", "Parte del tiempo calibrado que pasa en el último tercio. El desglose reparte los minutos por tercio.", ("third_own_end", "third_final_start")),
    ("occupancy_lanes", "Ocupación por carriles", "lane", "Parte del tiempo calibrado que pasa en el carril central. El desglose reparte los minutos por carril.", ("lane_outer", "lane_half")),
):
    add(Metric(_id, "space", _name, "%", _text, _occupancy(_kind), numerator="Minutos en esa zona", denominator="Minutos calibrados con sentido de ataque", criteria=_criteria, **SPACE))


@metric("position_by_possession", "space", "Altura con y sin posesión", "puntos del % del campo",
        "Diferencia entre su altura mediana cuando su equipo tiene control confirmado y cuando lo tiene el rival. Positiva: se adelanta con balón.",
        **{**SPACE, "inputs": (*SPACE["inputs"], "tramos de control del balón")})
def _position_by_possession(s: Scope) -> Result:
    used, missing = points_of(s)
    if not used:
        return _space_result(s, None, [], used, missing)
    values: dict[str, list] = {"own": [], "rival": []}
    for part, pts in used:
        time = control_time(part)
        for key in values:
            mask = np.zeros(len(pts.period_s), bool)
            for pid, spans in time[key].items():
                starts, ends = np.array(spans).reshape(-1, 2).T
                i = np.searchsorted(starts, pts.period_s, side="right") - 1
                mask |= (pts.period == pid) & (i >= 0) & (pts.period_s < ends[np.maximum(i, 0)] if len(ends) else False)
            values[key].append((pts.fx[mask], pts.weight_s[mask]))
    height, detail = {}, []
    for key, label in (("own", "Con balón"), ("rival", "Sin balón")):
        fx, w = (np.concatenate([v[i] for v in values[key]]) for i in (0, 1))
        if w.sum() > 0:
            height[key] = 100 * _weighted_median(fx, w)
            detail.append({"key": key, "label": f"{label}: altura (% del largo)", "value": height[key], "n": round(float(w.sum()))})
    if len(height) < 2:
        return Result(None, missing="No hay tramos de control de los dos equipos mientras el jugador está calibrado. Etiqueta quién tiene el balón.")
    return _space_result(s, height["own"] - height["rival"], detail, used, missing)


def _rival_distance(part: MatchScope, e: Row) -> float | None:
    """Metros hasta el rival visible más próximo a quien recibe. None sin calibración o sin rivales a la vista."""
    from ..vision import paths

    rival = next((t for t in part.sides if t != e["team_id"]), None) if e["team_id"] in part.sides else None
    if rival is None or e["asset_id"] not in part.calibrated_assets:
        return None
    near = paths.positions(part.conn, part.id, e["asset_id"], max(0.0, e["t"] - 0.3), e["t"] + 0.3, ground=part.ground)
    own = [p for p in near if e["player_id"] and p["player_id"] == e["player_id"]]
    me = (e["field_x"], e["field_y"]) if e["field_x"] is not None else min(((abs(p["t"] - e["t"]), (p["x"], p["y"])) for p in own), default=(0, None))[1]
    return min((hypot(p["x"] - me[0], p["y"] - me[1]) for p in near if p["team_id"] == rival), default=None) if me else None


@metric("nearest_opponent", "advanced", "Rival visible más cercano al recibir", "m",
        "Mediana de la distancia al rival visible más próximo en cada recepción con calibración válida. Un rival fuera de plano o tapado no se ve, así que la distancia real puede ser menor.",
        inputs=("recepciones", "seguimiento de los dos equipos", "calibración válida", "medidas reales del campo"), source="Eventos y seguimiento proyectado al campo", needs=reviewed_self("participation"))
def _nearest_opponent(s: Scope) -> Result:
    pool = [e for e in s.mine if e["type"] == "reception"]
    if pool and not all(p.dims_known for p in s.parts):
        return Result(None, missing=NO_DIMS)
    found = [(e, d) for e in pool if (d := s.part_of(e).once(f"rival:{e['id']}", lambda part, e=e: _rival_distance(part, e))) is not None]
    return Result(median(d for _, d in found) if found else None, [e for e, _ in found], **gaps("Recepciones sin calibración válida o sin rivales visibles", len(found), len(pool)),
                  breakdown=[{"key": e["id"], "label": e["clock"]["label"], "value": d, "n": 1, "event_ids": [e["id"]]} for e, d in found])


# ── Estructura de equipo ─────────────────────────────────────────────────────────────────────


def _shape(id: str, name: str, unit: str, definition: str, measure: Callable[[np.ndarray, Row, int], float | None], *criteria: str) -> None:
    def compute(s: Scope) -> Result:
        values, missing, times, seen = [], [], {}, []
        for part in s.parts:
            title = part.match["title"]
            if not part.dims_known:
                missing.append(f"{title}: falta declarar el largo y el ancho reales del campo.")
                continue
            if not part.calibrated_assets:
                missing.append(f"{title}: no hay ninguna calibración válida del campo.")
                continue
            shape: tracks.Shape = part.once("shape", tracks.team_shape)
            if len(shape.frames) < s.criteria["shape_min_s"]:
                typical = f" Lo habitual son {median(shape.visible):.0f}." if shape.visible else ""
                missing.append(f"{title}: solo hay {len(shape.frames)} s con al menos {shape.needed} jugadores del equipo a la vista y hacen falta {s.criteria['shape_min_s']:g}.{typical}")
                continue
            values += [v for f in shape.frames if (v := measure(f, s.criteria, shape.outfield)) is not None]
            seen += [len(f) for f in shape.frames]
            times[part.id] = pt_union({pid: [(sec, sec + 1.0)]} for pid, sec in shape.period)
        if not values:
            return Result(None, missing=" ".join(missing)) if missing else Result(None)
        low, high = np.percentile(values, [25, 75])
        return Result(median(values), n=len(values), observed=True, coverage=s.coverage_of(times, on_pitch=False), doubt=" ".join(missing) or None,
                      breakdown=[{"key": "p25", "label": "Percentil 25", "value": float(low), "n": len(values)}, {"key": "p75", "label": "Percentil 75", "value": float(high), "n": len(values)},
                                 {"key": "visible", "label": "Jugadores de campo vistos (mediana)", "value": median(seen), "n": len(values)}])

    text = f"{definition} Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles."
    add(Metric(id, "team", name, unit, text, compute, inputs=("seguimiento con equipo asignado", "calibración válida", "sentido de ataque", "medidas reales del campo"), source="Seguimiento proyectado al campo",
               filters=TIME_FILTERS, criteria=("shape_min_visible", "shape_min_s", "keeper_gap_m", *criteria), subjects=("team",), formats=("F11", "F7", "sala")))


def _line(frame: np.ndarray, share: float, outfield: int, *, front: bool = False) -> float | None:
    n = max(1, round(share * outfield))
    if len(frame) < n:
        return None
    x = np.sort(frame[:, 0])
    return float((x[-n:] if front else x[:n]).mean())


def _between(frame: np.ndarray, c: Row, outfield: int) -> float | None:
    back, front = _line(frame, c["line_players"], outfield), _line(frame, c["front_players"], outfield, front=True)
    return None if back is None or front is None else front - back


_shape("team_width", "Amplitud", "m", "Distancia entre los dos jugadores de campo más abiertos.", lambda f, c, n: float(np.ptp(f[:, 1])))
_shape("team_depth", "Profundidad", "m", "Distancia entre el jugador de campo más retrasado y el más adelantado.", lambda f, c, n: float(np.ptp(f[:, 0])))
_shape("team_compactness", "Compactación", "m²", "Superficie del polígono que encierra a los jugadores de campo. Menos es más junto.",
       lambda f, c, n: float(ConvexHull(f, qhull_options="QJ").volume) if len(f) >= 3 else None)
_shape("line_height", "Altura de la línea defensiva", "m", "Distancia desde la portería propia a la media de los jugadores de campo más retrasados.", lambda f, c, n: _line(f, c["line_players"], n), "line_players")
_shape("line_distance", "Distancia entre líneas", "m", "Metros entre la media de los más retrasados y la media de los más adelantados.", _between, "line_players", "front_players")
_shape("team_centroid", "Centro de posición", "m", "Distancia desde la portería propia al centro del equipo.", lambda f, c, n: float(f[:, 0].mean()))
