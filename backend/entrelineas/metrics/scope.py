"""Ámbito de una consulta: qué partidos, qué minutos, qué eventos y cuánta revisión los respalda.

Todo el tiempo se maneja en reloj de periodo (`PeriodTime`), así dos cámaras del mismo minuto o dos tramos
revisados que se pisan cuentan una vez.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Iterable
from copy import copy
from dataclasses import dataclass, field, replace
from functools import cached_property
from typing import TYPE_CHECKING, Any

from .. import db, geometry, intervals
from ..clocks import COUNTED, Timeline, is_montage
from ..domain import people
from ..errors import AppError
from ..intervals import EPS, Interval
from . import criteria as criteria_mod
from . import derived

if TYPE_CHECKING:
    from ..vision.paths import Ground

PeriodTime = dict[str, list[Interval]]
Needs = tuple[tuple[str, tuple[str, ...]], ...]  # (("self", ("pass",)), ("rival", ("attack",)))
FAR = 1e9
NEVER_PLAY = ("break", "excluded")
SAME_ACTION_S = 1.0
ROLES = {"goalkeeper": "Portero", "centre_back": "Central", "full_back": "Lateral", "midfielder": "Centrocampista",
         "winger": "Extremo", "forward": "Delantero", "other": "Otro"}
PHASES = {"build_up": "Salida de balón", "attack": "Ataque organizado", "defence": "Defensa", "transition_off": "Transición ofensiva",
          "transition_def": "Transición defensiva", "set_piece": "Balón parado", "other": "Otra"}
SCORE_STATES = {"winning": "Ganando", "drawing": "Empatando", "losing": "Perdiendo"}
PRESSURES = {"none": "Sin presión", "near": "Cercana", "tight": "Encima", "any": "Con presión"}


def pt_union(items: Iterable[PeriodTime]) -> PeriodTime:
    out: PeriodTime = {}
    for item in items:
        for p, spans in item.items():
            out.setdefault(p, []).extend(spans)
    return {p: intervals.union(v) for p, v in out.items()}


def pt_and(a: PeriodTime, b: PeriodTime) -> PeriodTime:
    return {p: spans for p in a if p in b and (spans := intervals.intersect(a[p], b[p]))}


def pt_minus(a: PeriodTime, b: PeriodTime) -> PeriodTime:
    return {p: spans for p in a if (spans := intervals.subtract(a[p], b.get(p, [])))}


def pt_total(a: PeriodTime) -> float:
    return sum(intervals.total(v) for v in a.values())


@dataclass(frozen=True)
class Coverage:
    observed_s: float
    scope_s: float
    basis: str
    per_minute: bool = True      # ¿se conocen los minutos observados con precisión suficiente para una tasa?
    played_known: bool = True    # False: el ámbito son las partes enteras porque no constan sus minutos
    bounded: bool = True         # False: sin partes marcadas no se sabe cuánto partido queda fuera del vídeo
    over_s: float = 0.0          # observado por encima de los minutos declarados: no tapa la falta de otro partido, pero la tasa sale de él
    loose_s: float = 0.0         # revisado que no se sabe si coincide con sus minutos en el campo

    @property
    def ratio(self) -> float | None:
        return min(1.0, self.observed_s / self.scope_s) if self.scope_s > EPS else None

    def with_observed(self, seconds: float) -> Coverage:
        return replace(self, observed_s=seconds)

    def as_dict(self) -> dict[str, Any]:
        return {"observed_min": self.observed_s / 60, "scope_min": self.scope_s / 60, "ratio": self.ratio, "basis": self.basis}


def goals(events: list[db.Row]) -> list[db.Row]:
    """Goles sin contar dos veces el mismo penalti etiquetado como Tiro y como Penalti."""
    shots = [e for e in events if e["type"] == "shot" and e["outcome"] == "goal"]
    out = list(shots)
    for e in events:
        if e["type"] == "penalty" and e["outcome"] == "goal" and not any(same_moment(e, s, 5.0) and s["team_id"] == e["team_id"] for s in shots):
            out.append(e)
    return out


def sequences_of(saved: list[db.Row], events: list[db.Row], own_team: str | None) -> list[db.Row]:
    """Secuencias que cuentan en un partido: las guardadas y los eventos Fase con inicio y fin (`event`), en orden de vídeo.

    Sin equipo son del tuyo, que es de quien habla quien etiqueta «Ataque»: contarlas para los dos daría el mismo ataque a ambos."""
    found = [{**s, "event": None} for s in saved if s["review_status"] in COUNTED and s["phase"] in PHASES]
    kept = list(found)
    for e in events:
        phase = e["attrs"].get("phase")
        if e["type"] != "phase" or phase not in PHASES or not e["t_end"] or e["t_end"] <= e["t"]:
            continue
        if not any(s["phase"] == phase and s["asset_id"] == e["asset_id"] and s["t_start"] < e["t_end"] and e["t"] < s["t_end"] for s in kept):
            found.append({k: e[k] for k in ("id", "match_id", "asset_id", "team_id", "t_end", "tags", "notes", "clock", "source")}
                         | {"phase": phase, "t_start": e["t"], "title": "", "event_ids": [], "outcome": None, "event": e})
    return sorted(({**s, "team_id": s["team_id"] or own_team} for s in found), key=lambda s: (s["asset_id"], s["t_start"], s["id"]))


def same_moment(a: db.Row, b: db.Row, window_s: float) -> bool:
    gap = seconds_between(a, b)
    return gap is not None and abs(gap) <= window_s


def seconds_between(a: db.Row, b: db.Row) -> float | None:
    """Segundos de a a b en la misma parte. None si no comparten parte o falta el reloj."""
    ca, cb = a["clock"], b["clock"]
    if a["match_id"] != b["match_id"] or ca["period_id"] != cb["period_id"] or ca["period_s"] is None or cb["period_s"] is None:
        return None
    return cb["period_s"] - ca["period_s"]


class MatchScope:
    """Un partido dentro de la consulta."""

    # Lo leído del partido que no depende de por quién ni con qué filtros se pregunta.
    READ = ("all_events", "counted", "proposals", "_coverage_rows", "without_video", "ground", "calibrated_assets")

    def __init__(self, conn: sqlite3.Connection, match: db.Row, query: db.Row, criteria: db.Row):
        self.conn, self.match, self.criteria = conn, match, criteria
        self.id: str = match["id"]
        self.tl = Timeline.load(conn, self.id)
        self.whole_video = bool(self.tl.assets) and not self.tl.play
        if self.whole_video:
            self.tl = _video_as_block(self.tl)
        self.participations = {p["player_id"]: p for p in db.rows(conn, "SELECT * FROM participations WHERE match_id=?", (self.id,))}
        self.players = {p["id"]: p for p in db.rows(conn, "SELECT * FROM players WHERE project_id=?", (match["project_id"],))}
        self.sides = [t for t in (match["home_team_id"], match["away_team_id"]) if t]
        self.own_team = {"home": match["home_team_id"], "away": match["away_team_id"]}.get(match["own_side"])
        self.dims = geometry.field_dims(match)
        self.dims_known = geometry.dims_are_known(match)
        self._ask(query)

    def _ask(self, query: db.Row) -> None:
        self.query = query
        self.player_id: str | None = query.get("player_id")
        self.participation = self.participations.get(self.player_id) if self.player_id else None
        self.team_id: str | None = self.team_of(self.player_id) if self.player_id else query.get("team_id")
        reference = self.team_id or self.own_team
        self.rival_id = next((t for t in self.sides if t != reference), None) if reference in self.sides else None
        self.venue = {self.match["home_team_id"]: "home", self.match["away_team_id"]: "away"}.get(reference) if reference else None
        self._memo: dict[str, Any] = {}

    def asked(self, query: db.Row) -> MatchScope:
        """El mismo partido para otra consulta, sin volver a leerlo."""
        other = copy(self)
        for name in [k for k in other.__dict__ if isinstance(getattr(MatchScope, k, None), cached_property) and k not in self.READ]:
            del other.__dict__[name]
        other._ask(query)
        return other

    def once(self, name: str, make: Callable[[MatchScope], Any]) -> Any:
        """Cálculo caro (trayectorias) compartido por varias métricas de la misma consulta."""
        if name not in self._memo:
            self._memo[name] = make(self)
        return self._memo[name]

    @cached_property
    def ground(self) -> Ground:
        from ..vision.paths import Ground

        return Ground(self.conn, self.id)

    @cached_property
    def without_video(self) -> bool:
        """Sin vídeo no hay nada que observar. Lo que se etiquetó antes de quitar el vídeo sigue contando."""
        return not self.tl.assets and not self.counted

    def team_of(self, player_id: str | None) -> str | None:
        return people.team_in(self.match, self.participations.get(player_id or ""), self.players.get(player_id or ""))

    def role_of(self, player_id: str | None) -> str | None:
        return people.role_in(self.participations.get(player_id or ""), self.players.get(player_id or ""))

    def roles_of(self, player_id: str | None) -> set[str | None]:
        return people.roles_in(self.participations.get(player_id or ""), self.players.get(player_id or ""))

    def role_at(self, e: db.Row) -> str | None:
        """Rol del protagonista en ese momento. None si tuvo varios y no se sabe en cuál fue."""
        roles = self.roles_of(e["player_id"])
        if len(roles) == 1:
            return next(iter(roles))
        clock = e["clock"]
        if clock["period_s"] is None:
            return None
        return next((s.get("role") or self.role_of(e["player_id"]) for s in self.participations[e["player_id"]]["stints"]
                     if s["period_id"] == clock["period_id"] and (s.get("start_s") or 0.0) - EPS <= clock["period_s"]
                     and (s.get("end_s") is None or clock["period_s"] < s["end_s"] - EPS)), None)

    # ── Eventos ──
    @cached_property
    def all_events(self) -> list[db.Row]:
        """Eventos del partido sin rechazados, con el reloj de este ámbito y el equipo resuelto."""
        from ..domain import events

        loaded = events.load(self.conn, match_ids=[self.id])
        for e in loaded:
            if self.whole_video:
                e["clock"] = self.tl.locate(e["asset_id"], e["t"], e["period_id"]).as_dict()
            e["team_id"] = e["team_id"] or self.team_of(e["player_id"])
        return loaded

    def in_play(self, e: db.Row) -> bool:
        """Lo mismo que exige `counts` en domain/events.py, sin mirar el estado de revisión."""
        clock = e["clock"]
        if e["is_replay"] or clock["in_replay"] or clock["period_id"] is None or (e["asset_id"] and clock["segment_id"] is None):
            return False
        return not any(s["kind"] in NEVER_PLAY and s["asset_id"] == e["asset_id"] and s["t_start"] - EPS <= e["t"] < s["t_end"] + EPS
                       for s in self.tl.segments)

    @cached_property
    def counted(self) -> list[db.Row]:
        return [e for e in self.all_events if e["counts"] and e["clock"]["period_id"]]

    @cached_property
    def proposals(self) -> list[db.Row]:
        return [e for e in self.all_events if e["review_status"] == "proposed" and self.in_play(e)]

    def in_window(self, e: db.Row) -> bool:
        clock = e["clock"]
        spans = self.window.get(clock["period_id"])
        if spans is None:
            return False
        if not self.time_filtered:
            return True
        return clock["period_s"] is not None and intervals.contains(spans, clock["period_s"])

    def in_time(self, e: db.Row, time: PeriodTime) -> bool:
        clock = e["clock"]
        return clock["period_s"] is not None and intervals.contains(time.get(clock["period_id"], []), clock["period_s"])

    def _is_subject(self, e: db.Row) -> bool:
        if self.player_id:
            return e["player_id"] == self.player_id
        return self.team_id is None or e["team_id"] == self.team_id

    def _passes_filters(self, e: db.Row) -> bool:
        q = self.query
        if q.get("pressure"):
            seen = (e["attrs"] or {}).get("pressure")
            if seen != q["pressure"] and not (q["pressure"] == "any" and seen in ("near", "tight")):
                return False
        if q.get("role") and self.role_at(e) != q["role"]:
            return False
        return not q.get("zone") or self.zone_match(e, q["zone"]) is True

    def zone_match(self, e: db.Row, zone: str) -> bool | None:
        """¿La acción ocurre en esa zona? None si no se puede saber."""
        if zone in derived.THIRDS and e["derived"].get("zone"):
            return e["derived"]["zone"] == zone
        if e["attack_x"] is None or self.dims is None:
            return None
        return derived.in_zone(zone, e["attack_x"], e["attack_y"], self.match, self.dims, self.criteria)

    @cached_property
    def mine(self) -> list[db.Row]:
        return [e for e in self.counted if self._is_subject(e) and self.in_window(e) and self._passes_filters(e)]

    @cached_property
    def mine_proposed(self) -> list[db.Row]:
        return [e for e in self.proposals if self._is_subject(e) and self.in_window(e) and self._passes_filters(e)]

    @cached_property
    def undecided(self) -> list[db.Row]:
        """Eventos del sujeto que un filtro deja fuera por falta de dato, no porque no lo cumplan."""
        zone, pressure, role = self.query.get("zone"), self.query.get("pressure"), self.query.get("role")
        if not (zone or pressure or role):
            return []
        return [e for e in self.counted if e["family"] != "context" and self._is_subject(e) and self.in_window(e) and (
            (zone and self.zone_match(e, zone) is None) or (pressure and e["attrs"].get("pressure") in (None, "unknown")) or (role and self.role_at(e) is None))]

    @cached_property
    def seen_twice(self) -> int:
        """Acciones que parecen la misma etiquetada en dos cámaras. No se borran solas: puede haber dos de verdad."""
        def key(e: db.Row) -> tuple:
            return e["type"], e["team_id"] or "", e["player_id"] or "", e["clock"]["period_id"]
        timed = sorted((e for e in self.counted if e["clock"]["period_s"] is not None), key=lambda e: (*key(e), e["clock"]["period_s"]))
        return sum(1 for a, b in zip(timed, timed[1:], strict=False)
                   if key(a) == key(b) and a["asset_id"] != b["asset_id"] and b["clock"]["period_s"] - a["clock"]["period_s"] <= SAME_ACTION_S)

    def _on_pitch(self, e: db.Row) -> bool:
        return self.in_window(e) and (self.stints is None or self.in_time(e, self.stints))

    @cached_property
    def team_events(self) -> list[db.Row]:
        """Todo el equipo mientras el sujeto está en el campo, sin filtros de zona ni presión."""
        return [e for e in self.counted if self.team_id and e["team_id"] == self.team_id and self._on_pitch(e)]

    @cached_property
    def rival_events(self) -> list[db.Row]:
        return [e for e in self.counted if self.rival_id and e["team_id"] == self.rival_id and self._on_pitch(e)]

    # ── Partes y ventana de la consulta ──
    @cached_property
    def recorded_all(self) -> PeriodTime:
        return self.tl.recorded()

    @cached_property
    def periods(self) -> list[db.Row]:
        wanted = self.query.get("period_ids")
        if wanted:
            return [p for p in self.tl.periods if p["id"] in wanted or p["kind"] in wanted]
        # La tanda de penaltis no es tiempo de juego: solo entra si se pide.
        return [p for p in self.tl.periods if p["kind"] != "PENS"]

    def length(self, period: db.Row) -> float:
        """Duración de la parte: la declarada o, si no, lo mayor entre la nominal y lo grabado."""
        if period["duration_s"]:
            return period["duration_s"]
        play_end = max(((s["period_start_s"] or 0.0) + s["t_end"] - s["t_start"] for s in self.tl.play if s["period_id"] == period["id"]), default=0.0)
        return max(period["nominal_s"] or 0.0, play_end)

    @cached_property
    def full(self) -> PeriodTime:
        """Las partes elegidas de principio a fin, se hayan grabado o no."""
        return {p["id"]: [(0.0, self.length(p))] for p in self.periods if self.length(p) > EPS}

    @cached_property
    def time_filtered(self) -> bool:
        return bool(self.query.get("phase") or self.query.get("score_state"))

    @cached_property
    def window(self) -> PeriodTime:
        """Partes elegidas y, si se filtra por fase o marcador, solo esos minutos."""
        out: PeriodTime = {p["id"]: [(-FAR, FAR)] for p in self.periods}
        if self.query.get("phase"):
            out = pt_and(out, self.phases[self.query["phase"]])
        if self.query.get("score_state"):
            out = pt_and(out, self.score_states[0].get(self.query["score_state"], {}))
        return out

    @cached_property
    def phases(self) -> dict[str, PeriodTime]:
        """Minutos de cada fase según las secuencias del equipo."""
        team = self.team_id or self.own_team
        found: dict[str, list[PeriodTime]] = {p: [] for p in PHASES}
        for s in self.all_sequences:
            if team is None or s["team_id"] == team:
                found[s["phase"]].append(self.tl.video_to_period(s["asset_id"], [(s["t_start"], s["t_end"])]))
        return {p: pt_union(v) for p, v in found.items()}

    @cached_property
    def all_sequences(self) -> list[db.Row]:
        """Secuencias guardadas y eventos Fase con inicio y fin, que son la forma de marcarlas en el editor."""
        return sequences_of(db.rows(self.conn, "SELECT * FROM sequences WHERE match_id=?", (self.id,)), self.counted, self.own_team)

    def ownerless(self, phase: str | None = None) -> str | None:
        """Aviso si hay secuencias sin equipo y no consta cuál es el tuyo: están marcadas, pero no se sabe de quién son."""
        if any(s["team_id"] is None and phase in (None, s["phase"]) for s in self.all_sequences):
            what = f"secuencias de «{PHASES[phase]}»" if phase else "secuencias"
            return f"{self.match['title']}: hay {what} sin equipo y no consta cuál es el tuyo. Indícalo en Configurar."
        return None

    @cached_property
    def score_marks(self) -> list[tuple[db.Row, tuple[int, int] | None]]:
        """Goles y eventos Marcador en orden de partido. Los segundos fijan el marcador: (local, visitante)."""
        order = {p["id"]: p["ord"] for p in self.tl.periods if p["kind"] != "PENS"}
        marks: list[tuple[db.Row, tuple[int, int] | None]] = [(e, None) for e in goals(self.counted)]
        for e in self.counted:
            pair = e["attrs"].get("score_for"), e["attrs"].get("score_against")
            if e["type"] == "score_change" and None not in pair:
                away = (e["team_id"] or self.own_team or self.team_id) == self.match["away_team_id"]
                home_away = pair[::-1] if away else pair
                marks.append((e, (int(home_away[0]), int(home_away[1]))))
        return sorted((m for m in marks if m[0]["clock"]["period_id"] in order), key=lambda m: (order[m[0]["clock"]["period_id"]], m[0]["clock"]["period_s"] or 0.0))

    def _next_score(self, score: tuple[int, int], mark: tuple[db.Row, tuple[int, int] | None]) -> tuple[int, int]:
        e, fixed = mark
        return fixed or (score[0] + (e["team_id"] == self.match["home_team_id"]), score[1] + (e["team_id"] == self.match["away_team_id"]))

    @cached_property
    def goal_gap(self) -> tuple[tuple[int, int], str] | None:
        """Goles que separan lo etiquetado del resultado guardado, (local, visitante), y cómo se dice. None si cuadra o no se sabe."""
        saved = self.match["score_home"], self.match["score_away"]
        if None in saved or not (self.counted or self._coverage_rows) or any(fixed is None and e["team_id"] not in self.sides for e, fixed in self.score_marks):
            return None
        tagged = (0, 0)
        for mark in self.score_marks:
            tagged = self._next_score(tagged, mark)
        if tagged == saved:
            return None
        fix = "faltan goles por etiquetar" if tagged[0] <= saved[0] and tagged[1] <= saved[1] else "corrige uno de los dos"
        return (saved[0] - tagged[0], saved[1] - tagged[1]), f"{self.match['title']}: el resultado guardado es {saved[0]}–{saved[1]} y los goles etiquetados dan {tagged[0]}–{tagged[1]}: {fix}."

    @cached_property
    def score_states(self) -> tuple[dict[str, PeriodTime], str | None]:
        """Minutos ganando, empatando y perdiendo, y el aviso si el marcador no se puede reconstruir."""
        team = self.team_id or self.own_team
        name = self.match["title"]
        if team not in self.sides or len(self.sides) < 2:
            return {}, f"{name}: no se sabe qué equipo es el tuyo, así que no hay marcador a favor o en contra."
        order = {p["id"]: p["ord"] for p in self.tl.periods if p["kind"] != "PENS"}
        marks, side = self.score_marks, self.sides.index(team)
        if any(e["clock"]["period_s"] is None or (fixed is None and e["team_id"] not in self.sides) for e, fixed in marks):
            return {}, f"{name}: hay goles sin minuto o sin equipo. Complétalos para filtrar por marcador."
        out: dict[str, PeriodTime] = {s: {} for s in SCORE_STATES}
        score = (0, 0)
        for pid in sorted(order, key=order.get):
            cursor = -FAR
            for mark in [*(m for m in marks if m[0]["clock"]["period_id"] == pid), None]:
                end = mark[0]["clock"]["period_s"] if mark else FAR
                state = "winning" if score[side] > score[1 - side] else "losing" if score[side] < score[1 - side] else "drawing"
                out[state].setdefault(pid, []).append((cursor, end))
                cursor = end
                score = self._next_score(score, mark) if mark else score
        final = self.match["score_home"], self.match["score_away"]
        us, them = score[side], score[1 - side]
        if None in final:
            if not marks:
                return {}, f"{name}: no hay goles etiquetados ni marcador final. Etiqueta los goles o escribe el resultado."
        elif final != score:
            return {}, f"{name}: los goles etiquetados dan {us}–{them} y el resultado guardado es {final[side]}–{final[1 - side]}. Corrige uno de los dos para filtrar por marcador."
        return {s: {p: intervals.union(v) for p, v in t.items()} for s, t in out.items()}, None

    @cached_property
    def filter_problem(self) -> str | None:
        """Por qué un filtro de tiempo no se puede aplicar aquí. Sin esos minutos no hay ni valor ni cero."""
        phase = self.query.get("phase")
        if phase and not pt_total(self.phases[phase]):
            return self.ownerless(phase) or f"{self.match['title']}: no hay ninguna secuencia de «{PHASES[phase]}». Márcala en el editor con «Crear secuencia»."
        return self.score_states[1] if self.query.get("score_state") else None

    # ── Minutos ──
    @cached_property
    def recorded(self) -> PeriodTime:
        return pt_and(self.recorded_all, self.window)

    @cached_property
    def stints(self) -> PeriodTime | None:
        """Tramos en que el jugador estuvo en el campo, si se conocen. None si no constan."""
        rows = (self.participation or {}).get("stints") or []
        if not self.player_id or not rows:
            return None
        lengths = {p["id"]: self.length(p) for p in self.tl.periods}
        role = self.query.get("role")
        spans: list[PeriodTime] = []
        for s in rows:
            if s["period_id"] not in lengths or (role and (s.get("role") or self.role_of(self.player_id)) != role):
                continue
            end = s["end_s"] if s.get("end_s") is not None else lengths[s["period_id"]]
            spans.append({s["period_id"]: [(s.get("start_s") or 0.0, end)]})
        return pt_and(pt_union(spans), self.window)

    @cached_property
    def all_periods_selected(self) -> bool:
        return not self.time_filtered and {p["id"] for p in self.periods} >= {p["id"] for p in self.tl.periods if p["kind"] != "PENS"}

    @cached_property
    def played_all(self) -> bool:
        """¿Sus minutos declarados cubren el partido? Entonces también se sabe cuánto jugó en cada parte.

        «90» es un partido completo aunque con el añadido durase 94: por eso basta con llegar a la duración nominal."""
        declared = (self.participation or {}).get("minutes_declared")
        regular = [p for p in self.tl.periods if p["kind"] != "PENS"]
        if declared is None or self.stints is not None or self.whole_video or not regular:
            return False
        return declared * 60 >= min(sum(self.length(p) for p in regular), sum(p["nominal_s"] or self.length(p) for p in regular)) - EPS

    @cached_property
    def played(self) -> tuple[float | None, str]:
        """(segundos jugados, origen). Para un equipo, lo que duraron las partes si se declaró."""
        if not self.player_id:
            if self.periods and not self.time_filtered and all(p["duration_s"] for p in self.periods):
                return sum(p["duration_s"] for p in self.periods), "declared"
            return None, "none"
        declared = (self.participation or {}).get("minutes_declared")
        role = self.query.get("role")
        if declared is not None and self.all_periods_selected and (not role or self.roles_of(self.player_id) == {role}):
            return declared * 60, "declared"
        if self.stints is not None:
            return pt_total(self.stints), "stints"
        if self.played_all:
            return pt_total(pt_and(self.full, self.window)), "declared"
        return None, "none"

    # ── Revisión ──
    def observable(self, asset_id: str) -> list[Interval]:
        """Vídeo con juego a la vista. Una segunda cámara sin tramos propios se mide por su sincronización."""
        spans = self.tl.observed_video(asset_id)
        asset = self.tl.assets.get(asset_id) or {}
        if not spans and asset.get("sync_ref_asset_id") and asset.get("duration_s"):
            spans = intervals.subtract([(0.0, asset["duration_s"])], self.tl.blocked.get(asset_id, []))
        return spans

    @cached_property
    def _coverage_rows(self) -> list[tuple[db.Row, PeriodTime]]:
        out = []
        for row in db.rows(self.conn, "SELECT * FROM review_coverage WHERE match_id=?", (self.id,)):
            spans = intervals.intersect([(row["t_start"], row["t_end"])], self.observable(row["asset_id"]))
            out.append((row, self.tl.video_to_period(row["asset_id"], spans)))
        return out

    def _reviewed_by(self, who: str, family: str, among: list[tuple[db.Row, PeriodTime]] | None = None) -> PeriodTime:
        def of_team(row: db.Row, team: str | None) -> bool:
            return row["scope"] == "all" or (row["scope"] == "team" and team is not None and row["team_id"] == team)

        rows = [(r, t) for r, t in (self._coverage_rows if among is None else among) if "*" in r["families"] or family in r["families"]]
        if who == "self" and self.player_id:
            return pt_union(t for r, t in rows if of_team(r, self.team_id) or (r["scope"] == "player" and r["player_id"] == self.player_id))
        if who == "self" and self.team_id is None and len(self.sides) == 2:
            home, away = (pt_union(t for r, t in rows if of_team(r, side)) for side in self.sides)
            return pt_and(home, away)
        team = self.rival_id if who == "rival" else self.team_id
        return pt_union(t for r, t in rows if of_team(r, team))

    def reviewed(self, needs: Needs) -> PeriodTime:
        """Minutos en que se revisó todo lo que hace falta, dentro de la ventana y del tiempo en el campo."""
        out = self.window
        for who, families in needs:
            for family in families:
                out = pt_and(out, self._reviewed_by(who, family))
        return out if self.stints is None else pt_and(out, self.stints)

    def reviewed_untimed(self, needs: Needs) -> bool:
        """¿Está revisado todo lo que hace falta en tramos de un montaje sin minuto fijado? De ahí no salen minutos, y revisarlo otra vez no los da."""
        if not self.tl.loose or not needs:
            return False
        timed, chosen = {s["id"] for s in self.tl.clocked}, {p["id"] for p in self.periods}
        play: dict[str, list[Interval]] = {}
        for s in self.tl.play:
            if s["id"] not in timed and s["period_id"] in chosen:
                play.setdefault(s["asset_id"], []).append((s["t_start"], s["t_end"]))
        # Sin reloj de periodo, cada rato se compara en el tiempo de su vídeo.
        rows = [(r, pt_and({r["asset_id"]: [(r["t_start"], r["t_end"])]}, {r["asset_id"]: intervals.intersect(self.observable(r["asset_id"]), play.get(r["asset_id"], []))}))
                for r, _ in self._coverage_rows]
        out: PeriodTime = {a: [(-FAR, FAR)] for a in play}
        for who, families in needs:
            for family in families:
                out = pt_and(out, self._reviewed_by(who, family, rows))
        return pt_total(out) > 0

    def reviewed_any(self) -> PeriodTime:
        """Unión de lo revisado para el sujeto, sea cual sea la familia."""
        families = {f for r, _ in self._coverage_rows for f in r["families"]}
        out = pt_union(pt_and(self.window, self._reviewed_by("self", f)) for f in families)
        return out if self.stints is None else pt_and(out, self.stints)

    def coverage(self, time: PeriodTime, *, on_pitch: bool = True, tracked: bool = False) -> Coverage:
        """Compara unos minutos observados con los que habría que cubrir. `tracked`: se le vio a él, así que son suyos seguro."""
        full = pt_total(pt_and(self.full, self.window))
        seconds = pt_total(pt_and(time, self.full))        # la ventana no tiene fin; lo que hay que cubrir, sí
        if self.whole_video:
            return Coverage(seconds, full, "vídeo completo: no hay partes marcadas", played_known=self.played[0] is not None or not self.player_id, bounded=self.match["kind"] != "match")
        if not self.player_id or not on_pitch:
            return Coverage(seconds, full, "duración de las partes")
        played, source = self.played
        if self.stints is not None:
            scope = played if source == "declared" else pt_total(self.stints)
            return Coverage(min(seconds, scope), scope, "minutos jugados", over_s=max(0.0, seconds - scope))
        if played is not None:
            # Solo consta el total: se cuenta lo que con seguridad coincide con su tiempo en el campo.
            sure = seconds if tracked else max(0.0, seconds - max(0.0, full - played))
            return Coverage(min(sure, played), played, "minutos jugados declarados", per_minute=min(seconds, played) - sure <= 60.0, loose_s=seconds - sure)
        known = (self.participation or {}).get("minutes_declared") is not None
        return Coverage(seconds, full, f"duración de las partes: {'solo constan los minutos del partido entero' if known else 'no constan los minutos jugados'}", played_known=False)

    def unseen(self, *, on_pitch: bool = True) -> Coverage | None:
        """Lo que añade al ámbito un partido sin vídeo: sus minutos, si constan, sin observar."""
        played = self.played[0]
        if not played:
            return None
        return Coverage(0.0, played if on_pitch else pt_total(pt_and(self.full, self.window)), "minutos jugados en partidos sin vídeo")

    # ── Visión ──
    @cached_property
    def has_identity(self) -> bool:
        return bool(self.player_id and db.one(self.conn, "SELECT 1 AS x FROM identity_links WHERE match_id=? AND player_id=? AND status='confirmed' LIMIT 1", (self.id, self.player_id)))

    @cached_property
    def calibrated_assets(self) -> list[str]:
        rows = db.rows(self.conn, "SELECT DISTINCT asset_id FROM calibrations WHERE match_id=? AND status='valid'", (self.id,))
        return [a for a in self.tl.assets if a in {r["asset_id"] for r in rows}]

    @cached_property
    def seen(self) -> dict[str, PeriodTime] | None:
        """Tiempo visible, con identidad fiable y calibrado del jugador. None si nadie ha dicho quién es."""
        if not self.has_identity:
            return None
        from ..vision import paths

        found: dict[str, list[PeriodTime]] = {"visible": [], "reliable": [], "calibrated": []}
        for path in paths.player_paths(self.conn, self.id, self.player_id, ground=self.ground):
            for key, times in found.items():
                times.append(self.tl.video_to_period(path["asset_id"], path[key]))
        return {k: pt_and(pt_union(v), self.window) for k, v in found.items()}


def _video_as_block(tl: Timeline) -> Timeline:
    """Sin partes marcadas, cada vídeo entero hace de bloque para que etiquetar ya dé recuentos."""
    periods, segments = [], []
    for a in tl.assets.values():
        if a["duration_s"] and not a["sync_ref_asset_id"]:
            pid = f"video:{a['id']}"
            periods.append({"id": pid, "match_id": tl.match["id"], "kind": "VIDEO", "name": "Vídeo sin partes marcadas", "ord": a["ord"], "nominal_s": None,
                            "clock_start_s": 0.0, "duration_s": None, "home_attacks": None})
            segments.append({"id": pid, "asset_id": a["id"], "period_id": pid, "kind": "play", "t_start": 0.0, "t_end": a["duration_s"],
                             "period_start_s": None if is_montage(a) else 0.0, "review_status": "confirmed"})
    return Timeline(tl.match, periods, [*tl.segments, *segments], list(tl.assets.values()))


@dataclass
class Scope:
    conn: sqlite3.Connection
    query: db.Row
    criteria: db.Row
    kind: str                       # player | team | all
    parts: list[MatchScope]
    skipped: list[tuple[MatchScope, str]] = field(default_factory=list)       # pedidos que no entran, con su motivo
    without_video: list[MatchScope] = field(default_factory=list)     # cumplen los filtros, pero no hay nada que observar

    def pooled(self, name: str) -> list[db.Row]:
        """mine, mine_proposed, undecided, team_events o rival_events de todos los partidos."""
        return [e for part in self.parts for e in getattr(part, name)]

    @property
    def mine(self) -> list[db.Row]:
        return self.pooled("mine")

    def part_of(self, e: db.Row) -> MatchScope:
        return next(p for p in self.parts if p.id == e["match_id"])

    def coverage(self, needs: Needs) -> Coverage:
        return self.coverage_of({p.id: p.reviewed(needs) for p in self.parts})

    def coverage_of(self, times: dict[str, PeriodTime], *, on_pitch: bool = True, tracked: bool = False) -> Coverage:
        """Suma los minutos de cada partido, ya recortados a su ámbito. Los porcentajes nunca se promedian."""
        items = [p.coverage(times.get(p.id, {}), on_pitch=on_pitch, tracked=tracked) for p in self.parts]
        items += [c for p in self.without_video if (c := p.unseen(on_pitch=on_pitch))]
        bases = list(dict.fromkeys(c.basis for c in items))
        return Coverage(sum(c.observed_s for c in items), sum(c.scope_s for c in items), "; ".join(bases) or "sin partidos",
                        all(c.per_minute for c in items), all(c.played_known for c in items), all(c.bounded for c in items),
                        sum(c.over_s for c in items), sum(c.loose_s for c in items))

    @cached_property
    def warnings(self) -> list[str]:
        out = [f"{p.match['title']}: {reason}" for p, reason in self.skipped]
        for p in self.parts:
            title = p.match["title"]
            if p.filter_problem:
                out.append(p.filter_problem)
            if p.goal_gap:
                out.append(p.goal_gap[1])
            if p.tl.loose:
                out.append(f"{title}: el vídeo es un montaje con cortes. Las acciones se cuentan, pero los tramos sin minuto fijado no suman minutos ni tasas.")
            elif p.whole_video and p.match["kind"] == "match":
                out.append(f"{title}: no hay partes marcadas. Se usa el vídeo entero y no se puede saber qué parte del partido cubre.")
            usual = len(geometry.FORMATS[p.match["format"]]["periods"]) if p.match["format"] in geometry.FORMATS else 0
            if p.match["kind"] == "match" and not p.whole_video and not self.query.get("period_ids") and 0 < len(p.periods) < usual:
                out.append(f"{title}: solo hay {len(p.periods)} parte marcada de {usual}. Los minutos se refieren a lo marcado.")
            if self.kind == "team" and (n := sum(1 for e in p.counted if e["team_id"] is None and e["family"] != "context")):
                out.append(f"{title}: {n} eventos sin equipo ni jugador no entran en el recuento.")
            if p.stints is not None and p.played[1] == "declared" and not self.query.get("role") and abs(p.played[0] - pt_total(p.stints)) > 300:
                out.append(f"{title}: los minutos declarados y los tramos de participación no coinciden.")
            if p.stints is not None and (n := sum(1 for e in p.mine if e["clock"]["period_s"] is not None and not p.in_time(e, {k: [(a - 1, b + 1) for a, b in v] for k, v in p.stints.items()}))):
                out.append(f"{title}: {n} eventos del jugador caen fuera de sus tramos en el campo. Revisa las sustituciones.")
            if p.seen_twice:
                out.append(f"{title}: hay acciones etiquetadas en dos cámaras a la vez ({p.seen_twice}). Si son la misma, únelas para no contarlas dos veces.")
        if n := len(self.without_video):
            minutes = sum(c.scope_s for p in self.without_video if (c := p.unseen())) / 60
            out.append(f"{'Un partido no tiene' if n == 1 else f'{n} partidos no tienen'} vídeo: {'no entra' if n == 1 else 'no entran'} en las cifras."
                       + (f" {'Sus' if n == 1 else 'Los'} {minutes:.0f} min que constan como jugados cuentan como no observados." if minutes else ""))
        if n := len(self.pooled("undecided")):
            out.append(f"{'1 evento queda' if n == 1 else f'{n} eventos quedan'} fuera de los filtros por no tener marcada la zona, la presión o el rol.")
        formats = sorted({geometry.FORMATS[p.match["format"]]["label"] for p in self.parts})
        if len(formats) > 1:
            out.append(f"Se mezclan formatos distintos ({', '.join(formats)}): los totales suman partidos que no son equivalentes.")
        return list(dict.fromkeys(out))


def _check(query: db.Row) -> None:
    for key, options in (("zone", derived.ZONES), ("phase", PHASES), ("score_state", SCORE_STATES), ("pressure", PRESSURES),
                         ("venue", {"home": 1, "away": 1}), ("role", ROLES)):
        if query.get(key) and query[key] not in options:
            raise AppError("filtro_no_valido", f"El filtro «{key}» no admite el valor «{query[key]}».", {"opciones": list(options)}, status=422)


def load(conn: sqlite3.Connection, query: db.Row, read: dict[str, MatchScope] | None = None) -> Scope:
    """`read`: partidos ya leídos, para preguntar por muchos jugadores de los mismos partidos sin leerlos cada vez."""
    match_ids = list(dict.fromkeys(query.get("match_ids") or []))
    if not match_ids:
        raise AppError("sin_partidos", "Elige al menos un partido o vídeo para calcular estadísticas.", status=422)
    _check(query)
    matches = [db.get(conn, "matches", m) for m in match_ids]
    if len({m["project_id"] for m in matches}) > 1:
        raise AppError("proyectos_distintos", "Los partidos elegidos son de proyectos distintos y pueden usar criterios diferentes.", status=422)
    if query.get("player_id"):
        db.get(conn, "players", query["player_id"])
    if query.get("team_id"):
        db.get(conn, "teams", query["team_id"])
    crit = criteria_mod.for_project(conn, matches[0]["project_id"])
    scope = Scope(conn, query, crit, "player" if query.get("player_id") else "team" if query.get("team_id") else "all", [])
    for match in matches:
        part = _read(conn, match, query, crit, read) if read is not None else MatchScope(conn, match, query, crit)
        reason = _excluded(part, query)
        if reason:
            scope.skipped.append((part, reason))
        elif reason is None:
            (scope.without_video if part.without_video else scope.parts).append(part)
    return scope


def _read(conn: sqlite3.Connection, match: db.Row, query: db.Row, crit: db.Row, read: dict[str, MatchScope]) -> MatchScope:
    if match["id"] not in read:
        first = read[match["id"]] = MatchScope(conn, match, query, crit)
        for name in ("counted", "proposals", "_coverage_rows", "without_video"):
            getattr(first, name)
    return read[match["id"]].asked(query)


def _excluded(part: MatchScope, q: db.Row) -> str | None:
    """Motivo para dejar fuera un partido, '' si lo descarta un filtro elegido por la persona, None si entra."""
    if q.get("venue") and part.venue != q["venue"]:
        return ""
    if q.get("rival_id") and part.rival_id != q["rival_id"]:
        return ""
    if q.get("period_ids") and not part.periods and not part.whole_video:
        return ""
    if part.player_id:
        if q.get("role") and q["role"] not in part.roles_of(part.player_id):
            return ""
        acted = part.has_identity or any(e["player_id"] == part.player_id and e["review_status"] in COUNTED for e in part.all_events)
        if not acted and part.participation is None and part.match["main_player_id"] != part.player_id:
            return "no consta que el jugador participara, así que no entra en el cálculo."
        if not acted and people.did_play(part.participation) is False:
            return "consta que no llegó a jugar, así que no entra en el cálculo."
    elif part.team_id and part.sides and part.team_id not in part.sides:
        return "el equipo elegido no juega este partido, así que no entra en el cálculo."
    if q.get("period_ids") and not part.periods:
        return "no están marcadas las partes en el vídeo: no se sabe qué minutos son los de la elegida."
    return None
