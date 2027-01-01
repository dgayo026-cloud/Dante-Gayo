"""Alineación de un partido y cambios (`domain/lineup.py`)."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field, FiniteFloat

from ..domain import lineup, matches
from .deps import Conn, Read
from .library import Role

router = APIRouter(tags=["alineación"])


class LineupEntry(BaseModel):
    player_id: str | None = None
    player_name: str | None = Field(None, max_length=200)
    number: int | None = Field(None, ge=0, le=999)
    role: Role | None = None
    position_label: str = ""
    starter: bool | None = None
    played: bool | None = None


class Lineup(BaseModel):
    team_id: str
    entries: list[LineupEntry] = Field(max_length=60)


class Substitution(BaseModel):
    period_id: str
    at_s: FiniteFloat
    out_player_id: str | None = None
    in_player_id: str | None = None
    number: int | None = Field(None, ge=0, le=999)


@router.put("/matches/{match_id}/lineup")
def set_lineup(conn: Conn, match_id: str, body: Lineup) -> dict:
    lineup.replace(conn, match_id, body.team_id, [e.model_dump(exclude_unset=True) for e in body.entries])
    return matches.detail(conn, match_id)


@router.get("/matches/{match_id}/lineup/suggestion")
def suggest_lineup(conn: Read, match_id: str, team_id: str) -> dict:
    return lineup.suggestion(conn, match_id, team_id)


@router.post("/matches/{match_id}/substitutions")
def substitute(conn: Conn, match_id: str, body: Substitution) -> dict:
    lineup.substitute(conn, match_id, body.period_id, body.at_s, body.out_player_id, body.in_player_id, body.number)
    return matches.detail(conn, match_id)
