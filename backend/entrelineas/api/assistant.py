"""Asistente por reglas. No llama a ningún servicio: responde con los datos de esta máquina."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from .. import db
from ..reports import assistant
from .deps import Conn

router = APIRouter(tags=["asistente"])


class Question(BaseModel):
    question: str = Field(max_length=500)
    match_ids: list[str]
    player_id: str | None = None
    team_id: str | None = None      # sin jugador, «nosotros» es este equipo
    create_collection: bool = False


@router.post("/assistant/ask")
def ask(conn: Conn, body: Question) -> dict:
    with db.tx(conn) if body.create_collection else db.snapshot(conn):
        return assistant.answer(conn, body.question, body.match_ids, body.player_id, body.create_collection, team_id=body.team_id)
