"""Calendario de competición: fuentes, importación, búsqueda y vínculos con equipos y partidos."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from ..domain import catalog, catalog_files, catalog_import, matches
from ..errors import PROGRAM, AppError
from .deps import Conn, Read

router = APIRouter(tags=["calendario"])
Day = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")]
SAMPLES = PROGRAM / "docs" / "ejemplos"
FILES = {"csv": "calendario-sintetico.csv", "json": "calendario-sintetico.json", "blank": "calendario-para-rellenar.csv"}


class Strict(BaseModel):
    """Un dato o un filtro que no se conoce falla: ignorarlo daría una lista que parece filtrada y no lo está."""

    model_config = ConfigDict(extra="forbid")


# ── Fuentes e importación ────────────────────────────────────────────────────────────────────


class Defaults(Strict):
    """`CatalogDefaults`: lo que el archivo no dice."""

    provider: str | None = None
    provider_name: str | None = None
    season: str | None = None
    branch: str | None = None
    discipline: str | None = None
    competition: str | None = None
    competition_kind: str | None = None
    category: str | None = None
    division: str | None = None
    group: str | None = None
    version: str | None = None
    consulted_at: str | None = None
    reference_url: str | None = None
    permission_note: str | None = None


class File(Strict):
    filename: str
    content: str
    defaults: Defaults = Defaults()

    def args(self) -> tuple[str, str, dict[str, Any]]:
        return self.filename, self.content, self.defaults.model_dump(exclude_none=True)


class Import(File):
    skip_invalid: bool = False


@router.get("/catalog/sources")
def list_sources(conn: Read) -> list[dict]:
    return catalog.sources(conn)


@router.post("/catalog/sources/{source_id}/refresh")
def refresh_source(conn: Conn, source_id: str) -> dict:
    return catalog_import.refresh(conn, source_id)


@router.delete("/catalog/sources/{source_id}", status_code=204)
def delete_source(conn: Conn, source_id: str, force: bool = False) -> None:
    catalog.delete_source(conn, source_id, force)


@router.post("/catalog/preview")
def preview(conn: Read, body: File) -> dict:
    return catalog_import.preview(conn, *body.args())


@router.post("/catalog/import")
def import_catalog(conn: Conn, body: Import) -> dict:
    return catalog_import.run(conn, *body.args(), skip_invalid=body.skip_invalid)


def _sample(which: str) -> tuple[str, str]:
    path = SAMPLES / FILES[which]
    try:
        return path.name, path.read_bytes().decode("utf-8")  # tal cual: el CSV lleva BOM y CRLF
    except FileNotFoundError:
        raise AppError("sin_ejemplo", "Falta el calendario de ejemplo en la carpeta del programa. Vuelve a descargarlo del repositorio.", status=404) from None


@router.get("/catalog/sample")
def sample(format: Literal["csv", "json", "blank"] = "csv") -> Response:
    """`blank` es la plantilla para rellenar. Los otros dos son el calendario inventado, marcado como sintético: rellenarlos daría datos de prueba."""
    name, content = _sample(format)
    return Response(
        content,
        media_type="application/json" if format == "json" else "text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get("/catalog/sample/content")
def sample_content() -> dict:
    """El de JSON, que además trae clasificación y otros nombres de los clubes."""
    name, content = _sample("json")
    return {"filename": name, "content": content}


# ── Consultas ────────────────────────────────────────────────────────────────────────────────


class Levels(Strict):
    """`CatalogFilterQuery`."""

    season: str | None = None
    branch: str | None = None
    discipline: str | None = None
    competition: str | None = None
    category: str | None = None
    division: str | None = None
    group_id: str | None = None


class EntryQuery(Levels):
    project_id: str
    q: str | None = None
    team_id: str | None = None
    limit: int = Field(100, ge=1, le=1000)


class FixtureQuery(Strict):
    project_id: str
    group_id: str | None = None
    entry_id: str | None = None
    team_id: str | None = None
    season: str | None = None
    matchday: int | None = None
    date_from: Day | None = Field(None, alias="from")
    date_to: Day | None = Field(None, alias="to")
    q: str | None = None
    unlinked: bool = False
    limit: int = Field(500, ge=1, le=5000)


@router.get("/catalog/filters")
def filters(conn: Read, query: Annotated[Levels, Query()]) -> dict:
    return catalog.filters(conn, query.model_dump())


@router.get("/catalog/groups/{group_id}")
def group(conn: Read, group_id: str, project_id: str) -> dict:
    return catalog.group(conn, group_id, project_id)


@router.get("/catalog/entries")
def entries(conn: Read, query: Annotated[EntryQuery, Query()]) -> dict:
    given = query.model_dump()
    return catalog.entries(conn, given["project_id"], {k: given[k] for k in Levels.model_fields}, q=query.q, team_id=query.team_id, limit=query.limit)


@router.get("/catalog/fixtures")
def fixtures(conn: Read, query: Annotated[FixtureQuery, Query()]) -> dict:
    return catalog.fixtures(conn, **query.model_dump())


@router.get("/catalog/suggest")
def suggest(conn: Read, project_id: str, filename: str) -> list[dict]:
    return catalog.suggest(conn, project_id, filename)


# ── Vínculos ─────────────────────────────────────────────────────────────────────────────────


class TeamLink(Strict):
    project_id: str
    team_id: str | None = None
    is_own: bool | None = None


class MatchLink(Strict):
    project_id: str
    match_id: str | None = None
    own_side: Literal["home", "away"] | None = None
    reference_url: str = ""


class Fields(Strict):
    fields: list[str]


@router.post("/catalog/entries/{entry_id}/team")
def link_entry(conn: Conn, entry_id: str, body: TeamLink) -> dict:
    return catalog.link_entry(conn, entry_id, body.project_id, body.team_id, body.is_own)


@router.delete("/catalog/entries/{entry_id}/team", status_code=204)
def unlink_entry(conn: Conn, entry_id: str, project_id: str) -> None:
    catalog.unlink_entry(conn, entry_id, project_id)


@router.post("/catalog/fixtures/{fixture_id}/match")
def match_from_fixture(conn: Conn, fixture_id: str, body: MatchLink) -> dict:
    try:
        link = catalog_files.link_of(body.reference_url)
    except catalog_files.Bad as exc:
        raise AppError("enlace_no_valido", exc.message, status=422) from exc
    match_id = catalog.match_from_fixture(conn, fixture_id, body.project_id, match_id=body.match_id, own_side=body.own_side, reference_url=link)
    return matches.detail(conn, match_id)


@router.delete("/matches/{match_id}/fixture")
def unlink_fixture(conn: Conn, match_id: str) -> dict:
    catalog.unlink_match(conn, match_id)
    return matches.detail(conn, match_id)


@router.post("/matches/{match_id}/fixture/apply")
def apply_fixture(conn: Conn, match_id: str, body: Fields) -> dict:
    catalog.apply(conn, match_id, body.fields)
    return matches.detail(conn, match_id)
