"""Asistente por reglas: responde preguntas en español con datos del proyecto, sin modelo de lenguaje.

`language.parse` convierte la pregunta en una consulta; aquí se resuelve con los mismos eventos, métricas y reglas que
usan las pantallas y los informes. Toda frase lleva enlazado de dónde sale. Lo que no se puede saber va a `missing`,
con qué etiquetar o configurar. Cómo se añadiría un modelo de lenguaje: ver `language.py`.
"""

from __future__ import annotations

import math
import sqlite3
from collections import Counter
from functools import cached_property
from typing import Any, NamedTuple

from .. import db, geometry
from ..domain import events as events_mod
from ..domain import taxonomy
from ..domain.text import fold
from ..errors import AppError
from ..intervals import EPS
from ..metrics import derived, engine
from ..metrics.model import Metric
from ..metrics.registry import REGISTRY
from ..metrics.scope import Scope
from ..metrics.scope import load as load_scope
from . import language, patterns, rules
from .language import Parsed
from .refs import (
    Statement,
    clip_ref,
    count,
    either,
    event_refs,
    following,
    listing,
    match_ref,
    metric_ref,
    moments,
    num,
    plural_of,
    sequence_ref,
    statement,
    trait,
)
from .source import Source, tagged

AFTER_S = 10.0              # ventana de «qué pasó después» si la pregunta no dice otra
SAME_ACTION_S = 1.0         # tras perder el balón, lo que el mismo jugador tiene etiquetado antes de este margen es la propia pérdida
CLIPS = 4                   # clips de una colección si no se dice cuántos
SUGGESTIONS = [
    "Enséñame las recepciones de espaldas en la primera parte",
    "¿Qué pasó tras mis pérdidas?",
    "¿Cuántos minutos son realmente visibles?",
    "¿Dónde se repite la presión?",
    "Haz una colección de cuatro clips para enseñar a mi entrenador",
    "¿Qué porcentaje de pase tengo?",
    "Compara la primera y la segunda parte",
]
INTENT_LABELS = {
    "show": "Enseñar jugadas", "count": "Contar", "after": "Qué pasó después", "minutes": "Minutos visibles", "repeats": "Dónde se repite",
    "collection": "Preparar una colección de clips", "compare": "Comparar partes", "pct": "Porcentaje",
    "measure": "Una cifra de Datos", "review": "Qué revisar",
}
UNSUPPORTED = {
    "cause": "No sé explicar causas: solo busco y cuento lo etiquetado. Pregunta qué quieres ver y saca la conclusión con el vídeo delante.",
    "exclude": "La pregunta excluye algo («no», «sin», «excepto»…) y solo sé buscar por lo que la jugada sí tiene. Pregunta por lo que quieres ver.",
}
HALVES = {"own_half": "campo propio", "opp_half": "campo rival"}
GENERIC = {"club", "futbol"}         # lo lleva cualquier equipo en el nombre: no dice cuál es
WHO_ARE_YOU = "No sé quién eres. Marca «Soy yo» en tu ficha de jugador o elige el jugador principal del partido en Configurar."
PERIOD_LABELS = {"H1": "1ª parte", "H2": "2ª parte", "ET1": "Prórroga 1", "ET2": "Prórroga 2"}


class Counted(NamedTuple):
    """Con qué métrica de Datos se cuenta lo que nombra la pregunta. Sin métrica: valen los eventos tal cual."""

    metric: str | None
    type: str
    outcomes: tuple[str, ...] = ()
    attrs: tuple[str, ...] = ()
    noun: str | None = None         # cómo se llama, si no es el nombre del tipo de evento


_DONE = ("success",)
COUNTS = [
    Counted("touches", "touch"),
    Counted(None, "pass", (), ("cross:true",)),
    Counted("passes", "pass"), Counted("passes_completed", "pass", _DONE),
    *(Counted(f"passes_{k}", "pass", _DONE, (f"{k}:true",)) for k in ("progressive", "switch", "final_third", "into_box", "vertical", "line_break", "key")),
    Counted("assists", "pass", _DONE, ("assist:true",), "asistencia"),
    *(Counted(f"receptions_{k}", "reception", (), (f"{k}:true",)) for k in ("between_lines", "behind_defence")),
    Counted("shots", "shot"), Counted("shots_on_target", "shot", ("goal", "saved"), (), "tiro a puerta"), Counted("goals", "shot", ("goal",), (), "gol"),
    Counted("penalties", "penalty"), Counted("box_entries", "box_entry"), Counted("second_balls", "second_ball"), Counted("forced_losses", "forced_loss"), Counted("saves", "save"),
    *(Counted(metric, type_) for metric, type_ in (
        ("receptions", "reception"), ("carries", "carry"), ("turns", "turn"), ("supports", "support"), ("runs", "run"), ("losses", "loss"), ("dribbles", "dribble"),
        ("chances", "chance"), ("recoveries", "recovery"), ("interceptions", "interception"), ("tackles", "tackle"), ("duels", "duel"), ("pressures", "pressing"),
        ("clearances", "clearance"), ("blocks", "block"), ("covers", "cover"), ("fouls", "foul"), ("fouls_won", "foul_won"))),
]
INTERVENTIONS = Counted("interventions", "", noun="intervención")
PERCENTS = [
    Counted("pass_pct", "pass"), Counted("pass_pressure_pct", "pass", (), ("pressure:near", "pressure:tight")), Counted("cross_pct", "pass", (), ("cross:true",)),
    Counted("pass_forward_pct", "pass", (), ("direction:forward",)), Counted("scan_pct", "reception", (), ("scan:yes",)), Counted("turn_pct", "reception", (), ("turned:true",)),
    Counted("reception_control_pct", "reception"), Counted("dribble_pct", "dribble"), Counted("tackle_pct", "tackle"), Counted("save_pct", "save"),
    Counted("duel_pct", "duel"), Counted("duel_aerial_pct", "duel", (), ("duel_kind:aerial",)), Counted("duel_ground_pct", "duel", (), ("duel_kind:ground",)),
    Counted("shot_accuracy", "shot", ("goal", "saved")), Counted("shot_conversion", "shot", ("goal",)),
]
SPLITS = ("pass_forward_pct", "scan_pct", "turn_pct")   # reparten las acciones por cómo son, no por si salen bien

# Para completar una colección cuando las reglas no dan bastantes jugadas, en este orden.
HIGHLIGHTS: list[tuple[str, Any]] = [
    ("gol", lambda e: e["type"] == "shot" and e["outcome"] == "goal"),
    ("asistencia", lambda e: e["type"] == "pass" and trait(e, "assist") is True),
    ("pase clave", lambda e: e["type"] == "pass" and trait(e, "key") is True),
    ("tiro a puerta", lambda e: e["type"] == "shot" and e["outcome"] == "saved"),
    ("regate logrado", lambda e: e["type"] == "dribble" and e["outcome"] == "success"),
    ("recuperación", lambda e: e["type"] in ("recovery", "interception")),
    ("pase completado al último tercio", lambda e: e["type"] == "pass" and e["outcome"] == "success" and trait(e, "final_third") is True),
]


def answer(conn: sqlite3.Connection, question: str, match_ids: list[str], player_id: str | None = None, create_collection: bool = False,
           *, team_id: str | None = None) -> dict[str, Any]:
    """AssistantAnswer de types.ts. Con `team_id` y sin jugador habla ese equipo: «nosotros» son ellos y la respuesta sale de lo suyo."""
    if not match_ids:
        raise AppError("sin_partidos", "Elige al menos un partido para preguntar.")
    source = Source(conn, match_ids)
    if any(m["project_id"] != source.project_id for m in source.matches):
        raise AppError("partido_de_otro_proyecto", "Los partidos elegidos son de proyectos distintos.")
    if player_id:
        db.get(conn, "players", player_id)
        team_id = None
    if team_id:
        db.get(conn, "teams", team_id)
        if not any(team_id in (m["home_team_id"], m["away_team_id"]) for m in source.matches):
            raise AppError("equipo_no_valido", "Ese equipo no juega en ninguno de los partidos elegidos.", status=422)
    names = _Names(source, team_id)
    vocabulary = names.vocabulary()
    parsed, typos = language.parse(question, vocabulary), []
    if parsed.unused:
        text, typos = language.correct(question, parsed.unused, vocabulary)
        parsed = language.parse(text, vocabulary) if typos else parsed
    ask = _Question(source, names, parsed, player_id, create_collection, typos)
    understood = ask.resolve()
    return {
        "question": question, "understood": understood, "interpretation": ask.interpretation() if understood else [],
        "filters": ask.filters if understood else {"match_id": source.match_ids},
        "statements": ask.statements, "events": ask.events, "missing": ask.missing,
        "suggestions": [] if understood and ask.events else SUGGESTIONS, "created_collection_id": ask.collection_id,
    }


class _Names:
    """Quién y qué puede nombrar la pregunta: jugadores, equipos, etiquetas y vocabulario del proyecto."""

    def __init__(self, source: Source, team_id: str | None = None):
        conn, project = source.conn, source.project_id
        self.source, self.team_id = source, team_id
        self.players = {p["id"]: p for p in db.rows(conn, "SELECT * FROM players WHERE project_id=? ORDER BY created_at, id", (project,))}
        self.teams = {t["id"]: t for t in db.rows(conn, "SELECT * FROM teams WHERE project_id=?", (project,))}
        self.participations = db.rows(conn, "SELECT * FROM participations WHERE match_id IN (SELECT value FROM json_each(?))", (source.match_ids,))
        definitions = taxonomy.for_project(conn, project)
        self.types = {t["id"]: t for d in reversed(definitions) for t in d["types"]}
        self.attributes = {k: a for d in reversed(definitions) for k, a in d["attributes"].items()}
        self.outcomes = {k: v for d in reversed(definitions) for k, v in d["outcomes"].items()}
        self.base_types = {t["id"] for t in taxonomy.base()["types"]}

    def vocabulary(self) -> language.Vocabulary:
        playing = self.playing | {m["main_player_id"] for m in self.source.matches}
        names: dict[str, str] = {}
        parts: dict[str, set[str]] = {}
        for pid in (p for p in self.players if p in playing):
            full = language.normalise(self.players[pid]["name"])
            if full:
                names[full] = pid
            for word in full.split():
                parts.setdefault(word, set()).add(pid)
        for word, owners in parts.items():
            # El nombre o el apellido suelto vale si es de uno solo y no es una palabra que ya signifique otra cosa.
            if len(owners) == 1 and len(word) > 2 and word in language.parse(word).unused:
                names.setdefault(word, next(iter(owners)))
        clubs, parts = {}, {}
        for tid in dict.fromkeys(t for m in self.source.matches for t in (m["home_team_id"], m["away_team_id"]) if t):
            called = [language.normalise(self.teams[tid][k] or "") for k in ("name", "short_name")]
            clubs |= {n: tid for n in called if n and language.parse(n).unused}     # «Rival» o «Mi equipo» ya significan algo
            for word in {w for n in called for w in n.split()} - GENERIC:
                parts.setdefault(word, set()).add(tid)
        for word, owners in parts.items():      # «Blancos» basta para «Blancos (sintético)» si el otro no lo lleva también
            if len(owners) == 1 and len(word) > 2 and word not in names and not word.isdigit() and word in language.parse(word).unused:
                clubs.setdefault(word, next(iter(owners)))
        own = {self.own_team(m) for m in self.source.matches}
        numbers: dict[bool, dict[int, list[str]]] = {True: {}, False: {}}
        for p in self.participations:
            if p["number"] is not None and p["player_id"] not in (owners := numbers[p["team_id"] in own].setdefault(p["number"], [])):
                owners.append(p["player_id"])
        tags = {t for x in [*self.source.events, *self.source.sequences] for t in x["tags"]}
        return language.Vocabulary(
            players=names, teams=clubs, numbers=numbers[True], rival_numbers=numbers[False], tags={language.normalise(t): t for t in sorted(tags) if language.normalise(t)},
            types={language.normalise(t["label"]): i for i, t in self.types.items() if i not in self.base_types})

    def own_team(self, match: db.Row) -> str | None:
        sides = {"home": match["home_team_id"], "away": match["away_team_id"]}
        if self.team_id:
            return self.team_id if self.team_id in sides.values() else None
        return sides.get(match["own_side"]) or next((t for t in sides.values() if t and self.teams[t]["is_own"]), None)

    @cached_property
    def playing(self) -> set[str]:
        """Jugadores que constan en estos partidos: en la alineación o con algo etiquetado."""
        return {p["player_id"] for p in self.participations} | {e["player_id"] for e in self.source.events if e["player_id"]}

    def me(self) -> list[str]:
        """El jugador marcado como «Soy yo» si está en estos partidos o, si no, su jugador principal.

        Con uno que no jugó saldrían ceros que no son de nadie."""
        marked = [i for i, p in self.players.items() if p["is_me"]]
        main = list(dict.fromkeys(m["main_player_id"] for m in self.source.matches if m["main_player_id"]))
        return [i for i in marked if i in self.playing] or main or marked

    def speaks(self, subject: str | None) -> str | None:
        """Quién es el sujeto si se pregunta por un equipo: sin decirlo, el equipo; y «mis», la persona solo si juega en él."""
        if self.team_id is None or subject not in (None, "me"):
            return subject
        mine = {t for i in self.me() for t in (self.players[i]["team_id"], *(p["team_id"] for p in self.participations if p["player_id"] == i))}
        return "me" if subject and self.team_id in mine else "own_team"

    def value_label(self, key: str, value: str) -> str:
        attr = self.attributes.get(key, {})
        if value in ("true", "false"):
            return "Sí" if value == "true" else "No"
        return next((o["label"] for o in attr.get("options") or [] if o["id"] == value), DERIVED_VALUES.get(value, value))

    def attr_label(self, key: str) -> str:
        return self.attributes.get(key, {}).get("label") or DERIVED[key]


EXPOSURE = (("played_minutes", "Minutos jugados"), ("recorded_minutes", "Minutos grabados"), ("visible_minutes", "Minutos visibles"),
            ("reliable_minutes", "Minutos con identidad fiable"), ("reviewed_minutes", "Minutos revisados"))
# Lo que sale de las coordenadas y no se puede marcar a mano no está en la taxonomía.
DERIVED = {"lane": "Carril", "length": "Longitud"}
DERIVED_VALUES = {"left": "Izquierda", "right": "Derecha", "short": "Corto", "long": "Largo"}


class _Question:
    def __init__(self, source: Source, names: _Names, parsed: Parsed, player_id: str | None, create: bool, typos: list[tuple[str, str]]):
        self.source, self.names, self.q, self.create, self.typos = source, names, parsed, create, typos
        self.requested_player = player_id
        self.statements: list[Statement] = []
        self.missing: list[Statement] = []
        self.events: list[db.Row] = []
        self.collection_id: str | None = None
        self.filters: dict[str, Any] = {}
        self.matches = [match_ref(m) for m in source.matches]
        self.player_ids: list[str] = []
        self.team_ids: list[str] = []
        self.receiver_ids: list[str] = []
        self.found: list[db.Row] = []       # todas las jugadas que cumplen, antes de recortar
        self.aside: dict[str, list[db.Row]] = {}    # por métrica, las que se parecen a lo que se pide y ella no cuenta
        self.measured = ""                  # en un porcentaje, qué se mide
        self._scopes: dict[str, Scope] = {}

    # ── De la pregunta a los filtros ──
    def resolve(self) -> bool:
        """Contesta y devuelve si se ha entendido la pregunta."""
        q = self.q
        if q.unsupported:
            self._need(q.unsupported, UNSUPPORTED[q.unsupported])
            return False
        named = bool(q.types or q.attrs or q.outcomes or q.tags or q.everything)
        needs_things = {"show": named, "count": named, "after": bool(q.types), "pct": bool(q.types or q.attrs) or not q.unused,
                        "repeats": bool(q.types or q.tags or q.keywords or not q.unused)}
        if q.intent is None or not needs_things.get(q.intent, True):
            return False
        self._who()
        self._filters()
        if not self.missing:
            getattr(self, f"_{q.intent}")()
            self._own_up()
        return True

    def _own_up(self) -> None:
        """Lo que la respuesta no dice por sí sola: qué parte de la pregunta no se ha usado y a qué jugadas exactas se refiere."""
        if self.q.unused and (first := (self.statements or self.missing)[:1]):
            first[0]["text"] += f" No sé filtrar por {listing([f'«{w}»' for w in self.q.unused])}: esto es sin tenerlo en cuenta."
        # Si la lista de eventos no sabe repetir el filtro (receptor, medio campo, lo que cuenta una métrica), van las jugadas una a una.
        if self.found and {e["id"] for e in self.found} != {e["id"] for e in self._listed(self.filters)}:
            self.filters = {"match_id": self.source.match_ids, "ids": [e["id"] for e in self.found]}

    def _who(self) -> None:
        q, names = self.q, self.names
        subject = names.speaks(q.subject)
        if q.doubt:
            self._need("shirt", q.doubt)
        if q.receiver:
            self.receiver_ids = names.me() if q.receiver == "me" else [q.receiver]
            if not self.receiver_ids:
                self._need("me", WHO_ARE_YOU)
        if subject == "me":
            self.player_ids = names.me()
            if not self.player_ids:
                self._need("me", WHO_ARE_YOU)
        elif subject == "player":
            self.player_ids = [q.player_id]
        elif subject == "team":
            self.team_ids = list(q.team_ids)
        elif q.against and q.subject is None and not self.requested_player:       # «tiros contra Blancos» son del otro
            sides = [(m["home_team_id"], m["away_team_id"]) for m in self.source.matches]
            self.team_ids = list(dict.fromkeys(t for s in sides for t in s if t and t not in q.against and set(s) & set(q.against)))
        elif subject in ("own_team", "rival"):
            for m in self.source.matches:
                own = names.own_team(m)
                team = own if subject == "own_team" else next((t for t in (m["home_team_id"], m["away_team_id"]) if t and t != own), None) if own else None
                if team and team not in self.team_ids:
                    self.team_ids.append(team)
            if not self.team_ids:
                self._need("team", "No sé qué equipo es el tuyo. Elígelo en Configurar para poder separar a tu equipo del rival.")
        elif self.requested_player:
            self.player_ids = [self.requested_player]
        # Contra quién solo se sabe filtrar eligiendo los partidos: si alguno de los elegidos es contra otro, se dice.
        q.unused += [f"contra {names.teams[t]['name']}" for t in q.against if any(t not in (m["home_team_id"], m["away_team_id"]) for m in self.source.matches)]

    def _filters(self) -> None:
        q = self.q
        f: dict[str, Any] = {"match_id": self.source.match_ids, "review_status": ["confirmed", "corrected"]}
        for key, value in (("type", q.types), ("outcome", q.outcomes), ("attr", q.attrs), ("tag", q.tags if q.intent != "repeats" else []),
                           ("player_id", self.player_ids), ("team_id", self.team_ids)):
            if value:
                f[key] = value
        if q.periods:
            if chosen := [p["id"] for m in self.source.match_ids for p in self.source.timelines[m].periods if p["kind"] in q.periods]:
                f["period_id"] = chosen
            need = all if q.intent == "compare" else any  # para comparar hacen falta las dos
            without = [m for m in self.source.matches if not need(k in {p["kind"] for p in self.source.timelines[m["id"]].periods} for k in q.periods)]
            if without:
                which = listing([PERIOD_LABELS[k] for k in q.periods])
                self._need("period", f"En {listing([m['title'] for m in without])} falta marcar en el vídeo dónde empieza y acaba: {which}. Márcalo en Configurar.", [match_ref(m) for m in without])
        if q.minutes:
            self._minutes_range(f)
        self.filters = f

    def _minutes_range(self, f: dict[str, Any]) -> None:
        """Minutos de partido a tiempo de vídeo. Solo si caen en un mismo vídeo de un único partido."""
        lo, hi = ((None if m is None else m * 60) for m in self.q.minutes)
        spans = []
        for tl in self.source.timelines.values():
            for s in tl.play:
                start = tl.match_seconds(s["period_id"], s["period_start_s"] or 0.0)
                a, b = max(start, lo or 0.0), min(start + s["t_end"] - s["t_start"], math.inf if hi is None else hi)
                if b - a > EPS:
                    spans.append((s["asset_id"], s["t_start"] + a - start, s["t_start"] + b - start))
        assets = {a for a, _, _ in spans}
        if len(self.source.matches) == 1 and len(assets) == 1:
            f["asset_id"] = assets.pop()
            f["t_from"], f["t_to"] = min(a for _, a, _ in spans), max(b for _, _, b in spans)
        else:
            self._need("minutes", "Ese intervalo de minutos no está en un único vídeo de un solo partido. Pregunta por un partido y por un tramo que se haya grabado.")

    @staticmethod
    def _start(where: str, text: str) -> str:
        """Con varios partidos, cada frase empieza por el suyo."""
        return where + text if where else text[:1].upper() + text[1:]

    def _need(self, id_: str, text: str, refs: list[dict[str, Any]] | None = None) -> None:
        self.missing.append(statement(f"missing:{id_}", text, self.matches if refs is None else refs, "missing"))

    def _say(self, id_: str, text: str, refs: list[dict[str, Any]], tone: str = "neutral") -> None:
        self.statements.append(statement(id_, text, refs, tone))

    def load(self, **changes: Any) -> list[db.Row]:
        """Eventos que cuentan con los filtros de la respuesta, cambiando alguno. None quita el filtro."""
        f = {k: v for k, v in {**self.filters, **changes}.items() if v is not None}
        return [e for e in self._listed(f) if self._fits(e)]

    def _listed(self, filters: dict[str, Any]) -> list[db.Row]:
        """Lo que da la lista de eventos con esos filtros, solo lo que cuenta."""
        return [e for e in events_mod.load(self.source.conn, filters=filters) if e["counts"]]

    def _fits(self, e: db.Row) -> bool:
        """Lo que la pregunta pide y la lista de eventos no sabe filtrar: medio campo y receptor."""
        if self.q.half and self._in_half(e) is not True:
            return False
        return not self.receiver_ids or any(p["role"] == "receiver" and p["player_id"] in self.receiver_ids for p in e["participants"])

    def _in_half(self, e: db.Row) -> bool | None:
        match = next(m for m in self.source.matches if m["id"] == e["match_id"])
        dims = geometry.field_dims(match)
        return derived.in_zone(self.q.half, e["attack_x"], e["attack_y"], match, dims, self.source.criteria) if dims and e["attack_x"] is not None else None

    # ── Las mismas cuentas que Datos ──
    def _spec(self, type_id: str | None, among: list[Counted] = COUNTS) -> Counted | None:
        """La métrica que cuenta esto. Gana la que explica más de la pregunta: lo que no explique se filtra después."""
        q = self.q
        if type_id is None:
            return INTERVENTIONS if "intervenc" in q.text and not (q.attrs or q.outcomes or q.tags) else None

        def fits(c: Counted) -> bool:
            traits = {k: v for k, v in self._attrs().items() if k in {a.partition(":")[0] for a in c.attrs}}
            same = set(c.attrs) == {f"{k}:{v}" for k, vs in traits.items() for v in vs}
            return c.type == type_id and same and (not c.outcomes or set(c.outcomes) == set(q.outcomes) or bool(c.attrs and not q.outcomes))
        return max(filter(fits, among), key=lambda c: 2 * len(c.attrs) + len(c.outcomes), default=None)

    def compute(self, metric_id: str) -> list[db.Row]:
        """La métrica tal como la calcula Datos, para cada jugador o equipo de la pregunta."""
        who = [{"player_id": p} for p in self.player_ids] or [{"team_id": t} for t in self.team_ids] or [{}]
        return [engine.value(metric_id, self._scope(zone=self.q.half, **w)) for w in who]

    def find(self, types: list[str] | None = None) -> list[db.Row]:
        """Las jugadas por las que se pregunta. Si Datos las cuenta con una métrica, son las suyas: la misma pregunta no puede dar dos cifras."""
        found: dict[str, db.Row] = {}
        for type_id in types or self.q.types or [None]:
            plain = self.load(type=[type_id]) if type_id else self.load()
            spec = self._spec(type_id)
            if spec is None or spec.metric is None:
                found |= {e["id"]: e for e in plain}
                continue
            rows = [m for m in self.compute(spec.metric) if m["value"] is not None]
            counted = list({i: None for m in rows for i in m["event_ids"]})
            rest = [a for a in self.q.attrs if a not in spec.attrs]
            # De quién es ya lo ha decidido la métrica: en una asistencia sin pase marcado, el evento es el gol de otro.
            same = {"type": None, "player_id": None, "team_id": None, "attr": rest or None, **({"outcome": None} if spec.outcomes else {})}
            found |= {e["id"]: e for e in (self.load(ids=counted, **same) if counted else [])}
            if rows and type_id in ("pass", "shot") and (out := [e for e in plain if e["id"] not in counted]):
                self.aside[spec.metric] = out
        order = {e["id"]: i for i, e in enumerate(self.source.events)}
        return sorted(found.values(), key=lambda e: order[e["id"]])

    # ── Decir lo entendido ──
    def interpretation(self) -> list[dict[str, str]]:
        q, names = self.q, self.names
        rows = [("Pregunta", INTENT_LABELS[q.intent])]
        rows.append(("Qué", listing([names.types[t]["label"] for t in q.types]) if q.types else "Todas las acciones" if q.intent in ("show", "count") else ""))
        if q.then_types:
            rows.append(("Que lleva a", listing([names.types[t]["label"] for t in q.then_types])))
        rows.append(("Se mide", self.measured))
        rows.append(("Resultado", listing([names.outcomes.get(o, o) for o in q.outcomes])))
        rows += [(names.attr_label(key), listing([names.value_label(key, v) for v in values])) for key, values in self._attrs().items()]
        rows.append(("Etiqueta", listing(q.tags)))
        rows.append(("Lo recibe", listing([names.players[p]["name"] for p in self.receiver_ids])))
        rows.append(("Dónde", HALVES.get(q.half, "").capitalize()))
        if self.player_ids:
            who = listing([names.players[p]["name"] for p in self.player_ids if p in names.players])
            # Hay un «Soy yo», pero no está en este partido: «mis» no puede referirse a esa persona.
            other = q.subject == "me" and any(p["is_me"] for p in names.players.values()) and not any(names.players[p]["is_me"] for p in self.player_ids)
            rows.append(("Jugador", f"{who}, el principal del partido" if other else who))
        elif self.team_ids:
            rows.append(("Equipo", listing([names.teams[t]["name"] for t in self.team_ids])))
        else:
            rows.append(("Jugador", "Todos"))
        rows.append(("Parte", listing([PERIOD_LABELS[p] for p in q.periods])))
        if q.minutes:
            lo, hi = q.minutes
            rows.append(("Minutos", f"{num(lo or 0)} a {num(hi)}" if hi is not None else f"desde el {num(lo or 0)}"))
        if q.intent == "after":
            rows.append(("Ventana", f"{num(self.window)} s después"))
        if q.limit is not None:
            rows.append(("Cuántas", str(q.limit)))
        rows.append(("Partidos", listing([m["title"] for m in self.source.matches])))
        rows.append(("Leído como", listing([f"«{right}» donde pone «{wrong}»" for wrong, right in self.typos])))
        rows.append(("No lo he tenido en cuenta", ", ".join(q.unused)))
        return [{"label": k, "value": v} for k, v in rows if v]

    @property
    def window(self) -> float:
        """Segundos que se miran después. «Pierdo tras recibir» usa el margen del informe: si no, uno dice 2 y otro 9."""
        return self.q.window_s or (rules.FOLLOW_S if self.q.own_target else AFTER_S)

    def _attrs(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for item in self.q.attrs:
            key, _, value = item.partition(":")
            out.setdefault(key, []).append(value)
        return out

    def noun(self, n: int, plain: bool = False) -> str:
        """«3 recepciones»; sin un tipo único, «3 acciones». `plain`: el tipo a secas, «tiros» y no «goles»."""
        if len(self.q.types) > 1:
            return count(n, "acción", "acciones")
        type_id = next(iter(self.q.types), None)
        spec = None if plain else self._spec(type_id)
        label = spec.noun if spec and spec.noun else self.names.types[type_id]["label"].lower() if type_id else "acción"
        return count(n, label, plural_of(label))

    def qualities(self) -> str:
        """Condiciones de la pregunta: « de Nico Vega con orientación corporal «De espaldas» en la 1ª parte»."""
        names = self.names
        who = [names.players[p]["name"] for p in self.player_ids if p in names.players] or [names.teams[t]["name"] for t in self.team_ids]
        said = [f"de {listing(who)}"] if who else []
        if self.receiver_ids:
            said.append(f"para {listing([names.players[p]['name'] for p in self.receiver_ids])}")
        spec = self._spec(self.q.types[0]) if len(self.q.types) == 1 else None
        named = spec if spec and spec.noun else None        # «goles» ya dice el resultado
        for key, values in self._attrs().items():
            if not (named and f"{key}:{values[0]}" in named.attrs):
                said.append(f"con {self._trait_text(key, values)}")
        if self.q.outcomes and not (named and named.outcomes):
            said.append(f"con resultado {either([f'«{names.outcomes.get(o, o)}»' for o in self.q.outcomes])}")
        if self.q.tags:
            said.append(f"con la etiqueta {either([f'«{t}»' for t in self.q.tags])}")
        if self.q.half:
            said.append(f"en {HALVES[self.q.half]}")
        if self.q.periods:
            said.append(f"en la {listing([PERIOD_LABELS[p] for p in self.q.periods])}")
        return "".join(f" {s}" for s in said)

    def _trait_text(self, key: str, values: list[str]) -> str:
        """«orientación corporal «De espaldas»»; si es de sí o no, ««Peligrosa» marcado»."""
        label = self.names.attr_label(key)
        return f"«{label}» marcado" if values == ["true"] else f"{label.lower()} {either([f'«{self.names.value_label(key, v)}»' for v in values])}"

    # ── Qué puede faltar ──
    def _scope(self, *, player_id: str | None = None, team_id: str | None = None, zone: str | None = None) -> Scope:
        """Los partidos y partes de la pregunta para un sujeto. Leer un partido entero es lo que más tarda: se hace una vez para todas sus métricas."""
        query = {"match_ids": self.source.match_ids, "period_ids": self.filters.get("period_id"), "player_id": player_id, "team_id": team_id, "zone": zone}
        key = repr(query)
        if key not in self._scopes:
            self._scopes[key] = load_scope(self.source.conn, query)
        return self._scopes[key]

    @cached_property
    def scope(self) -> Scope:
        """Los mismos partidos, partes y sujeto que se le piden al motor de métricas."""
        return self._scope(player_id=self.player_ids[0] if len(self.player_ids) == 1 else None, team_id=self.team_ids[0] if len(self.team_ids) == 1 else None)

    @cached_property
    def reviewed(self) -> tuple[float, float]:
        """(minutos revisados para lo que se pregunta, minutos que habría que revisar)."""
        needs = [need for m in self._metrics() for need in m.needs]
        needs += [("self", (self.names.types[t]["family"],)) for t in self.q.types if not ((spec := self._spec(t)) and spec.metric)]
        coverage = self.scope.coverage(tuple(dict.fromkeys(needs)) or (("self", ("participation", "pass", "attack", "defence")),))
        return coverage.observed_s / 60, coverage.scope_s / 60

    def _metrics(self) -> list[Metric]:
        """Las métricas de Datos que cuentan lo que se pregunta."""
        return [REGISTRY[spec.metric] for t in self.q.types or [None] if (spec := self._spec(t)) and spec.metric]

    @property
    def complete(self) -> bool:
        seen, total = self.reviewed
        parts_known = all(tl.play for tl in self.source.timelines.values())  # sin partes marcadas no se sabe si está todo el partido
        return parts_known and total > 0 and seen >= total * self.source.criteria["coverage_complete"]

    def _gaps(self) -> None:
        """Etiquetas a medias que podrían cambiar la respuesta."""
        if short := " ".join(dict.fromkeys(text for m in self._metrics() if (text := engine.goals_missing(m, self.scope)))):
            self._need("goals", short)
        if self.q.half and (blank := [e for e in self._listed(self.filters) if self._in_half(e) is None]):
            self._need("half", f"En {self.noun(len(blank))} no consta en qué campo ocurre. Marca la posición en el campo y el sentido de ataque de cada parte.", event_refs(blank))
        if self.receiver_ids and (blank := [e for e in self._listed(self.filters) if e["outcome"] == "success" and not any(p["role"] == "receiver" for p in e["participants"])]):
            self._need("receiver", f"En {count(len(blank), 'pase completado', 'pases completados')} no consta quién lo recibe. Añádelo en el evento.", event_refs(blank))
        for key in self._attrs():
            others = [a for a in self.q.attrs if not a.startswith(f"{key}:")]
            blank = [e for e in self.load(attr=others or None) if trait(e, key) is None]
            if blank and self.q.types:
                label = self.names.attr_label(key).lower()
                self._need(f"attr:{key}", f"En {self.noun(len(blank), plain=True)} no consta «{label}». Al completarlo puede cambiar la respuesta.", event_refs(blank))
        if self.q.outcomes and (blank := [e for e in self.load(outcome=None) if e["outcome"] in (None, "unknown")]):
            self._need("outcome", f"{self.noun(len(blank), plain=True)} sin resultado conocido. Al marcarlo puede cambiar la respuesta.", event_refs(blank))
        if self.player_ids and (blank := [e for e in self.load(player_id=None) if e["player_id"] is None and e["family"] != "context"]):
            self._need("player", f"{self.noun(len(blank))} sin jugador asignado. Asígnalo si alguna es suya.", event_refs(blank))
        waiting = [e for e in events_mod.load(self.source.conn, filters={**self.filters, "review_status": ["proposed"]}) if not e["is_replay"] and not e["clock"]["in_replay"] and self._fits(e)]
        if waiting:
            self._need("proposed", f"El análisis propone {self.noun(len(waiting))} más, sin confirmar. No cuenta hasta que se revise.", event_refs(waiting))

    def _coverage_note(self) -> None:
        seen, total = self.reviewed
        if not self.complete:
            self._need("coverage", f"Se han marcado como revisados {num(seen)} de {num(total)} min para este tipo de acción, así que puede haber más sin etiquetar.")

    def _nothing(self) -> None:
        """Sin resultados: distingue un cero observado de algo sin revisar."""
        several = [plural_of(self.names.types[t]["label"].lower()) for t in self.q.types[1:] and self.q.types]
        what = (" ni ".join(several) or self.noun(0).removeprefix("0 ")) + self.qualities()
        self._tell_aside()
        if self.complete and not self.missing and not self.q.unused:    # con palabras sin usar no se sabe si el cero es de lo que se pregunta
            self._say("zero", f"No hay {what}. Los minutos por los que preguntas están revisados enteros, así que es un cero observado.", self.matches)
        else:
            self._need("none", f"No hay {what} entre lo etiquetado.")
            self._coverage_note()

    # ── Enseñar y contar ──
    def _show(self) -> None:
        found = self.found = self.find()
        self._gaps()
        if not found:
            return self._nothing()
        chosen = self._cut(found)
        self.events = chosen
        verb = "Hay" if len(chosen) == len(found) else f"Te enseño {len(chosen)} de"
        self._say("found", f"{verb} {self.noun(len(found))}{self.qualities()}: {moments(chosen, self.source.titles)}.", event_refs(chosen))
        self._tell_aside()
        if self.q.per:
            self._tell_rate()
        if len({e["type"] for e in found}) > 1:
            by_type = Counter(e["type_label"] for e in found)
            self._say("by_type", f"Por tipo: {listing([f'{k.lower()} ({n})' for k, n in by_type.most_common()])}.", event_refs(found))
        by_player = Counter(e["player_name"] for e in found if e["player_name"])
        if not self.player_ids and len(by_player) > 1:
            unnamed = f"; sin jugador ({len(found) - sum(by_player.values())})" if sum(by_player.values()) < len(found) else ""
            self._say("by_player", f"Por jugador: {listing([f'{k} ({n})' for k, n in by_player.most_common()])}{unnamed}.", event_refs(found))
        self._coverage_note()

    _count = _show

    def _tell_aside(self) -> None:
        """Lo que la persona ve etiquetado y Datos no cuenta: se dice, con la definición de la métrica."""
        for metric_id, out in self.aside.items():
            m = REGISTRY[metric_id]
            self._say(f"aside:{metric_id}", f"{count(len(out), 'jugada parecida no entra', 'jugadas parecidas no entran')} en «{m.name}»: {moments(out, self.source.titles)}. {m.definition}", [metric_ref({"id": m.id, "name": m.name}), *event_refs(out)])

    def _tell_rate(self) -> None:
        """«Por partido»: la tasa de Datos, que se calcula sobre los minutos revisados."""
        q = self.q
        spec = self._spec(q.types[0]) if len(q.types) == 1 else None
        whole = spec and spec.metric and set(q.attrs) <= set(spec.attrs) and (spec.outcomes or not q.outcomes) and not (q.tags or q.minutes or self.receiver_ids)
        rows = self.compute(spec.metric) if whole else []
        rate = rows[0]["rate"] if len(rows) == 1 else None
        if rate and rate["value"] is not None:
            self._say("rate", f"Son {num(rate['value'])} {rate['label']}.", [metric_ref(rows[0])])
        else:
            self._need("rate", f"No se puede dar por partido. {rate['label']}." if rate else "No se puede dar por partido: hacen falta minutos revisados y una pregunta que coincida con una métrica de Datos.")

    def _cut(self, found: list[db.Row]) -> list[db.Row]:
        """Aplica «tres», «las últimas dos»… Si el número se daba por sabido y no cuadra, lo dice y no recorta."""
        q = self.q
        if q.limit is None:
            return found
        if q.presumed:
            if q.limit != len(found):
                self._need("presumed", f"Preguntas por {q.limit} y hay {self.noun(len(found))}{self.qualities()} entre lo etiquetado. Uso todas.", event_refs(found))
            return found
        return found[-q.limit:] if q.order == "last" else found[:q.limit]

    # ── Qué pasó después ──
    def _after(self) -> None:
        found = self.found = self.find()
        self._gaps()
        if not found:
            return self._nothing()
        anchors = self._cut(found)
        if self.q.then_types:
            return self._leads_to(anchors)
        window = self.window
        pairs = [(a, *self._next(a, window)) for a in anchors]
        answered = [(a, hit) for a, hit, _ in pairs if hit]
        blank = [a for a, hit, _ in pairs if hit is None]
        what = self.noun(len(anchors)) + self.qualities()
        if len(anchors) > 1 and answered:
            kinds = Counter(hit["type_label"].lower() for _, hit in answered)
            theirs = sum(1 for _, hit, rival in pairs if hit is None and rival)
            rest = (f"; en {theirs} solo consta lo que hace el rival" if theirs else "") + (f"; en {len(blank) - theirs} no hay nada etiquetado" if len(blank) > theirs else "")
            self._say("after:summary", f"Tras {what}, lo siguiente que hace el equipo en {num(window)} s: {listing([f'{k} ({n})' for k, n in kinds.most_common()])}{rest}.",
                      event_refs([*(e for pair in answered for e in pair), *blank]))
        for a, hit, rival in pairs:
            self._tell(a, hit, rival)
        if unknown := [a for a in blank if a["team_id"] is None]:
            self._need("after:team", f"{self.noun(len(unknown))} sin equipo asignado ({moments(unknown, self.source.titles)}): no se sabe cuál es la acción siguiente de su equipo.", event_refs(unknown))
        if empty := [a for a in blank if a["team_id"]]:
            self._need("after:empty", f"En {self.noun(len(empty))} no hay ninguna acción de su equipo etiquetada en los {num(window)} s siguientes: {moments(empty, self.source.titles)}. Abre el vídeo y etiqueta qué hizo el equipo.", event_refs(empty))
        self.events = list({e["id"]: e for a, hit, _ in pairs for e in (a, hit) if e}.values())
        self._coverage_note()

    def _next(self, a: db.Row, window: float) -> tuple[db.Row | None, list[db.Row]]:
        """(primera acción del equipo tras `a`, lo que hace el rival antes de ella)."""
        side = "team_id" if a["team_id"] else "player_id"  # sin equipo asignado, solo consta que el mismo jugador es de los suyos
        gone = a["type"] == "loss" or a["outcome"] in (*rules.MISSED, "fail")
        rival: list[db.Row] = []
        for e in following(self.source.events, a, window):
            if gone and e["player_id"] and e["player_id"] == a["player_id"] and e["type"] not in rules.BALL_WON and e["t"] - a["t"] <= SAME_ACTION_S:
                continue    # el pase cortado o el regate fallido con el que perdió el balón: es la causa, no lo que pasó después
            if a[side] and e[side] == a[side]:
                return e, rival
            elif a["team_id"] and e["team_id"] and e["family"] != "context":
                rival.append(e)
        return None, rival

    def _tell(self, a: db.Row, hit: db.Row | None, rival: list[db.Row]) -> None:
        """Una frase por jugada."""
        rival = rival[:2]
        said = [self._told(e, a, "del rival") for e in rival]
        if hit:
            who = "del mismo jugador" if hit["player_id"] and hit["player_id"] == a["player_id"] else f"de {hit['player_name']}" if hit["player_name"] else "del equipo"
            said.append(self._told(hit, a, who))
        marked = trait(a, "team_response")
        if not said and not marked:
            return
        title = f" ({self.source.titles[a['match_id']]})" if len(self.source.matches) > 1 else ""
        start = f"{a['clock']['label']}{title}, {a['type_label'].lower()}"
        note = f" Marcaste: «{self.names.value_label('team_response', marked)}»." if marked else ""
        self._say(f"after:{a['id']}", f"{start}{': ' if said else ''}{'; '.join(said)}.{note}", event_refs([a, *rival, *([hit] if hit else [])]))

    def _leads_to(self, anchors: list[db.Row]) -> None:
        """«¿Cuántas veces pierdo el balón después de recibir?». Cada acción buscada cuenta una vez, con la jugada previa más cercana."""
        q = self.q
        window = self.window
        pairs = rules.leads_to(self.source.events, anchors, tuple(q.then_types), window, own=q.own_target)
        target = either([self.names.types[t]["label"].lower() for t in q.then_types])
        what = self.noun(len(anchors)) + self.qualities()
        if not pairs:
            self._say("after:none", f"0 de {what} acaban en {target} en menos de {num(window)} s, entre lo etiquetado.", event_refs(anchors))
        else:
            starts = [a for a, _ in pairs]
            self._say("after:summary", f"{len(pairs)} de {what} {'acaba' if len(pairs) == 1 else 'acaban'} en {target} en menos de {num(window)} s: {moments(starts, self.source.titles)}.",
                      event_refs([e for pair in pairs for e in pair]))
            for a, hit in pairs:
                self._tell(a, hit, [])
        self.events = list({e["id"]: e for pair in pairs for e in pair}.values())
        self._coverage_note()

    def _told(self, e: db.Row, since: db.Row, who: str) -> str:
        """«recuperación de Nico Vega, 4 s después»."""
        outcome = f" «{self.names.outcomes.get(e['outcome'], e['outcome'])}»" if e["outcome"] not in (None, "unknown") else ""
        return f"{e['type_label'].lower()} {who}{outcome}, {num(e['t'] - since['t'])} s después"

    # ── Minutos ──
    def _minutes(self) -> None:
        team = self.team_ids[0] if (self.names.team_id or self.q.team_ids) and self.team_ids else None
        player = None if team else next(iter(self.player_ids or self.names.me()), None)
        self.player_ids = [player] if player else []
        name = self.names.players[player]["name"] if player else None
        for m in self.source.matches:
            periods = [p for p in self.filters.get("period_id") or [] if p in self.source.timelines[m["id"]].period_by_id] or None
            x = engine.exposure(self.source.conn, m["id"], player, periods, team)
            refs = [match_ref(m), *(metric_ref({"id": i, "name": n}, m["id"]) for i, n in EXPOSURE)]
            where = f"{m['title']}: " if len(self.source.matches) > 1 else ""
            recorded, seen = x["recorded_min"], x["visible_min"]
            if seen is not None:
                share = f" ({num(100 * seen / recorded, 0)} %)" if recorded else ""
                self._say(f"visible:{m['id']}", f"{where}{name} sale en imagen {num(seen)} de {num(recorded)} min grabados{share}.", refs)
                self._say(f"reliable:{m['id']}", self._start(where, f"de ese tiempo, {num(x['reliable_min'] or 0)} min son fiables: sin tramos estimados ni de baja calidad."), refs)
            else:
                self._say(f"recorded:{m['id']}", self._start(where, f"hay {num(recorded)} min de juego grabados y {num(x['reviewed_min'])} revisados."), refs)
                if player:
                    self._need(f"visible:{m['id']}", self._start(where, f"no se sabe cuántos de esos minutos sale {name} en imagen: nadie lo ha identificado en el vídeo. Analiza el vídeo y selecciónalo en el editor."), [match_ref(m)])
                elif team:
                    self._need(f"player:{m['id']}", self._start(where, "los minutos visibles son de cada jugador, no del equipo. Elige uno para saber cuánto sale en imagen."), [match_ref(m)])
                else:
                    self._need(f"player:{m['id']}", self._start(where, "para saber los minutos visibles hace falta un jugador. Marca «Soy yo» en tu ficha o elige el jugador principal del partido."), [match_ref(m)])
            if x["played_min"] is not None:
                self._say(f"played:{m['id']}", self._start(where, f"jugó {num(x['played_min'])} min."), refs)
            known = [p for p in x["by_period"] if p["recorded_min"]]
            if len(known) > 1:
                parts = [f"{p['name']}, {num(p['visible_min']) + ' de ' if p['visible_min'] is not None else ''}{num(p['recorded_min'])} min" for p in known]
                what = "en imagen de lo grabado" if seen is not None else "grabado"
                self._say(f"periods:{m['id']}", self._start(where, f"{what}: {'; '.join(parts)}."), refs)

    # ── Dónde se repite ──
    def _repeats(self) -> None:
        """Busca la palabra en etiquetas y patrones guardados. Si no la hay, reparte ese tipo de acción por zonas."""
        wanted = {_stem(w) for w in self.q.keywords} | {_stem(w) for t in self.q.tags for w in language.normalise(t).split()}
        found: dict[str, tuple[str, list[dict[str, Any]], list[db.Row]]] = {}
        only = self.team_ids if self.names.team_id or self.q.team_ids else []
        for tag in dict.fromkeys(t for x in [*self.source.sequences, *self.source.events] for t in x["tags"]):
            if tag in self.q.tags or (not self.q.tags and wanted & {_stem(w) for w in language.normalise(tag).split()}):
                events, sequences = ([x for x in found if not only or x["team_id"] in only] for found in tagged(self.source, tag))
                refs = sorted([*map(sequence_ref, sequences), *event_refs(events)], key=lambda r: (self.source.match_ids.index(r["match_id"]), r["asset_id"] or "", r["t"]))
                found.setdefault(fold(tag), (tag, refs, events))
        teams = set(only) or {t for m in self.source.matches for t in (m["home_team_id"], m["away_team_id"]) if t}
        for p in (p for t in sorted(teams) for p in patterns.of_team(self.source.conn, t)):
            if fold(p["tag"] or "") not in found and wanted & {_stem(w) for w in language.normalise(f"{p['title']} {p['tag'] or ''}").split()}:
                found.setdefault(p["id"], (p["title"], patterns.observe(self.source, p).refs, []))
        found = {k: v for k, v in found.items() if v[1]}
        said = {_stem(w) for name, _, _ in found.values() for w in language.normalise(name).split()}
        self.q.unused = [w for w in self.q.unused if _stem(w) not in said]
        for key, (name, refs, events) in found.items():
            where = Counter(r["match_id"] for r in refs)
            matches = f" en {len(where)} de {count(len(self.source.matches), 'partido')}" if len(self.source.matches) > 1 else ""
            self._say(f"repeats:{key}", f"«{name}» aparece {len(refs)} {'vez' if len(refs) == 1 else 'veces'}{matches}: {listing([r['label'].split(' · ')[0] for r in refs])}.{self._zones(events)}", refs)
        if found:
            ids = {r["id"] for _, refs, _ in found.values() for r in refs if r["kind"] == "event"}
            self.events = [e for e in self.source.events if e["id"] in ids]
            self.filters = {"match_id": self.source.match_ids, "review_status": ["confirmed", "corrected"], "tag": [name for name, _, _ in found.values()], **({"team_id": only} if only else {})}
            return
        if self.q.types:
            self.events = self.found = self.find()
            if self.events:
                spread = self._zones(self.events) or " Ninguna tiene zona: márcala, o pon la posición en el campo, para saber dónde ocurren."
                self._say("spread", f"Hay {self.noun(len(self.events))}{self.qualities()}: {moments(self.events, self.source.titles)}.{spread}", event_refs(self.events))
        self._need("tag", "Ninguna etiqueta ni patrón guardado coincide con la pregunta. Pon la misma etiqueta a las jugadas que se parezcan y podré decirte dónde se repiten.")
        self._coverage_note()

    def _zones(self, events: list[db.Row]) -> str:
        known = Counter(z for e in events if (z := trait(e, "zone")))
        if not known:
            return ""
        blank = len(events) - sum(known.values())
        parts = [f"{self.names.value_label('zone', z).lower()} ({n})" for z, n in known.most_common()]
        return f" Por zona: {listing(parts)}{f'; sin zona ({blank})' if blank else ''}."

    # ── Comparar partes y porcentajes ──
    def _compare(self) -> None:
        kinds, small = self.q.periods, []
        for type_id in self.q.types or ["reception", "pass", "loss", "recovery"]:
            spec = self._spec(type_id)
            label = (spec.noun if spec and spec.noun else self.names.types[type_id]["label"]).capitalize()
            found = self.find([type_id])
            by_kind = {k: [e for e in found if self._kind_of(e) == k] for k in kinds}
            self.events += found
            text = "; ".join(f"{PERIOD_LABELS[k]}, {len(v)}" for k, v in by_kind.items())
            if found:
                self._say(f"compare:{type_id}", f"{plural_of(label)}: {text}.", event_refs(found))
                if len(found) < self.source.criteria["small_sample_n"]:
                    small.append(plural_of(label).lower())
            elif self.q.types:
                self._nothing()
        self.found = self.events if self.q.types else []
        ratios = {k: self._reviewed_share(k) for k in kinds}
        listed = "; ".join(f"{PERIOD_LABELS[k]}, {num(a)} de {num(b)} min" for k, (a, b) in ratios.items())
        self._say("compare:coverage", f"Minutos revisados: {listed}.", self.matches)
        shares = [a / b if b else 0.0 for a, b in ratios.values()]
        if max(shares) - min(shares) > self.source.criteria["compare_coverage_gap"]:
            self._need("compare", "Las dos partes no están igual de revisadas, así que sus recuentos no se pueden comparar todavía. Termina de revisar la que falta.")
        else:
            self._coverage_note()
        if small:
            self._say("compare:small", f"Muestra pequeña en {listing(small)}: la diferencia puede ser casualidad.", event_refs(self.events), "review")

    def _kind_of(self, e: db.Row) -> str | None:
        period = self.source.timelines[e["match_id"]].period_by_id.get(e["clock"]["period_id"])
        return period["kind"] if period else None

    def _reviewed_share(self, kind: str) -> tuple[float, float]:
        seen = total = 0.0
        for m in self.source.matches:
            ids = [p["id"] for p in self.source.timelines[m["id"]].periods if p["kind"] == kind]
            team = next((t for t in self.team_ids if t in (m["home_team_id"], m["away_team_id"])), None)
            x = engine.exposure(self.source.conn, m["id"], next(iter(self.player_ids), None), ids, team)
            seen, total = seen + x["reviewed_min"], total + x["recorded_min"]
        return seen, total

    def _pct(self) -> None:
        """Qué parte de las jugadas cumple algo. Si Datos tiene ese porcentaje, es el suyo; si se pide con más filtros, la misma regla sobre menos jugadas."""
        q = self.q
        if not q.types:
            q.types = ["pass"]
        if q.outcomes == ["success"]:
            q.outcomes = []             # «% de pases completados»: es lo que se mide, no un filtro
        if not q.outcomes and not q.share and (default := {"shot": ["goal", "saved"], "penalty": ["goal"]}.get(q.types[0])):
            q.outcomes = default        # un tiro no se «logra»: va a puerta o no
        spec = self._spec(q.types[0], PERCENTS) if len(q.types) == 1 else None
        exact = spec and q.share == (spec.metric in SPLITS) and set(spec.attrs) == set(q.attrs) and set(spec.outcomes) == set(q.outcomes) and not (q.tags or q.minutes or self.receiver_ids)
        rows = self.compute(spec.metric) if exact else []

        # El reparto («% de mis pases que van adelante») se hace sobre todas; el acierto con una condición, sobre las que la cumplen.
        traits = self._attrs() if q.share else {}
        if q.share and (directed := {k: v for k, v in traits.items() if k in language.SHARED}):
            traits = directed
        wanted = tuple(q.outcomes) or _DONE
        q.outcomes, q.attrs = [], [x for x in q.attrs if x.partition(":")[0] not in traits]
        self.filters |= {"type": q.types, "attr": q.attrs, "outcome": []}
        self.filters = {k: v for k, v in self.filters.items() if v != []}
        found = self.found = self.events = self.find()
        said = listing([self._trait_text(k, v) for k, v in traits.items()])
        labels = either([f"«{self.names.outcomes.get(o, o)}»" for o in wanted])
        self.measured = f"{said[:1].upper()}{said[1:]}" if traits else labels
        for m in [*self._metrics(), *([REGISTRY[spec.metric]] if spec else [])]:
            if (text := engine.goals_missing(m, self.scope)) and not self.missing:
                self._need("goals", text)
        measured = len(rows) == 1 and rows[0]["denominator"]
        if not found and not measured:
            return self._nothing()

        sure = [e for e in found if (all(trait(e, k) is not None for k in traits) if traits else e["outcome"] not in (None, "unknown"))]
        won = [e for e in sure if (all(str(trait(e, k)).lower() in v for k, v in traits.items()) if traits else e["outcome"] in wanted)]
        blank = [e for e in found if e not in sure]
        lacks = f"no consta {listing([f'«{self.names.attr_label(k).lower()}»' for k in traits])}" if traits else "no consta el resultado"
        n, total, refs = len(won), len(sure), event_refs(sure)
        if measured:
            n, total = rows[0]["numerator"], rows[0]["denominator"]
            refs = [metric_ref(rows[0]), *refs]
        if not total:
            return self._need("outcome", f"En {self.noun(len(found))}{self.qualities()} {lacks}. Márcalo para calcular el porcentaje.", event_refs(found))
        if measured and spec.metric == "save_pct":
            text = f"{count(int(n), 'parada')} de {count(int(total), 'tiro a puerta recibido', 'tiros a puerta recibidos')}{self.qualities()}"
        elif traits:
            text = f"{n:g} de {self.noun(int(total))}{self.qualities()} {'tiene' if n == 1 else 'tienen'} {said}"
        elif wanted == _DONE:
            text = f"{n:g} de {self.noun(int(total))}{self.qualities()} con resultado conocido"
        else:
            text = f"{n:g} de {self.noun(int(total))}{self.qualities()} {'acaba' if n == 1 else 'acaban'} en {labels}"
        self._say("pct", f"{num(100 * n / total)} %: {text}.", refs)
        self._tell_aside()
        if blank:
            self._need("outcome", f"En {self.noun(len(blank))} {lacks}. No entran en el porcentaje.", event_refs(blank))
        if total < self.source.criteria["small_sample_n"]:
            self._say("pct:small", f"Muestra pequeña: solo hay {total:g}{'' if traits else ' con resultado conocido'}.", event_refs(sure), "review")
        self._coverage_note()

    # ── Cifras que no se cuentan en jugadas ──
    def _measure(self) -> None:
        """Distancia, posesión, receptores…: la métrica de Datos, con su motivo si no se puede calcular."""
        q = self.q
        kinds = {kind for i in q.measures for kind in REGISTRY[i].subjects}
        if not self.player_ids and not self.team_ids:
            if "team" in kinds and (own := list(dict.fromkeys(t for m in self.source.matches if (t := self.names.own_team(m))))):
                self.team_ids = own
            else:
                self.player_ids = self.names.me()
            if not self.player_ids and not self.team_ids:
                return self._need("me", WHO_ARE_YOU)
        if q.attrs or q.outcomes or q.tags:
            self._need("measure", f"Esta cifra es de todo lo observado: no sé separarla{self.qualities()}.")
        for metric_id in q.measures:
            for m, who in zip(self.compute(metric_id), [self.names.players[p]["name"] for p in self.player_ids] or [self.names.teams[t]["name"] for t in self.team_ids], strict=True):
                refs = [metric_ref(m), *event_refs([e for e in self.source.events if e["id"] in set(m["event_ids"])])]
                if m["value"] is None:
                    self._need(metric_id, f"{m['name']} de {who}: {m['reason']}", refs)
                    continue
                by_who = [f"{b['label']} ({b['n']})" for b in m["breakdown"]] if metric_id == "pass_receivers" else []
                text = f"{m['name']} de {who}: {num(m['value'])} {m['unit']}{': ' if by_who else ''}{listing(by_who)}."
                self._say(metric_id, f"{text} {m['reason'] or ''}".strip(), refs)
        self.events = self.found = [e for e in self.source.events if any(r["id"] == e["id"] for s in self.statements for r in s["refs"])]

    # ── Qué revisar ──
    def _review(self) -> None:
        """Las mismas reglas y frases que «A revisar» del informe individual."""
        self._someone()
        scope = rules.Scope(self.load(), self.source.criteria, self.source.titles)
        found = rules.reviews(scope, rules.REVIEW_PLAYER if self.player_ids else rules.REVIEW_TEAM, CLIPS)
        for f in found:
            self._say(f.id, f"{f.text} Para el próximo partido: {f.action[:1].lower()}{f.action[1:]}", event_refs(f.events), "review")
        if not found:
            self._need("review", f"Nada de lo etiquetado{self.qualities()} cumple las reglas de «A revisar» del informe: pérdidas en el tercio propio o peligrosas, recepciones que acaban en pérdida, pases no completados desde el tercio propio y controles que se van.")
        self.events = self.found = list({e["id"]: e for f in found for e in f.events}.values())
        self._coverage_note()

    def _someone(self) -> None:
        """Si la pregunta no dice de quién, la persona; y si no se sabe quién es, su equipo."""
        if self.player_ids or self.team_ids:
            return
        if me := self.names.me():
            self.player_ids = self.filters["player_id"] = me
        elif own := list(dict.fromkeys(t for m in self.source.matches if (t := self.names.own_team(m)))):
            self.team_ids = self.filters["team_id"] = own

    # ── Colección ──
    def _collection(self) -> None:
        wanted = self.q.limit or CLIPS
        particular = self.q.types or self.q.attrs or self.q.tags
        if not particular:
            self._someone()
        found = self.found = self.find() if particular else self.load()
        on_video = [e for e in found if e["asset_id"] and e["clip"]["t_end"] - e["clip"]["t_start"] > EPS]
        if len(on_video) < len(found):
            blind = [e for e in found if e not in on_video]
            self._need("collection:video", f"Fuera de la colección por no tener vídeo del que sacar un clip: {self.noun(len(blind))}.", event_refs(blind))
        picks, why = self._picks(on_video, wanted)
        if not picks:
            if found and not on_video:
                return None
            return self._nothing() if particular else self._need(
                "collection", "No hay jugadas etiquetadas con las que montar la colección. Etiqueta recepciones, pases, pérdidas y recuperaciones, y vuelve a pedirla.")
        self.events = list({e["id"]: e for events, _, _ in picks for e in events}.values())
        self._say("collection:why", why, event_refs(self.events))
        clips = self._save(picks) if self.create else [None] * len(picks)
        for i, ((events, text, tone), clip) in enumerate(zip(picks, clips, strict=True), 1):
            self._say(f"collection:{events[0]['id']}", f"{i}. {text}", [*([clip_ref(clip)] if clip else []), *event_refs(events)], tone)
        if len(picks) < wanted:
            self._need("collection", f"Pediste {wanted} clips y solo hay {len(picks)} jugadas que cumplan. No relleno con otras.", event_refs(self.events))
        if not self.create:
            self._say("collection:draft", "Es una propuesta: la colección todavía no está guardada.", event_refs(self.events))

    def _picks(self, events: list[db.Row], wanted: int) -> tuple[list[tuple[list[db.Row], str, str]], str]:
        """(jugadas con su explicación, criterio en una frase)."""
        if self.q.types or self.q.attrs or self.q.tags:
            found = _apart([([e], f"{e['clock']['label']} · {e['type_label']}{f' de {n}' if (n := e['player_name']) else ''}.", "neutral") for e in events])
            chosen = found[-wanted:] if self.q.order == "last" else found[:wanted]
            return chosen, f"Criterio: {'las últimas' if self.q.order == 'last' else 'las primeras'} {len(chosen)} por orden de partido entre {self.noun(len(found))}{self.qualities()}."
        scope = rules.Scope(events, self.source.criteria, self.source.titles)
        player_rules = rules.REVIEW_PLAYER if self.player_ids else rules.REVIEW_TEAM
        good = [(f.examples[0], f.text, "positive") for f in rules.positives(scope, 4 * wanted)]
        review = [(example, f"{scope.at(example[0])}: a revisar. {rules.DESCRIPTIONS[f.rule]}", "review") for f in rules.reviews(scope, player_rules, 4) for example in f.examples]
        other = [([e], f"{scope.at(e)}: {name}.", "neutral") for name, test in HIGHLIGHTS for e in scope.events if test(e)]
        half = wanted // 2
        chosen = _apart([*good[:wanted - half], *review[:half], *good[wanted - half:], *review[half:], *other])[:wanted]
        order = {e["id"]: i for i, e in enumerate(scope.events)}
        chosen.sort(key=lambda p: order[p[0][0]["id"]])
        tones = Counter(tone for _, _, tone in chosen)
        parts = [count(tones["positive"], "ejemplo positivo", "ejemplos positivos"), count(tones["review"], "jugada a revisar", "jugadas a revisar"),
                 *([count(tones["neutral"], "acción destacada", "acciones destacadas")] if tones["neutral"] else [])]
        return chosen, f"Criterio: {listing(parts)}, con las mismas reglas que el informe individual y por orden de partido."

    def _save(self, picks: list[tuple[list[db.Row], str, str]]) -> list[db.Row]:
        """Crea los clips que falten y la colección. Reutiliza el clip de un evento si ya cubre la jugada."""
        from ..media import clip_store

        conn = self.source.conn
        audience = {"entrenador": "mi entrenador", "mister": "mi entrenador", "tecnico": "mi entrenador"}.get(self.q.audience or "", self.q.audience)
        where = self.source.matches[0]["title"] if len(self.source.matches) == 1 else count(len(self.source.matches), "partido")
        clips = []
        with db.tx(conn):
            collection = db.insert(conn, "collections", {
                "project_id": self.source.project_id, "kind": "assistant", "name": f"{f'Para {audience}' if audience else 'Selección'} · {where}",
                "description": self.statements[0]["text"]})
            for i, (events, text, _) in enumerate(picks, 1):
                lead, start, end = events[0], min(e["clip"]["t_start"] for e in events), max(e["clip"]["t_end"] for e in events)
                clip = db.one(conn, "SELECT * FROM clips WHERE event_id=? AND t_start<=? AND t_end>=? ORDER BY created_at LIMIT 1", (lead["id"], start + EPS, end - EPS))
                if clip is None or clip["id"] in {c["id"] for c in clips}:
                    ids = [e["id"] for e in events]
                    clip = clip_store.create(conn, {
                        "match_id": lead["match_id"], "asset_id": lead["asset_id"], "event_id": lead["id"], "player_id": lead["player_id"], "t_start": start, "t_end": end,
                        "title": f"{' y '.join(dict.fromkeys(e['type_label'] for e in events))} · {lead['clock']['label']}",
                        "render": {clip_store.EVENTS: ids} if len(ids) > 1 else {}})
                db.insert(conn, "collection_items", {"collection_id": collection["id"], "clip_id": clip["id"], "ord": i, "comment": text})
                clips.append(clip)
        self.collection_id = collection["id"]
        return clips


def _apart(picks: list[tuple[list[db.Row], str, str]]) -> list[tuple[list[db.Row], str, str]]:
    """Quita las jugadas cuyo instante ya se ve en un clip elegido antes."""
    out: list[tuple[list[db.Row], str, str]] = []
    for pick in picks:
        lead = pick[0][0]
        if lead["asset_id"] and not any(e["asset_id"] == lead["asset_id"] and e["clip"]["t_start"] <= lead["t"] < e["clip"]["t_end"] for events, _, _ in out for e in events):
            out.append(pick)
    return out


def _stem(word: str) -> str:
    """Raíz tosca para emparejar «presión» con «presiones» o «presionar»."""
    return word[:5] if len(word) > 5 else word.rstrip("s")
