"""Métricas: fichas, consultas, mapas, comparaciones, ficha de jugador y CSV."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from .. import db
from ..domain import matches
from ..metrics import engine, registry
from .deps import Read

router = APIRouter(tags=["métricas"])


class MetricQuery(BaseModel):
    # Un filtro mal escrito tiene que fallar: ignorarlo daría una cifra sin filtrar con aspecto de filtrada.
    model_config = ConfigDict(extra="forbid")

    match_ids: list[str]
    player_id: str | None = None
    team_id: str | None = None
    period_ids: list[str] | None = None
    metric_ids: list[str] | None = None
    areas: list[str] | None = None
    zone: str | None = None
    phase: str | None = None
    score_state: Literal["winning", "drawing", "losing"] | None = None
    pressure: str | None = None
    venue: Literal["home", "away"] | None = None
    rival_id: str | None = None
    role: str | None = None
    include_proposed: bool = False

    def as_query(self) -> dict:
        """Solo lo que se pidió, para devolver la consulta tal como llegó."""
        return self.model_dump(exclude_unset=True)


class PitchQuery(MetricQuery):
    event_types: list[str] | None = None


class HeatmapQuery(PitchQuery):
    basis: Literal["positions", "events"] = "positions"


class CompareColumn(BaseModel):
    label: str
    query: MetricQuery


class CompareBody(BaseModel):
    columns: list[CompareColumn] = Field(max_length=8)
    metric_ids: list[str] | None = None


@router.get("/meta/metrics")
def metric_cards() -> dict:
    return registry.cards()


@router.post("/metrics/query")
def query_metrics(conn: Read, body: MetricQuery) -> dict:
    query = body.as_query()
    return engine.remembered(conn, "query", query, lambda: engine.compute(conn, query))


@router.post("/metrics/heatmap")
def heatmap(conn: Read, body: HeatmapQuery) -> dict:
    return engine.heatmap(conn, body.as_query())


@router.post("/metrics/pitch")
def pitch(conn: Read, body: PitchQuery) -> dict:
    return engine.pitch(conn, body.as_query())


@router.post("/metrics/compare")
def compare(conn: Read, body: CompareBody) -> dict:
    asked = {"columns": [{"label": c.label, "query": c.query.as_query()} for c in body.columns], "metric_ids": body.metric_ids,
             "match_ids": sorted({m for c in body.columns for m in c.query.match_ids})}
    return engine.remembered(conn, "compare", asked, lambda: engine.compare(conn, asked))


@router.get("/players/{player_id}/profile")
def player_profile(conn: Read, player_id: str, match_id: Annotated[list[str] | None, Query()] = None) -> dict:
    data = engine.profile(conn, player_id, match_id)
    player = db.get(conn, "players", player_id)
    team = db.find(conn, "teams", player["team_id"]) if player["team_id"] else None
    rows = [db.get(conn, "matches", m["match_id"]) for m in data["matches"]]
    cards = {m["id"]: m for m in matches.summaries(conn, rows)}
    return {
        "player": {**player, "team_name": team and team["name"], "n_matches": len(data["matches"])},
        "matches": [{"match": cards[m["match_id"]], **{k: v for k, v in m.items() if k != "match_id"}} for m in data["matches"]],
        "totals": data["totals"],
        "objectives": db.rows(conn, "SELECT * FROM objectives WHERE player_id=? ORDER BY created_at DESC", (player_id,)),
        "evolution_metrics": data["evolution_metrics"],
    }


@router.get("/matches/{match_id}/stats.csv")
def stats_csv(conn: Read, match_id: str, player_id: str | None = None, team_id: str | None = None,
              period_ids: Annotated[list[str] | None, Query()] = None, zone: str | None = None, phase: str | None = None,
              score_state: str | None = None, pressure: str | None = None) -> Response:
    text = engine.stats_csv(conn, match_id, player_id=player_id, team_id=team_id, period_ids=period_ids, zone=zone, phase=phase, score_state=score_state, pressure=pressure)
    # El identificador basta: el nombre del partido o del jugador no viaja en la cabecera.
    return Response(text, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="estadisticas-{match_id}.csv"'})
