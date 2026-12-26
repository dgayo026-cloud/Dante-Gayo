"""Vocabulario de eventos: la taxonomía base y las propias de cada proyecto.

La base es fija y viaja con el programa. Las propias se versionan: la fila viva conserva su id y sube de
`version`; la definición anterior queda en otra fila archivada con el mismo `definition.id`. Cada evento guarda
con qué taxonomía y versión se etiquetó, así que su nombre sigue siendo legible aunque el tipo cambie o desaparezca.
"""

from __future__ import annotations

import json
import sqlite3
from functools import lru_cache
from importlib import resources
from typing import Any

from pydantic import BaseModel, ValidationError

from .. import db
from ..errors import AppError, Conflict, NotFound
from ..ids import new_id
from .text import fold, slug, storable

CUSTOM = "custom:"
IMPORTED = "Tipos importados"
ATTR_TYPES = ("enum", "bool", "text", "number", "list")
UNKNOWN = "unknown"     # «No se ve»: lo que se ha mirado y el vídeo no enseña. Sin contestar es no tener valor


@lru_cache(maxsize=1)
def base() -> dict[str, Any]:
    text = resources.files("entrelineas.domain").joinpath("taxonomy_base.json").read_text(encoding="utf-8")
    return json.loads(text)


def for_project(conn: sqlite3.Connection, project_id: str) -> list[dict[str, Any]]:
    """Definiciones vigentes: la base primero y después las propias sin archivar."""
    return Vocabulary(conn, project_id).live


def find_type(definitions: list[dict[str, Any]], type_id: str) -> dict[str, Any] | None:
    return next((t for d in definitions for t in d["types"] if t["id"] == type_id), None)


class Vocabulary:
    """Vocabulario de un proyecto leído una vez, con las versiones anteriores para los eventos antiguos."""

    def __init__(self, conn: sqlite3.Connection, project_id: str):
        own = db.rows(conn, "SELECT * FROM taxonomies WHERE project_id=? ORDER BY created_at, id", (project_id,))
        current = [r["definition"] for r in own if _is_live(r)]
        self.live = [base(), *(r["definition"] for r in own if _is_live(r) and not r["archived"])]
        older = sorted((r["definition"] for r in own if not _is_live(r)), key=lambda d: -d["version"])
        self._versions = {(d["id"], d["version"]): d for d in [base(), *current, *older]}
        self._known: dict[str, tuple[dict, dict]] = {}
        for d in [*self.live, *current, *older]:
            for t in d["types"]:
                self._known.setdefault(t["id"], (d, t))

    def active(self, type_id: str, taxonomy_id: str | None = None) -> tuple[dict, dict] | None:
        """Definición y tipo que se aplican a un evento nuevo. Si dos vocabularios comparten id, manda el indicado."""
        found = [(d, t) for d in self.live for t in d["types"] if t["id"] == type_id]
        return next((f for f in found if f[0]["id"] == taxonomy_id), found[0] if found else None)

    def exact(self, type_id: str, taxonomy_id: str | None, version: int | None) -> tuple[dict, dict] | None:
        d = self._versions.get((taxonomy_id, version))
        t = find_type([d], type_id) if d else None
        return (d, t) if t else None

    def recorded(self, event: db.Row) -> tuple[dict, dict] | None:
        """Definición y tipo con los que se etiquetó un evento; si esa versión no está, la más reciente que lo tenga."""
        return self.exact(event["type"], event.get("taxonomy_id"), event.get("taxonomy_version")) or self._known.get(event["type"])

    def label(self, event: db.Row) -> str:
        found = self.recorded(event)
        return found[1]["label"] if found else event["type"].removeprefix(CUSTOM).replace("_", " ").capitalize()

    def resolve_type(self, text: str) -> str | None:
        """Tipo por id o por nombre escrito a mano («Recepción»)."""
        if self.active(text):
            return text
        wanted = fold(text)
        return next((t["id"] for d in self.live for t in d["types"] if fold(t["label"]) == wanted), None)


# ── Comprobar valores ────────────────────────────────────────────────────────────────────────


def value_problem(attr: dict[str, Any], value: Any) -> str | None:
    """Por qué un valor no sirve para ese atributo, o None si sirve."""
    kind, label = attr["type"], attr["label"]
    if kind == "enum":
        options = [o["id"] for o in attr.get("options", [])]
        return None if value in options else f"«{value}» no es una opción de «{label}». Opciones: {', '.join(options)}."
    if kind == "bool":
        if attr.get("unknown") and value == UNKNOWN:
            return None
        return None if isinstance(value, bool) else f"«{label}» solo admite sí o no{', o que no se ve' if attr.get('unknown') else ''}."
    if kind == "number":
        return None if isinstance(value, int | float) and not isinstance(value, bool) else f"«{label}» tiene que ser un número."
    if kind == "list":
        return None if isinstance(value, list) and all(isinstance(x, str) for x in value) else f"«{label}» tiene que ser una lista de textos."
    return None if isinstance(value, str) else f"«{label}» tiene que ser un texto."


def outcome_problem(definition: dict[str, Any], type_def: dict[str, Any], outcome: str) -> str | None:
    if outcome in type_def["outcomes"]:
        return None
    if not type_def["outcomes"]:
        return f"«{type_def['label']}» no lleva resultado."
    options = ", ".join(f"{o} ({definition['outcomes'].get(o, o)})" for o in type_def["outcomes"])
    return f"«{outcome}» no es un resultado de «{type_def['label']}». Opciones: {options}."


# ── Taxonomías propias ───────────────────────────────────────────────────────────────────────


def _is_live(row: db.Row) -> bool:
    return row["definition"]["id"] == row["id"]


def view(row: db.Row) -> dict[str, Any]:
    return {"id": row["id"], "project_id": row["project_id"], "name": row["name"], "version": row["version"],
            "builtin": False, "archived": row["archived"], "definition": row["definition"]}


def listing(conn: sqlite3.Connection, project_id: str) -> list[dict[str, Any]]:
    b = base()
    own = db.rows(conn, "SELECT * FROM taxonomies WHERE project_id=? ORDER BY created_at, id", (project_id,))
    return [{"id": b["id"], "project_id": None, "name": b["name"], "version": b["version"], "builtin": True,
             "archived": False, "definition": b}, *(view(r) for r in own if _is_live(r))]


def create(conn: sqlite3.Connection, project_id: str, name: str, definition: dict[str, Any]) -> dict[str, Any]:
    with db.tx(conn):
        db.get(conn, "projects", project_id)
        tid = new_id("taxonomies")
        clean = normalize(definition, tid, _name(name), 1)
        return view(db.insert(conn, "taxonomies", {"id": tid, "project_id": project_id, "name": clean["name"], "version": 1, "definition": clean}))


def update(conn: sqlite3.Connection, taxonomy_id: str, *, name: str | None = None,
           definition: dict[str, Any] | None = None, archived: bool | None = None) -> dict[str, Any]:
    if taxonomy_id == base()["id"]:
        raise Conflict("taxonomia_base", "El vocabulario base no se puede cambiar. Crea uno propio con lo que necesites.")
    with db.tx(conn):
        row = db.find(conn, "taxonomies", taxonomy_id)
        if row is None or not _is_live(row):
            raise NotFound("el vocabulario", taxonomy_id)
        old = row["definition"]
        clean = normalize(definition if definition is not None else old, taxonomy_id,
                          _name(name) if name is not None else row["name"], row["version"])
        patch: db.Row = {"name": clean["name"], "definition": clean}
        if {**clean, "name": ""} != {**old, "name": ""}:
            db.insert(conn, "taxonomies", {"project_id": row["project_id"], "name": row["name"], "version": row["version"],
                                           "definition": old, "archived": True})
            patch["version"] = clean["version"] = row["version"] + 1
        if archived is not None:
            patch["archived"] = archived
        return view(db.update(conn, "taxonomies", taxonomy_id, patch))


def add_imported(conn: sqlite3.Connection, project_id: str, types: list[dict], attributes: dict[str, dict], outcomes: dict[str, str]) -> None:
    """Guarda en «Tipos importados» los tipos que traía un archivo y que el proyecto no conocía."""
    rows = db.rows(conn, "SELECT * FROM taxonomies WHERE project_id=? AND name=?", (project_id, IMPORTED))
    row = next((r for r in rows if _is_live(r)), None)
    if row is None:
        create(conn, project_id, IMPORTED, {"types": types, "attributes": attributes, "outcomes": outcomes})
        return
    old = row["definition"]
    update(conn, row["id"], archived=False, definition={
        **old, "types": [*old["types"], *types],
        "attributes": {**attributes, **old["attributes"]}, "outcomes": {**outcomes, **old["outcomes"]}})


def _name(name: str) -> str:
    if not name.strip():
        raise AppError("taxonomia_no_valida", "El vocabulario necesita un nombre.", status=422)
    return name.strip()


class _Option(BaseModel):
    id: str | None = None
    label: str | None = None


class _Attribute(_Option):
    type: str | None = None
    options: list[_Option] | None = None
    unknown: bool | None = None


class _Type(_Option):
    family: str | None = None
    kind: str | None = None
    key: str | None = None
    secondary: str | None = None
    outcomes: list[str] | None = None
    attributes: list[str] | None = None


class _Preset(_Option):
    type: str | None = None
    outcome: str | None = None
    attrs: dict[str, Any] | None = None


class _Definition(BaseModel):
    """Qué forma tiene que traer un vocabulario escrito fuera. Lo que significa lo comprueba `normalize`."""

    families: list[_Option] | None = None
    attributes: dict[str, _Attribute] | None = None
    types: list[_Type] | None = None
    presets: list[_Preset] | None = None
    outcomes: dict[str, str] | None = None


def check_shape(definition: Any) -> None:
    try:
        _Definition.model_validate(definition)
    except ValidationError as exc:
        where = ".".join(str(x) for x in exc.errors()[0]["loc"]) or "vocabulary"
        raise AppError("taxonomia_no_valida", f"El vocabulario no tiene la forma esperada: revisa «{where}».", [{"campo": where, "motivo": "No tiene la forma esperada."}], status=422) from exc
    if not storable(definition):
        raise AppError("taxonomia_no_valida", "El vocabulario lleva un número que no es finito o un carácter roto.", status=422)


def normalize(definition: dict[str, Any], series_id: str, name: str, version: int) -> dict[str, Any]:
    """Definición completa y autosuficiente. Los tipos nuevos reciben id `custom:…`; los que ya están en la
    base se admiten como referencia, con su significado original y, si se quiere, otra tecla."""
    check_shape(definition)
    problems: list[dict[str, str]] = []

    def bad(field: str, reason: str) -> None:
        problems.append({"campo": field, "motivo": reason})

    b = base()
    base_types = {t["id"]: t for t in b["types"]}
    families = {f["id"]: f for f in [*b["families"], *(f for f in definition.get("families") or [] if f.get("id") and f.get("label"))]}
    attributes: dict[str, dict] = {**b["attributes"]}
    for aid, a in (definition.get("attributes") or {}).items():
        if a.get("type") not in ATTR_TYPES or not a.get("label"):
            bad(f"attributes.{aid}", "Falta el nombre o el tipo no es válido.")
        elif a["type"] == "enum" and not all(o.get("id") and o.get("label") for o in a.get("options") or [{}]):
            bad(f"attributes.{aid}", "Las opciones necesitan identificador y nombre.")
        else:
            attributes[aid] = a
    outcomes = {**b["outcomes"], **(definition.get("outcomes") or {})}

    types: list[dict] = []
    renamed: dict[str, str] = {}
    for i, t in enumerate(definition.get("types") or []):
        given, label = str(t.get("id") or ""), str(t.get("label") or "").strip()
        if given in base_types:
            tid, clean = given, {**base_types[given], **({"key": t["key"]} if t.get("key") else {})}
        else:
            if not label:
                bad(f"types.{i}.label", "El tipo necesita un nombre.")
                continue
            tid = CUSTOM + (slug(given.removeprefix(CUSTOM)) or slug(label) or f"tipo_{i + 1}")
            clean = {"id": tid, "family": t.get("family") or "context", "label": label, "kind": t.get("kind") or "point",
                     "outcomes": list(t.get("outcomes") or []), "attributes": list(t.get("attributes") or []),
                     **{k: t[k] for k in ("key", "touch", "has_end_location", "secondary") if t.get(k)}}
            if clean["kind"] not in ("point", "episode"):
                bad(f"types.{i}.kind", "Tiene que ser puntual o episodio.")
            if clean["family"] not in families:
                bad(f"types.{i}.family", f"No existe la familia «{clean['family']}».")
            for a in clean["attributes"]:
                if a not in attributes:
                    bad(f"types.{i}.attributes", f"No está definido el atributo «{a}».")
        if any(x["id"] == tid for x in types):
            bad(f"types.{i}", f"El tipo «{label or tid}» está repetido.")
            continue
        types.append(clean)
        renamed[given or tid] = tid
    if not types:
        bad("types", "Añade al menos un tipo de evento.")

    presets = []
    for i, p in enumerate(definition.get("presets") or []):
        target = renamed.get(p.get("type", ""), p.get("type", ""))
        if not find_type([{"types": types}, b], target) or not p.get("label"):
            bad(f"presets.{i}", "Falta el nombre o apunta a un tipo que no existe.")
        else:
            presets.append({**p, "id": p.get("id") or slug(p["label"]), "type": target})
    if problems:
        raise AppError("taxonomia_no_valida", f"El vocabulario tiene {len(problems)} cosas por corregir: {problems[0]['motivo']}", problems, status=422)

    used_families = {t["family"] for t in types}
    used_attributes = {a for t in types for a in t["attributes"]} | set(definition.get("attributes") or {})
    used_outcomes = {o for t in types for o in t["outcomes"]}
    return {
        "id": series_id, "name": name, "version": version,
        "families": [f for f in families.values() if f["id"] in used_families],
        "attributes": {k: v for k, v in attributes.items() if k in used_attributes},
        "types": types, "presets": presets,
        "outcomes": {o: outcomes.get(o, o) for o in sorted(used_outcomes)},
    }
