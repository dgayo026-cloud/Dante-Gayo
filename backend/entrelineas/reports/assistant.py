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
from typing import Any

from .. import db
from ..domain import events as events_mod
from ..domain import taxonomy
from ..domain.text import fold
from ..errors import AppError
from ..intervals import EPS
from . import language, patterns, rules
from .language import Parsed
from .refs import (
    Statement,
    clip_ref,
    count,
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
    "collection": "Preparar una colección de clips", "compare": "Comparar partes", "pct": "Porcentaje de acierto",
}
UNSUPPORTED = {
    "cause": "No sé explicar causas: solo busco y cuento lo etiquetado. Pregunta qué quieres ver y saca la conclusión con el vídeo delante.",
    "exclude": "La pregunta excluye algo («no», «sin», «excepto»…) y solo sé buscar por lo que la jugada sí tiene. Pregunta por lo que quieres ver.",
}
PERIOD_LABELS = {"H1": "1ª parte", "H2": "2ª parte", "ET1": "Prórroga 1", "ET2": "Prórroga 2"}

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


def answer(conn: sqlite3.Connection, question: str, match_ids: list[str], player_id: str | None = None, create_collection: bool = False) -> dict[str, Any]:
    """AssistantAnswer de types.ts."""
    if not match_ids:
        raise AppError("sin_partidos", "Elige al menos un partido para preguntar.")
    source = Source(conn, match_ids)
    if any(m["project_id"] != source.project_id for m in source.matches):
        raise AppError("partido_de_otro_proyecto", "Los partidos elegidos son de proyectos distintos.")
    if player_id:
        db.get(conn, "players", player_id)
    names = _Names(source)
    ask = _Question(source, names, language.parse(question, names.vocabulary()), player_id, create_collection)
    understood = ask.resolve()
    return {
        "question": question, "understood": understood, "interpretation": ask.interpretation() if understood else [],
        "filters": ask.filters if understood else {"match_id": source.match_ids},
        "statements": ask.statements, "events": ask.events, "missing": ask.missing,
        "suggestions": [] if understood and ask.events else SUGGESTIONS, "created_collection_id": ask.collection_id,
    }


class _Names:
    """Quién y qué puede nombrar la pregunta: jugadores, equipos, etiquetas y vocabulario del proyecto."""

    def __init__(self, source: Source):
        conn, project = source.conn, source.project_id
        self.source = source
        self.players = {p["id"]: p for p in db.rows(conn, "SELECT * FROM players WHERE project_id=? ORDER BY created_at, id", (project,))}
        self.teams = {t["id"]: t for t in db.rows(conn, "SELECT * FROM teams WHERE project_id=?", (project,))}
        self.participations = db.rows(conn, "SELECT * FROM participations WHERE match_id IN (SELECT value FROM json_each(?))", (source.match_ids,))
        definitions = taxonomy.for_project(conn, project)
        self.types = {t["id"]: t for d in reversed(definitions) for t in d["types"]}
        self.attributes = {k: a for d in reversed(definitions) for k, a in d["attributes"].items()}
        self.outcomes = {k: v for d in reversed(definitions) for k, v in d["outcomes"].items()}
        self.base_types = {t["id"] for t in taxonomy.base()["types"]}

    def vocabulary(self) -> language.Vocabulary:
        playing = {p["player_id"] for p in self.participations} | {e["player_id"] for e in self.source.events} | {m["main_player_id"] for m in self.source.matches}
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
        own = {self.own_team(m) for m in self.source.matches}
        numbers = {p["number"]: p["player_id"] for p in self.participations if p["number"] is not None and p["team_id"] in own}
        tags = {t for x in [*self.source.events, *self.source.sequences] for t in x["tags"]}
        return language.Vocabulary(
            players=names, numbers=numbers, tags={language.normalise(t): t for t in sorted(tags) if language.normalise(t)},
            types={language.normalise(t["label"]): i for i, t in self.types.items() if i not in self.base_types})

    def own_team(self, match: db.Row) -> str | None:
        sides = {"home": match["home_team_id"], "away": match["away_team_id"]}
        return sides.get(match["own_side"]) or next((t for t in sides.values() if t and self.teams[t]["is_own"]), None)

    def me(self) -> list[str]:
        """El jugador marcado como «Soy yo» o, si no hay, el principal de estos partidos."""
        if marked := [i for i, p in self.players.items() if p["is_me"]]:
            return marked
        return list(dict.fromkeys(m["main_player_id"] for m in self.source.matches if m["main_player_id"]))

    def value_label(self, key: str, value: str) -> str:
        attr = self.attributes.get(key, {})
        if value in ("true", "false"):
            return "Sí" if value == "true" else "No"
        return next((o["label"] for o in attr.get("options") or [] if o["id"] == value), LANES.get(value, value))


EXPOSURE = (("played_minutes", "Minutos jugados"), ("recorded_minutes", "Minutos grabados"), ("visible_minutes", "Minutos visibles"),
            ("reliable_minutes", "Minutos con identidad fiable"), ("reviewed_minutes", "Minutos revisados"))
LANES = {"left": "Izquierda", "right": "Derecha"}


class _Question:
    def __init__(self, source: Source, names: _Names, parsed: Parsed, player_id: str | None, create: bool):
        self.source, self.names, self.q, self.create = source, names, parsed, create
        self.requested_player = player_id
        self.statements: list[Statement] = []
        self.missing: list[Statement] = []
        self.events: list[db.Row] = []
        self.collection_id: str | None = None
        self.filters: dict[str, Any] = {}
        self.matches = [match_ref(m) for m in source.matches]
        self.player_ids: list[str] = []
        self.team_ids: list[str] = []

    # ── De la pregunta a los filtros ──
    def resolve(self) -> bool:
        """Contesta y devuelve si se ha entendido la pregunta."""
        q = self.q
        if q.unsupported:
            self._need(q.unsupported, UNSUPPORTED[q.unsupported])
            return False
        named = bool(q.types or q.attrs or q.outcomes or q.tags or q.everything)
        needs_things = {"show": named, "count": named, "after": bool(q.types), "pct": bool(q.types) or not q.unused,
                        "repeats": bool(q.types or q.tags or q.keywords or not q.unused)}
        if q.intent is None or not needs_things.get(q.intent, True):
            return False
        self._who()
        self._filters()
        if not self.missing:
            getattr(self, f"_{q.intent}")()
        return True

    def _who(self) -> None:
        q, names = self.q, self.names
        if q.subject == "me":
            self.player_ids = names.me()
            if not self.player_ids:
                self._need("me", "No sé quién eres. Marca «Soy yo» en tu ficha de jugador o elige el jugador principal del partido en Configurar.")
        elif q.subject == "player":
            self.player_ids = [q.player_id]
        elif q.subject in ("own_team", "rival"):
            for m in self.source.matches:
                own = names.own_team(m)
                team = own if q.subject == "own_team" else next((t for t in (m["home_team_id"], m["away_team_id"]) if t and t != own), None) if own else None
                if team and team not in self.team_ids:
                    self.team_ids.append(team)
            if not self.team_ids:
                self._need("team", "No sé qué equipo es el tuyo. Elígelo en Configurar para poder separar a tu equipo del rival.")
        elif self.requested_player:
            self.player_ids = [self.requested_player]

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
        return [e for e in events_mod.load(self.source.conn, filters=f) if e["counts"]]

    # ── Decir lo entendido ──
    def interpretation(self) -> list[dict[str, str]]:
        q, names = self.q, self.names
        rows = [("Pregunta", INTENT_LABELS[q.intent])]
        rows.append(("Qué", listing([names.types[t]["label"] for t in q.types]) if q.types else "Todas las acciones" if q.intent in ("show", "count") else ""))
        if q.then_types:
            rows.append(("Que lleva a", listing([names.types[t]["label"] for t in q.then_types])))
        rows.append(("Resultado", listing([names.outcomes.get(o, o) for o in q.outcomes])))
        rows += [(names.attributes.get(key, {}).get("label", "Carril"), listing([names.value_label(key, v) for v in values])) for key, values in self._attrs().items()]
        rows.append(("Etiqueta", listing(q.tags)))
        if self.player_ids:
            rows.append(("Jugador", listing([names.players[p]["name"] for p in self.player_ids if p in names.players])))
        elif self.team_ids:
            rows.append(("Equipo", listing([names.teams[t]["name"] for t in self.team_ids])))
        else:
            rows.append(("Jugador", "Todos"))
        rows.append(("Parte", listing([PERIOD_LABELS[p] for p in q.periods])))
        if q.minutes:
            lo, hi = q.minutes
            rows.append(("Minutos", f"{num(lo or 0)} a {num(hi)}" if hi is not None else f"desde el {num(lo or 0)}"))
        if q.intent == "after":
            rows.append(("Ventana", f"{num(q.window_s or AFTER_S)} s después"))
        if q.limit is not None:
            rows.append(("Cuántas", str(q.limit)))
        rows.append(("Partidos", listing([m["title"] for m in self.source.matches])))
        rows.append(("No lo he tenido en cuenta", ", ".join(q.unused)))
        return [{"label": k, "value": v} for k, v in rows if v]

    def _attrs(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for item in self.q.attrs:
            key, _, value = item.partition(":")
            out.setdefault(key, []).append(value)
        return out

    def noun(self, n: int) -> str:
        """«3 recepciones»; sin un tipo único, «3 acciones»."""
        if len(self.q.types) == 1:
            label = self.names.types[self.q.types[0]]["label"].lower()
            return count(n, label, plural_of(label))
        return count(n, "acción", "acciones")

    def qualities(self) -> str:
        """Condiciones de la pregunta: « con orientación corporal «De espaldas» en la 1ª parte»."""
        names = self.names
        said = []
        for key, values in self._attrs().items():
            label = names.attributes.get(key, {}).get("label", "carril")
            said.append(f"marcadas como «{label}»" if values == ["true"] else f"con {label.lower()} {_either([f'«{names.value_label(key, v)}»' for v in values])}")
        if self.q.outcomes:
            said.append(f"con resultado {_either([f'«{names.outcomes.get(o, o)}»' for o in self.q.outcomes])}")
        if self.q.tags:
            said.append(f"con la etiqueta {_either([f'«{t}»' for t in self.q.tags])}")
        if self.q.periods:
            said.append(f"en la {listing([PERIOD_LABELS[p] for p in self.q.periods])}")
        who = [names.players[p]["name"] for p in self.player_ids if p in names.players] or [names.teams[t]["name"] for t in self.team_ids]
        if who:
            said.append(f"de {listing(who)}")
        return "".join(f" {s}" for s in said)

    # ── Qué puede faltar ──
    @cached_property
    def reviewed(self) -> tuple[float, float]:
        """(minutos revisados para lo que se pregunta, minutos que habría que revisar)."""
        from ..metrics import scope

        families = tuple(dict.fromkeys(self.names.types[t]["family"] for t in self.q.types)) or ("participation", "pass", "attack", "defence")
        found = scope.load(self.source.conn, {"match_ids": self.source.match_ids, "period_ids": self.filters.get("period_id"),
                                              "player_id": self.player_ids[0] if len(self.player_ids) == 1 else None, "team_id": self.team_ids[0] if len(self.team_ids) == 1 else None})
        coverage = found.coverage((("self", families),))
        return coverage.observed_s / 60, coverage.scope_s / 60

    @property
    def complete(self) -> bool:
        seen, total = self.reviewed
        parts_known = all(tl.play for tl in self.source.timelines.values())  # sin partes marcadas no se sabe si está todo el partido
        return parts_known and total > 0 and seen >= total * self.source.criteria["coverage_complete"]

    def _gaps(self) -> None:
        """Etiquetas a medias que podrían cambiar la respuesta."""
        for key in self._attrs():
            others = [a for a in self.q.attrs if not a.startswith(f"{key}:")]
            blank = [e for e in self.load(attr=others or None) if trait(e, key) is None]
            if blank and self.q.types:
                label = self.names.attributes.get(key, {}).get("label", "Carril").lower()
                self._need(f"attr:{key}", f"En {self.noun(len(blank))} no consta «{label}». Al completarlo puede cambiar la respuesta.", event_refs(blank))
        if self.q.outcomes and (blank := [e for e in self.load(outcome=None) if e["outcome"] in (None, "unknown")]):
            self._need("outcome", f"{self.noun(len(blank))} sin resultado conocido. Al marcarlo puede cambiar la respuesta.", event_refs(blank))
        if self.player_ids and (blank := [e for e in self.load(player_id=None) if e["player_id"] is None and e["family"] != "context"]):
            self._need("player", f"{self.noun(len(blank))} sin jugador asignado. Asígnalo si alguna es suya.", event_refs(blank))
        waiting = [e for e in events_mod.load(self.source.conn, filters={**self.filters, "review_status": ["proposed"]}) if not e["is_replay"] and not e["clock"]["in_replay"]]
        if waiting:
            self._need("proposed", f"El análisis propone {self.noun(len(waiting))} más, sin confirmar. No cuenta hasta que se revise.", event_refs(waiting))

    def _coverage_note(self) -> None:
        seen, total = self.reviewed
        if not self.complete:
            self._need("coverage", f"Se han marcado como revisados {num(seen)} de {num(total)} min para este tipo de acción, así que puede haber más sin etiquetar.")

    def _nothing(self) -> None:
        """Sin resultados: distingue un cero observado de algo sin revisar."""
        what = self.noun(0).removeprefix("0 ") + self.qualities()
        if self.complete and not self.missing:
            self._say("zero", f"No hay {what}. Los minutos por los que preguntas están revisados enteros, así que es un cero observado.", self.matches)
        else:
            self._need("none", f"No hay {what} entre lo etiquetado.")
            self._coverage_note()

    # ── Enseñar y contar ──
    def _show(self) -> None:
        found = self.load()
        self._gaps()
        if not found:
            return self._nothing()
        chosen = self._cut(found)
        self.events = chosen
        verb = "Hay" if len(chosen) == len(found) else f"Te enseño {len(chosen)} de"
        self._say("found", f"{verb} {self.noun(len(found))}{self.qualities()}: {moments(chosen, self.source.titles)}.", event_refs(chosen))
        if len(self.q.types) > 1:
            by_type = Counter(e["type_label"] for e in found)
            self._say("by_type", f"Por tipo: {listing([f'{k.lower()} ({n})' for k, n in by_type.most_common()])}.", event_refs(found))
        by_player = Counter(e["player_name"] for e in found if e["player_name"])
        if not self.player_ids and len(by_player) > 1:
            unnamed = f"; sin jugador ({len(found) - sum(by_player.values())})" if sum(by_player.values()) < len(found) else ""
            self._say("by_player", f"Por jugador: {listing([f'{k} ({n})' for k, n in by_player.most_common()])}{unnamed}.", event_refs(found))
        self._coverage_note()

    _count = _show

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
        found = self.load()
        self._gaps()
        if not found:
            return self._nothing()
        anchors = self._cut(found)
        window = self.q.window_s or AFTER_S
        pairs = [(a, *self._next(a, window)) for a in anchors]
        answered = [(a, hit) for a, hit, _ in pairs if hit]
        blank = [a for a, hit, _ in pairs if hit is None]
        what = self.noun(len(anchors)) + self.qualities()
        if len(anchors) > 1 and answered:
            kinds = Counter(hit["type_label"].lower() for _, hit in answered)
            rest = f"; en {len(blank)} no hay nada etiquetado" if blank else ""
            target = "la acción que buscas" if self.q.then_types else "lo siguiente que hace el equipo"
            self._say("after:summary", f"Tras {what}, {target} en {num(window)} s: {listing([f'{k} ({n})' for k, n in kinds.most_common()])}{rest}.",
                      event_refs([*(e for pair in answered for e in pair), *blank]))
        for a, hit, rival in pairs:
            self._tell(a, hit, rival)
        if unknown := [a for a in blank if a["team_id"] is None]:
            self._need("after:team", f"{self.noun(len(unknown))} sin equipo asignado ({moments(unknown, self.source.titles)}): no se sabe cuál es la acción siguiente de su equipo.", event_refs(unknown))
        if empty := [a for a in blank if a["team_id"]]:
            kind = " de ese tipo" if self.q.then_types else ""
            self._need("after:empty", f"En {self.noun(len(empty))} no hay ninguna acción de su equipo{kind} etiquetada en los {num(window)} s siguientes: {moments(empty, self.source.titles)}. Abre el vídeo y etiqueta qué hizo el equipo.", event_refs(empty))
        self.events = list({e["id"]: e for a, hit, _ in pairs for e in (a, hit) if e}.values())
        self._coverage_note()

    def _next(self, a: db.Row, window: float) -> tuple[db.Row | None, list[db.Row]]:
        """(primera acción del equipo tras `a`, lo que hace el rival antes de ella)."""
        side = "team_id" if a["team_id"] else "player_id"  # sin equipo asignado, solo consta que el mismo jugador es de los suyos
        rival: list[db.Row] = []
        for e in following(self.source.events, a, window):
            if a[side] and e[side] == a[side]:
                if not self.q.then_types or e["type"] in self.q.then_types:
                    return e, rival
            elif a["team_id"] and e["team_id"] and e["family"] != "context":
                rival.append(e)
        return None, rival

    def _tell(self, a: db.Row, hit: db.Row | None, rival: list[db.Row]) -> None:
        """Una frase por jugada. Si preguntan por una acción concreta, lo del rival sobra."""
        rival = [] if self.q.then_types else rival[:2]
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

    def _told(self, e: db.Row, since: db.Row, who: str) -> str:
        """«recuperación de Nico Vega, 4 s después»."""
        outcome = f" «{self.names.outcomes.get(e['outcome'], e['outcome'])}»" if e["outcome"] not in (None, "unknown") else ""
        return f"{e['type_label'].lower()} {who}{outcome}, {num(e['t'] - since['t'])} s después"

    # ── Minutos ──
    def _minutes(self) -> None:
        from ..metrics import engine

        player = next(iter(self.player_ids or self.names.me()), None)
        self.player_ids = [player] if player else []
        name = self.names.players[player]["name"] if player else None
        for m in self.source.matches:
            periods = [p for p in self.filters.get("period_id") or [] if p in self.source.timelines[m["id"]].period_by_id] or None
            x = engine.exposure(self.source.conn, m["id"], player, periods)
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
        for tag in dict.fromkeys(t for x in [*self.source.sequences, *self.source.events] for t in x["tags"]):
            if tag in self.q.tags or (not self.q.tags and wanted & {_stem(w) for w in language.normalise(tag).split()}):
                events, sequences = tagged(self.source, tag)
                refs = sorted([*map(sequence_ref, sequences), *event_refs(events)], key=lambda r: (self.source.match_ids.index(r["match_id"]), r["asset_id"] or "", r["t"]))
                found.setdefault(fold(tag), (tag, refs, events))
        teams = {t for m in self.source.matches for t in (m["home_team_id"], m["away_team_id"]) if t}
        for p in (p for t in sorted(teams) for p in patterns.of_team(self.source.conn, t)):
            if fold(p["tag"] or "") not in found and wanted & {_stem(w) for w in language.normalise(f"{p['title']} {p['tag'] or ''}").split()}:
                found.setdefault(p["id"], (p["title"], patterns.observe(self.source, p).refs, []))
        found = {k: v for k, v in found.items() if v[1]}
        for key, (name, refs, events) in found.items():
            where = Counter(r["match_id"] for r in refs)
            matches = f" en {len(where)} de {count(len(self.source.matches), 'partido')}" if len(self.source.matches) > 1 else ""
            self._say(f"repeats:{key}", f"«{name}» aparece {len(refs)} {'vez' if len(refs) == 1 else 'veces'}{matches}: {listing([r['label'].split(' · ')[0] for r in refs])}.{self._zones(events)}", refs)
        if found:
            ids = {r["id"] for _, refs, _ in found.values() for r in refs if r["kind"] == "event"}
            self.events = [e for e in self.source.events if e["id"] in ids]
            self.filters = {"match_id": self.source.match_ids, "review_status": ["confirmed", "corrected"], "tag": [name for name, _, _ in found.values()]}
            return
        if self.q.types:
            self.events = self.load()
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
            label = self.names.types[type_id]["label"]
            found = self.load(type=[type_id])
            by_kind = {k: [e for e in found if self._kind_of(e) == k] for k in kinds}
            self.events += found
            text = "; ".join(f"{PERIOD_LABELS[k]}, {len(v)}" for k, v in by_kind.items())
            if found:
                self._say(f"compare:{type_id}", f"{plural_of(label)}: {text}.", event_refs(found))
                if len(found) < self.source.criteria["small_sample_n"]:
                    small.append(plural_of(label).lower())
            elif self.q.types:
                self._nothing()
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
        from ..metrics import engine

        seen = total = 0.0
        for m in self.source.match_ids:
            ids = [p["id"] for p in self.source.timelines[m].periods if p["kind"] == kind]
            x = engine.exposure(self.source.conn, m, next(iter(self.player_ids), None), ids)
            seen, total = seen + x["reviewed_min"], total + x["recorded_min"]
        return seen, total

    def _pct(self) -> None:
        """Logradas ÷ con resultado conocido. En los pases, el mismo criterio que la métrica «Pases completados %»."""
        from ..metrics import engine

        if not self.q.types:
            self.q.types = ["pass"]
            self.filters["type"] = ["pass"]
        self.filters.pop("outcome", None)  # «% de pases completados»: el resultado es lo que se mide, no un filtro
        self.q.outcomes = []
        found = self.load()
        refs: list[dict[str, Any]] = []
        if self.q.types == ["pass"]:
            query = {"match_ids": self.source.match_ids, "period_ids": self.filters.get("period_id"), "metric_ids": ["passes", "pass_pct"],
                     "player_id": self.player_ids[0] if self.player_ids else None, "team_id": self.team_ids[0] if self.team_ids else None}
            metrics = {m["id"]: m for m in engine.compute(self.source.conn, query)["metrics"]}
            attempts = set(metrics["passes"]["event_ids"])
            found = [e for e in found if e["id"] in attempts]
            refs = [metric_ref(metrics["pass_pct"])]
        if not found:
            return self._nothing()
        self.events = found
        sure = [e for e in found if e["outcome"] not in (None, "unknown")]
        won = sum(e["outcome"] == "success" for e in sure)
        if not sure:
            return self._need("outcome", f"{self.noun(len(found))}{self.qualities()}, ninguna con resultado conocido. Marca el resultado para calcular el porcentaje.", event_refs(found))
        self._say("pct", f"{num(100 * won / len(sure))} %: {won} de {self.noun(len(sure))}{self.qualities()} con resultado conocido.", [*refs, *event_refs(sure)])
        blank = [e for e in found if e["outcome"] in (None, "unknown")]
        if blank:
            self._need("outcome", f"{self.noun(len(blank))} sin resultado conocido. No entran en el porcentaje.", event_refs(blank))
        if len(sure) < self.source.criteria["small_sample_n"]:
            self._say("pct:small", f"Muestra pequeña: solo hay {len(sure)} con resultado conocido.", event_refs(sure), "review")
        self._coverage_note()

    # ── Colección ──
    def _collection(self) -> None:
        wanted = self.q.limit or CLIPS
        particular = self.q.types or self.q.attrs or self.q.tags
        if not particular and not self.player_ids and not self.team_ids:  # sin decir de quién, la persona; y si no se sabe quién es, su equipo
            if me := self.names.me():
                self.player_ids = self.filters["player_id"] = me
            elif own := list({t for m in self.source.matches if (t := self.names.own_team(m))}):
                self.team_ids = self.filters["team_id"] = own
        found = self.load()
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


def _either(items: list[str]) -> str:
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} o {items[-1]}"


def _stem(word: str) -> str:
    """Raíz tosca para emparejar «presión» con «presiones» o «presionar»."""
    return word[:5] if len(word) > 5 else word.rstrip("s")
