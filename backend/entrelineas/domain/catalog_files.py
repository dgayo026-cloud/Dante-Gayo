"""Leer un calendario de competición de un archivo CSV, JSON o ICS. El formato está en docs/CALENDARIO.md.

Los tres acaban en un `Sheet` con las mismas claves. Aquí se comprueba cada fila por separado; compararla con lo que ya hay
guardado es cosa de `catalog_import`. Las columnas con datos de personas se quitan al leer: ni se guardan ni se devuelven.
"""

from __future__ import annotations

import csv
import io
import json
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from functools import lru_cache
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from ..errors import AppError
from .text import fold, slug, storable

SCHEMA = "entrelineas-calendario"
MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 30_000
MAX_COLUMNS = 200
MAX_TITLE = 500  # de un partido en un .ics
LOCAL_ZONE = "Europe/Madrid"  # la hora se guarda como la del campo; un .ics puede traerla en UTC

# Clave propia → nombres que se aceptan en el archivo. El primero es el que se documenta y el que se enseña en los avisos.
NAMES: dict[str, tuple[str, ...]] = {
    "provider": ("proveedor", "proveidor", "provider", "fuente", "font"),
    "provider_name": ("nombre_proveedor", "nom_proveidor", "provider_name", "nombre_fuente"),
    "version": ("version_foto", "version", "versio", "snapshot_version"),
    "consulted_at": ("consultado_el", "consultat_el", "consulted_at", "fecha_consulta", "data_consulta"),
    "permission_note": ("permiso", "permis", "permission_note"),
    "synthetic": ("sintetico", "sintetic", "synthetic", "is_synthetic"),
    "source_url": ("url_origen", "url_origin", "source_url", "url_fuente", "url_font"),
    "season": ("temporada", "season"),
    "branch": ("rama", "ramo", "branca", "branch"),
    "discipline": ("disciplina", "discipline", "modalidad", "modalitat"),
    "competition": ("competicion_original", "competicio_original", "competicion", "competicio", "competition"),
    "competition_kind": ("tipo_competicion", "tipus_competicio", "competition_kind"),
    "category": ("categoria", "category"),
    "division": ("division", "divisio"),
    "group_id": ("id_grupo", "id_grup", "group_id"),
    "group": ("grupo", "grup", "group"),
    "group_url": ("url_grupo", "url_grup", "group_url"),
    "id": ("id_partido", "id_partit", "id_encuentro", "match_id", "fixture_id"),
    "matchday": ("jornada", "matchday", "round"),
    "date": ("fecha", "data", "date", "dia"),
    "time": ("hora", "time"),
    "status": ("estado", "estat", "status"),
    "venue": ("campo", "camp", "sede", "seu", "instalacion", "instal_lacio", "venue"),
    "url": ("url_partido", "url_partit", "url_encuentro", "url", "enlace", "enllac"),
    "score": ("resultado", "resultat", "marcador", "score"),
    "score_home": ("goles_local", "gols_local", "score_home"),
    "score_away": ("goles_visitante", "gols_visitant", "score_away"),
    "home_id": ("id_local", "id_equipo_local", "home_id"),
    "home_name": ("equipo_local", "equip_local", "local", "home_team", "home"),
    "home_letter": ("letra_local", "lletra_local", "home_letter"),
    "home_club_id": ("id_club_local", "home_club_id"),
    "home_club": ("club_local", "home_club"),
    "away_id": ("id_visitante", "id_visitant", "id_equipo_visitante", "away_id"),
    "away_name": ("equipo_visitante", "equip_visitant", "visitante", "visitant", "away_team", "away"),
    "away_letter": ("letra_visitante", "lletra_visitant", "away_letter"),
    "away_club_id": ("id_club_visitante", "id_club_visitant", "away_club_id"),
    "away_club": ("club_visitante", "club_visitant", "away_club"),
}
KNOWN = {name: key for key, names in NAMES.items() for name in names}
SHEET_KEYS = ("provider", "provider_name", "version", "consulted_at", "permission_note", "synthetic")  # del archivo entero, no de un encuentro
ASKED = ("season", "competition", "group")  # lo que se pide si no lo dice ninguna fila
STANDING = {
    "position": ("posicion", "posicio", "position"),
    "team": ("equipo", "equip", "team"),
    "team_id": ("id_equipo", "id_equip", "team_id"),
    "letter": ("letra", "lletra", "letter"),
    "club": ("club",),
    "on": ("fecha", "data", "date"),
    "played": ("jugados", "jugats", "played"),
    "won": ("ganados", "guanyats", "won"),
    "drawn": ("empatados", "empatats", "drawn"),
    "lost": ("perdidos", "perduts", "lost"),
    "goals_for": ("goles_favor", "gols_favor", "goals_for"),
    "goals_against": ("goles_contra", "gols_contra", "goals_against"),
    "points": ("puntos", "punts", "points"),
    **{k: NAMES[k] for k in ("season", "competition", "group", "group_id")},
}
STANDING_KNOWN = {name: key for key, names in STANDING.items() for name in names}
STANDING_NUMBERS = ("position", "played", "won", "drawn", "lost", "goals_for", "goals_against", "points")
CLUB_KNOWN = {
    name: key
    for key, names in {"id": ("id_club", "id", "club_id"), "name": ("nombre", "nom", "club", "name"), "aliases": ("alias", "aliases", "otros_nombres")}.items()
    for name in names
}

# Una columna es de personas si alguna de sus palabras empieza así o es exactamente una de las cortas.
PEOPLE = tuple(
    """jugador futbolista arbit entrenador tecnic delegad delegat telefon movil mobil correo correu golead golejad alineaci plantilla plantel licencia llicencia
    nacimiento naixement capita porter contact apellido cognom suplent titular tarjeta targeta sancion sancio player referee coach scorer phone birth
    attendee organizer""".split()
)
PEOPLE_SHORT = {"dni", "nif", "nie", "email", "mail", "edad", "edat", "staff", "dorsal", "dorsales", "dorsals", "whatsapp"}

_CHOICES: dict[str, dict[str, str]] = {
    key: {name: value for value, names in values.items() for name in names}
    for key, values in {
        "branch": {"mixt": ("mixt", "mixto", "mixta", "mixed"), "femeni": ("femeni", "femenino", "femenina", "female")},
        "discipline": {
            "F11": ("f11", "11", "futbol 11"),
            "F7": ("f7", "7", "futbol 7"),
            "F5": ("f5", "5", "futbol 5"),
            "sala": ("sala", "futbol sala", "futsal", "fs"),
            "platja": ("platja", "playa", "futbol platja", "futbol playa"),
        },
        "competition_kind": {"league": ("league", "liga", "lliga"), "cup": ("cup", "copa"), "friendly": ("friendly", "amistoso", "amistos")},
    }.items()
}
_ASK = {"branch": "Usa Mixt o Femení.", "discipline": "Usa F11, F7, F5, sala o platja.", "competition_kind": "Usa liga, copa o amistoso."}
STATUSES = {
    **dict.fromkeys(("scheduled", "programado", "programat", "pendiente", "pendent", "por jugar", "per jugar", "previst", "previsto"), "scheduled"),
    **dict.fromkeys(("played", "jugado", "jugat", "finalizado", "finalitzat", "acabat", "acabado", "disputat", "disputado"), "played"),
    **dict.fromkeys(("postponed", "aplazado", "ajornat", "aplacat"), "postponed"),
    **dict.fromkeys(("canceled", "cancelled", "cancelado", "cancellat", "anulado", "anullat"), "canceled"),
    **dict.fromkeys(("suspended", "suspendido", "suspes"), "suspended"),
    **dict.fromkeys(("unknown", "desconocido", "desconegut"), "unknown"),
}
# Lo que acompaña al nombre de un club sin distinguirlo de otro.
GENERIC = set(
    """ce cf fc ue ud cd sd ad ae ef ea eu at atl fs cfs club esportiu deportivo futbol unio union esportiva deportiva escola escuela associacio agrupacio
    de del la el les los els i y""".split()
)


# ── Nombres ──────────────────────────────────────────────────────────────────────────────────


@lru_cache(maxsize=20_000)
def words(text: str) -> tuple[str, ...]:
    """Palabras para comparar nombres: «C.E. Cabrils», «c. e. cabrils» y «CE CABRILS» dan lo mismo."""
    plain = re.sub(r"(?i)(?<=\b[ld])\s*['’`´ʼ]\s*", "", text)  # L'Hospitalet, L´Hospitalet, l’ hospitalet
    plain = fold(re.sub(r"['’`´ʼ]", "", plain))  # antes de `fold`, que convierte un acento suelto en un espacio
    return tuple(re.findall(r"[^\W_]+", re.sub(r"[.·]", "", re.sub(r"\b([a-z])\.\s+(?=[a-z]\.)", r"\1", plain))))


def core(name: str) -> set[str]:
    """Las palabras que de verdad distinguen a un club."""
    found = words(name)
    return {w for w in found if w not in GENERIC and len(w) > 1} or set(found)


def full_name(name: str, club: str = "", letter: str = "") -> str:
    """Nombre que distingue a un equipo de los demás del grupo: «Juvenil A» solo no dice de qué club es."""
    if club and not core(club) <= set(words(name)):
        name = f"{club} {name}"
    return f"{name} {letter}" if letter and words(name)[-1:] != words(letter) else name


def side_key(side: dict[str, Any]) -> str:
    """Clave derivada de un equipo. Si su nombre calla parte del club («Montalt A» de la C.E. Montalt, y hay una U.D.), el club va delante."""
    club = words(side["club"]) if side["club_said"] else ()
    return "~" + "-".join([*(() if set(club) <= set(words(side["full"])) else club), *words(side["full"])])


def split_letter(name: str) -> tuple[str, str]:
    """(club, letra) de un nombre como «CABRILS, C.E. "A"». Sin letra al final, el nombre entero."""
    found = re.fullmatch(r"(.*\S)\s+[\"'“‘«(]?([A-H])[\"'”’»)]?", name)
    return (found[1].rstrip(" ,-"), found[2]) if found else (name, "")


def season_of(value: object) -> str:
    """`2026-2027`, `2026/27`, `26-27`… → `2026-27`, como la escribe la biblioteca."""
    text = re.sub(r"^\s*temporada\s+", "", fold(value))
    found = re.fullmatch(r"(\d{4}|\d{2})\s*[-/_–—]\s*(\d{4}|\d{2})", text)
    first = found and (int(found[1]) if len(found[1]) == 4 else 2000 + int(found[1]))
    if not first or int(found[2]) % 100 != (first + 1) % 100 or (len(found[2]) == 4 and int(found[2]) != first + 1):
        raise Bad("season", f"«{short(value)}» no es una temporada. Escribe los dos años, por ejemplo 2026-27.")
    return f"{first}-{(first + 1) % 100:02d}"


# ── Lo leído ─────────────────────────────────────────────────────────────────────────────────


class Bad(Exception):
    """Un dato que no vale. Se dice con el nombre de su columna."""

    def __init__(self, key: str, message: str):
        super().__init__(message)
        self.field, self.message = label(key), message


def label(key: str) -> str:
    return (NAMES.get(key) or STANDING.get(key) or (key,))[0]


def short(value: object) -> str:
    text = str(value).encode("utf-8", "replace").decode()
    return text if len(text) <= 60 else f"{text[:59]}…"


@dataclass
class Record:
    """Un encuentro del archivo. `data` solo lleva lo que el archivo dice: lo que falta no borra lo que ya se sabía."""

    row: int
    raw: dict[str, Any]
    data: dict[str, Any] = field(default_factory=dict)
    errors: list[dict[str, Any]] = field(default_factory=list)

    def fail(self, key: str | None, message: str) -> None:
        self.errors.append({"row": self.row, "field": key and label(key), "message": message})


@dataclass
class Sheet:
    format: str
    meta: dict[str, Any] = field(default_factory=dict)
    records: list[Record] = field(default_factory=list)
    columns: set[str] = field(default_factory=set)
    standings: list[dict[str, Any]] = field(default_factory=list)
    clubs: list[dict[str, Any]] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)
    needs: list[str] = field(default_factory=list)
    warnings: list[dict[str, Any]] = field(default_factory=list)

    def warn(self, row: int | None, key: str | None, message: str) -> None:
        self.warnings.append({"row": row, "field": key and label(key), "message": message})


def unreadable(message: str, detail: Any = None) -> AppError:
    return AppError("archivo_no_valido", message, detail, status=422)


def too_many() -> AppError:
    return AppError("archivo_demasiado_grande", f"El archivo trae más de {MAX_ROWS} encuentros. Divídelo por competiciones o por grupos.", status=413)


def read(filename: str, content: str, defaults: dict[str, Any] | None = None) -> Sheet:
    """Lee el archivo y comprueba cada fila. Lo que no se puede leer de ninguna manera es un AppError."""
    if len(content) > MAX_BYTES or len(content.encode("utf-8", "replace")) > MAX_BYTES:
        raise AppError("archivo_demasiado_grande", f"El archivo pasa de {MAX_BYTES // 1024**2} MB. Divídelo por competiciones o por grupos.", status=413)
    text = content.removeprefix("\ufeff")
    if not text.strip():
        raise unreadable("El archivo está vacío.")
    fmt = _format(filename, text)
    sheet = {"csv": _read_csv, "json": _read_json, "ics": _read_ics}[fmt](text)
    if not sheet.records:
        raise unreadable("El archivo no trae ningún encuentro.")
    if len(sheet.records) > MAX_ROWS:
        raise too_many()
    _complete(sheet, defaults or {})
    return sheet


def _format(filename: str, text: str) -> str:
    start = text.lstrip()[:15].upper()
    if start == "BEGIN:VCALENDAR":
        return "ics"
    ending = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ending == "ics":
        raise unreadable("El archivo .ics está dañado: no empieza como un calendario. Vuelve a descargarlo.")
    return "json" if ending == "json" or start[:1] in ("{", "[") else "csv"


def is_personal(name: str) -> bool:
    return any(w in PEOPLE_SHORT or w.startswith(PEOPLE) for w in slug(name).split("_"))


class _Header:
    """Traduce los nombres de columna y apunta una sola vez los que se descartan o no se conocen."""

    def __init__(self, sheet: Sheet, known: dict[str, str], where: str):
        self.sheet, self.known, self.where, self.seen, self.dropped = sheet, known, where, {}, set(sheet.dropped)

    def __call__(self, name: str) -> str | None:
        if name not in self.seen:
            if len(self.seen) >= MAX_COLUMNS:
                raise unreadable(f"El archivo trae más de {MAX_COLUMNS} columnas distintas: no parece un calendario.")
            key = self.known.get(slug(name))
            self.seen[name] = key
            shown = short(name.strip())
            if key is None and is_personal(name):
                if shown not in self.dropped:
                    self.dropped.add(shown)
                    self.sheet.dropped.append(shown)
            elif key is None and shown:
                self.sheet.warn(None, None, f"{self.where} «{shown}» no se conoce y se ignora.")
        return self.seen[name]


# ── CSV ──────────────────────────────────────────────────────────────────────────────────────


def _read_csv(text: str) -> Sheet:
    sheet = Sheet("csv")
    head = text.lstrip().splitlines()[0]
    delimiter = max((";", ",", "\t"), key=head.count)
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
    try:
        titles = next(cells for cells in reader if any(c.strip() for c in cells))
        header = [KNOWN.get(slug(t)) for t in titles]
        if not {"home_name", "away_name"} <= set(header):
            raise unreadable("Faltan las columnas «equipo_local» y «equipo_visitante». Descarga la plantilla para ver cómo se llama cada una.")
        translate = _Header(sheet, KNOWN, "La columna")
        for title in titles:
            translate(title)
        if repeated := next((k for i, k in enumerate(header) if k and k in header[:i]), None):
            raise unreadable(f"La columna «{label(repeated)}» está repetida, o hay dos que dicen lo mismo.")
        unfilled = 0
        for cells in reader:
            if len(cells) == len(header) and [k for k, c in zip(header, cells, strict=True) if c.strip()] == ["matchday"]:
                unfilled += 1  # la plantilla trae las jornadas numeradas: las que nadie ha rellenado no son un encuentro
            elif any(c.strip() for c in cells):
                record = Record(reader.line_num, {k: c.strip() for k, c in zip(header, cells, strict=False) if k})
                if any(c.strip() for c in cells[len(header) :]):
                    record.fail(None, "La fila tiene más casillas que la cabecera: puede haber un separador de más.")
                elif len(cells) < len(header):
                    record.fail(None, "La fila tiene menos casillas que la cabecera: falta algún separador, o el archivo está cortado.")
                if record.errors:  # no se sabe de qué columna es cada casilla: ni se mira ni se cita lo que llevan
                    record.raw = {}
                sheet.records.append(record)
                if len(sheet.records) > MAX_ROWS:
                    raise too_many()
    except csv.Error as exc:
        raise unreadable("El CSV está mal formado: revisa que las comillas se abran y se cierren.", str(exc)) from exc
    if unfilled and sheet.records:
        sheet.warn(None, "matchday", "Hay una jornada sin rellenar y no se importa." if unfilled == 1 else f"Hay {unfilled} jornadas sin rellenar y no se importan.")
    sheet.columns = {k for k in header if k}
    if "matchday" not in sheet.columns:
        raise unreadable("Falta la columna «jornada».")
    for key in SHEET_KEYS:  # van repetidas en cada fila, pero son del archivo
        found = list(dict.fromkeys(r.raw[key] for r in sheet.records if r.raw.get(key)))
        if len(found) > 1 and key == "provider":
            raise unreadable("El archivo mezcla encuentros de varios proveedores. Impórtalos por separado.")
        if len(found) > 1 and key == "version":
            sheet.warn(None, key, "El archivo trae varias versiones distintas. Se guarda la primera.")
        if found:
            sheet.meta[key] = found if key == "consulted_at" else found[0]
    links = {r.raw.get("source_url") or "" for r in sheet.records}
    if len(links) == 1 and (link := links.pop()).lower().startswith("http"):
        sheet.meta["source_url"] = link
    return sheet


# ── JSON ─────────────────────────────────────────────────────────────────────────────────────


def _read_json(text: str) -> Sheet:
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise unreadable(f"El JSON tiene un error de formato en la línea {exc.lineno}, columna {exc.colno}.") from exc
    except (ValueError, RecursionError) as exc:
        raise unreadable("El JSON no se puede leer: tiene un número o una anidación desmesurados.") from exc
    sheet = Sheet("json")
    head = {} if isinstance(data, list) else data
    if isinstance(data, dict):
        schema = head.get("esquema") or head.get("schema") or SCHEMA
        if str(schema).partition("/")[0] != SCHEMA:
            raise unreadable("El archivo no es un calendario de competición de Entre Líneas.")
        sections = {
            "encuentros": "encuentros",
            "partidos": "encuentros",
            "partits": "encuentros",
            "fixtures": "encuentros",
            "clasificacion": "clasificacion",
            "classificacio": "clasificacion",
            "standings": "clasificacion",
            "clubes": "clubes",
            "clubs": "clubes",
        }
        found = {sections[slug(k)]: v for k, v in data.items() if slug(k) in sections}
        translate = _Header(sheet, KNOWN, "El dato")
        head = {key: v for k, v in data.items() if slug(k) not in sections and slug(k) not in ("esquema", "schema") and (key := translate(k))}
        data = found.get("encuentros")
        sheet.standings = _objects(sheet, found.get("clasificacion"), STANDING_KNOWN, "clasificacion")
        sheet.clubs = _objects(sheet, found.get("clubes"), CLUB_KNOWN, "clubes")
    items = _objects(sheet, data, KNOWN, "encuentros")
    shared = {k: v for k, v in head.items() if k not in SHEET_KEYS and k != "source_url"}
    sheet.meta = {k: head[k] for k in (*SHEET_KEYS, "source_url") if head.get(k) not in (None, "")}
    for n, item in enumerate(items, start=1):
        sheet.columns |= set(item)
        sheet.records.append(Record(n, {**shared, **item}))
    sheet.columns |= set(shared)
    for key in ("provider", "version"):
        if any(r.raw.get(key) not in (None, "", sheet.meta.get(key)) for r in sheet.records):
            raise unreadable(f"«{label(key)}» va en la cabecera del archivo, no en cada encuentro.")
    return sheet


def _objects(sheet: Sheet, value: Any, known: dict[str, str], name: str) -> list[dict[str, Any]]:
    if value is None and name != "encuentros":
        return []
    if not isinstance(value, list) or not all(isinstance(x, dict) for x in value):
        raise unreadable(f"Falta la lista «{name}», o alguno de sus elementos no es un objeto con campos.")
    if len(value) > MAX_ROWS:
        raise too_many()
    translate = _Header(sheet, known, f"En «{name}», el dato")
    return [{key: v for k, v in item.items() if (key := translate(k))} for item in value]


# ── ICS (RFC 5545) ───────────────────────────────────────────────────────────────────────────

_ROUND = r"(?:jornada|jor\.?|j)\.?\s*:?\s*(\d{1,3})\b"
_DASH = r"\s+[-–—]\s+"


def _read_ics(text: str) -> Sheet:
    sheet = Sheet("ics")
    lines = re.sub(r"\r?\n[ \t]", "", text).splitlines()
    if not any(x.strip().upper() == "END:VCALENDAR" for x in lines):
        raise unreadable("El archivo .ics está incompleto. Vuelve a descargarlo.")
    inside: list[str] = []
    event: dict[str, tuple[dict[str, str], str]] = {}
    for line in lines:
        name, params, value = _property(line)
        if name == "BEGIN":
            inside.append(value.strip().upper())
            if inside[-1] == "VEVENT":
                event = {}
        elif name == "END":
            if inside and inside.pop() == "VEVENT":
                sheet.records.append(_event(len(sheet.records) + 1, event))
        elif inside and inside[-1] == "VEVENT":  # un VTIMEZONE también lleva DTSTART, y un aviso, su propio texto
            if name in ("ATTENDEE", "ORGANIZER", "CONTACT"):
                if name not in sheet.dropped:
                    sheet.dropped.append(name)
            else:
                event.setdefault(name, (params, value))
    sheet.columns = {k for r in sheet.records for k in r.raw}
    sheet.warn(
        None,
        None,
        "Un .ics solo trae los partidos de un equipo, y todavía no se ha probado con un archivo real de la FCF: "
        "comprueba equipos, fechas y horas antes de importar.",
    )
    return sheet


def _property(line: str) -> tuple[str, dict[str, str], str]:
    """`NOMBRE;PARAM="a:b":valor`. Los dos puntos entre comillas no separan."""
    head = re.match(r'((?:[^":]|"[^"]*")*):', line)
    if not head:
        return "", {}, ""
    name, *params = re.findall(r'(?:[^";]|"[^"]*")+', head[1]) or [""]
    pairs = (p.partition("=") for p in params)
    return name.strip().upper(), {k.strip().upper(): v.strip('" ') for k, _, v in pairs}, line[head.end() :]


def _plain(value: str) -> str:
    return " ".join(re.sub(r"\\([,;\\])", r"\1", re.sub(r"\\[nN]", " ", value)).split())


def _event(row: int, event: dict[str, tuple[dict[str, str], str]]) -> Record:
    record = Record(row, {})
    summary = _plain(event.get("SUMMARY", ({}, ""))[1])
    raw = record.raw
    try:
        if len(summary) > MAX_TITLE:
            raise Bad("home_name", f"El título es demasiado largo: caben {MAX_TITLE} caracteres.")
        raw |= _teams(summary)
    except Bad as exc:
        record.fail(None, exc.message)
    if "matchday" not in raw and (found := re.search(r"\bjornada\s*:?\s*(\d{1,3})\b", _plain(event.get("DESCRIPTION", ({}, ""))[1]), re.IGNORECASE)):
        raw["matchday"] = found[1]
    raw["date"], raw["time"] = "", ""
    if "DTSTART" in event:
        try:
            raw["date"], raw["time"] = _when(*event["DTSTART"])
        except (ValueError, OverflowError):
            record.fail("date", f"«{short(event['DTSTART'][1])}» no es una fecha de calendario.")
    if "LOCATION" in event:
        raw["venue"] = _plain(event["LOCATION"][1])
    if event.get("STATUS", ({}, ""))[1].strip().upper() == "CANCELLED":
        raw["status"] = "canceled"
    if event.get("URL", ({}, ""))[1].strip():
        raw["url"] = event["URL"][1].strip()
    return record


def _when(params: dict[str, str], value: str) -> tuple[str, str]:
    value = value.strip()
    if re.fullmatch(r"\d{8}", value):
        return datetime.strptime(value, "%Y%m%d").strftime("%Y-%m-%d"), ""
    moment = datetime.strptime(value.removesuffix("Z")[:13], "%Y%m%dT%H%M")
    try:
        zone = UTC if value.endswith("Z") else ZoneInfo(params["TZID"]) if "TZID" in params else None
    except (OSError, ValueError, KeyError):  # un nombre de zona que no es de la lista oficial: la hora escrita es la del campo
        zone = None
    if zone:
        moment = moment.replace(tzinfo=zone).astimezone(ZoneInfo(LOCAL_ZONE))
    return moment.strftime("%Y-%m-%d"), moment.strftime("%H:%M")


def _teams(summary: str) -> dict[str, str]:
    """Los dos equipos de «Jornada 5: A - B», «A vs B» o «A 2-1 B». Si se puede leer de dos maneras, no se elige ninguna."""
    out: dict[str, str] = {}
    text = summary
    if found := re.fullmatch(rf"[\[(]?\s*{_ROUND}\s*[\])]?\s*[:·|,.–—-]*\s*(\S.*)", text, re.IGNORECASE):
        out["matchday"], text = found[1], found[2]
    elif found := re.fullmatch(rf"(.*?\S)\s*[:·|,–—-]*\s*[\[(]?\s*\b{_ROUND}\s*[\])]?", text, re.IGNORECASE):
        text, out["matchday"] = found[1], found[2]
    middle = re.fullmatch(r"(\S.*?)\s+(\d{1,2})\s*[-–]\s*(\d{1,2})\s+(\S.*)", text)
    ending = re.fullmatch(r"(\S.*?)\s+[\[(]?(\d{1,2})\s*[-–]\s*(\d{1,2})[\])]?", text)
    if middle and not re.search(_DASH, f"{middle[1]} | {middle[4]}"):
        sides = [middle[1], middle[4]]
        out |= {"score_home": middle[2], "score_away": middle[3]}
    else:
        if ending:
            text = ending[1]
            out |= {"score_home": ending[2], "score_away": ending[3]}
        sides = re.split(r"\s+(?:vs?\.?|contra)\s+", text, flags=re.IGNORECASE)
        if len(sides) == 1:
            sides = re.split(_DASH, text)
    if len(sides) != 2 or not all(words(s) for s in sides) or any(re.search(_DASH, s) for s in sides):
        raise Bad(
            "home_name",
            f"De «{short(summary)}» no se puede saber con seguridad cuáles son los dos equipos."
            if summary
            else "El partido no lleva título con los dos equipos.",
        )
    return {**out, "home_name": sides[0].strip(), "away_name": sides[1].strip()}


# ── Comprobar cada dato ──────────────────────────────────────────────────────────────────────


_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def text_of(raw: Any, key: str, limit: int = 200) -> str:
    if raw in (None, ""):
        return ""
    if isinstance(raw, bool | list | dict) or not storable(raw):
        raise Bad(key, "Tiene que ser un texto o un número.")
    if isinstance(raw, float) and raw.is_integer():
        raw = int(raw)
    text = " ".join(str(raw).split())
    if len(text) > limit:
        raise Bad(key, f"Es demasiado largo: caben {limit} caracteres.")
    if _CONTROL.search(text):
        raise Bad(key, "Lleva un carácter que no se puede guardar.")
    return text


def link_of(raw: Any, key: str = "url") -> str:
    """Solo http(s): el enlace se abre en el navegador con un clic."""
    text = text_of(raw, key, 2000)
    if not text:
        return ""
    try:
        parts = urlsplit(text)
        fine = parts.scheme.lower() in ("http", "https") and bool(parts.hostname) and " " not in text
    except ValueError:
        fine = False
    if not fine:
        raise Bad(key, "El enlace tiene que empezar por http:// o https://.")
    return text


_CLOCK = r"[T ]\d{1,2}:\d{2}(?::\d{2})?"


def day_of(raw: Any, key: str = "date") -> str | None:
    """AAAA-MM-DD, o día/mes/año. Una fecha con hora pegada también vale."""
    text = text_of(raw, key)
    if not text:
        return None
    found = re.fullmatch(rf"(\d{{4}})-(\d{{1,2}})-(\d{{1,2}})(?:{_CLOCK})?", text)
    back = re.fullmatch(rf"(\d{{1,2}})[/.-](\d{{1,2}})[/.-](\d{{4}}|\d{{2}})(?:{_CLOCK})?", text)
    try:
        if not (found or back):
            raise ValueError
        year, month, day = map(int, found.groups() if found else back.groups()[::-1])
        return date(year + 2000 * (year < 100), month, day).isoformat()
    except ValueError:
        raise Bad(key, f"«{short(text)}» no es una fecha. Escribe AAAA-MM-DD o día/mes/año.") from None


def _hour(raw: Any) -> str | None:
    text = text_of(raw, "time")
    if not text:
        return None
    found = re.fullmatch(r"(\d{1,2})[:.h](\d{2})(?::\d{2})?\s*h?", text, re.IGNORECASE)
    if not found or int(found[1]) > 23 or int(found[2]) > 59:
        raise Bad("time", f"«{short(text)}» no es una hora. Escribe HH:MM, por ejemplo 18:00.")
    return f"{int(found[1]):02d}:{found[2]}"


def whole(raw: Any, key: str, limit: int = 999, low: int = 0) -> int | None:
    text = text_of(raw, key)
    if not text:
        return None
    if not re.fullmatch(r"-?\d+", text) or not low <= int(text) <= limit:
        raise Bad(key, f"«{short(text)}» tiene que ser un número entero de {low} a {limit}.")
    return int(text)


def _matchday(raw: Any) -> int | None:
    text = text_of(raw, "matchday")
    found = re.fullmatch(_ROUND, text, re.IGNORECASE)
    return whole(found[1] if found else text, "matchday")


def choice(raw: Any, key: str) -> str:
    text = text_of(raw, key)
    found = _CHOICES[key].get(" ".join(words(text)), "")
    if text and not found:
        raise Bad(key, f"«{short(text)}» no se reconoce. {_ASK[key]}")
    return found


def flag(raw: Any) -> bool:
    return raw is True or fold(raw) in ("true", "si", "yes", "1", "x", "verdadero", "cert")


# ── Completar y comprobar ────────────────────────────────────────────────────────────────────


def _complete(sheet: Sheet, defaults: dict[str, Any]) -> None:
    """Añade lo que ha escrito la persona, anota lo que aún falta y comprueba cada encuentro."""
    try:
        given = {k: v for k, v in clean_defaults(defaults).items() if v}
        meta = sheet.meta
        named = text_of(meta.get("provider"), "provider") or given.get("provider") or ""
        shown = text_of(meta.get("provider_name"), "provider_name") or given.get("provider_name") or named
        dates = meta.get("consulted_at")
        consulted = (
            max((day_of(d, "consulted_at") or "" for d in (dates if isinstance(dates, list) else [dates])), default="") or given.get("consulted_at") or ""
        )
        sheet.meta = {
            "provider": slug(named or shown).replace("_", "-"),
            "provider_name": shown,
            "named": shown != named,  # el nombre lo ha dicho alguien; si no, es la clave y no pisa al que hubiera
            "version": text_of(meta.get("version"), "version") or given.get("version") or consulted,
            "consulted_at": consulted,
            "permission_note": text_of(meta.get("permission_note"), "permission_note", 1000) or given.get("permission_note") or "",
            "reference_url": link_of(meta.get("source_url"), "source_url") or given.get("reference_url") or "",
        }
        sheet.meta["is_synthetic"] = flag(meta.get("synthetic")) or sheet.meta["provider"].startswith("sintetic")
    except Bad as exc:
        raise AppError("dato_no_valido", f"{exc.field}: {exc.message}", {"field": exc.field}, status=422) from exc
    sheet.needs = [k for k in ("provider", "consulted_at") if not sheet.meta[k]]
    for key in ASKED:
        if key not in given and not any(text_present(r.raw.get(key)) for r in sheet.records):
            sheet.needs.append(key)
    for record in sheet.records:
        only = [] if record.raw else list(record.errors)
        _check(sheet, record, given)
        record.errors = only or record.errors


def text_present(raw: Any) -> bool:
    return raw is not None and str(raw).strip() != ""


def clean_defaults(defaults: dict[str, Any]) -> dict[str, Any]:
    """Lo escrito por la persona, con las mismas reglas que el archivo. Lanza `Bad`."""
    rules: dict[str, Callable[[Any], Any]] = {
        "season": lambda v: season_of(v) if text_present(v) else "",
        "consulted_at": lambda v: day_of(v, "consulted_at"),
        "reference_url": lambda v: link_of(v, "source_url"),
        "permission_note": lambda v: text_of(v, "permission_note", 1000),
        **{k: (lambda v, k=k: choice(v, k)) for k in _CHOICES},
    }
    return {k: rules.get(k, lambda v, k=k: text_of(v, k))(v) for k, v in defaults.items()}


def _check(sheet: Sheet, record: Record, given: dict[str, Any]) -> None:
    raw, data = record.raw, record.data

    def take(key: str, rule: Callable[[Any], Any]) -> Any:
        try:
            return rule(raw.get(key))
        except Bad as exc:
            record.errors.append({"row": record.row, "field": exc.field, "message": exc.message})
            return None

    def plain(key: str, limit: int = 200) -> str:
        return take(key, lambda v: text_of(v, key, limit)) or ""

    # Grupo
    data["season"] = (take("season", season_of) if text_present(raw.get("season")) else given.get("season")) or ""
    for key in ("competition", "group", "category", "division"):
        data[key] = plain(key) or given.get(key) or ""
    for key in _CHOICES:
        data[key] = take(key, lambda v, key=key: choice(v, key)) or given.get(key) or ""
    data["group_id"], data["group_url"] = plain("group_id"), take("group_url", lambda v: link_of(v, "group_url")) or ""
    for key in ASKED:
        if not data[key] and key not in sheet.needs and not any(e["field"] == label(key) for e in record.errors):
            record.fail(key, f"Falta «{label(key)}».")

    # Equipos
    for side in ("home", "away"):
        name, club, letter = plain(f"{side}_name"), plain(f"{side}_club"), plain(f"{side}_letter", 10)
        if not words(name) and not any(e["field"] == label(f"{side}_name") for e in record.errors) and not (sheet.format == "ics" and record.errors):
            record.fail(f"{side}_name", f"Falta «{label(f'{side}_name')}».")
        guessed_club, guessed_letter = split_letter(name)
        data[side] = {
            "id": plain(f"{side}_id"),
            "name": name,
            "letter": letter.upper() or guessed_letter,
            "club_id": plain(f"{side}_club_id"),
            "club": club or guessed_club,
            "club_said": bool(club),
            "full": full_name(name, club, letter),
        }
    home, away = data["home"], data["away"]
    if home["name"] and away["name"] and ((home["id"] and home["id"] == away["id"]) or side_key(home) == side_key(away)):
        record.fail("away_name", "Un equipo no puede jugar contra sí mismo.")

    # Encuentro
    data["id"] = plain("id")
    data["matchday"] = take("matchday", _matchday)
    if data["matchday"] is None:
        if sheet.format == "ics":  # un calendario de equipo puede no decirla
            del data["matchday"]
        elif not text_present(raw.get("matchday")):
            record.fail("matchday", "Falta «jornada».")
    if not text_present(raw.get("time")) and (stuck := re.fullmatch(rf"\S+?({_CLOCK})", str(raw.get("date") or "").strip())):
        if not re.fullmatch(r"0?0:00(:00)?", stuck[1][1:]):  # así escriben las hojas de cálculo un día sin hora
            raw["time"] = stuck[1][1:]
    if "date" in sheet.columns:
        data["date"] = take("date", day_of)
    if "time" in sheet.columns or "time" in raw:
        data["time"] = take("time", _hour)
    if "venue" in sheet.columns:
        data["venue"] = plain("venue")
    if {"url", "source_url"} & sheet.columns:
        data["reference_url"] = take("url", link_of) or take("source_url", lambda v: link_of(v, "source_url")) or ""
    _result(sheet, record, take, plain)
    if data.get("date") and data["season"] and not _within(data["date"], data["season"]):
        sheet.warn(record.row, "date", f"La fecha {data['date']} no cae en la temporada {data['season']}.")


def _result(sheet: Sheet, record: Record, take: Callable, plain: Callable) -> None:
    raw, data = record.raw, record.data
    score = [None, None]
    if text_present(raw.get("score")):
        found = re.fullmatch(r"(\d{1,3})\s*[-–:]\s*(\d{1,3})", plain("score"))
        if found:
            score = [int(found[1]), int(found[2])]
        elif re.search(r"\d", plain("score")):  # «-» o «vs» es que no hay resultado
            record.fail("score", f"«{short(plain('score'))}» no es un resultado. Escribe, por ejemplo, 2-1.")
    elif {"score_home", "score_away"} & sheet.columns:
        score = [take(k, lambda v, k=k: whole(v, k)) for k in ("score_home", "score_away")]
        blank = [not text_present(raw.get(k)) for k in ("score_home", "score_away")]
        if blank[0] != blank[1]:
            record.fail("score_home" if blank[0] else "score_away", "El resultado está a medias: faltan los goles de uno de los dos.")
    # Sin columna de resultado no se sabe nada nuevo, y lo que hubiera se queda. Un .ics la «tiene» en cuanto un partido trae marcador: solo vale para ese.
    if None not in score or (sheet.format != "ics" and {"score", "score_home", "score_away"} & sheet.columns):
        data["score_home"], data["score_away"] = score
    named = plain("status")
    status = STATUSES.get(" ".join(words(named)))
    if named and not status:
        status = "unknown"
        sheet.warn(record.row, "status", f"El estado «{short(named)}» no se conoce. Se guarda como desconocido.")
    if status or None not in score:
        data["status"] = status or "played"
    elif "status" in sheet.columns and sheet.format != "ics":
        data["status"] = "scheduled"
    if None not in score and data["status"] not in ("played", "suspended", "unknown"):
        sheet.warn(record.row, "status", "Trae un resultado, pero el estado dice que no se ha jugado. Se guardan los dos tal como vienen.")


def _within(day: str, season: str) -> bool:
    year = int(season[:4])
    return f"{year}-07-01" <= day <= f"{year + 1}-07-31"


def standing_of(raw: dict[str, Any]) -> dict[str, Any]:
    """Una línea de la clasificación. Lanza `Bad`."""
    out: dict[str, Any] = {k: whole(raw.get(k), k, low=-999 if k == "points" else 0) for k in STANDING_NUMBERS}  # una sanción puede dejar por debajo de cero
    if out["position"] is None:
        raise Bad("position", "Falta la posición.")
    return out | {
        "on": day_of(raw.get("on"), "on"),
        **{k: text_of(raw.get(k), k) for k in ("team", "team_id", "letter", "club", "competition", "group", "group_id")},
        "season": season_of(raw["season"]) if text_present(raw.get("season")) else "",
    }


def natural(value: object) -> list[Any]:
    """Orden de lectura: «Grup 2» antes que «Grup 10»."""
    return [int(x) if x.isdecimal() else x for x in re.split(r"(\d+)", fold(value))]


def distinct(items: Iterable[str]) -> list[str]:
    """Sin repetir los que solo cambian en tildes o puntuación."""
    seen: dict[tuple[str, ...], str] = {}
    for x in items:
        if words(x):
            seen.setdefault(tuple(words(x)), x)
    return list(seen.values())


def runs(numbers: list[int]) -> str:
    """«3, 5 y 9» para citar filas."""
    items = [str(n) for n in numbers]
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} y {items[-1]}"
