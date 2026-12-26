"""Informes con versiones, objetivos entre partidos y patrones de rival."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from .. import db
from ..errors import AppError
from ..media import exports
from ..reports import patterns, versions
from .deps import Cfg, Conn, Read

router = APIRouter(tags=["informes"])


# ── Informes ─────────────────────────────────────────────────────────────────────────────────


class NewReport(BaseModel):
    project_id: str
    kind: Literal["individual", "team", "rival"]
    match_ids: list[str]
    player_id: str | None = None
    team_id: str | None = None
    title: str | None = None


class ReportPatch(BaseModel):
    title: str | None = None
    edits: dict[str, Any] | None = None


@router.get("/reports")
def list_reports(conn: Read, project_id: str, match_id: str | None = None, player_id: str | None = None, kind: str | None = None) -> list[dict]:
    db.get(conn, "projects", project_id)
    return versions.listing(conn, project_id, match_id=match_id, player_id=player_id, kind=kind)


@router.post("/reports", status_code=201)
def create_report(conn: Conn, body: NewReport) -> dict:
    return versions.create(conn, body.project_id, body.kind, body.match_ids, player_id=body.player_id, team_id=body.team_id, title=body.title)


@router.get("/reports/{report_id}")
def get_report(conn: Read, report_id: str) -> dict:
    return versions.view(conn, db.get(conn, "reports", report_id))


@router.patch("/reports/{report_id}")
def update_report(conn: Conn, report_id: str, body: ReportPatch) -> dict:
    return versions.patch(conn, report_id, title=body.title, edits=body.edits)


@router.delete("/reports/{report_id}", status_code=204)
def delete_report(conn: Conn, report_id: str) -> Response:
    """Borra esta versión. Las demás de la serie y los archivos ya exportados se quedan."""
    db.get(conn, "reports", report_id)
    db.delete(conn, "reports", report_id)
    return Response(status_code=204)


@router.post("/reports/{report_id}/recalculate")
def recalculate_report(conn: Conn, report_id: str) -> dict:
    return versions.recalculate(conn, report_id)


@router.post("/reports/{report_id}/export")
def export_report(conn: Conn, settings: Cfg, request: Request, report_id: str) -> dict:
    row = versions.export(conn, settings, report_id, base_url=str(request.base_url))
    return exports.views(conn, [row])[0]


# ── Objetivos ────────────────────────────────────────────────────────────────────────────────


class ObjectivePatch(BaseModel):
    title: str | None = None
    description: str | None = None
    status: Literal["open", "improving", "achieved", "dropped"] | None = None
    origin_match_id: str | None = None
    review_match_id: str | None = None
    clip_ids: list[str] | None = None
    review_notes: str | None = None


class NewObjective(ObjectivePatch):
    player_id: str
    title: str


@router.get("/objectives")
def list_objectives(conn: Read, player_id: str | None = None, project_id: str | None = None) -> list[dict]:
    if not player_id and not project_id:
        raise AppError("falta_filtro", "Indica de qué jugador o de qué proyecto quieres los objetivos.")
    return db.rows(conn, "SELECT * FROM objectives WHERE (:player IS NULL OR player_id=:player) AND (:project IS NULL OR project_id=:project) ORDER BY created_at DESC, id",
                   {"player": player_id, "project": project_id})


@router.post("/objectives", status_code=201)
def create_objective(conn: Conn, body: NewObjective) -> dict:
    player = db.get(conn, "players", body.player_id)
    values = _objective(conn, player["project_id"], body.model_dump(exclude_unset=True, exclude={"player_id"}))
    return db.insert(conn, "objectives", {"project_id": player["project_id"], "player_id": player["id"], **values})


@router.patch("/objectives/{objective_id}")
def update_objective(conn: Conn, objective_id: str, body: ObjectivePatch) -> dict:
    row = db.get(conn, "objectives", objective_id)
    return db.update(conn, "objectives", objective_id, _objective(conn, row["project_id"], body.model_dump(exclude_unset=True)))


@router.delete("/objectives/{objective_id}", status_code=204)
def delete_objective(conn: Conn, objective_id: str) -> Response:
    db.get(conn, "objectives", objective_id)
    db.delete(conn, "objectives", objective_id)
    return Response(status_code=204)


def _objective(conn: Conn, project_id: str, data: dict[str, Any]) -> dict[str, Any]:
    data = _filled(data, optional=("origin_match_id", "review_match_id"))
    _check_title(data, "El objetivo necesita un título.")
    for key in ("origin_match_id", "review_match_id"):
        if data.get(key) and db.get(conn, "matches", data[key])["project_id"] != project_id:
            raise AppError("partido_de_otro_proyecto", "Ese partido es de otro proyecto.")
    if "clip_ids" in data:
        data["clip_ids"] = patterns.check_clips(conn, project_id, data["clip_ids"])
    return data


# ── Patrones de rival ────────────────────────────────────────────────────────────────────────


class PatternPatch(BaseModel):
    """La frecuencia y los minutos observados se calculan: si llegan, se ignoran."""

    title: str | None = None
    phase: str | None = None
    description: str | None = None
    tag: str | None = None
    clip_ids: list[str] | None = None
    counter_clip_ids: list[str] | None = None


class NewPattern(PatternPatch):
    title: str


@router.get("/teams/{team_id}/patterns")
def list_patterns(conn: Read, team_id: str) -> list[dict]:
    return patterns.views(conn, team_id)


@router.post("/teams/{team_id}/patterns", status_code=201)
def create_pattern(conn: Conn, team_id: str, body: NewPattern) -> dict:
    team = db.get(conn, "teams", team_id)
    values = _pattern(conn, team["project_id"], body.model_dump(exclude_unset=True))
    return patterns.views(conn, team_id, [db.insert(conn, "rival_patterns", {"project_id": team["project_id"], "team_id": team_id, **values})])[0]


@router.patch("/patterns/{pattern_id}")
def update_pattern(conn: Conn, pattern_id: str, body: PatternPatch) -> dict:
    row = db.get(conn, "rival_patterns", pattern_id)
    row = db.update(conn, "rival_patterns", pattern_id, _pattern(conn, row["project_id"], body.model_dump(exclude_unset=True)))
    return patterns.views(conn, row["team_id"], [row])[0]


@router.delete("/patterns/{pattern_id}", status_code=204)
def delete_pattern(conn: Conn, pattern_id: str) -> Response:
    db.get(conn, "rival_patterns", pattern_id)
    db.delete(conn, "rival_patterns", pattern_id)
    return Response(status_code=204)


def _pattern(conn: Conn, project_id: str, data: dict[str, Any]) -> dict[str, Any]:
    data = _filled(data, optional=("phase", "tag"))
    _check_title(data, "El patrón necesita un título.")
    if "phase" in data:
        data["phase"] = patterns.check_phase(data["phase"])
    if "tag" in data:
        data["tag"] = (data["tag"] or "").strip() or None
    for key in ("clip_ids", "counter_clip_ids"):
        if key in data:
            data[key] = patterns.check_clips(conn, project_id, data[key])
    return data


def _filled(data: dict[str, Any], optional: tuple[str, ...]) -> dict[str, Any]:
    """Quita los null de los campos que siempre tienen valor: en ellos, null significa «sin cambios»."""
    return {k: v for k, v in data.items() if v is not None or k in optional}


def _check_title(data: dict[str, Any], message: str) -> None:
    if "title" in data:
        data["title"] = data["title"].strip()
        if not data["title"]:
            raise AppError("titulo_vacio", message)
