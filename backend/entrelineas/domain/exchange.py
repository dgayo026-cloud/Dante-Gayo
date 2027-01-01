"""Importar y exportar eventos en CSV y JSON. El esquema está documentado en docs/ESQUEMA_EVENTOS.md.

Un registro es el mismo diccionario plano en los dos formatos. En CSV cada atributo ocupa una columna
`attrs.<id>`, las listas se separan con «|» y lo anidado va como JSON dentro de la celda.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
import math
import re
import sqlite3
from bisect import bisect
from collections.abc import Iterator
from contextlib import contextmanager
from operator import itemgetter
from typing import Any

from .. import __version__, db, intervals, journal
from ..clocks import Located, Timeline
from ..errors import AppError
from ..ids import now_iso
from ..intervals import EPS
from ..metrics.criteria import for_project
from . import events, taxonomy
from .text import fold, slug, storable

log = logging.getLogger("entrelineas.importar")

SCHEMA = "entrelineas-eventos"
VERSION = 1

# Orden de las columnas del CSV. «counts» solo ayuda a leer el archivo: al importar se ignora.
COLUMNS = (
    "schema", "type", "type_label", "outcome", "video", "t", "t_end", "period", "minute", "period_time",
    "player", "player_number", "team", "secondary_player", "attrs", "tags", "notes",
    "field_x", "field_y", "field_end_x", "field_end_y", "location_source", "img_x", "img_y", "clip_start", "clip_end",
    "is_replay", "review_status", "source", "confidence", "counts", "participants", "links", "sightings", "evidence",
    "id", "external_id", "video_id", "player_id", "team_id", "period_id", "run_id", "calibration_id",
    "taxonomy_id", "taxonomy_version", "created_by", "created_at", "updated_by", "updated_at",
)
NUMBERS = ("field_x", "field_y", "field_end_x", "field_end_y", "img_x", "img_y", "confidence")
TIMES = ("t", "t_end", "clip_start", "clip_end")
NESTED = {"participants": list, "links": list, "sightings": list, "evidence": dict}
PLAIN = ("notes", "location_source", "review_status", "source", "period_id")
# Cabeceras en español que se aceptan al importar.
ALIASES = {
    "tipo": "type", "accion": "type", "resultado": "outcome", "tiempo": "t", "segundo": "t", "segundos": "t", "inicio": "t",
    "fin": "t_end", "parte": "period", "periodo": "period", "minuto": "minute", "tiempo_de_parte": "period_time", "jugador": "player",
    "dorsal": "player_number", "numero": "player_number", "equipo": "team", "receptor": "secondary_player",
    "receiver": "secondary_player", "segundo_jugador": "secondary_player", "etiquetas": "tags", "notas": "notes",
    "comentario": "notes", "estado": "review_status", "revision": "review_status", "id_externo": "external_id",
    "repeticion": "is_replay", "confianza": "confidence", "origen": "source",
}
HALVES = ["H1", "H2", "ET1", "ET2", "PENS"]     # de la 1 a la 5 en un partido con mitades
TEAM_WORDS = {"local": "home", "home": "home", "visitante": "away", "away": "away", "propio": "own", "own": "own", "rival": "rival"}


# ── Exportar ─────────────────────────────────────────────────────────────────────────────────


def export_events(conn: sqlite3.Connection, match_id: str, fmt: str, filters: dict[str, Any] | None = None) -> str:
    """Texto del archivo. Sin filtros salen todos los eventos, también los rechazados, para no perder nada."""
    match = db.get(conn, "matches", match_id)
    filters = {k: v for k, v in (filters or {}).items() if v not in (None, [], "")} or {"include_rejected": True}
    found = events.load(conn, match_ids=[match_id], filters=filters)
    timeline = Timeline.load(conn, match_id)
    records = _records(conn, match, timeline, found)
    if fmt == "csv":
        return _to_csv(records)
    vocabulary = taxonomy.Vocabulary(conn, match["project_id"])
    teams = {r["id"]: r["name"] for r in db.rows(conn, "SELECT id, name FROM teams WHERE project_id=?", (match["project_id"],))}
    return json.dumps({
        "schema": SCHEMA, "version": VERSION, "exported_at": now_iso(), "app_version": __version__,
        "match": {**{k: match[k] for k in ("id", "title", "date", "format", "field_length_m", "field_width_m", "field_source", "own_side", "clock_convention", "revision")},
                  "home_team": teams.get(match["home_team_id"]), "away_team": teams.get(match["away_team_id"])},
        "videos": [{k: a[k] for k in ("id", "filename", "label", "sha256", "duration_s", "fps_avg")} for a in timeline.assets.values()],
        "periods": [{k: p[k] for k in ("id", "kind", "name", "ord", "nominal_s", "clock_start_s", "home_attacks")} for p in timeline.periods],
        "segments": [{k: s[k] for k in ("asset_id", "period_id", "kind", "t_start", "t_end", "period_start_s")} for s in timeline.segments],
        "vocabulary": _own_vocabulary(vocabulary, found),
        "events": records,
    }, ensure_ascii=False, indent=1)


def _records(conn: sqlite3.Connection, match: db.Row, timeline: Timeline, found: list[db.Row]) -> list[dict[str, Any]]:
    numbers = {r["player_id"]: r["number"] for r in db.rows(conn, "SELECT player_id, number FROM participations WHERE match_id=?", (match["id"],))}
    sightings: dict[str, list[dict]] = {}
    for s in db.rows(conn, "SELECT * FROM event_sightings WHERE match_id=? ORDER BY created_at, id", (match["id"],)):
        video = (timeline.assets.get(s["asset_id"]) or {}).get("filename")
        sightings.setdefault(s["event_id"], []).append({"video": video, "video_id": s["asset_id"], "t": s["t"], "clip_start": s["clip_start"], "clip_end": s["clip_end"]})
    out = []
    for e in found:
        clock, period = e["clock"], timeline.period_by_id.get(e["clock"]["period_id"])
        in_clock = clock["period_s"] is not None
        second = e["participants"][0] if e["participants"] else None
        out.append({
            **{k: e[k] for k in COLUMNS if k in e and k not in NESTED},
            "video": (timeline.assets.get(e["asset_id"]) or {}).get("filename"), "video_id": e["asset_id"],
            "period": period["kind"] if period else None,
            "minute": clock["label"].removeprefix(f"{clock['period_name']} ") if in_clock else None,
            "period_time": clock["period_s"],
            "player": e["player_name"], "player_number": numbers.get(e["player_id"]), "team": e["team_name"],
            "secondary_player": second["player_name"] if second else None,
            "participants": [{"role": p["role"], "player": p["player_name"], "player_number": numbers.get(p["player_id"]), "player_id": p["player_id"]} for p in e["participants"]],
            "links": [{"kind": x["kind"], "to": x["other_id"]} for x in e["links"] if x["direction"] == "from"],
            "sightings": sightings.get(e["id"], []),
            "evidence": e["evidence"],
        })
    return out


def _own_vocabulary(vocabulary: taxonomy.Vocabulary, found: list[db.Row]) -> dict[str, Any]:
    """Tipos propios que usan estos eventos, para que el archivo se entienda en otro proyecto."""
    out: dict[str, Any] = {"types": [], "attributes": {}, "outcomes": {}}
    for e in {e["type"]: e for e in found if e["type"].startswith(taxonomy.CUSTOM)}.values():
        definition, type_def = vocabulary.recorded(e) or (None, None)
        if type_def:
            out["types"].append(type_def)
            out["attributes"] |= {a: definition["attributes"][a] for a in type_def["attributes"]}
            out["outcomes"] |= {o: definition["outcomes"].get(o, o) for o in type_def["outcomes"]}
    return out


def _to_csv(records: list[dict[str, Any]]) -> str:
    """Con «;», coma decimal y BOM: así lo abre bien una hoja de cálculo configurada en español."""
    attrs = sorted({k for r in records for k in r["attrs"]})
    header = [c for name in COLUMNS for c in ([f"attrs.{a}" for a in attrs] if name == "attrs" else [name])]
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(header)
    for r in records:
        flat = {**r, **{f"attrs.{k}": v for k, v in r["attrs"].items()}, "schema": f"{SCHEMA}/{VERSION}"}
        writer.writerow([_cell(flat.get(c), nested=c in NESTED) for c in header])
    return "\ufeff" + out.getvalue()


def _cell(value: Any, nested: bool = False) -> str:
    if value is None or (nested and not value):
        return ""
    if nested:
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return repr(value).replace(".", ",")
    if isinstance(value, list):
        return _shield("|".join(x.replace("\\", "\\\\").replace("|", "\\|") for x in value))
    return _shield(value)


# Un texto que empieza así se ejecutaría como fórmula al abrir el archivo. Se antepone un apóstrofo, y también
# a los que ya empezaban por apóstrofo, para poder quitarlo al volver sin ambigüedad.
_FORMULA = ("=", "+", "-", "@", "\t", "\r", "\n", "'")


def _shield(text: str) -> str:
    return f"'{text}" if text.startswith(_FORMULA) else text


def _unshield(text: str) -> str:
    return text[1:] if text.startswith("'") and text[1:].startswith(_FORMULA) else text


# ── Leer el archivo ──────────────────────────────────────────────────────────────────────────


def _unreadable(message: str, detail: Any = None) -> AppError:
    return AppError("archivo_no_valido", message, detail, status=422)


def _check_version(value: Any) -> None:
    if not isinstance(value, int) or value > VERSION:
        raise _unreadable(f"El archivo usa la versión {value} del esquema y esta aplicación entiende hasta la {VERSION}. Actualiza la aplicación.")


def _read_json(content: str) -> tuple[list[tuple[int, dict]], dict]:
    try:
        data = json.loads(content.removeprefix("\ufeff"))
    except json.JSONDecodeError as exc:
        raise _unreadable(f"El JSON tiene un error de formato en la línea {exc.lineno}, columna {exc.colno}.") from exc
    except (ValueError, RecursionError) as exc:     # un número de miles de cifras, o listas dentro de listas sin fin
        raise _unreadable("El JSON no se puede leer: tiene un número o una anidación desmesurados.") from exc
    vocabulary = {}
    if isinstance(data, dict):
        if data.get("schema", SCHEMA) != SCHEMA:
            raise _unreadable("El archivo no es de eventos de Entre Líneas.")
        _check_version(data.get("version", VERSION))
        vocabulary, data = data.get("vocabulary") or {}, data.get("events")
        taxonomy.check_shape(vocabulary)
    if not isinstance(data, list):
        raise _unreadable("Falta la lista «events» con los eventos.")
    out = []
    for n, item in enumerate(data, start=1):
        if not isinstance(item, dict):
            raise _unreadable(f"El evento {n} no es un objeto con campos.")
        out.append((n, {ALIASES.get(k, k): v for k, v in item.items()}))
    return out, vocabulary


def read_table(content: str) -> list[list[str]]:
    """Celdas de un CSV desde su cabecera, con el separador que use."""
    text = content.removeprefix("\ufeff")
    head = text.lstrip().splitlines()[0] if text.strip() else ""
    delimiter = max((";", ",", "\t"), key=head.count)
    try:
        table = list(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True))
    except csv.Error as exc:
        raise _unreadable("El CSV está mal formado: revisa que las comillas se abran y se cierren.", str(exc)) from exc
    while table and not any(c.strip() for c in table[0]):
        table.pop(0)
    if not table:
        raise _unreadable("El archivo está vacío.")
    return table


def _read_csv(content: str) -> tuple[list[tuple[int, dict]], list[dict]]:
    """Registros con su número de fila, contando la cabecera como fila 1, y avisos sobre las columnas."""
    table = read_table(content)
    known_attrs = set(taxonomy.base()["attributes"])
    header, warnings = [], []
    for title in table[0]:
        name = title.strip()
        if not name.startswith("attrs."):
            name = slug(name)
            name = ALIASES.get(name, name)
            if name in known_attrs and name not in COLUMNS:
                name = f"attrs.{name}"
            elif name not in COLUMNS or name == "attrs":
                if name:
                    warnings.append({"row": 1, "field": title.strip(), "message": f"La columna «{title.strip()}» no se conoce y se ignora."})
                name = ""
        if name and name in header:
            raise _unreadable(f"La columna «{title.strip()}» está repetida.")
        header.append(name)
    if "type" not in header:
        raise _unreadable("Falta la columna «type» (o «tipo») con el tipo de cada evento.")
    if "t" not in header and not ("period" in header and {"minute", "period_time"} & set(header)):
        raise _unreadable("Falta el tiempo: usa la columna «t» con el tiempo de vídeo, o «period» y «minute» con la parte y el minuto.")
    out = []
    for n, cells in enumerate(table[1:], start=2):
        if not any(c.strip() for c in cells):
            continue
        raw: dict[str, Any] = {"attrs": {}}
        for name, cell in zip(header, cells, strict=False):
            value = _unshield(cell if name == "notes" else cell.strip()) or None
            if name.startswith("attrs."):
                raw["attrs"][name.removeprefix("attrs.")] = value
            elif name:
                raw[name] = value
        if any(c.strip() for c in cells[len(header):]):
            raw["_extra_cells"] = True
        out.append((n, raw))
    if out and isinstance(out[0][1].get("schema"), str):
        name, _, version = out[0][1]["schema"].partition("/")
        if name != SCHEMA:
            raise _unreadable("El archivo no es de eventos de Entre Líneas.")
        _check_version(int(version) if version.isdigit() else version)
    return out, warnings


# ── Interpretar valores ──────────────────────────────────────────────────────────────────────


EXTRA_CELLS = "La fila tiene más celdas que columnas la cabecera. Revisa si falta alguna comilla."


def digest_of(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()[:16]


class _Bad(Exception):
    def __init__(self, field: str, message: str, value: Any = None):
        self.field, self.message, self.value = field, message, value


# Lo que da Python al tropezar con un dato de otro tipo. `_check_shape` lo evita; esto es la red para lo que se le escape.
_SURPRISES = (ValueError, TypeError, OverflowError, KeyError, AttributeError)


def _check_shape(raw: dict[str, Any]) -> None:
    """Un valor suelto donde va un valor suelto, y todo se puede guardar. Las listas las mira cada campo."""
    for key, value in raw.items():
        if not storable(value):
            raise _Bad(key, "Lleva un número que no es finito o un carácter roto.")
        if key in COLUMNS and key not in NESTED and key not in ("attrs", "tags") and isinstance(value, list | dict):
            raise _Bad(key, "Tiene que ser un texto o un número, no una lista ni un objeto.", value)


def _number(value: Any, field: str) -> float:
    try:
        number = float(value if isinstance(value, int | float) and not isinstance(value, bool) else str(value).strip().replace(",", "."))
    except (ValueError, OverflowError):
        number = math.nan
    if not math.isfinite(number):
        raise _Bad(field, f"«{_short(value)}» no es un número.", value)
    return number


def _short(value: Any) -> Any:
    """Un valor malo, tal como se enseña en el aviso de su fila."""
    if value is None or (isinstance(value, int | float) and abs(value) < 1e15):
        return value
    text = str(value).encode("utf-8", "replace").decode()
    return text if len(text) <= 80 else f"{text[:79]}…"


def _shirt(value: Any) -> int:
    number = _number(value, "player_number")
    if not (number.is_integer() and 0 <= number <= 999):
        raise _Bad("player_number", f"El dorsal «{_short(value)}» tiene que ser un número entero de 0 a 999.", value)
    return int(number)


def parse_seconds(value: Any, field: str = "t") -> float:
    """Segundos, `mm:ss` o `h:mm:ss`, con decimales si hacen falta."""
    if not isinstance(value, str) or ":" not in value:
        return _number(value, field)
    parts = value.strip().replace(",", ".").split(":")
    if len(parts) > 3 or not all(re.fullmatch(r"\d+", p) for p in parts[:-1]) or not re.fullmatch(r"\d{1,2}(\.\d*)?", parts[-1]) or float(parts[-1]) >= 60:
        raise _Bad(field, f"«{value}» no es un tiempo. Escribe segundos o minutos:segundos, por ejemplo 754.5 o 12:34.", value)
    total = 0.0
    for p in parts:
        total = total * 60 + float(p)
    return total


def parse_minute(value: Any) -> float:
    """Segundos de un minuto de partido escrito como `63`, `63:12` o `45+2:10`."""
    return sum(parse_seconds(x, "minute") if ":" in x else _number(x, "minute") * 60 for x in str(value).split("+", 1))


def _flag(value: Any, field: str) -> bool:
    if isinstance(value, bool):
        return value
    word = fold(value)
    if word in ("true", "si", "yes", "1", "x", "verdadero"):
        return True
    if word in ("false", "no", "0", "falso"):
        return False
    raise _Bad(field, f"«{value}» no es ni sí ni no.", value)


def _texts(value: Any, field: str) -> list[str]:
    if isinstance(value, list) and all(isinstance(x, str) for x in value):
        return value
    if not isinstance(value, str):
        raise _Bad(field, "Tiene que ser una lista de textos.", value)
    return [re.sub(r"\\(.)", r"\1", x).strip() for x in re.findall(r"(?:\\.|[^|\\])+", value)]


def _nested(value: Any, field: str) -> Any:
    """Lista de objetos u objeto, según el campo. En CSV llega como JSON dentro de la celda."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except json.JSONDecodeError:
            raise _Bad(field, "La celda tiene que contener JSON válido, como el que escribe la exportación.", value[:80]) from None
    value = value or NESTED[field]()
    if not isinstance(value, NESTED[field]) or (isinstance(value, list) and not all(isinstance(x, dict) for x in value)):
        raise _Bad(field, "Tiene que ser una lista de objetos." if NESTED[field] is list else "Tiene que ser un objeto con campos.")
    if not storable(value) or (isinstance(value, list) and any(isinstance(v, list | dict) for x in value for v in x.values())):
        raise _Bad(field, "Uno de sus valores no es un texto ni un número que se pueda guardar.")
    return value


def _attribute(attr: dict[str, Any], value: Any, field: str) -> Any:
    """Valor de un atributo con su tipo. Las opciones se admiten por identificador o por nombre."""
    if attr["type"] == "bool":
        return taxonomy.UNKNOWN if attr.get("unknown") and fold(value) in (taxonomy.UNKNOWN, "no se ve") else _flag(value, field)
    if attr["type"] == "number":
        number = _number(value, field)
        return int(number) if number.is_integer() else number
    if attr["type"] == "list":
        return _texts(value, field)
    if attr["type"] == "enum":
        return next((o["id"] for o in attr["options"] if value == o["id"] or fold(value) == fold(o["label"])), value)
    return str(value)


# ── La misma jugada dos veces ────────────────────────────────────────────────────────────────

NEAR_S = 2.0            # quien etiqueta a mano en otro programa no clava el instante: se mira algo más lejos que entre propuestas propias
SAME_ACTION = {"control": "reception", "interception": "recovery"}      # otro programa puede llamar así a la misma jugada


def action(event_type: str) -> str:
    return SAME_ACTION.get(event_type, event_type)


def provenance(event: db.Row) -> dict[str, Any] | None:
    """De qué programa y archivo vino (`foreign.py`), o None si no es de fuera."""
    origin = event["evidence"].get("import")
    return origin if isinstance(origin, dict) else None


def told_apart(a: db.Row, b: db.Row) -> bool:
    """¿Las dos vienen del mismo programa, que ya las da por jugadas distintas? Mismo archivo, o con identificador propio cada una."""
    x, y = provenance(a), provenance(b)
    return bool(x and y) and slug(x.get("provider")) == slug(y.get("provider")) and (x.get("file") == y.get("file") or bool(x.get("id") and y.get("id")))


def compatible(a: db.Row, b: db.Row) -> bool:
    return not any(a[k] and b[k] and a[k] != b[k] for k in ("player_id", "team_id"))


def reach(timeline: Timeline, a: db.Row, b: db.Row, place: str, tolerance: float) -> float | None:
    """A cuántos segundos como mucho se pregunta si las dos son la misma, o None si algo las distingue. `place`: el vídeo o la parte donde se comparan."""
    by_clock = place in timeline.period_by_id
    if by_clock and timeline.to_reference(a["asset_id"], 0.0)[0] == timeline.to_reference(b["asset_id"], 0.0)[0]:
        return None             # del mismo vídeo, o sincronizadas: ya se comparan ahí, que es más exacto
    outside = bool(provenance(a) or provenance(b))      # de otro programa: ni el instante ni el nombre del tipo son tan exactos
    if not outside and a["type"] != b["type"] or not compatible(a, b) or told_apart(a, b):
        return None
    return max(tolerance, NEAR_S) if outside or by_clock else tolerance


class _Nearby:
    """Lo que ya hay en el partido, para encontrar la jugada que una fila puede estar repitiendo. El mismo criterio con que pregunta la bandeja."""

    def __init__(self, timeline: Timeline, existing: list[db.Row], tolerance: float):
        self.timeline, self.tolerance = timeline, tolerance
        self.found: dict[tuple[str, str], list[tuple[float, db.Row]]] = {}
        for e in existing:
            for place, t in self._places(e):
                self.found.setdefault((action(e["type"]), place), []).append((t, e))
        for group in self.found.values():
            group.sort(key=itemgetter(0))

    def _places(self, e: db.Row) -> list[tuple[str, float]]:
        """Ninguno si no cuenta: una descartada o vista en una repetición no se puede contar dos veces."""
        counts = e["asset_id"] and not e["is_replay"] and e["review_status"] != "rejected" and not intervals.contains(self.timeline.replays.get(e["asset_id"], []), e["t"])
        return self.timeline.places(e["asset_id"], e["t"]) if counts else []

    def find(self, new: db.Row) -> tuple[float, db.Row] | None:
        """La más cercana y los segundos que las separan."""
        near, widest = [], max(self.tolerance, NEAR_S) + EPS
        for place, t in self._places(new):
            group = self.found.get((action(new["type"]), place), [])
            i, j = (bisect(group, x, key=itemgetter(0)) for x in (t - widest, t + widest))
            near += [(abs(u - t), e) for u, e in group[i:j] if abs(u - t) <= (reach(self.timeline, new, e, place, self.tolerance) or -1) + EPS]
        return min(near, key=itemgetter(0), default=None)


# ── De quién es un dorsal ────────────────────────────────────────────────────────────────────


def shirts(p: db.Row) -> set[int]:
    """Los dorsales que alguien ha llevado en el partido: el suyo y los de sus ratos en el campo."""
    return {n for n in (p["number"], *(s.get("number") for s in p["stints"])) if n is not None}


def may_wear(p: db.Row, shirt: int | None, at: Located) -> bool:
    """¿Podía llevar ese dorsal en ese momento? Si no se sabe el minuto o no constan sus ratos, basta con que lo llevara en el partido."""
    if shirt not in shirts(p) or p["played"] is False:
        return False
    return not p["stints"] or at.period_id is None or any(
        s["period_id"] == at.period_id and (p["number"] if s.get("number") is None else s["number"]) == shirt
        and (at.period_s is None or (s.get("start_s") or 0.0) - EPS <= at.period_s < (math.inf if s.get("end_s") is None else s["end_s"]) - EPS) for s in p["stints"])


# ── Importar ─────────────────────────────────────────────────────────────────────────────────


class _Rollback(Exception):
    pass


def import_events(conn: sqlite3.Connection, match_id: str, *, fmt: str, content: str, asset_id: str | None = None,
                  dry_run: bool = False, create_players: bool = False, author: str = "local") -> dict[str, Any]:
    """Importa las filas válidas y explica las que no. `ImportResult` de types.ts.

    El ensayo hace exactamente lo mismo que la importación y lo revierte, así que cuenta lo que pasaría de verdad.
    """
    if fmt == "json":
        records, extra = _read_json(content)
        run = _Import(conn, match_id, asset_id, create_players, author, extra, [])
    else:
        records, warnings = _read_csv(content)
        run = _Import(conn, match_id, asset_id, create_players, author, {}, warnings)
    return write(run, records, dry_run)


def write(run: _Import, records: list[tuple[int, dict]], dry_run: bool, total: int | None = None) -> dict[str, Any]:
    """Guarda los registros en un solo paso de deshacer, o lo ensaya."""
    conn = run.conn
    try:
        with db.tx(conn):
            with journal.change(conn, run.ctx.match["id"], "Importar eventos", run.author) as ch:
                run.execute(ch, records)
            if dry_run:
                raise _Rollback
    except _Rollback:
        pass
    return {"dry_run": dry_run, "total": len(records) if total is None else total, "created": run.created, "updated": run.updated, "skipped": run.skipped,
            "possible_duplicates": sorted(run.twins, key=itemgetter("row")),
            "errors": sorted(run.errors, key=itemgetter("row")), "warnings": sorted(run.warnings, key=itemgetter("row"))}


class _Import:
    def __init__(self, conn, match_id, asset_id, create_players, author, vocabulary, warnings):
        self.conn, self.author, self.create_players = conn, author, create_players
        self.ctx = events.MatchContext(conn, match_id)
        self.timeline = Timeline.load(conn, match_id)
        self.default_asset = asset_id
        self.file_vocabulary = vocabulary
        self.created = self.updated = self.skipped = 0
        self.errors: list[dict] = []
        self.twins: list[dict] = []
        self.warnings: list[dict] = warnings
        if asset_id is not None and asset_id not in self.ctx.assets:
            raise AppError("video_no_valido", "El vídeo elegido no es de este partido.", status=422)

    def fail(self, row: int, field: str | None, message: str, value: Any = None) -> None:
        self.errors.append({"row": row, "field": field, "message": message, "value": _short(value)})

    def warn(self, row: int, field: str | None, message: str) -> None:
        self.warnings.append({"row": row, "field": field, "message": message})

    def execute(self, ch: journal.Change, records: list[tuple[int, dict]]) -> None:
        mid = self.ctx.match["id"]
        self.by_id = {r["id"]: r for r in db.rows(self.conn, "SELECT * FROM events WHERE match_id=?", (mid,))}
        self.by_external = {r["external_id"]: r for r in self.by_id.values() if r["external_id"]}
        self.absorbed = {x for r in self.by_id.values() for x in r["evidence"].get("merged_external_ids", [])}
        self.near = _Nearby(self.timeline, list(self.by_id.values()), for_project(self.conn, self.ctx.match["project_id"])["proposal_tolerance_s"])
        done: dict[str, str] = {}      # identificador en el archivo -> evento
        links: list[tuple[int, str, dict]] = []
        readable = []
        for n, raw in records:
            try:
                _check_shape(raw)
                readable.append((n, raw))
            except _Bad as bad:
                self.fail(n, bad.field, bad.message, bad.value)
        self._learn_types(readable)
        for n, raw in readable:
            try:
                with self._whole(ch):
                    event_id = self._one(ch, n, raw, done)
            except _Bad as bad:
                self.fail(n, bad.field, bad.message, bad.value)
                continue
            except _SURPRISES as exc:
                log.warning("fila %s de la importación sin entender", n, exc_info=True)
                self.fail(n, None, f"No se entiende esta fila: algún campo no tiene el tipo que le toca ({type(exc).__name__}).")
                continue
            for key in (raw.get("id"), raw.get("external_id")):
                if key and event_id:
                    done[str(key)] = event_id
            links += [(n, event_id, x) for x in raw.get("links") or [] if event_id]
        for n, from_id, x in links:
            to_id = done.get(str(x.get("to"))) or (x.get("to") if x.get("to") in self.by_id else None)
            if to_id is None or to_id == from_id or x.get("kind") not in events.LINK_KINDS:
                self.warn(n, "links", "Se omite un enlace: apunta a un evento que no está en el archivo ni en el partido.")
            else:
                events.link(self.conn, mid, from_id, to_id, x["kind"], change=ch)

    @contextmanager
    def _whole(self, ch: journal.Change) -> Iterator[None]:
        """Una fila entra entera o no deja nada: si falla después de crear a su jugador, el jugador también se va, y con él su aviso."""
        counts, warned, touched, twins = (self.created, self.updated, self.skipped), len(self.warnings), len(ch.touched), len(self.twins)
        known = [(d, set(d)) for d in (self.ctx.players, self.ctx.participations)]
        self.conn.execute("SAVEPOINT fila")
        try:
            yield
        except BaseException:
            if self.conn.in_transaction:        # con el disco lleno, SQLite ya la ha deshecho por su cuenta
                self.conn.execute("ROLLBACK TO fila")
            self.created, self.updated, self.skipped = counts
            del self.warnings[warned:], ch.touched[touched:], self.twins[twins:]
            for d, before in known:
                for new in set(d) - before:
                    del d[new]
            raise
        finally:
            if self.conn.in_transaction:
                self.conn.execute("RELEASE fila")

    def _learn_types(self, records: list[tuple[int, dict]]) -> None:
        """Los tipos que el proyecto no conoce se guardan como propios, con los atributos y resultados que traen."""
        vocabulary = self.ctx.vocabulary
        given = {t.get("id"): {k: v for k, v in t.items() if v is not None} for t in self.file_vocabulary.get("types") or []}
        base = taxonomy.base()
        attributes = dict(self.file_vocabulary.get("attributes") or {})
        fresh: dict[str, dict] = {}
        for n, raw in records:
            text = str(raw.get("type") or "").strip()
            stored = self.by_id.get(str(raw.get("id"))) or {}
            if not text or stored.get("type") == text or vocabulary.resolve_type(text):
                continue
            tid = taxonomy.CUSTOM + (slug(text.removeprefix(taxonomy.CUSTOM)) or "sin_nombre")
            if tid not in fresh:
                label = str(raw.get("type_label") or "") or text.removeprefix(taxonomy.CUSTOM).replace("_", " ").strip()
                fresh[tid] = {"id": tid, "label": label[:1].upper() + label[1:], "family": "context", "kind": "point", "outcomes": [], "attributes": [], **given.get(text, {})}
                self.warn(n, "type", f"El tipo «{text}» no existe. Se crea como tipo propio «{fresh[tid]['label']}».")
            if text not in given:
                t = fresh[tid]
                if raw.get("outcome") and str(raw["outcome"]) not in t["outcomes"]:
                    t["outcomes"] = [*t["outcomes"], str(raw["outcome"])]
                for a, value in (raw["attrs"] if isinstance(raw.get("attrs"), dict) else {}).items():
                    if value is not None and a not in t["attributes"]:
                        t["attributes"] = [*t["attributes"], a]
                        if a not in base["attributes"]:
                            attributes.setdefault(a, {"label": a.replace("_", " ").capitalize(), "type": "text"})
        if fresh:
            taxonomy.add_imported(self.conn, self.ctx.match["project_id"], list(fresh.values()), attributes, dict(self.file_vocabulary.get("outcomes") or {}))
            self.ctx.vocabulary = taxonomy.Vocabulary(self.conn, self.ctx.match["project_id"])

    def _one(self, ch: journal.Change, n: int, raw: dict, done: dict[str, str]) -> str | None:
        if raw.pop("_extra_cells", False):
            raise _Bad(None, EXTRA_CELLS)
        origin = raw.pop("_origin", None)       # de otro programa: entra como propuesta (foreign.py)
        file_id, external = (str(raw[k]) if raw.get(k) else None for k in ("id", "external_id"))
        for key in (file_id, external):
            if key and key in done:
                raise _Bad("external_id" if key == external else "id", f"El identificador «{key}» está repetido en el archivo.", key)
        current = self.by_id.get(file_id or "") or self.by_external.get(external or file_id or "")
        if current is None and self.absorbed & {file_id, external}:
            self.skipped += 1  # se fusionó con otro evento: volver a crearlo repetiría el duplicado
            return None
        # Huella de la fila tal como vino: si no ha cambiado, lo corregido después en la aplicación manda.
        digest = digest_of(raw)
        for key in NESTED:
            if key in raw:
                raw[key] = _nested(raw[key], key)
        reviewed = origin is not None and current is not None and current["review_status"] != "proposed"     # lo que ya dijo la persona manda
        if current and "evidence" not in raw and (reviewed or current["evidence"].get("import_row") == digest):
            self.skipped += 1
            return current["id"]
        for s in raw.get("sightings") or []:
            s["t"] = parse_seconds(s.get("t"), "sightings")
            s |= {k: None if s.get(k) is None else parse_seconds(s[k], "sightings") for k in ("clip_start", "clip_end")}
        if not isinstance(raw.get("attrs") or {}, dict):
            raise _Bad("attrs", "Tiene que ser un objeto con los atributos y su valor.")
        data = self._data(ch, n, raw, current)
        row, problems = events.prepare(self.ctx, data, current)
        if problems:
            for p in problems[1:]:
                self.fail(n, *p)
            raise _Bad(*problems[0])

        seen = {} if "evidence" in raw else {"evidence": {**row["evidence"], **({"import": origin} if origin else {}), "import_row": digest}}
        if current:
            diff = {k: v for k, v in row.items() if v != current[k]}
            if diff:
                diff |= seen
                ch.update("events", current["id"], {**diff, "updated_by": self.author})
                self.updated += 1
            else:
                self.skipped += 1
            event_id = current["id"]
        else:
            if "field_x" not in raw:
                events.place_on_field(self.ctx, row)
            stamps = {"created_by": self.author, "updated_by": self.author} | {k: raw[k] for k in ("created_by", "created_at", "updated_by", "updated_at") if raw.get(k)}
            if file_id and re.fullmatch(r"evt_[0-9a-z]{14}", file_id) and db.find(self.conn, "events", file_id) is None:
                stamps["id"] = file_id
            elif file_id and row["external_id"] is None:
                row["external_id"] = file_id
            new = ch.insert("events", {**row, **seen, **stamps})
            event_id = new["id"]
            self.created += 1
            if twin := self.near.find(new):
                self.twins.append({"row": n, "event_id": twin[1]["id"], "message": self._twin_text(new, *twin)})
        self._sightings(ch, n, event_id, row["asset_id"], raw.get("sightings") or [])
        return event_id

    def _twin_text(self, new: db.Row, apart: float, old: db.Row) -> str:
        who = (self.ctx.players.get(old["player_id"] or "") or self.ctx.teams.get(old["team_id"] or "") or {}).get("name")
        state = ("sin revisar" if old["review_status"] in ("proposed", "deferred") else "ya en el partido") + (", en otro vídeo" if old["asset_id"] != new["asset_id"] else "")
        return (f"Puede ser la misma que «{self.ctx.vocabulary.label(old)}»{f' de {who}' if who else ''} ({state}), "
                f"en {self.timeline.locate(old['asset_id'], old['t']).label}, a {apart:.1f} s.".replace(f"{apart:.1f}", f"{apart:.1f}".replace(".", ",")))

    def _data(self, ch: journal.Change, n: int, raw: dict, current: db.Row | None) -> db.Row:
        """Traduce un registro del archivo a los campos de un evento. Lo que no viene en el archivo no se toca."""
        data: db.Row = {k: raw[k] for k in PLAIN if k in raw}
        for k in NUMBERS:
            if k in raw:
                data[k] = None if raw[k] is None else _number(raw[k], k)
        for k in TIMES:
            if k in raw and (raw[k] is not None or k != "t"):
                data[k] = None if raw[k] is None else parse_seconds(raw[k], k)
        if raw.get("is_replay") is not None:
            data["is_replay"] = _flag(raw["is_replay"], "is_replay")
        if "tags" in raw:
            data["tags"] = _texts(raw["tags"], "tags") if raw["tags"] else []
        if "external_id" in raw:
            data["external_id"] = None if raw["external_id"] is None else str(raw["external_id"])
        if "evidence" in raw:
            data["evidence"] = raw["evidence"]
        if not raw.get("source"):
            data.pop("source", None)
            if current is None:
                data["source"] = "import"
        if not raw.get("review_status"):
            data.pop("review_status", None)
        for k, table in (("run_id", "analysis_runs"), ("calibration_id", "calibrations")):
            if raw.get(k) and db.find(self.conn, table, raw[k]):
                data[k] = raw[k]
        if data.get("period_id") is not None and data["period_id"] not in self.ctx.periods:
            del data["period_id"]

        self._type(raw, data, current)
        self._when(raw, data, current)
        self._who(ch, n, raw, data, current)
        return data

    def _type(self, raw: dict, data: db.Row, current: db.Row | None) -> None:
        text = str(raw.get("type") or "").strip()
        if not text and current is None:
            raise _Bad("type", "Falta el tipo de evento.")
        if text and text != (current or {}).get("type"):
            data["type"] = self.ctx.vocabulary.resolve_type(text) or taxonomy.CUSTOM + slug(text.removeprefix(taxonomy.CUSTOM))
        if raw.get("taxonomy_id"):
            data["taxonomy_id"] = raw["taxonomy_id"]
            data["taxonomy_version"] = None if raw.get("taxonomy_version") is None else int(_number(raw["taxonomy_version"], "taxonomy_version"))
        tid = data.get("type") or current["type"]
        definition, type_def = (self.ctx.vocabulary.exact(tid, data.get("taxonomy_id"), data.get("taxonomy_version"))
                                or self.ctx.vocabulary.active(tid) or self.ctx.vocabulary.recorded(current or {"type": tid}))
        if "outcome" in raw:
            value = raw["outcome"]
            data["outcome"] = value and next((o for o in type_def["outcomes"] if value == o or fold(value) == fold(definition["outcomes"][o])), value)
        if "attrs" in raw:
            data["attrs"] = {}
            for a, value in (raw["attrs"] or {}).items():
                known = definition["attributes"].get(a) or taxonomy.base()["attributes"].get(a)
                data["attrs"][a] = value if value is None or known is None else _attribute(known, value, f"attrs.{a}")

    def _when(self, raw: dict, data: db.Row, current: db.Row | None) -> None:
        assets = self.ctx.assets
        named = [a["id"] for a in assets.values() if raw.get("video") and a["filename"] == raw["video"]]
        if raw.get("video_id") in assets:
            data["asset_id"] = raw["video_id"]
        elif len(named) == 1:
            data["asset_id"] = named[0]
        elif self.default_asset:
            data["asset_id"] = self.default_asset
        elif raw.get("video") and "t" in data:
            reason = "Hay varios vídeos con ese nombre" if named else f"El vídeo «{raw['video']}» no está en este partido"
            raise _Bad("video", f"{reason}. Elige a qué vídeo corresponden los tiempos al importar.", raw["video"])
        if "t" in data or (current and not raw.get("period")):
            return
        # Sin tiempo de vídeo: la parte y el minuto lo dan, si ese momento se grabó.
        if not raw.get("period"):
            raise _Bad("t", "Falta el tiempo de vídeo, o la parte y el minuto.")
        period = self._period(raw["period"])
        if raw.get("period_time") is not None:
            seconds = parse_seconds(raw["period_time"], "period_time")
        elif raw.get("minute") is not None:
            seconds = parse_minute(raw["minute"]) - self.timeline.match_seconds(period["id"], 0.0)
            if seconds < 0:
                raise _Bad("minute", f"El minuto {raw['minute']} no cae dentro de «{period['name']}» con el reloj de este partido.", raw["minute"])
        else:
            raise _Bad("minute", "Falta el minuto dentro de la parte.")
        found = self.timeline.to_video(period["id"], seconds)
        if found is None:
            raise _Bad("minute" if raw.get("period_time") is None else "period_time", f"Ese momento de «{period['name']}» no está en ningún tramo de vídeo marcado.", raw.get("minute") or raw.get("period_time"))
        data["asset_id"], data["t"] = found

    def _period(self, value: Any, order: int | None = None) -> db.Row:
        """Por identificador, tipo o nombre y, si no es ninguno, por su número: `order`, si quien llama ya lo ha entendido."""
        word, periods = fold(value), self.timeline.periods
        found = next((p for p in periods if word in (fold(p["id"]), fold(p["kind"]), fold(p["name"]))), None)
        if found := found or self._nth(order or (int(word) if re.fullmatch(r"[1-9]", word) else 0)):
            return found
        names = ", ".join(f"{p['kind']} ({p['name']})" for p in periods) or "ninguna"
        raise _Bad("period", f"Este partido no tiene la parte «{value}». Partes: {names}.", value)

    def _nth(self, n: int) -> db.Row | None:
        """Una parte borrada o vuelta a añadir cambia la lista, no cuál es la primera: con mitades manda el tipo y, con cuartos o bloques, el reloj."""
        periods = sorted(self.timeline.periods, key=itemgetter("clock_start_s"))
        at = periods[n - 1] if 0 < n <= len(periods) else None
        if not any(p["kind"] in HALVES[:2] for p in periods):
            return at
        own = next((p for p in periods if [p["kind"]] == HALVES[n - 1:n]), None)
        return own or (at if at and at["kind"] not in HALVES else None)

    # ── Personas ──
    def _who(self, ch: journal.Change, n: int, raw: dict, data: db.Row, current: db.Row | None) -> None:
        if "team" in raw or "team_id" in raw:
            data["team_id"] = self._team(raw)
        team_id, at = data.get("team_id"), self._moment(data, current)
        if {"player", "player_number", "player_id"} & set(raw):
            data["player_id"] = self._player(ch, n, raw.get("player"), raw.get("player_number"), raw.get("player_id"), team_id, "player", at)
        if data.get("team_id") is None and data.get("player_id") and not raw.get("team"):
            data.pop("team_id", None)  # sin equipo en el archivo, lo pone el jugador
        if raw.get("participants"):
            people = []
            for p in raw["participants"]:
                people.append({"role": p.get("role"), "player_id": self._player(ch, n, p.get("player"), p.get("player_number"), p.get("player_id"), None, "participants", at)})
            data["participants"] = people
        elif raw.get("secondary_player") is not None:
            text = str(raw["secondary_player"])
            name, number = (None, text) if text.strip().isdigit() else (text, None)
            data["participants"] = [{"role": None, "player_id": self._player(ch, n, name, number, None, None, "secondary_player", at)}]
        elif "participants" in raw or "secondary_player" in raw:
            data["participants"] = []

    def _moment(self, data: db.Row, current: db.Row | None) -> Located:
        """Parte y minuto de la jugada: dicen quién llevaba entonces un dorsal que han llevado dos."""
        where = {**(current or {}), **data}
        only = next(iter(self.ctx.assets)) if len(self.ctx.assets) == 1 else None
        return self.timeline.locate(where.get("asset_id") or only, where["t"], where.get("period_id"))

    def _team(self, raw: dict) -> str | None:
        teams, match = self.ctx.teams, self.ctx.match
        if raw.get("team_id") in teams:
            return raw["team_id"]
        if not raw.get("team"):
            return None
        word = fold(raw["team"])
        named = [t["id"] for t in teams.values() if word in (fold(t["name"]), fold(t["short_name"]))]
        ours = [t for t in named if t in (match["home_team_id"], match["away_team_id"])]
        if len(ours or named) == 1:
            return (ours or named)[0]
        side = TEAM_WORDS.get(word)
        if side in ("own", "rival") and match["own_side"]:
            side = match["own_side"] if side == "own" else ("away" if match["own_side"] == "home" else "home")
        if side in ("home", "away") and match[f"{side}_team_id"]:
            return match[f"{side}_team_id"]
        raise _Bad("team", f"No hay un equipo «{raw['team']}» en este proyecto." if not named else f"Hay varios equipos llamados «{raw['team']}».", raw["team"])

    def _player(self, ch: journal.Change, n: int, name: Any, number: Any, player_id: str | None, team_id: str | None, field: str, at: Located) -> str | None:
        """Busca por identificador y, si no, entre quienes juegan el partido: por nombre o por dorsal y equipo.

        Un nombre igual fuera del partido no basta: puede ser otra persona. Con homónimos, el dorsal o el equipo deciden. Un dorsal que
        cambió de dueño a mitad del partido es de quien lo llevaba en el minuto de la jugada (`at`); si no se sabe, se pregunta."""
        players, here = self.ctx.players, self.ctx.participations
        if player_id in players:
            return player_id
        shirt = None if number is None else _shirt(number)
        worn = [pid for pid, p in here.items() if shirt in shirts(p)]
        wears = [pid for pid in worn if here[pid]["team_id"] == team_id is not None]
        if len(wears) > 1:
            wears = [pid for pid in wears if may_wear(here[pid], shirt, at)]
        same = [p for p in players.values() if name and fold(p["name"]) == fold(name)]
        if name:
            found = [p for p in same if p["id"] in here]
            if len(wears) == 1 and wears[0] not in {p["id"] for p in found}:
                if not found:
                    self.warn(n, field, f"«{_short(name)}» se toma por «{players[wears[0]]['name']}», que lleva el {shirt} de su equipo en este partido.")
                    return wears[0]
                if len(found) == 1:
                    self.warn(n, field, f"El dorsal {shirt} es de «{players[wears[0]]['name']}» en este partido. Se deja la jugada a «{found[0]['name']}» por el nombre.")
        elif shirt is not None:
            found = [players[pid] for pid in worn]
        else:
            return None
        checks = (lambda p: p["id"] in worn,
                  lambda p: team_id is not None and (self.ctx.team_of(p["id"]) or p["team_id"]) == team_id,
                  lambda p: may_wear(here[p["id"]], shirt, at))
        for check in checks:
            if len(found) > 1:
                found = [p for p in found if check(p)] or found
        if len(found) == 1:
            return found[0]["id"]
        who = f"«{name}»" if name else f"el dorsal {shirt}"
        if not name and field == "player":
            field = "player_number"  # la celda que hay que corregir
        if found:
            one_team = field != "player_number" or len({here[p["id"]]["team_id"] for p in found}) == 1
            missing = "el dorsal o el equipo" if name else "el nombre" if one_team else "el equipo o el nombre"
            raise _Bad(field, f"Hay {len(found)} jugadores que encajan con {who}. Añade {missing} para distinguirlos.", name or number)
        if same:
            raise _Bad(field, f"Hay alguien llamado {who} en el proyecto, pero no juega este partido, y puede ser otra persona. Añade a quien sea a la lista del partido.", name)
        if not name or not self.create_players:
            hint = "Añádelo a la lista del partido, o importa con la opción de crear jugadores." if name else "Ponle ese dorsal a un jugador del partido."
            raise _Bad(field, f"No se encuentra {who} en este partido. {hint}", name or number)
        new = db.insert(self.conn, "players", {"project_id": self.ctx.match["project_id"], "team_id": team_id, "name": str(name).strip(), "default_number": shirt})
        players[new["id"]] = new
        here[new["id"]] = ch.insert("participations", {"player_id": new["id"], "team_id": team_id, "number": shirt})
        self.warn(n, field, f"Se crea el jugador «{new['name']}».")
        return new["id"]

    def _sightings(self, ch: journal.Change, n: int, event_id: str, asset_id: str, sightings: list[dict]) -> None:
        for s in sightings:
            named = [a["id"] for a in self.ctx.assets.values() if a["filename"] == s.get("video")]
            other = s["video_id"] if s.get("video_id") in self.ctx.assets else named[0] if len(named) == 1 else None
            if other is None or other == asset_id:
                self.warn(n, "sightings", "Se omite la segunda cámara de esta jugada: su vídeo no está en el partido.")
            elif not db.one(self.conn, "SELECT id FROM event_sightings WHERE event_id=? AND asset_id=?", (event_id, other)):
                ch.insert("event_sightings", {"event_id": event_id, "asset_id": other, "t": s["t"], "clip_start": s["clip_start"], "clip_end": s["clip_end"]})
