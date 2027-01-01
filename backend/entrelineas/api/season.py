"""Temporada: ficha de un jugador y de un equipo, calendario, comparación, archivo y unión de fichas."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from ..domain import people, season
from .deps import Conn, Read
from .library import DAY, Role

router = APIRouter(tags=["temporada"])


class Strict(BaseModel):
    # Un filtro mal escrito tiene que fallar: ignorarlo daría una temporada sin filtrar con aspecto de filtrada.
    model_config = ConfigDict(extra="forbid")


class SeasonFilters(Strict):
    season: str | None = None
    competition: str | None = None
    group: str | None = None
    kind: Literal["league", "cup", "friendly"] | None = None
    venue: Literal["home", "away"] | None = None
    rival_id: str | None = None
    team_id: str | None = None
    date_from: str | None = Field(None, alias="from", pattern=DAY)
    date_to: str | None = Field(None, alias="to", pattern=DAY)
    role: Role | None = None
    part: Literal["H1", "H2", "ET1", "ET2", "PENS", "Q", "BLOCK"] | None = None
    format: Literal["F11", "F7", "sala", "custom"] | None = None
    match_id: list[str] | None = None

    def chosen(self) -> dict[str, Any]:
        """Solo lo elegido, con los nombres de types.ts."""
        return {k: v for k, v in self.model_dump(by_alias=True, include=set(SeasonFilters.model_fields)).items() if v}


class OptionsQuery(Strict):
    project_id: str
    player_id: str | None = None
    team_id: str | None = None
    season: str | None = None
    competition: str | None = None


class ExportQuery(SeasonFilters):
    player_id: list[str] | None = None
    team: str | None = None


class CompareBody(Strict):
    player_ids: list[str] = Field(min_length=2, max_length=8)
    mode: Literal["common", "all"] = "common"
    filters: SeasonFilters = SeasonFilters()
    metric_ids: list[str] | None = None


class MergeBody(Strict):
    other_id: str


@router.get("/season/options")
def options(conn: Read, query: Annotated[OptionsQuery, Query()]) -> dict:
    return season.options(conn, **query.model_dump())


@router.get("/players/{player_id}/season")
def player_season(conn: Read, player_id: str, filters: Annotated[SeasonFilters, Query()]) -> dict:
    return season.of_player(conn, player_id, filters.chosen())


@router.get("/teams/{team_id}/season")
def team_season(conn: Read, team_id: str, filters: Annotated[SeasonFilters, Query()]) -> dict:
    return season.of_team(conn, team_id, filters.chosen())


@router.get("/teams/{team_id}/calendar")
def team_calendar(conn: Read, team_id: str, filters: Annotated[SeasonFilters, Query()]) -> dict:
    return season.calendar(conn, team_id, filters.chosen())


@router.post("/season/compare")
def compare(conn: Read, body: CompareBody) -> dict:
    return season.compare(conn, body.player_ids, body.mode, body.filters.chosen(), body.metric_ids)


@router.get("/season/export.csv")
def export(conn: Read, query: Annotated[ExportQuery, Query()]) -> Response:
    text = season.export(conn, query.chosen(), player_ids=query.player_id, team_id=query.team)
    # Dentro van nombres de personas: el del archivo no los lleva y el navegador no se queda copia.
    return Response(text, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="temporada-{date.today().isoformat()}.csv"', "Cache-Control": "no-store"})


@router.get("/players/{player_id}/merge")
def merge_preview(conn: Read, player_id: str, other_id: str) -> dict:
    return people.preview(conn, player_id, other_id)


@router.post("/players/{player_id}/merge")
def merge(conn: Conn, player_id: str, body: MergeBody) -> dict:
    return people.merge(conn, player_id, body.other_id)


@router.get("/players/{player_id}/merges")
def merges(conn: Read, player_id: str) -> list[dict]:
    return people.merges(conn, player_id)


@router.post("/player-merges/{merge_id}/undo")
def undo_merge(conn: Conn, merge_id: str) -> dict:
    return people.separate(conn, merge_id)
