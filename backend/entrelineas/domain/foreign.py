"""Eventos de un archivo de otro programa: qué trae, y cómo se lee con el mapeo que elige la persona.

`inspect` propone; quien decide es el mapeo que llega a `import_events`. Un nombre igual nunca asigna a nadie: cada equipo y cada
jugador del archivo se queda sin asignar mientras no se diga qué ficha es. Todo entra como propuesta, con su procedencia, y no
cuenta hasta que alguien la confirma. Lo que se parece a algo que ya está va además a la bandeja como posible duplicado.
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from .. import db
from ..clocks import Timeline
from ..errors import AppError
from ..intervals import EPS
from . import exchange, taxonomy
from .exchange import _Bad, _Import, _number, _shirt, _short, _unreadable, digest_of, parse_seconds
from .text import fold, slug, storable

CLOCKS = ("video", "match", "period")
FIELDS = ("t", "t_end", "minute", "second", "period", "type", "outcome", "player", "player_number", "team", "secondary_player", "tags", "notes", "external_id")
# Cabeceras frecuentes, sin tildes ni signos. Solo sirven para proponer.
HEADERS = {
    "t": ("t", "time", "timestamp", "start", "start_time", "starttime", "tiempo", "tiempo_de_video", "video_time", "inicio", "comienzo", "position", "posicion", "segundos", "seconds"),
    "t_end": ("t_end", "end", "end_time", "endtime", "stop", "fin", "final"),
    "minute": ("minute", "minuto", "min", "match_time", "match_clock", "game_clock", "game_time", "reloj", "tiempo_de_partido", "period_time", "tiempo_de_parte"),
    "second": ("second", "sec", "segundo", "seg"),
    "period": ("period", "periodo", "parte", "half", "mitad", "period_id"),
    "type": ("type", "type_name", "tipo", "event", "event_type", "event_name", "evento", "action", "accion", "code", "codigo", "category", "categoria"),
    "outcome": ("outcome", "outcome_name", "result", "resultado"),
    "player": ("player", "player_name", "jugador", "jugadora", "athlete", "nombre"),
    "player_number": ("player_number", "number", "jersey", "jersey_number", "shirt", "shirt_number", "dorsal", "numero"),
    "team": ("team", "team_name", "equipo", "squad", "club"),
    "secondary_player": ("secondary_player", "receiver", "recipient", "pass_recipient", "receptor", "segundo_jugador"),
    "tags": ("tags", "labels", "etiquetas"),
    "notes": ("notes", "note", "comment", "comments", "description", "notas", "nota", "comentario", "descripcion"),
    "external_id": ("external_id", "id", "event_id", "uuid", "id_externo"),
}
# Nombres frecuentes de otros programas. Los nuestros, en español o por identificador, se reconocen aparte.
TYPES: dict[str, tuple[str, str | None]] = {
    "goal": ("shot", "goal"), "gol": ("shot", "goal"), "shot on target": ("shot", None), "shot off target": ("shot", "off_target"), "shot blocked": ("shot", "blocked"),
    "disparo": ("shot", None), "remate": ("shot", None), "ball receipt": ("reception", None), "pass received": ("reception", None),
    "ball recovery": ("recovery", None), "robo": ("recovery", None), "turnover": ("loss", None), "ball lost": ("loss", None), "ball loss": ("loss", None),
    "dispossessed": ("loss", None), "possession lost": ("loss", None), "balon perdido": ("loss", None), "ball carry": ("carry", None), "corner kick": ("corner", None),
    "throw-in": ("throw_in", None), "throw in": ("throw_in", None), "goal kick": ("goal_kick", None), "free kick": ("free_kick", None),
}
OUTCOMES = {
    "complete": "success", "completed": "success", "successful": "success", "ok": "success", "si": "success", "yes": "success", "completado": "success", "exito": "success",
    "unsuccessful": "fail", "failed": "fail", "no": "fail", "incompleto": "incomplete", "saved": "saved", "on target": "saved", "off target": "off_target",
    "blocked": "blocked", "gol": "goal", "goal": "goal", "fuera": "out",
}
PERIODS = {1: ("1", "1h", "1t", "1st half", "first half", "first", "primera", "primera parte", "1a parte", "primer tiempo"),
           2: ("2", "2h", "2t", "2nd half", "second half", "second", "segunda", "segunda parte", "2a parte", "segundo tiempo")}
LONGEST_MIN = 130.0         # ningún partido llega a este minuto: un reloj con números mayores va en segundos
SAMPLES = 3


# ── Leer ─────────────────────────────────────────────────────────────────────────────────────


@dataclass
class _File:
    fmt: str
    ours: bool
    columns: list[str]
    rows: list[tuple[int, dict[str, str]]]      # número de fila (en CSV, la cabecera es la 1) y celdas con contenido
    broken: list[int] = field(default_factory=list)     # filas con más celdas que columnas


def _read(fmt: str, content: str) -> _File:
    found = _read_json(content) if fmt == "json" else _read_csv(content)
    if not found.rows and not found.broken:
        raise _unreadable("El archivo no tiene ninguna jugada.")
    return found


def _read_csv(content: str) -> _File:
    head, *body = exchange.read_table(content)
    names: list[str] = []
    for k, title in enumerate(head, start=1):
        name = title.strip() or f"Columna {k}"
        names.append(name if name not in names else f"{name} ({k})")
    rows, broken = [], []
    for n, cells in enumerate(body, start=2):
        if any(c.strip() for c in cells[len(names):]):
            broken.append(n)
        elif any(c.strip() for c in cells):
            rows.append((n, {name: c.strip() for name, c in zip(names, cells, strict=False) if c.strip()}))
    used = {name for _, row in rows for name in row}
    ours = next((row["schema"].partition("/")[0] == exchange.SCHEMA for _, row in rows if row.get("schema")), False)
    return _File("csv", ours, [name for name, title in zip(names, head, strict=True) if title.strip() or name in used], rows, broken)


def _read_json(content: str) -> _File:
    try:
        data = json.loads(content.removeprefix("\ufeff"))
    except json.JSONDecodeError as exc:
        raise _unreadable(f"El JSON tiene un error de formato en la línea {exc.lineno}, columna {exc.colno}.") from exc
    except (ValueError, RecursionError) as exc:
        raise _unreadable("El JSON no se puede leer: tiene un número o una anidación desmesurados.") from exc
    ours = isinstance(data, dict) and data.get("schema") == exchange.SCHEMA
    if isinstance(data, dict):      # la lista de jugadas, se llame como se llame
        lists = [v for v in data.values() if isinstance(v, list) and v and all(isinstance(x, dict) for x in v)]
        data = data.get("events") if isinstance(data.get("events"), list) else max(lists, key=len, default=None)
    if not isinstance(data, list) or not all(isinstance(x, dict) for x in data):
        raise _unreadable("No se encuentra en el JSON una lista de jugadas, cada una con sus campos.")
    rows = [(n, _flat(item)) for n, item in enumerate(data, start=1)]
    return _File("json", ours, list(dict.fromkeys(name for _, row in rows for name in row)), rows)


def _flat(item: dict[str, Any], prefix: str = "", depth: int = 0) -> dict[str, str]:
    """Campos sueltos como texto. Lo anidado queda como `equipo.nombre`; las listas, que cada programa usa a su manera, no se leen."""
    out: dict[str, str] = {}
    for key, value in item.items():
        if isinstance(value, dict) and depth < 3:
            out |= _flat(value, f"{prefix}{key}.", depth + 1)
        elif value is not None and not isinstance(value, dict | list) and (text := str(value).strip()):
            out[f"{prefix}{key}".encode(errors="replace").decode()] = text.encode(errors="replace").decode()      # medio emoji no se puede enseñar
    return out


# ── Proponer ─────────────────────────────────────────────────────────────────────────────────


def inspect(conn: sqlite3.Connection, match_id: str, fmt: str, content: str, columns: dict[str, str | None] | None = None) -> dict[str, Any]:
    """`ImportInspection` de types.ts. `columns`, si la persona ya ha cambiado alguna, para volver a sacar los valores de equipo, jugador y tipo."""
    file, timeline = _read(fmt, content), Timeline.load(conn, match_id)
    guess = _guess_columns(file)
    chosen = _fields(file, columns) if columns is not None else {v: k for k, v in guess.items() if v}
    keys = _person_keys(file.rows, chosen)
    values = {"teams": _distinct(row.get(chosen.get("team", "")) for _, row in file.rows),
              "players": list(dict.fromkeys(k for pair in keys.values() for k in pair if k)),
              "types": _distinct(row.get(chosen.get("type", "")) for _, row in file.rows)}
    ctx = exchange.events.MatchContext(conn, match_id)
    teams = {v: _guess_team(ctx, v) for v in values["teams"]}
    return {
        "format": fmt, "ours": file.ours, "total": len(file.rows) + len(file.broken),
        "columns": [{"name": c, "suggestion": guess[c], "samples": _samples(file, c)} for c in file.columns],
        "values": values,
        "suggestion": {
            "provider": "", "columns": guess, "clock": _guess_clock(file, chosen, timeline), "clock_offset_s": 0,
            "teams": teams, "players": _guess_players(ctx, file, chosen, keys, teams, values["players"]),
            "types": {v: _guess_type(ctx.vocabulary, v) for v in values["types"]},
        },
    }


def _distinct(cells: Any) -> list[str]:
    """Valores distintos, los más repetidos primero."""
    return [v for v, _ in Counter(c for c in cells if c).most_common()]


def _samples(file: _File, column: str) -> list[str]:
    seen = dict.fromkeys(row[column] for _, row in file.rows if column in row)
    return [str(_short(v)) for v in list(seen)[:SAMPLES]]


def _guess_columns(file: _File) -> dict[str, str | None]:
    out: dict[str, str | None] = dict.fromkeys(file.columns)
    slugs = {c: slug(c) for c in file.columns}
    if any(s in HEADERS["minute"] for s in slugs.values()) and (loose := next((c for c, s in slugs.items() if s in ("seconds", "segundos")), None)):
        slugs[loose] = "second"         # «minute» y «seconds» son un reloj partido en dos, no dos relojes
    for name, words in HEADERS.items():
        for word in words:
            column = next((c for c, s in slugs.items() if s == word and out[c] is None), None)
            if column:
                out[column] = name
                break
    if {"t", "minute"} <= set(out.values()):        # el tiempo solo se lee de un sitio: del que tenga los segundos
        extra = ("t",) if "second" in out.values() else ("minute",)
        out = {c: None if f in extra else f for c, f in out.items()}
    return out


def _guess_clock(file: _File, chosen: dict[str, str], timeline: Timeline) -> str:
    column = chosen.get("t") or chosen.get("minute")
    if column is None or not timeline.play:
        return "video"
    if "t" not in chosen or slug(column) in HEADERS["minute"] or any("+" in row.get(column, "") for _, row in file.rows):
        return "period" if "period" in slug(column) or slug(column) == "tiempo_de_parte" else "match"
    return "video"


def _guess_team(ctx: Any, value: str) -> str | None:
    """Solo entre los dos equipos del partido."""
    match = ctx.match
    side = exchange.TEAM_WORDS.get(fold(value))
    if side in ("home", "away"):
        return match[f"{side}_team_id"]
    named = [t for t in (match["home_team_id"], match["away_team_id"]) if t and fold(value) in (fold(ctx.teams[t]["name"]), fold(ctx.teams[t]["short_name"]))]
    return named[0] if len(named) == 1 else None


def _guess_players(ctx: Any, file: _File, chosen: dict[str, str], keys: dict[int, tuple], teams: dict[str, str | None], players: list[str]) -> dict[str, str | None]:
    """Por dorsal y equipo del partido, o por el nombre si solo lo lleva uno de los que juegan. Es una idea: la persona la acepta o no.

    Un dorsal que han llevado dos no propone a ninguno."""
    out: dict[str, str | None] = dict.fromkeys(players)
    for n, row in file.rows:
        key = keys[n][0]
        if key and out[key] is None:
            team, number = teams.get(row.get(chosen.get("team", ""), "")), row.get(chosen.get("player_number", ""), "")
            worn = [pid for pid, p in ctx.participations.items() if number.isdecimal() and len(number) < 4 and int(number) in exchange.shirts(p) and team and p["team_id"] == team]
            out[key] = worn[0] if len(worn) == 1 else None
    for key in [k for k, v in out.items() if v is None]:
        named = [pid for pid in ctx.participations if fold(ctx.players[pid]["name"]) == fold(key)]
        out[key] = named[0] if len(named) == 1 else None
    return out


def _guess_type(vocabulary: taxonomy.Vocabulary, value: str) -> dict[str, Any] | None:
    if known := vocabulary.resolve_type(value) or vocabulary.resolve_type(fold(value).replace(" ", "_")):
        return {"type": known, "outcome": None}
    found = TYPES.get(fold(value))
    return {"type": found[0], "outcome": found[1]} if found and vocabulary.active(found[0]) else None


# ── A quién nombra cada fila ─────────────────────────────────────────────────────────────────


def _person_keys(rows: list[tuple[int, dict[str, str]]], chosen: dict[str, str]) -> dict[int, tuple[str | None, str | None]]:
    """(protagonista, segundo jugador) de cada fila, con el texto que los identifica en el archivo.

    Dos «García» de equipos o dorsales distintos son dos personas: cada una lleva su equipo o su dorsal en el texto y se elige aparte.
    """
    get = lambda row, name: row.get(chosen.get(name, ""))  # noqa: E731
    shirts: dict[str, set[str]] = {}
    sides: dict[str, set[str]] = {}
    for _, row in rows:
        if name := get(row, "player"):
            shirts.setdefault(name, set()).add(get(row, "player_number") or "")
            sides.setdefault(name, set()).add(get(row, "team") or "")
    out = {}
    for n, row in rows:
        name, number, team = (get(row, k) for k in ("player", "player_number", "team"))
        parts = [name] if name else [f"Dorsal {number}"] if number else []
        if name and len(shirts[name] - {""}) > 1:
            parts.append(f"dorsal {number}" if number else "sin dorsal")
        if parts and (not name or len(sides[name] - {""}) > 1):
            parts.append(team or "sin equipo")
        out[n] = (" · ".join(parts) or None, get(row, "secondary_player"))
    return out


# ── Importar ─────────────────────────────────────────────────────────────────────────────────


def _refuse(message: str, detail: Any = None) -> AppError:
    return AppError("mapeo_no_valido", message, detail, status=422)


def _fields(file: _File, columns: dict[str, str | None]) -> dict[str, str]:
    """Campo nuestro → columna del archivo, comprobado."""
    out: dict[str, str] = {}
    for column, name in columns.items():
        if name is None:
            continue
        if column not in file.columns:
            raise _refuse(f"El archivo no tiene la columna «{_short(column)}».", {"column": _short(column)})
        if name not in FIELDS:
            raise _refuse(f"No existe el campo «{_short(name)}». Opciones: {', '.join(FIELDS)}.", {"column": column})
        if name in out:
            raise _refuse(f"Dos columnas van al mismo dato: «{out[name]}» y «{column}». Deja solo una.", {"column": column})
        out[name] = column
    return out


def import_events(conn: sqlite3.Connection, match_id: str, *, fmt: str, content: str, mapping: dict[str, Any], asset_id: str | None = None,
                  dry_run: bool = False, create_players: bool = False, author: str = "local") -> dict[str, Any]:
    """`ImportResult` de types.ts. Un archivo nuestro entra como siempre: ya dice todo lo que el mapeo tendría que decir."""
    file = _read(fmt, content)
    if file.ours:
        return exchange.import_events(conn, match_id, fmt=fmt, content=content, asset_id=asset_id, dry_run=dry_run, create_players=create_players, author=author)
    run = _Import(conn, match_id, asset_id, False, author, {}, [])
    records = _Reader(run, file, mapping, digest_of(content)).records()
    return exchange.write(run, records, dry_run, total=len(file.rows) + len(file.broken))


class _Reader:
    """Traduce cada fila del archivo a un registro de los nuestros. Lo que no se entiende es un error de su fila."""

    def __init__(self, run: _Import, file: _File, mapping: dict[str, Any], stamp: str):
        self.run, self.file, self.mapping, self.stamp = run, file, mapping, stamp
        self.timeline, self.vocabulary = run.timeline, run.ctx.vocabulary
        self.fields = _fields(file, mapping["columns"])
        if "type" not in self.fields:
            raise _refuse("Di qué columna tiene el tipo de cada jugada.")
        if "t" not in self.fields and "minute" not in self.fields:
            raise _refuse("Di qué columna tiene el tiempo de cada jugada.")
        if "t" in self.fields and "minute" in self.fields:
            raise _refuse("El tiempo sale de una sola columna: elige el tiempo o el minuto, no los dos.")
        self.clock, self.offset = mapping["clock"], float(mapping.get("clock_offset_s") or 0.0)
        self.provider, self.version = mapping["provider"].strip(), (mapping.get("provider_version") or "").strip() or None
        self.teams = self._known("teams", run.ctx.teams, "equipo")
        self.players = self._known("players", run.ctx.players, "jugador")
        self.types = self._types()
        self.keys = _person_keys(file.rows, self.fields)
        self.asset = self._asset()
        self.unit = self._unit()
        self.left_out: Counter[tuple[str, str]] = Counter()
        self.copies: Counter[str] = Counter()

    def _known(self, which: str, there: dict[str, Any], word: str) -> dict[str, str | None]:
        for value, chosen in self.mapping[which].items():
            if chosen is not None and chosen not in there:
                raise _refuse(f"El {word} elegido para «{_short(value)}» no es de este proyecto.", {which: _short(value)})
        return self.mapping[which]

    def _types(self) -> dict[str, dict[str, Any] | None]:
        for value, chosen in self.mapping["types"].items():
            found = chosen and self.vocabulary.active(chosen["type"])
            if chosen and not found:
                raise _refuse(f"El tipo elegido para «{_short(value)}» no existe: {_short(chosen['type'])}.", {"types": _short(value)})
            if chosen and chosen.get("outcome") and (reason := taxonomy.outcome_problem(*found, chosen["outcome"])):
                raise _refuse(f"El resultado elegido para «{_short(value)}» no sirve. {reason}", {"types": _short(value)})
        return self.mapping["types"]

    def _asset(self) -> str | None:
        """Vídeo al que se refiere un reloj de vídeo."""
        assets = self.run.ctx.assets
        if self.clock != "video" or self.run.default_asset:
            return self.run.default_asset
        if len(assets) != 1:
            raise _refuse("El partido tiene varios vídeos: elige a cuál corresponden los tiempos." if assets else "Este partido todavía no tiene vídeo.")
        return next(iter(assets))

    def _unit(self) -> float:
        """Segundos que vale un número suelto. En el vídeo son segundos; en un reloj de partido, minutos, salvo que no quepan en un partido."""
        if self.clock == "video" or "minute" in self.fields:
            return 60.0 if "minute" in self.fields else 1.0
        loose = [float(x.replace(",", ".")) for _, row in self.file.rows if re.fullmatch(r"\d+([.,]\d+)?", x := row.get(self.fields["t"], ""))]
        if not loose:
            return 60.0
        seconds = max(loose) > LONGEST_MIN
        self.run.warn(0, "t", f"Los tiempos sin dos puntos se leen como {'segundos: alguno pasa de' if seconds else 'minutos: ninguno pasa de'} {LONGEST_MIN:.0f}.")
        return 1.0 if seconds else 60.0

    # ── Fila a fila ──
    def records(self) -> list[tuple[int, dict]]:
        out = []
        for n in self.file.broken:
            self.run.fail(n, None, exchange.EXTRA_CELLS)
        for n, row in self.file.rows:
            try:
                if record := self._record(n, row):
                    out.append((n, record))
            except _Bad as bad:
                self.run.fail(n, bad.field, bad.message, bad.value)
        for (kind, value), count in self.left_out.items():
            rows = f"{count} {'fila' if count == 1 else 'filas'}"
            text = {"type": f"{rows} con el tipo «{value}» no se {'importa' if count == 1 else 'importan'}: no tiene correspondencia.",
                    "team": f"{rows} con el equipo «{value}» sin equipo asignado: no se ha dicho cuál es.",
                    "player": f"{rows} de «{value}» sin jugador asignado: no se ha dicho quién es.",
                    "outcome": f"{rows} con el resultado «{value}», que aquí no existe para ese tipo: entran sin resultado.",
                    "worn": f"{rows} de {value}: en ese rato llevaba ese dorsal.",
                    "same": f"{rows} con «{value}» como protagonista y como segundo jugador: se deja solo el protagonista.",
                    "period": "Las partes no están marcadas en este vídeo: no se puede comprobar que cada jugada caiga en la suya."}[kind]
            self.run.warn(0, kind if kind in FIELDS else None, text)
        return out

    def _record(self, n: int, row: dict[str, str]) -> dict[str, Any] | None:
        given = {name: row.get(column) for name, column in self.fields.items()}
        if not all(storable(v) for v in row.values()):
            raise _Bad(None, "Lleva un carácter roto.")
        said = given["type"]
        if not said:
            raise _Bad("type", "Falta el tipo de la jugada.")
        chosen = self.types.get(said)
        if chosen is None:
            self.left_out["type", str(_short(said))] += 1
            self.run.skipped += 1
            return None
        asset, t, t_end = self._when(given)
        number = _shirt(given["player_number"]) if given.get("player_number") else None
        player = self._person(self.keys[n][0], None if given.get("player") else number, asset, t)
        second = self._person(key := self.keys[n][1], int(key) if re.fullmatch(r"[0-9]{1,3}", key or "") else None, asset, t)
        if second and second == player:
            self.left_out["same", str(_short(self.keys[n][0]))] += 1
            second = None
        outside = given.get("external_id")
        out = {
            "type": chosen["type"], "outcome": chosen.get("outcome") or self._outcome(chosen["type"], given.get("outcome")), "video_id": asset, "t": round(t, 3),
            "t_end": None if t_end is None else round(t_end, 3), "source": "import", "review_status": "proposed",
            "external_id": f"{slug(self.provider) or 'externo'}:{outside or self._fingerprint(row)}",
            "_origin": {"provider": self.provider, "version": self.version, "id": outside, "file": self.stamp,
                        "says": {k: v for k, v in (("type", said), ("player", self.keys[n][0]), ("team", given.get("team"))) if v}},
        }
        if "team" in given:
            out["team_id"] = self._assigned(self.teams, given["team"], "team")
        if "player" in given or "player_number" in given:
            out["player_id"] = player
        if "secondary_player" in given:
            out["participants"] = [{"role": None, "player_id": second}] if second else []
        if "notes" in given:
            out["notes"] = given["notes"]
        if "tags" in given:
            out["tags"] = [x.strip() for x in re.split(r"[|;,]", given["tags"] or "") if x.strip()]
        return out

    def _fingerprint(self, row: dict[str, str]) -> str:
        """Sin identificador propio, el contenido de la fila hace de identificador. Dos filas iguales son dos jugadas."""
        digest = digest_of(row)
        self.copies[digest] += 1
        return digest if self.copies[digest] == 1 else f"{digest}-{self.copies[digest]}"

    def _assigned(self, where: dict[str, str | None], value: str | None, kind: str) -> str | None:
        if value and value not in where:
            self.left_out[kind, str(_short(value))] += 1
        return where.get(value or "")

    def _person(self, key: str | None, number: int | None, asset: str, t: float) -> str | None:
        """La ficha elegida. Si el archivo solo da el dorsal y en ese rato lo llevaba otra persona de su equipo, es de esa: un valor del archivo no puede decir dos."""
        chosen, here = self._assigned(self.players, key, "player"), self.run.ctx.participations
        if number is None or chosen not in here or number not in exchange.shirts(here[chosen]) or exchange.may_wear(here[chosen], number, at := self.timeline.locate(asset, t)):
            return chosen
        others = [pid for pid, p in here.items() if p["team_id"] == here[chosen]["team_id"] and exchange.may_wear(p, number, at)]
        if len(others) != 1:
            return chosen
        self.left_out["worn", f"«{_short(key)}» para «{self.run.ctx.players[others[0]]['name']}»"] += 1
        return others[0]

    def _outcome(self, event_type: str, text: str | None) -> str | None:
        if not text:
            return None
        definition, type_def = self.vocabulary.active(event_type)
        word = fold(text)
        found = next((o for o in type_def["outcomes"] if word in (fold(o), fold(definition["outcomes"][o]))), None) or OUTCOMES.get(word)
        if found not in type_def["outcomes"]:
            self.left_out["outcome", str(_short(text))] += 1
            return None
        return found

    # ── Relojes ──
    def _instant(self, given: dict[str, str | None], name: str) -> tuple[float, float | None] | None:
        """Segundos en el reloj del archivo y, en un «45+2», el segundo en que acababa la parte."""
        text = given.get(name)
        if not text:
            return None
        if "+" in text[1:]:
            head, _, tail = text.partition("+")
            stop = parse_seconds(head, name) if ":" in head else _number(head, name) * 60
            return stop + (parse_seconds(tail, name) if ":" in tail else _number(tail, name) * 60), stop
        seconds = parse_seconds(text, name) if ":" in text else _number(text, name) * self.unit
        if name == "minute" and given.get("second"):
            extra = _number(given["second"], "second")
            if not 0 <= extra < 60:
                raise _Bad("second", f"«{_short(given['second'])}» no es un segundo dentro de un minuto.", given["second"])
            seconds += extra
        return seconds, None

    def _when(self, given: dict[str, str | None]) -> tuple[str, float, float | None]:
        name = "t" if "t" in self.fields else "minute"
        found, end = self._instant(given, name), self._instant(given, "t_end")
        if found is None:
            raise _Bad(name, "Falta el tiempo de la jugada.")
        said, (seconds, stop) = given[name], found
        asset, t = self._on_video(said, seconds, given.get("period")) if self.clock == "video" else self._on_play(said, seconds, stop, given.get("period"))
        return asset, t, None if end is None else t + end[0] - seconds

    def _on_video(self, said: str | None, seconds: float, period: str | None) -> tuple[str, float]:
        asset, t = self.asset or "", seconds + self.offset
        duration = self.run.ctx.assets[asset]["duration_s"]
        if t < -EPS or (duration and t > duration + .05):
            raise _Bad("t", f"«{_short(said)}» cae fuera del vídeo" + (f", que dura {duration:.0f} s." if duration else ".") + (" Revisa el desfase." if self.offset else ""), said)
        if period and self.timeline.play:
            wanted, at = self._period(period), self.timeline.locate(asset, max(0.0, t))
            if at.period_id != wanted["id"]:
                raise _Bad("period", f"«{_short(said)}» no cae en «{wanted['name']}» en este vídeo: cae en {f'«{at.period_name}»' if at.period_id else 'un rato sin parte marcada'}. Revisa el desfase.", said)
        elif period:
            self.left_out["period", ""] += 1
        return asset, max(0.0, t)

    def _on_play(self, said: str | None, seconds: float, stop: float | None, period: str | None) -> tuple[str, float]:
        """Del reloj de partido, que sigue contando en la segunda parte, o del de cada parte al vídeo."""
        periods = self.timeline.periods
        if self.clock == "period":
            if period is None and len(periods) != 1:
                raise _Bad("period", "Falta la parte: un reloj que empieza en cada una no dice en cuál está.", said)
            p, start = self._period(period) if period else periods[0], 0.0
        else:
            p = self._period(period) if period else self._period_at(said, seconds, stop)
            start = p["clock_start_s"]
        at = seconds + self.offset - start
        if at < -EPS:
            raise _Bad("minute" if "minute" in self.fields else "t", f"«{_short(said)}» es antes de que empiece «{p['name']}».", said)
        found = self.timeline.to_video(p["id"], max(0.0, at))
        if found is None:
            raise _Bad("minute" if "minute" in self.fields else "t", f"«{_short(said)}» de «{p['name']}» no está en ningún tramo de vídeo marcado.", said)
        return found

    def _period_at(self, said: str | None, seconds: float, stop: float | None) -> db.Row:
        """Sin columna de parte: «45+2» es el alargue de la que acaba en el 45, y «47:00» ya es la siguiente."""
        periods = self.timeline.periods
        if stop is not None:
            found = [p for p in periods if p["nominal_s"] and math.isclose(p["clock_start_s"] + p["nominal_s"], stop, abs_tol=1.0)]
        else:
            found = sorted((p for p in periods if p["clock_start_s"] <= seconds + self.offset + EPS), key=lambda p: p["clock_start_s"])    # la lista puede ir en otro orden
        if not found:
            raise _Bad("period", f"No se sabe a qué parte pertenece «{_short(said)}». Marca las partes en el vídeo o elige la columna que lo dice.", said)
        return found[-1]

    def _period(self, value: str) -> db.Row:
        return self.run._period(value, next((k for k, words in PERIODS.items() if fold(value).rstrip(".") in words), None))
