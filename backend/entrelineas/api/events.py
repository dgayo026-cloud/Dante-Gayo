"""Eventos, enlaces, etiquetas, vocabularios propios e intercambio de archivos."""

from __future__ import annotations

import math
from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from .. import db
from ..domain import events, exchange, foreign, taxonomy
from ..domain.text import slug
from .deps import Conn, Read

router = APIRouter(tags=["eventos"])
Texts = Annotated[list[str] | None, Query()]
Number = Annotated[float, Field(allow_inf_nan=False)]


# ── Vocabularios ─────────────────────────────────────────────────────────────────────────────


class NewTaxonomy(BaseModel):
    project_id: str
    name: str
    definition: dict[str, Any]


class TaxonomyPatch(BaseModel):
    name: str | None = None
    definition: dict[str, Any] | None = None
    archived: bool | None = None


@router.get("/taxonomies")
def list_taxonomies(conn: Read, project_id: str) -> list[dict]:
    db.get(conn, "projects", project_id)
    return taxonomy.listing(conn, project_id)


@router.post("/taxonomies", status_code=201)
def create_taxonomy(conn: Conn, body: NewTaxonomy) -> dict:
    return taxonomy.create(conn, body.project_id, body.name, body.definition)


@router.patch("/taxonomies/{taxonomy_id}")
def update_taxonomy(conn: Conn, taxonomy_id: str, body: TaxonomyPatch) -> dict:
    return taxonomy.update(conn, taxonomy_id, **body.model_dump(exclude_unset=True))


# ── Eventos ──────────────────────────────────────────────────────────────────────────────────


def event_filters(
    type: Texts = None, family: Texts = None, player_id: Texts = None, team_id: Texts = None,
    period_id: Texts = None, asset_id: str | None = None, outcome: Texts = None, review_status: Texts = None,
    source: Texts = None, tag: Texts = None, t_from: float | None = None, t_to: float | None = None, attr: Texts = None,
    q: str | None = None, ids: Texts = None, include_rejected: bool = False,
) -> dict[str, Any]:
    """`EventFilters` de types.ts, salvo el partido. Los que no llegan quedan a None y no filtran."""
    return dict(locals())


Filters = Annotated[dict[str, Any], Depends(event_filters)]


class EventPatch(BaseModel):
    """`Partial<EventInput>`. Los campos calculados que mande la interfaz se ignoran."""

    type: str | None = None
    t: Number | None = None
    t_end: Number | None = None
    asset_id: str | None = None
    clip_start: Number | None = None
    clip_end: Number | None = None
    period_id: str | None = None
    team_id: str | None = None
    player_id: str | None = None
    participants: list[dict[str, Any]] | None = None
    outcome: str | None = None
    img_x: Number | None = None
    img_y: Number | None = None
    field_x: Number | None = None
    field_y: Number | None = None
    field_end_x: Number | None = None
    field_end_y: Number | None = None
    location_source: Literal["manual", "calibrated"] | None = None
    attrs: dict[str, Any] | None = None
    tags: list[str] | None = None
    notes: str | None = None
    source: Literal["manual", "auto", "import"] | None = None
    confidence: Number | None = None
    review_status: str | None = None
    evidence: dict[str, Any] | None = None
    is_replay: bool | None = None
    taxonomy_id: str | None = None

    def given(self) -> dict[str, Any]:
        """Solo lo que ha llegado. Un null en un campo que no puede quedar vacío se toma como «sin cambios»."""
        required = ("type", "t", "asset_id", "participants", "attrs", "tags", "source", "review_status", "evidence", "taxonomy_id")
        return {k: v for k, v in self.model_dump(include=self.model_fields_set).items() if v is not None or k not in required}


class EventInput(EventPatch):
    type: str
    t: Number


class EventList(JSONResponse):
    """La lista de eventos. Un número no finito guardado por una versión anterior sale como null: no la deja sin leer."""

    def render(self, content: Any) -> bytes:
        try:
            return super().render(content)
        except ValueError:
            return super().render(_finite(content))


def _finite(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _finite(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_finite(v) for v in value]
    return None if isinstance(value, float) and not math.isfinite(value) else value


class Bulk(BaseModel):
    ids: list[str]
    action: Literal["confirm", "reject", "delete", "update"]
    patch: EventPatch | None = None


class Merge(BaseModel):
    keep_id: str
    merge_ids: list[str]


class NewLink(BaseModel):
    from_id: str
    to_id: str
    kind: str


class MappedType(BaseModel):
    type: str
    outcome: str | None = None


class Mapping(BaseModel):
    """`ImportMapping` de types.ts."""

    provider: str = ""
    provider_version: str | None = None
    columns: dict[str, str | None]
    clock: Literal["video", "match", "period"]
    clock_offset_s: Number = 0.0
    teams: dict[str, str | None] = {}
    players: dict[str, str | None] = {}
    types: dict[str, MappedType | None] = {}


class Inspect(BaseModel):
    format: Literal["csv", "json"]
    content: str
    columns: dict[str, str | None] | None = None        # las que ya ha elegido la persona, para sacar de ellas los valores


class Import(BaseModel):
    format: Literal["csv", "json"]
    content: str
    asset_id: str | None = None
    dry_run: bool = False
    create_players: bool = False
    mapping: Mapping | None = None


@router.get("/events")
def list_events(conn: Read, filters: Filters, match_id: Texts = None, limit: Annotated[int | None, Query(ge=1)] = None,
                offset: Annotated[int, Query(ge=0)] = 0) -> Response:
    found = events.load(conn, filters={**filters, "match_id": match_id})
    page = found[offset:] if limit is None else found[offset:offset + limit]
    # Son datos planos: serializarlos directamente evita que FastAPI recorra miles de eventos campo a campo.
    return EventList({"total": len(found), "events": page})


@router.get("/events/{event_id}")
def get_event(conn: Read, event_id: str) -> dict:
    db.get(conn, "events", event_id)
    return events.load(conn, ids=[event_id])[0]


@router.post("/matches/{match_id}/events", status_code=201)
def create_event(conn: Conn, match_id: str, body: EventInput) -> dict:
    return events.create(conn, match_id, body.given())


@router.patch("/events/{event_id}")
def update_event(conn: Conn, event_id: str, body: EventPatch) -> dict:
    return events.update(conn, event_id, body.given())


@router.delete("/events/{event_id}", status_code=204)
def delete_event(conn: Conn, event_id: str) -> None:
    events.delete(conn, event_id)


@router.post("/matches/{match_id}/events/bulk")
def bulk_events(conn: Conn, match_id: str, body: Bulk) -> dict:
    return {"n": events.bulk(conn, match_id, body.ids, body.action, body.patch.given() if body.patch else None)}


@router.post("/matches/{match_id}/events/merge")
def merge_events(conn: Conn, match_id: str, body: Merge) -> dict:
    return events.merge(conn, match_id, body.keep_id, body.merge_ids)


@router.post("/matches/{match_id}/links", status_code=201)
def link_events(conn: Conn, match_id: str, body: NewLink) -> dict:
    return {"id": events.link(conn, match_id, body.from_id, body.to_id, body.kind)}


@router.delete("/links/{link_id}", status_code=204)
def unlink_events(conn: Conn, link_id: str) -> None:
    events.unlink(conn, link_id)


@router.get("/tags")
def list_tags(conn: Read, project_id: str) -> list[dict]:
    db.get(conn, "projects", project_id)
    return events.tag_counts(conn, project_id)


# ── Archivos ─────────────────────────────────────────────────────────────────────────────────


@router.post("/matches/{match_id}/events/import/inspect")
def inspect_events(conn: Read, match_id: str, body: Inspect) -> dict:
    return foreign.inspect(conn, match_id, body.format, body.content, body.columns)


@router.post("/matches/{match_id}/events/import")
def import_events(conn: Conn, match_id: str, body: Import) -> dict:
    if body.mapping:
        return foreign.import_events(conn, match_id, fmt=body.format, content=body.content, mapping=body.mapping.model_dump(), asset_id=body.asset_id,
                                     dry_run=body.dry_run, create_players=body.create_players)
    return exchange.import_events(conn, match_id, fmt=body.format, content=body.content, asset_id=body.asset_id,
                                  dry_run=body.dry_run, create_players=body.create_players)


@router.get("/matches/{match_id}/events/export")
def export_events(conn: Read, match_id: str, filters: Filters, format: Literal["csv", "json"] = "csv") -> Response:
    match = db.get(conn, "matches", match_id)
    text = exchange.export_events(conn, match_id, format, {k: v for k, v in filters.items() if v is not False})
    name = f"eventos-{slug(match['title']) or 'partido'}{'-' + match['date'] if match['date'] else ''}.{format}"
    return Response(text.encode("utf-8"), media_type="text/csv; charset=utf-8" if format == "csv" else "application/json",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}", "Cache-Control": "no-store"})
