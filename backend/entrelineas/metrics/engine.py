"""Cálculo de métricas, exposición, mapas, comparaciones, ficha de jugador y CSV.

Aquí se decide el estado de cada valor. Las fórmulas están en catalog_*.py y los minutos en scope.py.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import sqlite3
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import replace
from threading import Lock
from typing import Any

from .. import db, geometry
from ..clocks import COUNTED
from ..errors import AppError
from . import criteria, derived
from .catalog_events import is_pass, ok, receivers
from .catalog_tracks import points_of
from .model import AREAS, FILTER_LABELS, Metric, Result
from .registry import REGISTRY
from .scope import (
    PHASES,
    PRESSURES,
    SCORE_STATES,
    Coverage,
    MatchScope,
    Needs,
    PeriodTime,
    Scope,
    load,
    pt_and,
    pt_total,
)

QUERY_FILTERS = {"period_ids": "period", "phase": "phase", "score_state": "score_state", "venue": "venue", "rival_id": "rival", "role": "role", "zone": "zone", "pressure": "pressure"}
SUBJECTS = {"player": "un jugador", "team": "un equipo", "all": "todo el partido"}
MINUTES_APART = 0.05          # diferencia relativa de minutos a partir de la cual dos totales no se pueden poner juntos
EVOLUTION = ["pass_pct", "passes", "passes_progressive", "receptions", "losses", "recoveries", "duel_pct", "interventions"]


def _round(x: float | None) -> float | None:
    if x is None or isinstance(x, int):
        return x
    return round(float(x), 4)


def _minutes(x: float) -> str:
    return f"{x:.1f}".rstrip("0").rstrip(".").replace(".", ",")


# ── De un resultado a MetricValue ────────────────────────────────────────────────────────────


def _not_applicable(m: Metric, s: Scope) -> str | None:
    if s.kind not in m.subjects:
        return f"Esta métrica es de {' o de '.join(SUBJECTS[x] for x in m.subjects)}. Cambia la selección."
    unused = [FILTER_LABELS[f] for key, f in QUERY_FILTERS.items() if s.query.get(key) and f not in m.filters]
    if unused:
        return f"No se puede separar por {' ni por '.join(unused)}. Quita ese filtro para ver el valor."
    problems = [p.filter_problem for p in s.parts]
    if problems and all(problems):
        return " ".join(problems)
    if any(p.time_filtered for p in s.parts) and not s.coverage_of({}).scope_s:
        return "No hay ningún minuto que cumpla ese filtro en lo elegido."
    wrong = sorted({geometry.FORMATS[p.match["format"]]["label"] for p in s.parts if p.match["format"] not in m.formats})
    return f"No está definida para {', '.join(wrong)}." if wrong else None


def _to_review(m: Metric) -> str:
    """Qué hay que revisar para que la métrica deje de estar pendiente."""
    from ..domain import taxonomy

    names = {f["id"]: f["label"].lower() for f in taxonomy.base()["families"]}
    whose = {"self": "", "team": " de todo el equipo", "rival": " del rival"}
    items = [f"{', '.join(names.get(f, 'todo') for f in families)}{whose[who]}" for who, families in m.needs]
    return f"Etiqueta y marca como revisado: {'; '.join(items)}." if items else ""


def unmeasured(parts: list[MatchScope], needs: Needs, cov: Coverage) -> str | None:
    """Por qué hay revisión y, aun así, ningún minuto observado. None si es que falta revisar: pedirlo cuando ya está hecho no lleva a nada."""
    if cov.observed_s > 0:
        return None
    if cov.loose_s > 0:
        return (f"Hay {_minutes(cov.loose_s / 60)} min revisados, pero solo consta que jugó {_minutes(cov.scope_s / 60)} min, no en cuáles estuvo en el campo. "
                "Marca sus tramos para saber qué se ha observado.")
    if any(p.reviewed_untimed(needs) for p in parts):
        return "Hay tramos revisados, pero el vídeo es un montaje sin minuto de partido: no se puede medir. Escribe con qué minuto empieza cada tramo."
    return None


def _status(m: Metric, s: Scope, r: Result, cov: Coverage) -> tuple[str, float | None, str | None]:
    """(estado, valor, motivo). Es la única regla de estados de la aplicación."""
    seen = cov.observed_s > 0
    lost = unmeasured(s.parts, m.needs, cov)
    pending = lost or f"Sin etiquetar ni revisar: no es un cero. {r.doubt or _to_review(m)}".strip()
    enough = cov.ratio is not None and cov.ratio >= s.criteria["coverage_complete"]
    if r.missing:
        return "unavailable", None, r.missing
    if r.value is None:
        if not (r.size or r.unknown or seen or r.observed):
            return "pending", None, pending
        if not m.denominator:
            return "unavailable", None, "No hay ninguna acción con la que calcularla."
        aside = f" Hay {r.unknown:g} sin resultado conocido." if r.unknown else ""
        return "unavailable", None, f"El denominador es cero ({m.denominator[0].lower()}{m.denominator[1:]}).{aside}"
    empty = r.value == 0 and not r.size and not r.observed
    if empty and not seen and not r.exact:
        if r.unknown:
            pending = " ".join(x for x in (f"Hay {r.unknown:g} sin resultado conocido{'' if lost else ' y nada revisado'}: no se sabe si es cero.", lost, r.doubt) if x)
        return "pending", None, pending
    notes = [r.doubt] if r.doubt else []
    if empty and r.unknown:
        notes.append(f"Hay {r.unknown:g} sin resultado conocido: puede que no sea cero.")
    if not r.exact and not (enough and cov.bounded):
        if not seen:
            notes.insert(0, f"Solo cuenta lo etiquetado. {lost}" if lost else "Solo cuenta lo etiquetado: ningún tramo está marcado como revisado.")
        elif enough:
            notes.insert(0, "Está todo lo que hay en el vídeo, pero sin partes marcadas no se sabe qué fracción del partido es.")
        else:
            notes.insert(0, f"{'Cero en lo observado' if empty else 'Observado'}: {_minutes(cov.observed_s / 60)} de {_minutes(cov.scope_s / 60)} min.")
    return "partial" if notes else "zero" if empty else "ok", r.value, " ".join(notes) or None


def _compatible(m: Metric, s: Scope) -> list[tuple[MatchScope, PeriodTime, Coverage]]:
    """Partidos de los que sale la tasa: con algo revisado y minutos en el campo que se saben casar con ello. Uno que no los tiene no
    anula los demás. Si de ninguno constan los minutos jugados, valen todos y la tasa lo dice."""
    items = [(p, time, p.coverage(time)) for p in s.parts for time in (p.reviewed(m.needs),)]
    items = [x for x in items if x[2].per_minute and x[2].observed_s > 0]
    return [x for x in items if x[2].played_known] or items


def _rate(m: Metric, s: Scope, r: Result, cov: Coverage, status: str) -> dict[str, Any] | None:
    """Tasa sobre los minutos revisados. Numerador y denominador salen siempre del mismo tiempo y de los mismos partidos. Si ninguna de sus
    acciones cae ahí no hay tasa: un cero al lado de acciones confirmadas sería falso.

    Lo que se mide sobre su propio tiempo (carga observada) va por minuto: no se extrapola al partido."""
    if not m.rate or status in ("pending", "unavailable") or cov.observed_s <= 0:
        return None
    if r.coverage:
        observed = (cov.observed_s + cov.over_s) / 60
        label = f"por minuto del tramo observado ({_minutes(observed)}{f' de {_minutes(cov.scope_s / 60)}' if cov.played_known else ''} min)"
        return {"value": _round(r.value / observed), "per_min": 1, "label": label + (", muestra pequeña" if observed < s.criteria["small_sample_min"] else "")}
    standards = {geometry.FORMATS[p.match["format"]]["per"] for p in s.parts}
    per = standards.pop() if len(standards) == 1 else 10
    used = _compatible(m, s)
    if not used:
        return {"value": None, "per_min": per, "label": "Sin tasa: no consta en qué minutos estuvo en el campo. Marca sus tramos."}
    observed = sum(c.observed_s + c.over_s for _, _, c in used) / 60
    whole = {p.id for p, _, c in used if not c.over_s and c.ratio is not None and c.ratio >= 1 - 1e-9}
    times = {p.id: (p, time) for p, time, _ in used}

    def inside(e: db.Row) -> bool:
        p, time = times.get(e["match_id"], (None, {}))
        # La que no tiene minuto solo se sabe dentro si se revisó todo.
        return p is not None and (p.in_time(e, time) or (p.id in whole and e["clock"]["period_s"] is None))

    n = sum(1 for e in r.events if inside(e))
    if r.size and not n:
        which = "su única acción no cae" if r.size == 1 else f"ninguna de sus {r.size} acciones cae"
        return {"value": None, "per_min": per, "label": f"Sin tasa: {which} en los {_minutes(observed)} min revisados"}
    matches = len(s.parts) + len(s.without_video)
    subset = f"; {len(used)} de {matches} partidos" if len(used) < matches else ""
    some = f"{n} de sus {r.size} acciones" if n < r.size else ""
    if not all(c.played_known for _, _, c in used):
        label = f"por {per} min revisados ({_minutes(observed)} min; no constan los minutos jugados{subset}{some and f'; {some}'})"
    elif cov.bounded and not subset and cov.ratio is not None and cov.ratio >= s.criteria["coverage_complete"]:
        label = f"por {per} min{some and f' ({some})'}"
    else:
        label = f"por {per} min del tramo observado ({_minutes(observed)} de {_minutes(cov.scope_s / 60)} min{subset}{some and f'; {some}'})"
    if observed < s.criteria["small_sample_min"]:
        label += ", muestra pequeña"
    return {"value": _round(n / observed * per), "per_min": per, "label": label}


def _undecided(m: Metric, s: Scope) -> str | None:
    """Acciones de esta métrica que no se sabe si cumplen el filtro de zona, presión o rol."""
    families = {f for _, fs in m.needs for f in fs}
    n = sum(1 for e in s.pooled("undecided") if (m.pool(e, s.criteria) if m.pool else e["family"] in families))
    return f"Acciones que no se sabe si cumplen el filtro: {n}." if n else None


def goals_missing(m: Metric, s: Scope) -> str | None:
    """Aviso si el resultado guardado dice que a esta métrica le faltan goles (o le sobran)."""
    if not m.goals:
        return None
    found = []
    for p in s.parts:
        gap, text = p.goal_gap or ((0, 0), "")
        ours = 1 if p.team_id and p.team_id == p.match["away_team_id"] else 0
        if any(gap) if not p.team_id else gap[ours if m.goals == "own" else 1 - ours]:
            found.append(text)
    return " ".join(found) or None


def _small_sample(m: Metric, s: Scope, r: Result) -> str | None:
    """Con pocas acciones en el denominador, un porcentaje completo sigue sin decir gran cosa."""
    if not m.denominator or not r.denominator:
        return None
    minutes = m.denominator.startswith("Minutos")
    if r.denominator >= s.criteria["small_sample_min" if minutes else "small_sample_n"]:
        return None
    size = f"{_minutes(r.denominator)} min" if minutes else f"{r.denominator:g} {'caso' if r.denominator == 1 else 'casos'}"
    return f"Muestra pequeña ({size}): {'un minuto' if minutes else 'una sola acción'} más o menos cambia mucho el resultado."


def _value(m: Metric, s: Scope) -> db.Row:
    usable = bool(s.parts or (m.declared and s.without_video))
    r = Result(None, missing=reason) if (reason := _not_applicable(m, s)) else m.compute(s) if usable else Result(None)
    cov = r.coverage or s.coverage(m.needs)
    gap = goals_missing(m, s) if r.size or cov.observed_s > 0 else None
    r.doubt = " ".join(x for x in (r.doubt, _undecided(m, s), gap) if x) or None
    status, value, why = _status(m, s, r, cov)
    small = _small_sample(m, s, r) if value is not None else None
    why = " ".join(x for x in (why, small) if x) or None
    if not usable:
        why = "No hay vídeo: no se ha podido observar nada." if s.without_video else "Ningún partido cumple los filtros elegidos."
    counted = status != "pending" and not r.missing     # con denominador cero sí se enseñan los dos términos
    sources = dict.fromkeys(("manual", "auto", "import"), 0)
    for e in (r.events if r.tagged is None else r.tagged) if not r.missing else []:
        sources[e["source"]] += 1
    proposed = None
    if s.query.get("include_proposed") and m.select and not reason:
        proposed = sum(1 for e in s.pooled("mine_proposed") if m.select(e, s.criteria))
    return {
        "id": m.id, "name": m.name, "area": m.area, "unit": m.unit,
        "value": _round(value), "status": status, "reason": why,
        "numerator": _round(r.numerator) if counted else None, "denominator": _round(r.denominator) if counted else None,
        "unknown": _round(r.unknown), "n": r.size,
        # Si no se puede calcular y nada de lo revisado la alimenta (un modelo que no existe, una calibración que falta), nadie ha observado nada.
        "coverage": {k: None if k in ("observed_min", "ratio") and r.missing and not r.coverage and not m.needs else _round(v) if isinstance(v, float) else v
                     for k, v in cov.as_dict().items()},
        "rate": _rate(m, s, r, cov, status), "small_sample": bool(small),
        "sources": sources, "proposed": proposed, "event_ids": [e["id"] for e in r.events], "sequences": r.bare,
        "breakdown": [{**b, "value": _round(b["value"])} for b in r.breakdown],
        "version": m.version, "criteria_version": s.criteria["version"],
    }


def _chosen(query: db.Row, kind: str) -> list[Metric]:
    ids, areas = query.get("metric_ids"), query.get("areas")
    if ids:
        unknown = [i for i in ids if i not in REGISTRY]
        if unknown:
            raise AppError("metrica_desconocida", f"No existe la métrica «{unknown[0]}».", {"ids": unknown}, status=422)
        return [REGISTRY[i] for i in dict.fromkeys(ids)]
    if areas and (bad := [a for a in areas if a not in AREAS]):
        raise AppError("area_desconocida", f"No existe el área «{bad[0]}».", {"areas": bad}, status=422)
    return [m for m in REGISTRY.values() if kind in m.subjects and (not areas or m.area in areas)]


def _values(s: Scope) -> list[db.Row]:
    return [_value(m, s) for m in _chosen(s.query, s.kind)]


def value(metric_id: str, s: Scope) -> db.Row:
    """MetricValue de una sola métrica sobre un ámbito ya leído."""
    return _value(REGISTRY[metric_id], s)


def blank(conn: sqlite3.Connection, project_id: str, query: db.Row) -> Scope:
    """Ámbito sin partidos: las cifras salen sin dato y con su motivo, no a cero."""
    return Scope(conn, query, criteria.for_project(conn, project_id), "player" if query.get("player_id") else "team", [])


def compute(conn: sqlite3.Connection, query: db.Row) -> db.Row:
    """MetricsResult."""
    return result(load(conn, query))


KEPT = 24
_ANSWERS: OrderedDict[tuple[str, str], tuple[str, db.Row]] = OrderedDict()
_ANSWERS_LOCK = Lock()


def _stamp(conn: sqlite3.Connection, match_ids: list[str]) -> str:
    """Lo que puede cambiar un resultado: cada partido con su revisión y quién juega, y lo que no la sube (criterios, plantillas, equipos, jugadores y vídeos)."""
    marks = ",".join("?" * len(match_ids))
    found = [db.rows(conn, f"SELECT * FROM matches WHERE id IN ({marks}) ORDER BY id", match_ids),
             *(db.rows(conn, f"SELECT * FROM {table} WHERE match_id IN ({marks}) ORDER BY id", match_ids) for table in ("participations", "video_assets"))]
    for table, column in (("projects", "id"), ("taxonomies", "project_id"), ("teams", "project_id"), ("players", "project_id")):
        found.append(db.rows(conn, f"SELECT * FROM {table} WHERE {column} IN (SELECT project_id FROM matches WHERE id IN ({marks})) ORDER BY id", match_ids))
    return hashlib.sha256(repr(found).encode()).hexdigest()


def remembered(conn: sqlite3.Connection, name: str, query: db.Row, make: Callable[[], db.Row]) -> db.Row:
    """Guarda las últimas respuestas: un partido entero tarda segundos y la pantalla vuelve una y otra vez a los mismos filtros.
    La respuesta es compartida: quien la recibe no la modifica."""
    key = (conn.execute("PRAGMA database_list").fetchone()["file"], json.dumps([name, query], sort_keys=True))
    stamp = _stamp(conn, query["match_ids"])        # antes de calcular: si algo cambia mientras tanto, lo guardado ya nace caducado
    with _ANSWERS_LOCK:
        if (kept := _ANSWERS.get(key)) and kept[0] == stamp:
            _ANSWERS.move_to_end(key)
            return kept[1]
    answer = make()
    with _ANSWERS_LOCK:
        _ANSWERS[key] = (stamp, answer)
        _ANSWERS.move_to_end(key)
        while len(_ANSWERS) > KEPT:
            _ANSWERS.popitem(last=False)
    return answer


def result(s: Scope) -> db.Row:
    """MetricsResult de un ámbito ya leído."""
    return {"query": s.query, "exposure": exposure_of(s), "metrics": _values(s),
            "source_revisions": {p.id: p.match["revision"] for p in s.parts}, "criteria_version": s.criteria["version"], "warnings": s.warnings}


# ── Exposición ───────────────────────────────────────────────────────────────────────────────


def _exposure_part(p: MatchScope) -> db.Row:
    played, source = p.played
    seen = p.seen
    reviewed = p.reviewed_any()

    def minutes(time: Any, pid: str) -> float:
        return pt_total({pid: time.get(pid, [])}) / 60

    by_period = []
    for period in p.periods:
        pid = period["id"]
        if p.stints is not None:
            in_period: float | None = minutes(p.stints, pid)
        elif p.played_all or (len(p.periods) == 1 and played is not None):
            in_period = minutes(pt_and(p.full, p.window), pid) if p.played_all else played / 60
        else:
            in_period = None
        by_period.append({"period_id": pid, "name": period["name"], "played_min": _round(in_period), "recorded_min": _round(minutes(p.recorded, pid)),
                          "reviewed_min": _round(minutes(reviewed, pid)), "visible_min": _round(minutes(seen["visible"], pid)) if seen else None})
    return {"played_min": None if played is None else played / 60, "played_source": source, "recorded_min": pt_total(p.recorded) / 60,
            **{f"{k}_min": pt_total(seen[k]) / 60 if seen else None for k in ("visible", "reliable", "calibrated")},
            "reviewed_min": pt_total(reviewed) / 60, "by_period": by_period}


def exposure_of(s: Scope) -> db.Row:
    """Exposure de todos los partidos de la consulta. Un sumando desconocido deja desconocida la suma.

    De los partidos sin vídeo solo entran los minutos jugados que consten."""
    items = [p.once("exposure", _exposure_part) for p in s.parts]
    unseen = [x for p in s.without_video if (x := p.once("exposure", _exposure_part))["played_min"] is not None]

    def total(key: str) -> float | None:
        values = [x[key] for x in (items + unseen if key == "played_min" else items)]
        return None if not values or None in values else _round(sum(values))

    sources = {x["played_source"] for x in items + unseen}
    played = total("played_min")
    several = len(s.parts) > 1
    return {
        "played_min": played, "played_source": "none" if played is None else "declared" if sources == {"declared"} else "stints",
        "recorded_min": total("recorded_min") or 0.0, "visible_min": total("visible_min"), "reliable_min": total("reliable_min"),
        "calibrated_min": total("calibrated_min"), "reviewed_min": total("reviewed_min") or 0.0,
        "by_period": [{**b, "name": f"{p.match['title']} · {b['name']}" if several else b["name"]} for p, x in zip(s.parts, items, strict=True) for b in x["by_period"]],
    }


def exposure(conn: sqlite3.Connection, match_id: str, player_id: str | None = None, period_ids: list[str] | None = None, team_id: str | None = None) -> db.Row:
    return exposure_of(load(conn, {"match_ids": [match_id], "player_id": player_id, "team_id": team_id, "period_ids": period_ids}))


# ── Mapas ────────────────────────────────────────────────────────────────────────────────────

CELL_M = 5.0


def _reference_field(s: Scope) -> tuple[float, float, str]:
    """Campo en el que se dibuja. Con varios partidos, el del primero: el resto se escala en proporción."""
    for p in s.parts:
        if p.dims:
            return (*p.dims, p.match["format"])
    f = geometry.FORMATS["F11"]
    return f["length_m"], f["width_m"], s.parts[0].match["format"] if s.parts else "F11"


def _map_events(s: Scope, query: db.Row, *, proposed: bool = False) -> list[db.Row]:
    """Acciones del mapa. Si se piden pases, son los mismos que cuenta la métrica: un saque de banda no lo es."""
    wanted, pool = query.get("event_types"), s.pooled("mine_proposed" if proposed else "mine")
    if not wanted:
        return [e for e in pool if e["family"] != "context"]
    return [e for e in pool if e["type"] in wanted and (e["type"] != "pass" or is_pass(e, s.criteria))]


def heatmap(conn: sqlite3.Connection, query: db.Row) -> db.Row:
    """HeatmapResult: minutos calibrados u ocurrencias por celda, con el ataque hacia la derecha."""
    s = load(conn, query)
    basis = query.get("basis") or "positions"
    length, width, _ = _reference_field(s)
    cols, rows = max(1, round(length / CELL_M)), max(1, round(width / CELL_M))
    grid = [[0.0] * cols for _ in range(rows)]
    out = {"status": "pending", "reason": None, "basis": basis, "cols": cols, "rows": rows, "field_length_m": length, "field_width_m": width, "values": grid,
           "unit": "min" if basis == "positions" else "acciones", "minutes": None, "n": 0, "source_note": ""}

    def put(fx: float, fy: float, amount: float) -> None:
        grid[min(rows - 1, max(0, int(fy * rows)))][min(cols - 1, max(0, int(fx * cols)))] += amount

    if not s.parts:
        return {**out, "reason": "Ningún partido cumple los filtros elegidos."}
    if basis == "positions":
        if s.kind != "player":
            return {**out, "status": "unavailable", "reason": "El mapa de posiciones es de un jugador. Elige uno o cambia a mapa de eventos."}
        if query.get("zone") or query.get("pressure"):
            return {**out, "status": "unavailable", "reason": "Las posiciones no se pueden filtrar por zona ni por presión. Quita ese filtro."}
        used, missing = points_of(s)
        if not used:
            return {**out, "status": "unavailable", "reason": missing}
        for _, pts in used:
            for fx, fy, w in zip(pts.fx, pts.fy, pts.weight_s, strict=True):
                put(float(fx), float(fy), float(w) / 60)
        seconds = sum(p.seconds for _, p in used)
        cov = s.coverage_of({}).with_observed(seconds)
        partial = missing or not cov.bounded or cov.ratio is None or cov.ratio < s.criteria["coverage_complete"]
        reason = " ".join(x for x in (f"Posiciones de {_minutes(seconds / 60)} de {_minutes(cov.scope_s / 60)} min.", missing) if x) if partial else None
        return {**out, "status": "partial" if partial else "ok", "reason": reason, "minutes": _round(seconds / 60), "n": sum(len(p.fx) for _, p in used),
                "values": [[round(v, 5) for v in row] for row in grid],
                "source_note": "Tiempo en cada zona durante los minutos calibrados. Divide entre los minutos para comparar mapas. Seguimiento automático con identidad confirmada."}
    pool = _map_events(s, query)
    placed = [e for e in pool if e["attack_x"] is not None]
    for e in placed:
        dims = s.part_of(e).dims
        put(e["attack_x"] / dims[0], e["attack_y"] / dims[1], 1)
    out["n"] = len(placed)
    out["source_note"] = "Dónde se etiquetó cada acción, con el ataque hacia la derecha. No dice dónde estuvo sin balón."
    out["minutes"] = _round(sum(pt_total(p.reviewed_any()) for p in s.parts) / 60) or None
    if not pool:
        return {**out, "reason": "No hay acciones etiquetadas con estos filtros."}
    if not placed:
        return {**out, "status": "unavailable", "reason": f"Ninguna de las {len(pool)} acciones tiene ubicación y sentido de ataque. Marca dónde ocurren y hacia dónde ataca el equipo en cada parte."}
    families = tuple(sorted({e["family"] for e in pool}))
    cov = s.coverage((("self", families),))
    lost = len(pool) - len(placed)
    complete = cov.ratio is not None and cov.ratio >= s.criteria["coverage_complete"] and not lost
    notes = [f"{lost} de {len(pool)} acciones sin ubicación o sin sentido de ataque."] if lost else []
    if cov.ratio is None or cov.ratio < s.criteria["coverage_complete"]:
        notes.append(f"Revisados {_minutes(cov.observed_s / 60)} de {_minutes(cov.scope_s / 60)} min.")
    return {**out, "status": "ok" if complete else "partial", "reason": " ".join(notes) or None}


def connections_of(events: list[db.Row]) -> list[db.Row]:
    """Pases completados agrupados por autor y receptor, con el sentido del pase."""
    out: dict[tuple[str, str], db.Row] = {}
    for e in events:
        for p in receivers(e)[:1]:
            if e["player_id"] and p["player_id"] != e["player_id"]:
                row = out.setdefault((e["player_id"], p["player_id"]), {"from": e["player_id"], "to": p["player_id"], "from_name": e["player_name"] or "Sin nombre",
                                                                       "to_name": p.get("player_name") or "Sin nombre", "n": 0, "event_ids": []})
                row["n"] += 1
                row["event_ids"].append(e["id"])
    return sorted(out.values(), key=lambda c: (-c["n"], c["from_name"], c["to_name"]))


FLAGS = ("progressive", "switch", "final_third", "into_box")
MARKS = ("vertical", "line_break", "cross", "key", "assist", "deflected", "danger", "between_lines", "behind_defence")


def pitch(conn: sqlite3.Connection, query: db.Row) -> db.Row:
    """PitchData: puntos con enlace a su evento y conexiones de pase."""
    s = load(conn, query)
    length, width, fmt = _reference_field(s)
    counted = _map_events(s, query)
    drawn = counted + (_map_events(s, query, proposed=True) if query.get("include_proposed") else [])
    placed = [e for e in drawn if e["field_x"] is not None and s.part_of(e).dims]
    # Si ninguna parte tiene sentido de ataque se enseña el campo como se ve; mezclar los dos engañaría.
    normalized = any(e["attack_x"] is not None for e in placed) or not placed
    prefix = ("attack_x", "attack_y", "attack_end_x", "attack_end_y") if normalized else ("field_x", "field_y", "field_end_x", "field_end_y")
    points = []
    for e in placed:
        x, y, x2, y2 = (e[k] for k in prefix)
        if x is None:
            continue
        own_length, own_width = s.part_of(e).dims
        kx, ky = length / own_length, width / own_width
        points.append({
            "event_id": e["id"], "type": e["type"], "outcome": e["outcome"], "x": _round(x * kx), "y": _round(y * ky),
            "end_x": None if x2 is None else _round(x2 * kx), "end_y": None if y2 is None else _round(y2 * ky), "label": e["type_label"], "clock": e["clock"]["label"],
            "match_id": e["match_id"], "t": e["t"], "asset_id": e["asset_id"], "player_id": e["player_id"], "receiver_id": next((p["player_id"] for p in receivers(e)), None),
            "flags": [k for k in FLAGS if e["derived"].get(k) is True] + [k for k in MARKS if e["attrs"].get(k) is True] + (["proposed"] if e["review_status"] not in COUNTED else []),
        })
    return {"field_length_m": length, "field_width_m": width, "format": fmt, "normalized": normalized, "points": points, "n_total": len(counted),
            "n_without_location": sum(1 for e in counted if e["field_x"] is None), "n_without_direction": sum(1 for e in counted if e["field_x"] is not None and e["attack_x"] is None),
            "connections": connections_of([e for e in s.mine if is_pass(e, s.criteria) and ok(e)])}


# ── Comparar ─────────────────────────────────────────────────────────────────────────────────


def _row_note(m: Metric, cells: list[db.Row], columns: list[db.Row], played: list[set[str]], c: db.Row) -> tuple[bool, str | None]:
    """¿Se pueden poner estas celdas una al lado de otra? Y por qué no, o con qué cuidado. `played`: los roles que mezcla cada columna."""
    formats, roles = {x["format"] for x in columns}, {x["role"] for x in columns}
    empty = [x["label"] for x, cell in zip(columns, cells, strict=True) if cell["status"] in ("pending", "unavailable")]
    if empty:
        return False, f"Falta el dato de {', '.join(empty)}."
    if len(formats) > 1 or None in formats:
        return False, "Son formatos de fútbol distintos: cambian el campo, el tiempo y el número de jugadores."
    if len({cell["criteria_version"] for cell in cells}) > 1:
        return False, "Se calcularon con criterios distintos."
    if len(roles - {None}) > 1:
        return False, "Los roles son distintos: la diferencia puede deberse a la posición."
    if len(columns) > 1 and (mixed := [x["label"] for x, found in zip(columns, played, strict=True) if len(found) > 1]):
        return False, f"{', '.join(mixed)}: mezcla partidos en roles distintos. Filtra por rol para comparar la misma posición."
    ratios = [cell["coverage"]["ratio"] or 0.0 for cell in cells]
    if max(ratios) - min(ratios) > c["compare_coverage_gap"] and not (m.denominator or m.rate):
        return False, "La cobertura es muy distinta."
    minutes = [cell["coverage"]["observed_min"] or 0.0 for cell in cells]
    if (m.rate or m.grows) and max(minutes) - min(minutes) > MINUTES_APART * max(minutes):
        if m.grows:
            return False, "Los minutos observados son distintos: con más tiempo salen más."
        if all(cell["rate"] and cell["rate"]["value"] is not None for cell in cells):
            return True, "Minutos distintos: compara la tasa, no el total."
        return False, "Los minutos observados son distintos y no hay tasa para todos."
    unrated = [x["label"] for x, cell in zip(columns, cells, strict=True) if not cell["rate"] or cell["rate"]["value"] is None]
    if m.rate and unrated and any(cell["rate"] for cell in cells):
        return False, f"No hay tasa de {', '.join(unrated)}, y los totales solos no se pueden comparar."
    if max(ratios) - min(ratios) > c["compare_coverage_gap"]:
        return True, "La cobertura es muy distinta: cada valor describe solo su tramo observado."
    return True, None


def compare(conn: sqlite3.Connection, body: db.Row) -> db.Row:
    """CompareResult. Las filas van en el orden del registro: nunca se ordenan por diferencia."""
    if not body.get("columns"):
        raise AppError("sin_columnas", "Elige qué quieres comparar.", status=422)
    return compare_scopes([(col["label"], load(conn, {**col["query"], "metric_ids": None, "areas": None})) for col in body["columns"]], body.get("metric_ids"))


def compare_scopes(asked: list[tuple[str, Scope]], ids: list[str] | None = None) -> db.Row:
    scopes = [s for _, s in asked]
    if len({s.parts[0].match["project_id"] for s in scopes if s.parts}) > 1:
        raise AppError("proyectos_distintos", "Las columnas son de proyectos distintos y pueden usar criterios diferentes.", status=422)
    columns, played = [], []
    for i, (label, s) in enumerate(asked):
        roles = {r for p in s.parts for r in ({s.query["role"]} if s.query.get("role") else p.roles_of(p.player_id)) if r} if s.kind == "player" else set()
        played.append(roles)
        formats = {p.match["format"] for p in s.parts}
        notes = [*s.warnings, *(["Mezcla partidos en roles distintos."] if len(roles) > 1 else [])]
        columns.append({"key": str(i), "label": label, "exposure": exposure_of(s), "role": next(iter(roles)) if len(roles) == 1 else None,
                        "format": formats.pop() if len(formats) == 1 else None, "warnings": notes})
    kinds = {s.kind for s in scopes}
    metrics = _chosen({"metric_ids": ids}, "") if ids else [m for m in REGISTRY.values() if kinds <= set(m.subjects) and m.area not in ("exposure", "context")]
    rows = []
    for m in metrics:
        cells = [_value(m, s) for s in scopes]
        if not ids and all(cell["status"] in ("pending", "unavailable") for cell in cells):
            continue
        crit = scopes[0].criteria
        comparable, note = _row_note(m, cells, columns, played, crit)
        small = any(cell["n"] < crit["small_sample_n"] if m.needs else (cell["coverage"]["observed_min"] or 0) < crit["small_sample_min"] for cell in cells)
        rows.append({"metric_id": m.id, "name": m.name, "unit": m.unit, "cells": cells, "comparable": comparable, "note": note, "small_sample": small})
    warnings = []
    if len(kinds) > 1:
        warnings.append("Se comparan un jugador y un equipo: solo salen las métricas que valen para los dos.")
    if len({c["role"] for c in columns} - {None}) > 1:
        warnings.append("Los roles son distintos. Las diferencias pueden venir de la posición y no del rendimiento.")
    elif kinds == {"player"} and any(c["role"] is None for c in columns) and len(columns) > 1:
        warnings.append("Falta el rol en alguna columna: no se puede comprobar que jueguen en la misma posición.")
    if any(r["small_sample"] for r in rows):
        warnings.append("Hay métricas con muestra pequeña: una diferencia ahí no demuestra nada.")
    return {"columns": columns, "rows": rows, "warnings": warnings}


# ── Ficha de jugador ─────────────────────────────────────────────────────────────────────────


def each_match(whole: Scope) -> list[tuple[MatchScope, Scope]]:
    """El mismo sujeto partido a partido, en el orden pedido. Cada partido se lee una vez: sirve para su fila y para el total."""
    order = {m: i for i, m in enumerate(whole.query["match_ids"])}
    return [(p, replace(whole, query={**whole.query, "match_ids": [p.id]}, skipped=[], parts=[p] if p in whole.parts else [], without_video=[] if p in whole.parts else [p]))
            for p in sorted(whole.parts + whole.without_video, key=lambda p: order[p.id])]


def profile(conn: sqlite3.Connection, player_id: str, match_ids: list[str] | None = None) -> db.Row:
    """Datos de PlayerProfile que dependen de métricas; las fichas de partido y jugador las pone la API."""
    from ..domain import people

    player = db.get(conn, "players", player_id)
    ids = [m["id"] for m in people.season_matches(conn, player_id) if not match_ids or m["id"] in match_ids]
    query = {"match_ids": ids, "player_id": player_id}
    if not ids:
        return {"matches": [], "totals": {**result(blank(conn, player["project_id"], query)), "metrics": []}, "evolution_metrics": EVOLUTION}
    return remembered(conn, "profile", query, lambda: _profile(conn, query))


def _profile(conn: sqlite3.Connection, query: db.Row) -> db.Row:
    whole = load(conn, query)
    matches = []
    for p, s in each_match(whole):
        part = p.participation or {}
        matches.append({"match_id": p.id, "role": p.role_of(p.player_id), "position_label": part.get("position_label") or "", "number": part.get("number"),
                        "exposure": exposure_of(s), "metrics": _values(s)})
    return {"matches": matches, "totals": result(whole), "evolution_metrics": EVOLUTION}


# ── CSV ──────────────────────────────────────────────────────────────────────────────────────

CSV_COLUMNS = ["id", "area", "metrica", "definicion", "unidad", "valor", "estado", "motivo", "numerador", "denominador", "sin_resultado_conocido", "muestra",
               "minutos_observados", "minutos_del_ambito", "cobertura", "ambito", "tasa", "tasa_por_min", "tasa_descripcion", "manual", "automatico", "importado",
               "partido", "sujeto", "partes", "filtros", "version_metrica", "version_criterios", "revision_origen"]
CSV_FILTERS = {"zone": ("Zona", derived.ZONES), "phase": ("Fase", PHASES), "score_state": ("Marcador", SCORE_STATES), "pressure": ("Presión", PRESSURES)}


def csv_value(v: db.Row) -> tuple:
    """Las columnas de una cifra, de `id` a `importado`."""
    cov, rate = v["coverage"], v["rate"] or {}
    return (v["id"], AREAS[v["area"]], v["name"], REGISTRY[v["id"]].definition, v["unit"], v["value"], v["status"], v["reason"], v["numerator"], v["denominator"], v["unknown"], v["n"],
            cov["observed_min"], cov["scope_min"], cov["ratio"], cov["basis"], rate.get("value"), rate.get("per_min"), rate.get("label"), v["sources"]["manual"], v["sources"]["auto"], v["sources"]["import"])


def _cell(value: Any) -> str:
    """Coma decimal, y un apóstrofo en los textos que la hoja de cálculo ejecutaría como fórmula."""
    if value is None:
        return ""
    if isinstance(value, int | float):
        return repr(value).replace(".", ",")
    return f"'{value}" if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


def stats_csv(conn: sqlite3.Connection, match_id: str, *, player_id: str | None = None, team_id: str | None = None, period_ids: list[str] | None = None,
              zone: str | None = None, phase: str | None = None, score_state: str | None = None, pressure: str | None = None) -> str:
    """Todas las métricas de un partido con los filtros de la pantalla, y lo necesario para interpretarlas fuera de la aplicación.

    Con «;», coma decimal y BOM, como la exportación de eventos: así lo abre bien una hoja de cálculo en español."""
    query = {"zone": zone, "phase": phase, "score_state": score_state, "pressure": pressure}
    s = load(conn, {"match_ids": [match_id], "player_id": player_id, "team_id": team_id, "period_ids": period_ids, **query})
    match = db.get(conn, "matches", match_id)
    subject = db.get(conn, "players", player_id)["name"] if player_id else db.get(conn, "teams", team_id)["name"] if team_id else "Todo el partido"
    periods = " + ".join(p["name"] for part in s.parts for p in part.periods)
    filters = "; ".join(f"{label}: {options[query[k]]}" for k, (label, options) in CSV_FILTERS.items() if query[k])
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(CSV_COLUMNS)
    for v in _values(s):
        writer.writerow([_cell(x) for x in (*csv_value(v), match["title"], subject, periods, filters, v["version"], v["criteria_version"], match["revision"])])
    return "\ufeff" + out.getvalue()
