"""Eventos de un partido: leerlos con todo lo calculado, crearlos, corregirlos, fusionarlos y enlazarlos.

Lo que depende del reloj, del sentido de ataque o de los criterios no se guarda: se calcula aquí al leer.
"""

from __future__ import annotations

import math
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, NamedTuple

from .. import db, geometry, journal
from ..clocks import COUNTED, Located, Timeline
from ..errors import AppError, Conflict, NotFound
from ..intervals import EPS
from . import taxonomy
from .text import matches_words, storable

REVIEW = ("proposed", "confirmed", "corrected", "rejected", "deferred")
SOURCES = ("manual", "auto", "import")
LINK_KINDS = ("reception_of_pass", "shot_in_sequence", "recovery_starts", "assist_of", "second_play_of", "same_play")
FIELD_XY = ("field_x", "field_y", "field_end_x", "field_end_y")

# Qué ocurrió. Cambiar algo de esto en una propuesta automática es corregirla; añadir una nota, no.
CONTENT = ("asset_id", "type", "t", "t_end", "period_id", "team_id", "player_id", "participants", "outcome",
           "img_x", "img_y", *FIELD_XY, "attrs", "is_replay")
# Cómo se enseña, y de dónde salió. Lo segundo lo fijan las propuestas y la importación.
EXTRA = ("clip_start", "clip_end", "tags", "notes", "review_status", "location_source", "calibration_id", "source",
         "run_id", "confidence", "evidence", "external_id")
BLANK: db.Row = {**dict.fromkeys((*CONTENT, *EXTRA)), "participants": [], "attrs": {}, "is_replay": False,
                 "tags": [], "notes": "", "source": "manual", "evidence": {}}


class Problem(NamedTuple):
    field: str
    message: str
    value: Any = None


# ── Leer ─────────────────────────────────────────────────────────────────────────────────────


class _Project:
    """Nombres, vocabulario y criterios de un proyecto, comunes a todos sus partidos."""

    def __init__(self, conn: sqlite3.Connection, project_id: str):
        from ..metrics import criteria

        self.vocabulary = taxonomy.Vocabulary(conn, project_id)
        self.players = {r["id"]: r["name"] for r in db.rows(conn, "SELECT id, name FROM players WHERE project_id=?", (project_id,))}
        self.teams = {r["id"]: r["name"] for r in db.rows(conn, "SELECT id, name FROM teams WHERE project_id=?", (project_id,))}
        self.criteria = criteria.for_project(conn, project_id)


def load(conn: sqlite3.Connection, *, match_ids: list[str] | None = None, ids: list[str] | None = None,
         filters: dict[str, Any] | None = None) -> list[db.Row]:
    """Eventos con la forma de `MatchEvent`, por partido, vídeo e instante.

    Los rechazados solo salen si se piden por id, por estado o con `include_rejected`.
    """
    f = {k: v for k, v in (filters or {}).items() if v not in (None, [], "")}
    match_ids = f.get("match_id") if match_ids is None else match_ids
    ids = f.get("ids") if ids is None else ids
    where, params = ["1"], []
    for column, wanted in (("e.id", ids), ("e.match_id", match_ids)):
        if wanted is not None:
            where.append(f"{column} IN (SELECT value FROM json_each(?))")
            params.append(list(wanted))
    for key in ("type", "family", "player_id", "team_id", "outcome", "review_status", "source"):
        if key in f:
            where.append(f"e.{key} IN (SELECT value FROM json_each(?))")
            params.append(list(f[key]))
    if "asset_id" in f:
        where.append("e.asset_id = ?")
        params.append(f["asset_id"])
    if "t_from" in f:
        where.append("coalesce(e.t_end, e.t) >= ?")
        params.append(f["t_from"])
    if "t_to" in f:
        where.append("e.t <= ?")
        params.append(f["t_to"])
    if ids is None and "review_status" not in f and not f.get("include_rejected"):
        where.append("e.review_status <> 'rejected'")
    rows = db.rows(conn, f"""SELECT e.* FROM events e JOIN matches m ON m.id = e.match_id
        LEFT JOIN video_assets a ON a.id = e.asset_id WHERE {' AND '.join(where)}
        ORDER BY m.date, m.created_at, m.id, a.ord, a.id, e.t, e.id""", params)

    by_match: dict[str, list[db.Row]] = {}
    for r in rows:
        by_match.setdefault(r["match_id"], []).append(r)
    projects: dict[str, _Project] = {}
    out: list[db.Row] = []
    for match_id, events in by_match.items():
        timeline = Timeline.load(conn, match_id)
        pid = timeline.match["project_id"]
        if pid not in projects:
            projects[pid] = _Project(conn, pid)
        _enrich(conn, events, timeline, projects[pid])
        out += [e for e in events if _passes(e, f, projects[pid].vocabulary)] if f else events
    return out


def _enrich(conn: sqlite3.Connection, events: list[db.Row], timeline: Timeline, project: _Project) -> None:
    from ..metrics import derived

    match = timeline.match
    dims = geometry.field_dims(match)
    links: dict[str, list[dict]] = {}
    for r in db.rows(conn, "SELECT id, from_id, to_id, kind FROM event_links WHERE match_id=? ORDER BY created_at, id", (match["id"],)):
        links.setdefault(r["from_id"], []).append({"id": r["id"], "kind": r["kind"], "other_id": r["to_id"], "direction": "from"})
        links.setdefault(r["to_id"], []).append({"id": r["id"], "kind": r["kind"], "other_id": r["from_id"], "direction": "to"})
    for e in events:
        clock = timeline.locate(e["asset_id"], e["t"], e["period_id"])
        start, end = clip_range(e, project.criteria, timeline.assets.get(e["asset_id"]))
        e["type_label"] = project.vocabulary.label(e)
        e["player_name"] = project.players.get(e["player_id"])
        e["team_name"] = project.teams.get(e["team_id"])
        e["participants"] = [{**p, "player_name": project.players.get(p["player_id"])} for p in e["participants"]]
        e["clock"] = clock.as_dict()
        e["clip"] = {"t_start": start, "t_end": end}
        e["counts"] = e["review_status"] in COUNTED and not e["is_replay"] and _in_game(e, clock, timeline)
        right = timeline.attacks_right(e["team_id"], clock.period_id)
        for prefix, x, y in (("attack", e["field_x"], e["field_y"]), ("attack_end", e["field_end_x"], e["field_end_y"])):
            known = dims is not None and right is not None and x is not None and y is not None
            e[f"{prefix}_x"], e[f"{prefix}_y"] = geometry.to_attack(x, y, *dims, right) if known else (None, None)
        e["links"] = links.get(e["id"], [])
        e["derived"] = derived.derive(e, match, timeline, project.criteria)


def _in_game(event: db.Row, clock: Located, timeline: Timeline) -> bool:
    """Dentro de una parte y fuera de repeticiones, descansos y exclusiones. Un primer plano no anula lo que se
    etiquetó en él. Mientras no haya ninguna parte marcada no se puede distinguir, y el evento cuenta."""
    if clock.in_replay:
        return False
    if event["asset_id"] is None:
        return clock.period_id is not None
    if timeline.play and clock.segment_id is None:
        return False
    return not any(s["asset_id"] == event["asset_id"] and s["kind"] in ("break", "excluded")
                   and s["t_start"] - EPS <= event["t"] < s["t_end"] + EPS for s in timeline.segments)


def clip_range(event: db.Row, criteria: dict[str, Any], asset: db.Row | None) -> tuple[float, float]:
    """Rango de clip del evento: el suyo, o sus instantes con los márgenes vigentes, sin salirse del vídeo."""
    start = event["clip_start"] if event["clip_start"] is not None else event["t"] - criteria["clip_before_s"]
    end = event["clip_end"] if event["clip_end"] is not None else (event["t_end"] or event["t"]) + criteria["clip_after_s"]
    limit = asset and (asset["usable_until_s"] or asset["duration_s"])
    return max(0.0, start), min(end, limit) if limit else end


def _passes(e: db.Row, f: dict[str, Any], vocabulary: taxonomy.Vocabulary) -> bool:
    if "period_id" in f and e["clock"]["period_id"] not in f["period_id"]:
        return False
    if "tag" in f and not set(f["tag"]) & set(e["tags"]):
        return False
    if "attr" in f:
        # Varios valores del mismo atributo suman opciones; atributos distintos se exigen a la vez.
        wanted: dict[str, set[str]] = {}
        for item in f["attr"]:
            key, _, value = item.partition(":")
            wanted.setdefault(key, set()).add(value)
        for key, values in wanted.items():
            actual = e["attrs"].get(key)
            actual = e["derived"].get(key) if actual is None else actual
            texts = {str(x) for x in actual} if isinstance(actual, list) else {str(actual).lower() if isinstance(actual, bool) else str(actual)}
            if actual is None or not (texts & values or (values == {""} and actual is not False)):
                return False
    if "q" in f:
        definition, _ = vocabulary.recorded(e) or (taxonomy.base(), None)
        words = [e["type_label"], definition["outcomes"].get(e["outcome"]), e["player_name"], e["team_name"], e["notes"],
                 *e["tags"], *(p["player_name"] for p in e["participants"])]
        for key, value in e["attrs"].items():
            attr = definition["attributes"].get(key)
            if attr and attr["type"] == "enum":
                words += [attr["label"], *(o["label"] for o in attr["options"] if o["id"] == value)]
            elif attr and value is True:
                words.append(attr["label"])
            elif isinstance(value, str | list):
                words.append(value if isinstance(value, str) else " ".join(value))
        if not matches_words(f["q"], *words):
            return False
    return True


# ── Comprobar y completar ────────────────────────────────────────────────────────────────────


class MatchContext:
    """Lo que hace falta de un partido para validar y completar eventos, leído una vez aunque lleguen mil."""

    def __init__(self, conn: sqlite3.Connection, match_id: str):
        self.conn = conn
        self.match = db.get(conn, "matches", match_id)
        pid = self.match["project_id"]
        self.vocabulary = taxonomy.Vocabulary(conn, pid)
        self.assets = {r["id"]: r for r in db.rows(conn, "SELECT * FROM video_assets WHERE match_id=? ORDER BY ord", (match_id,))}
        self.periods = {r["id"]: r for r in db.rows(conn, "SELECT * FROM periods WHERE match_id=? ORDER BY ord", (match_id,))}
        self.teams = {r["id"]: r for r in db.rows(conn, "SELECT * FROM teams WHERE project_id=?", (pid,))}
        self.players = {r["id"]: r for r in db.rows(conn, "SELECT * FROM players WHERE project_id=?", (pid,))}
        self.participations = {r["player_id"]: r for r in db.rows(conn, "SELECT * FROM participations WHERE match_id=?", (match_id,))}
        self.calibrations = db.rows(conn, "SELECT id, asset_id, t_start, t_end FROM calibrations WHERE match_id=? AND status='valid' ORDER BY version DESC, created_at DESC", (match_id,))

    def team_of(self, player_id: str | None) -> str | None:
        """Equipo del jugador en este partido; si no está en la lista, el suyo habitual cuando juega este partido."""
        if player_id in self.participations and self.participations[player_id]["team_id"]:
            return self.participations[player_id]["team_id"]
        team = (self.players.get(player_id or "") or {}).get("team_id")
        return team if team in (self.match["home_team_id"], self.match["away_team_id"]) else None

    def calibration_at(self, asset_id: str | None, t: float) -> str | None:
        return next((c["id"] for c in self.calibrations if c["asset_id"] == asset_id and c["t_start"] <= t < c["t_end"]), None)


def _number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value)


def _texts(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(x, str) for x in value)


def prepare(ctx: MatchContext, data: db.Row, current: db.Row | None = None) -> tuple[db.Row, list[Problem]]:
    """Fila completa y coherente a partir de lo que llega, y la lista de lo que no vale.

    `attrs` se fusiona con lo que ya había; un valor null borra ese atributo.
    """
    given = {k: v for k, v in data.items() if k in BLANK}
    row = {**BLANK, **({k: current[k] for k in BLANK} if current else {}), **given}
    problems: list[Problem] = []

    def bad(field: str, message: str, value: Any = None) -> None:
        problems.append(Problem(field, message, value))

    # Tipo, resultado y atributos
    retyped = current is None or row["type"] != current["type"]
    if retyped:
        found = (ctx.vocabulary.exact(row["type"], data.get("taxonomy_id"), data.get("taxonomy_version"))
                 or ctx.vocabulary.active(row["type"], data.get("taxonomy_id")))
    else:
        found = ctx.vocabulary.recorded(current)
    if found is None:
        return row, [Problem("type", f"No existe el tipo de evento «{row['type']}».", row["type"])]
    if broken := [k for k, v in given.items() if not storable(v)]:
        return row, [Problem(k, "Lleva un número que no es finito o un carácter roto.") for k in broken]
    definition, type_def = found
    if retyped:
        row.update(family=type_def["family"], taxonomy_id=definition["id"], taxonomy_version=definition["version"])
    row["kind"] = "episode" if row["t_end"] is not None else type_def["kind"]
    kept = dict(current["attrs"]) if current else {}
    if current and retyped:  # al reclasificar se queda lo que el tipo nuevo también admite
        kept = {k: v for k, v in kept.items() if k in type_def["attributes"]}
        if "outcome" not in given and row["outcome"] not in type_def["outcomes"]:
            row["outcome"] = None
    if row["outcome"] is not None and (retyped or "outcome" in given) and row["outcome"] != (current or {}).get("outcome"):
        if reason := taxonomy.outcome_problem(definition, type_def, row["outcome"]):
            bad("outcome", reason, row["outcome"])
    for key, value in (given.get("attrs") or {}).items():
        if value is None:
            kept.pop(key, None)
            continue
        if value != kept.get(key):
            if key not in type_def["attributes"]:
                bad(f"attrs.{key}", f"«{type_def['label']}» no tiene el atributo «{key}».", value)
            elif reason := taxonomy.value_problem(definition["attributes"][key], value):
                bad(f"attrs.{key}", reason, value)
        kept[key] = value
    row["attrs"] = kept

    _check_time(ctx, row, current, bad)
    _check_people(ctx, row, given, current, type_def, bad)
    _check_location(ctx, row, given, current, bad)
    if row["period_id"] is not None and row["period_id"] not in ctx.periods:
        bad("period_id", "Esa parte no es de este partido.", row["period_id"])
    if not _texts(row["tags"]):
        bad("tags", "Las etiquetas tienen que ser una lista de textos.", row["tags"])
    else:
        row["tags"] = list(dict.fromkeys(x.strip() for x in row["tags"] if x.strip()))
    if not isinstance(row["evidence"], dict) or not _texts(row["evidence"].get("merged_external_ids", [])):
        bad("evidence", "Tiene que ser un objeto con campos, y «merged_external_ids», una lista de textos.")
    row["notes"] = row["notes"] or ""
    row["is_replay"] = bool(row["is_replay"])

    if row["source"] not in SOURCES:
        bad("source", f"Origen no válido. Opciones: {', '.join(SOURCES)}.", row["source"])
    row["review_status"] = row["review_status"] or ("proposed" if row["source"] == "auto" else "confirmed")
    if row["review_status"] not in REVIEW:
        bad("review_status", f"Estado de revisión no válido. Opciones: {', '.join(REVIEW)}.", row["review_status"])
    elif current and (current["source"] == "auto" or (current["source"], current["review_status"]) == ("import", "proposed")) and not problems:
        row["review_status"] = _reviewed(current, row, given)
    return row, problems


def _reviewed(current: db.Row, row: db.Row, given: db.Row) -> str:
    """Una propuesta que la persona toca queda revisada: corregida si cambió lo que dice, confirmada si no."""
    changed = any(row[k] != current[k] for k in CONTENT)
    if given.get("review_status") not in (None, "confirmed", "corrected"):
        return row["review_status"]
    if changed or (given.get("review_status") and current["review_status"] == "corrected"):
        return "corrected"
    return row["review_status"]


def _check_time(ctx: MatchContext, row: db.Row, current: db.Row | None, bad) -> None:
    if row["asset_id"] is None and (current is None or current["asset_id"] is not None):
        if len(ctx.assets) == 1:
            row["asset_id"] = next(iter(ctx.assets))
        else:
            bad("asset_id", "Indica en qué vídeo ocurre." if ctx.assets else "Este partido todavía no tiene vídeo.")
    asset = ctx.assets.get(row["asset_id"])
    if row["asset_id"] is not None and asset is None:
        bad("asset_id", "Ese vídeo no es de este partido.", row["asset_id"])
    for key in ("t", "t_end", "clip_start", "clip_end"):
        if row[key] is None and key != "t":
            continue
        if not _number(row[key]):
            bad(key, "Falta el instante del vídeo." if row[key] is None else "El tiempo tiene que ser un número de segundos.", row[key])
            return
        row[key] = float(row[key])
        if row[key] < 0:
            bad(key, "El tiempo no puede ser negativo.", row[key])
        elif asset and asset["duration_s"] and row[key] > asset["duration_s"]:
            if row[key] > asset["duration_s"] + 0.05:  # margen para el redondeo de la duración del contenedor
                bad(key, f"El vídeo dura {asset['duration_s']:.2f} s y el tiempo indicado cae después.", row[key])
            row[key] = asset["duration_s"]
    if row["t_end"] is not None and row["t_end"] < row["t"]:
        bad("t_end", "El final no puede ser anterior al inicio.", row["t_end"])
    if row["clip_start"] is not None and row["clip_end"] is not None and row["clip_end"] <= row["clip_start"]:
        bad("clip_end", "El clip tiene que terminar después de empezar.", row["clip_end"])
        return
    if _clip_holds(row):
        return
    if current is None or any(row[k] != current[k] for k in ("clip_start", "clip_end")):
        key = "clip_start" if row["clip_start"] is not None and row["clip_start"] > row["t"] else "clip_end"
        bad(key, "El recorte del clip tiene que incluir el instante de la jugada.", row[key])
    elif row["t"] != current["t"]:      # la jugada se ha movido y su recorte se había quedado donde estaba: va con ella
        end = (asset or {}).get("duration_s") or math.inf
        for key in ("clip_start", "clip_end"):
            if row[key] is not None:
                row[key] = min(max(0.0, round(row[key] + row["t"] - current["t"], 3)), end)
        if not _clip_holds(row):
            row["clip_start"] = row["clip_end"] = None


def _clip_holds(row: db.Row) -> bool:
    """¿El recorte propio incluye la jugada? Un lado sin fijar usa el margen general, que siempre la incluye."""
    return (row["clip_start"] is None or row["clip_start"] <= row["t"]) and (row["clip_end"] is None or row["clip_end"] >= row["t"])


def _check_people(ctx: MatchContext, row: db.Row, given: db.Row, current: db.Row | None, type_def: db.Row, bad) -> None:
    if row["player_id"] is not None and row["player_id"] not in ctx.players:
        bad("player_id", "Ese jugador no es de este proyecto.", row["player_id"])
    if row["team_id"] is not None and row["team_id"] not in ctx.teams:
        bad("team_id", "Ese equipo no es de este proyecto.", row["team_id"])
    if "team_id" not in given and row["player_id"] is not None and (row["team_id"] is None or (current and row["player_id"] != current["player_id"])):
        row["team_id"] = ctx.team_of(row["player_id"]) or row["team_id"]
    people: dict[tuple[str, str], dict] = {}
    for p in row["participants"] or []:
        pid = p.get("player_id")
        role = p.get("role") or type_def.get("secondary") or "other"
        if pid not in ctx.players:
            bad("participants", "Uno de los participantes no es de este proyecto.", pid)
        elif pid == row["player_id"]:
            bad("participants", "El protagonista no puede ser a la vez participante secundario.", pid)
        else:
            people[pid, role] = {"player_id": pid, "role": role}
    row["participants"] = list(people.values())


def _check_location(ctx: MatchContext, row: db.Row, given: db.Row, current: db.Row | None, bad) -> None:
    dims = geometry.field_dims(ctx.match) or (math.inf, math.inf)
    limits = {"img_x": (0, 1), "img_y": (0, 1)} | {k: (-10, dims[i % 2] + 10) for i, k in enumerate(FIELD_XY)}
    for x, y in (("img_x", "img_y"), ("field_x", "field_y"), ("field_end_x", "field_end_y")):
        if (row[x] is None) != (row[y] is None):
            bad(x if row[x] is None else y, "La posición necesita las dos coordenadas.")
        for k in (x, y):
            if row[k] is not None and not (_number(row[k]) and limits[k][0] <= row[k] <= limits[k][1]):
                bad(k, "La posición cae fuera de la imagen." if k.startswith("img") else "La posición cae fuera del campo.", row[k])
    if any(given.get(k) is not None and given[k] != (current or {}).get(k) for k in FIELD_XY):
        row["location_source"] = given.get("location_source") or "manual"
        row["calibration_id"] = given.get("calibration_id")
    elif row["location_source"] == "calibrated" and current and any(row[k] != current[k] for k in ("t", "asset_id", "player_id", "img_x", "img_y")):
        # La posición salía de la pista del jugador en ese instante: si cambia cualquiera de los dos, ya no vale.
        row.update(dict.fromkeys(("field_x", "field_y", "location_source", "calibration_id")))
    if row["field_x"] is None and row["field_end_x"] is None:
        row["location_source"] = row["calibration_id"] = None


def place_on_field(ctx: MatchContext, row: db.Row) -> None:
    """Completa la posición con la calibración: del punto marcado en la imagen o de la pista confirmada del jugador."""
    from . import locations

    if row["field_x"] is not None or row["location_source"] == "manual" or ctx.calibration_at(row["asset_id"], row["t"]) is None:
        return
    if place := locations.compute(ctx.conn, ctx.match["id"], row["asset_id"], [row])[0]:
        row.update(field_x=place[0], field_y=place[1], location_source="calibrated", calibration_id=place[2])


# ── Escribir ─────────────────────────────────────────────────────────────────────────────────


@contextmanager
def _within(conn: sqlite3.Connection, match_id: str, label: str, author: str, change: journal.Change | None) -> Iterator[journal.Change]:
    """Dentro del cambio que ya está en marcha, o en uno nuevo."""
    if change is not None:
        yield change
    else:
        with journal.change(conn, match_id, label, author) as ch:
            yield ch


def _refuse(problems: list[Problem]) -> None:
    if problems:
        raise AppError("evento_no_valido", " ".join(p.message for p in problems),
                       [{"campo": p.field, "motivo": p.message} for p in problems], status=422)


def create(conn: sqlite3.Connection, match_id: str, data: db.Row, *, author: str = "local", label: str | None = None,
           change: journal.Change | None = None) -> db.Row:
    ctx = MatchContext(conn, match_id)
    row, problems = prepare(ctx, data)
    _refuse(problems)
    place_on_field(ctx, row)
    with _within(conn, match_id, label or f"Añadir {ctx.vocabulary.label(row).lower()}", author, change) as ch:
        try:
            new = ch.insert("events", {**row, "created_by": author, "updated_by": author})
        except sqlite3.IntegrityError as exc:
            raise Conflict("evento_repetido", "Ya hay un evento con ese identificador externo en este partido.", row["external_id"]) from exc
    return load(conn, ids=[new["id"]])[0]


def update(conn: sqlite3.Connection, event_id: str, patch: db.Row, *, author: str = "local", label: str | None = None,
           change: journal.Change | None = None) -> db.Row:
    current = db.get(conn, "events", event_id)
    ctx = MatchContext(conn, current["match_id"])
    with _within(conn, current["match_id"], label or f"Editar {ctx.vocabulary.label(current).lower()}", author, change) as ch:
        apply_patch(ctx, ch, current, patch, author)
    return load(conn, ids=[event_id])[0]


def apply_patch(ctx: MatchContext, ch: journal.Change, current: db.Row, patch: db.Row, author: str) -> bool:
    """Aplica una edición ya dentro de un cambio. Devuelve si cambió algo."""
    row, problems = prepare(ctx, patch, current)
    _refuse(problems)
    place_on_field(ctx, row)
    diff = {k: v for k, v in row.items() if v != current[k]}
    if diff:
        ch.update("events", current["id"], {**diff, "updated_by": author})
    return bool(diff)


def delete(conn: sqlite3.Connection, event_id: str, *, author: str = "local", change: journal.Change | None = None) -> None:
    row = db.get(conn, "events", event_id)
    with _within(conn, row["match_id"], "Borrar evento", author, change) as ch:
        _replace_in_sequences(ch, {event_id: None})
        ch.delete("events", event_id)


def _replace_in_sequences(ch: journal.Change, swap: dict[str, str | None]) -> None:
    """Las secuencias guardan ids en una lista: se quitan los borrados y se cambian los fusionados."""
    for s in db.rows(ch.conn, """SELECT id, event_ids FROM sequences WHERE match_id=? AND EXISTS
            (SELECT 1 FROM json_each(event_ids) WHERE value IN (SELECT value FROM json_each(?)))""", (ch.match_id, list(swap))):
        kept = [x for x in (swap.get(i, i) for i in s["event_ids"]) if x]
        ch.update("sequences", s["id"], {"event_ids": list(dict.fromkeys(kept))})


def of_match(conn: sqlite3.Connection, match_id: str, ids: list[str]) -> list[db.Row]:
    """Filas de esos eventos en el orden pedido. Falla si alguno no es del partido."""
    found = {r["id"]: r for r in db.rows(conn, "SELECT * FROM events WHERE match_id=? AND id IN (SELECT value FROM json_each(?))", (match_id, list(ids)))}
    for i in ids:
        if i not in found:
            raise NotFound("el evento", i)
    return [found[i] for i in dict.fromkeys(ids)]


def bulk(conn: sqlite3.Connection, match_id: str, ids: list[str], action: str, patch: db.Row | None = None, *, author: str = "local") -> int:
    """La misma acción sobre varios eventos, como un único paso de deshacer. Devuelve cuántos cambiaron."""
    verb = {"confirm": "Confirmar", "reject": "Rechazar", "delete": "Borrar", "update": "Editar"}[action]
    ctx = MatchContext(conn, match_id)
    with journal.change(conn, match_id, f"{verb} {len(set(ids))} eventos", author) as ch:
        rows = of_match(conn, match_id, ids)
        if action == "delete":
            _replace_in_sequences(ch, dict.fromkeys(ids))
            for r in rows:
                ch.delete("events", r["id"])
            return len(rows)
        fixed = {"confirm": {"review_status": "confirmed"}, "reject": {"review_status": "rejected"}}.get(action, patch or {})
        return sum(apply_patch(ctx, ch, r, fixed, author) for r in rows)


def merge(conn: sqlite3.Connection, match_id: str, keep_id: str, merge_ids: list[str], *, author: str = "local") -> db.Row:
    """Une duplicados en `keep_id`: conserva lo suyo y completa con los otros lo que le falte.

    Un duplicado de otro vídeo no se pierde: queda como la misma jugada vista desde esa cámara.
    """
    merge_ids = [i for i in dict.fromkeys(merge_ids) if i != keep_id]
    if not merge_ids:
        raise AppError("nada_que_fusionar", "Elige al menos otro evento para fusionar.", status=422)
    ctx = MatchContext(conn, match_id)
    with journal.change(conn, match_id, f"Fusionar {len(merge_ids) + 1} eventos", author) as ch:
        keep, *others = of_match(conn, match_id, [keep_id, *merge_ids])
        merged = dict(keep)
        for o in others:
            for k in ("outcome", "player_id", "team_id", "t_end", "period_id", "external_id"):
                merged[k] = o[k] if merged[k] is None else merged[k]
            # El recorte del otro solo sirve si es del mismo vídeo e incluye la jugada que se queda.
            clip = {k: o[k] for k in ("clip_start", "clip_end")}
            if o["asset_id"] == keep["asset_id"] and merged["clip_start"] is None and merged["clip_end"] is None and _clip_holds({**clip, "t": keep["t"]}):
                merged.update(clip)
            for group in (("img_x", "img_y"), ("field_x", "field_y", "location_source", "calibration_id"), ("field_end_x", "field_end_y")):
                if merged[group[0]] is None and (o["asset_id"] == keep["asset_id"] or group[0] != "img_x"):
                    merged.update({k: o[k] for k in group if o[k] is not None})
            merged["attrs"] = {**o["attrs"], **merged["attrs"]}
            merged["tags"] = [*merged["tags"], *o["tags"]]
            merged["participants"] = [*merged["participants"], *(p for p in o["participants"] if p["player_id"] != merged["player_id"])]
            if o["notes"].strip() and o["notes"].strip() not in merged["notes"]:
                merged["notes"] = "\n".join(x for x in (merged["notes"].strip(), o["notes"].strip()) if x)
        definition, type_def = ctx.vocabulary.recorded(keep) or (None, None)
        if type_def:  # un tipo distinto puede traer atributos o resultados que este no admite
            merged["attrs"] = {k: v for k, v in merged["attrs"].items() if k in type_def["attributes"] or k in keep["attrs"]}
            merged["outcome"] = merged["outcome"] if merged["outcome"] in (*type_def["outcomes"], keep["outcome"]) else None
        # Los identificadores externos absorbidos se guardan para que reimportar el archivo no resucite el duplicado.
        absorbed = [x for o in others for x in (o["external_id"], *o["evidence"].get("merged_external_ids", [])) if x and x != merged["external_id"]]
        if absorbed:
            merged["evidence"] = {**keep["evidence"], "merged_external_ids": [*keep["evidence"].get("merged_external_ids", []), *absorbed]}
        if keep["review_status"] in ("proposed", "deferred", "rejected"):
            merged["review_status"] = "confirmed"

        for o in others:
            _hand_over(ch, keep, o)
        _replace_in_sequences(ch, dict.fromkeys(merge_ids, keep_id))
        for o in others:
            ch.delete("events", o["id"])
        apply_patch(ctx, ch, keep, {k: v for k, v in merged.items() if k in BLANK and v != keep[k]}, author)
    return load(conn, ids=[keep_id])[0]


def _hand_over(ch: journal.Change, keep: db.Row, other: db.Row) -> None:
    """Pasa al evento que se queda los enlaces, las otras cámaras y las anotaciones del que desaparece."""
    conn = ch.conn
    for r in db.rows(conn, "SELECT * FROM event_links WHERE from_id=? OR to_id=?", (other["id"], other["id"])):
        ends = {k: keep["id"] if r[k] == other["id"] else r[k] for k in ("from_id", "to_id")}
        repeated = db.one(conn, "SELECT id FROM event_links WHERE from_id=? AND to_id=? AND kind=?", (ends["from_id"], ends["to_id"], r["kind"]))
        if ends["from_id"] != ends["to_id"] and not repeated:
            ch.update("event_links", r["id"], ends)
    sightings = [(r["asset_id"], r) for r in db.rows(conn, "SELECT * FROM event_sightings WHERE event_id=?", (other["id"],))]
    for asset_id, seen in [(other["asset_id"], other), *sightings]:
        taken = db.one(conn, "SELECT id FROM event_sightings WHERE event_id=? AND asset_id=?", (keep["id"], asset_id))
        if asset_id and asset_id != keep["asset_id"] and not taken:
            ch.insert("event_sightings", {"event_id": keep["id"], "asset_id": asset_id, **{k: seen[k] for k in ("t", "clip_start", "clip_end")}})
    for r in db.rows(conn, "SELECT id FROM annotations WHERE event_id=?", (other["id"],)):
        ch.update("annotations", r["id"], {"event_id": keep["id"]})
    for r in db.rows(conn, "SELECT id FROM clips WHERE event_id=?", (other["id"],)):
        ch.relink("clips", r["id"], "event_id", keep["id"])


def link(conn: sqlite3.Connection, match_id: str, from_id: str, to_id: str, kind: str, *, author: str = "local",
         change: journal.Change | None = None) -> str:
    """Enlaza dos eventos del partido. Si el enlace ya existe, devuelve el que hay."""
    if kind not in LINK_KINDS:
        raise AppError("enlace_no_valido", f"Tipo de enlace no válido. Opciones: {', '.join(LINK_KINDS)}.", status=422)
    if from_id == to_id:
        raise AppError("enlace_no_valido", "Un evento no se puede enlazar consigo mismo.", status=422)
    of_match(conn, match_id, [from_id, to_id])
    row = db.one(conn, "SELECT id FROM event_links WHERE from_id=? AND to_id=? AND kind=?", (from_id, to_id, kind))
    if row:
        return row["id"]
    with _within(conn, match_id, "Enlazar eventos", author, change) as ch:
        return ch.insert("event_links", {"from_id": from_id, "to_id": to_id, "kind": kind})["id"]


def unlink(conn: sqlite3.Connection, link_id: str, *, author: str = "local") -> None:
    row = db.get(conn, "event_links", link_id)
    with journal.change(conn, row["match_id"], "Quitar enlace", author) as ch:
        ch.delete("event_links", link_id)


def tag_counts(conn: sqlite3.Connection, project_id: str) -> list[dict[str, Any]]:
    """Etiquetas del proyecto con el número de eventos que las llevan. Las que solo están en partidos, clips o
    secuencias salen con 0, para poder reutilizarlas."""
    return db.rows(conn, """SELECT tag, sum(n) AS n FROM (
          SELECT j.value AS tag, 1 AS n FROM events e JOIN matches m ON m.id=e.match_id, json_each(e.tags) j
            WHERE m.project_id=:p AND e.review_status <> 'rejected'
          UNION ALL SELECT j.value, 0 FROM matches m, json_each(m.tags) j WHERE m.project_id=:p
          UNION ALL SELECT j.value, 0 FROM clips c JOIN matches m ON m.id=c.match_id, json_each(c.tags) j WHERE m.project_id=:p
          UNION ALL SELECT j.value, 0 FROM sequences s JOIN matches m ON m.id=s.match_id, json_each(s.tags) j WHERE m.project_id=:p
        ) GROUP BY tag ORDER BY n DESC, tag""", {"p": project_id})
