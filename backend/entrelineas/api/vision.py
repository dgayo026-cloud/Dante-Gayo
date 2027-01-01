"""Análisis, pistas, identidad, calibración, posiciones y bandeja de revisión."""

from __future__ import annotations

import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field, FiniteFloat

from .. import db
from ..domain import locations, matches
from ..errors import AppError
from ..jobs import core
from ..vision import calibration, identity, paths, review, summary
from .deps import Cfg, Conn, Read
from .events import EventPatch

router = APIRouter(tags=["visión"])
PATH_KEYS = ("player_id", "asset_id", "spans", "gaps", "visible_s", "reliable_s", "calibrated_s")
MAX_WINDOW_S = 600.0


def _window(t_from: float, t_to: float) -> None:
    if not 0 < t_to - t_from <= MAX_WINDOW_S:
        raise AppError("rango_no_valido", f"Pide un tramo de entre 0 y {MAX_WINDOW_S / 60:.0f} minutos.", {"t_from": t_from, "t_to": t_to}, status=422)


# ── Análisis ─────────────────────────────────────────────────────────────────────────────────


class Analysis(BaseModel):
    kind: Literal["tracking", "cuts", "proposals"]
    profile: str | None = None
    t_start: FiniteFloat | None = Field(None, ge=0)
    t_end: FiniteFloat | None = Field(None, gt=0)
    config: dict[str, Any] | None = None
    replace_confirmed: bool = False


@router.post("/assets/{asset_id}/analysis", status_code=201)
def start_analysis(conn: Conn, cfg: Cfg, asset_id: str, body: Analysis) -> dict:
    asset = db.get(conn, "video_assets", asset_id)
    if asset["status"] not in ("ready", "partial"):
        raise AppError("video_no_listo", "El vídeo todavía no está preparado. Espera a que termine e inténtalo otra vez.", status=409)
    a, b = body.t_start or 0.0, asset["duration_s"] if body.t_end is None else body.t_end
    if b is not None and b <= a:
        raise AppError("rango_no_valido", "El final del tramo tiene que ir después del principio.", {"t_start": a, "t_end": b}, status=422)
    payload: dict[str, Any] = {"asset_id": asset_id}
    if body.kind != "cuts":        # los cortes se buscan siempre en todo el vídeo
        payload |= {k: v for k, v in (("t_start", body.t_start), ("t_end", body.t_end)) if v is not None}
    if body.kind == "tracking":
        payload |= {"profile": _profile(conn, cfg, body), "config": body.config or {}, "replace_confirmed": body.replace_confirmed}
    # Pedir dos veces lo mismo no lo encola dos veces; pedir otro tramo u otro perfil, sí.
    detail = "" if body.kind == "cuts" else ":" + json.dumps(payload, sort_keys=True)
    return core.enqueue(conn, body.kind, payload, match_id=asset["match_id"], asset_id=asset_id, dedupe_key=f"{body.kind}:{asset_id}{detail}")


def _profile(conn: Conn, cfg: Cfg, body: Analysis) -> str:
    """Comprueba el perfil al pedirlo, no a los diez minutos de cola."""
    from ..vision import profiles
    name = body.profile or profiles.default(cfg)
    profiles.resolve(name, body.config)
    chosen = next(p for p in profiles.available(cfg, conn) if p["id"] == name)
    if not chosen["available"]:
        raise AppError("perfil_no_disponible", f"El perfil «{chosen['label']}» no se puede usar todavía. {chosen['unavailable_reason']}", {"profile": name}, status=409)
    return name


@router.get("/matches/{match_id}/runs")
def list_runs(conn: Read, match_id: str) -> list[dict]:
    db.get(conn, "matches", match_id)
    return db.rows(conn, "SELECT * FROM analysis_runs WHERE match_id=? ORDER BY created_at DESC, id", (match_id,))


# ── Pistas ───────────────────────────────────────────────────────────────────────────────────


@router.get("/assets/{asset_id}/tracks")
def list_tracks(conn: Read, asset_id: str, t_from: float | None = None, t_to: float | None = None, cls: str | None = None) -> list[dict]:
    return identity.list_tracks(conn, asset_id, t_from, t_to, cls)


@router.get("/assets/{asset_id}/track-window")
def track_window(conn: Read, asset_id: str, t_from: float, t_to: float, max_hz: Annotated[float | None, Query(gt=0)] = None) -> dict:
    _window(t_from, t_to)
    return paths.track_window(conn, asset_id, t_from, t_to, max_hz)


@router.get("/assets/{asset_id}/pick")
def pick(conn: Read, asset_id: str, t: float, x: float, y: float) -> dict:
    return identity.pick(conn, asset_id, t, x, y)


@router.get("/matches/{match_id}/players/{player_id}/path")
def player_path(conn: Read, match_id: str, player_id: str, asset_id: str | None = None) -> list[dict]:
    db.get(conn, "players", player_id)
    if asset_id:
        db.get(conn, "video_assets", asset_id)
    return [{k: p[k] for k in PATH_KEYS} for p in paths.player_paths(conn, match_id, player_id, asset_id)]


class TrackPatch(BaseModel):
    cls: str | None = None
    team_id: str | None = None
    excluded: bool | None = None


def _settle(conn: Conn, asset_id: str) -> None:
    """Tras corregir quién es quién: propuestas para el resto del partido y posición de las jugadas afectadas."""
    identity.refresh(conn, asset_id)
    locations.refresh(conn, db.get(conn, "video_assets", asset_id)["match_id"], asset_id)


@router.patch("/tracks/{track_id}")
def update_track(conn: Conn, track_id: str, body: TrackPatch) -> dict:
    given = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k == "team_id"}
    out = identity.update_track(conn, track_id, given)
    if given.get("team_id"):
        # Con un equipo dicho a mano se sabe cuál es cada color: se aplica al resto de pistas del análisis.
        from ..vision import teams
        teams.remap(conn, out["run_id"])
    _settle(conn, out["asset_id"])
    return out


# ── Camisetas ────────────────────────────────────────────────────────────────────────────────


HEX = r"^#[0-9a-fA-F]{6}$"


class ShirtSide(BaseModel):
    """Un null quita el dato; lo que no llega se queda como está."""

    group: str | None = None
    shirt: str | None = Field(None, pattern=HEX)
    keeper: str | None = Field(None, pattern=HEX)


class ShirtExample(BaseModel):
    asset_id: str
    t: FiniteFloat = Field(ge=0)
    x: FiniteFloat = Field(ge=0, le=1)
    y: FiniteFloat = Field(ge=0, le=1)
    side: Literal["home", "away"]


class ShirtsInput(BaseModel):
    home: ShirtSide | None = None
    away: ShirtSide | None = None
    examples: list[ShirtExample] | None = Field(None, max_length=24)


@router.get("/matches/{match_id}/shirts")
def get_shirts(conn: Read, match_id: str) -> dict:
    from ..vision import shirts
    return shirts.view(conn, match_id)


@router.post("/matches/{match_id}/shirts/sample", status_code=201)
def sample_shirts(conn: Conn, match_id: str) -> dict:
    from ..clocks import Timeline
    from ..vision import shirts
    shirts.instants(Timeline.load(conn, match_id))      # si todavía no hay vídeo donde mirar, se dice ya
    return matches.job_view(core.enqueue(conn, "shirts", {"match_id": match_id}, match_id=match_id, dedupe_key=f"shirts:{match_id}"))


@router.put("/matches/{match_id}/shirts")
def confirm_shirts(conn: Conn, cfg: Cfg, match_id: str, body: ShirtsInput) -> dict:
    from ..vision import shirts
    sides = {s: side.model_dump(exclude_unset=True) for s in ("home", "away") if (side := getattr(body, s))}
    return shirts.confirm(conn, cfg, match_id, sides, None if body.examples is None else [e.model_dump() for e in body.examples])


@router.post("/matches/{match_id}/shirts/swap")
def swap_shirts(conn: Conn, match_id: str) -> dict:
    from ..vision import shirts
    return shirts.swap(conn, match_id)


# ── Identidad ────────────────────────────────────────────────────────────────────────────────


class LinkInput(BaseModel):
    track_id: str
    player_id: str
    t: FiniteFloat | None = None
    t_start: FiniteFloat | None = None
    t_end: FiniteFloat | None = None
    status: Literal["confirmed", "rejected"] = "confirmed"


class LinkPatch(BaseModel):
    """`Partial<IdentityLink>`. La pista no se cambia: se asocia la otra."""

    player_id: str | None = None
    t_start: FiniteFloat | None = None
    t_end: FiniteFloat | None = None
    status: Literal["proposed", "confirmed", "rejected", "deferred"] | None = None


class Split(BaseModel):
    t: FiniteFloat
    keep: Literal["before", "after", "both"] = "before"


class ManualTrack(BaseModel):
    class Box(BaseModel):
        t: FiniteFloat
        x: FiniteFloat
        y: FiniteFloat
        w: FiniteFloat
        h: FiniteFloat

    player_id: str
    boxes: list[Box]


@router.post("/assets/{asset_id}/identity/preview")
def preview_link(conn: Conn, asset_id: str, body: LinkInput) -> dict:
    return identity.preview(conn, asset_id, body.model_dump(exclude_unset=True))


@router.post("/assets/{asset_id}/identity", status_code=201)
def link(conn: Conn, asset_id: str, body: LinkInput) -> dict:
    out = identity.link(conn, asset_id, body.model_dump(exclude_none=True))
    _settle(conn, asset_id)
    return out


@router.post("/identity/{link_id}/split")
def split(conn: Conn, link_id: str, body: Split) -> list[dict]:
    asset_id = db.get(conn, "identity_links", link_id)["asset_id"]
    out = identity.split(conn, link_id, body.t, body.keep)
    _settle(conn, asset_id)
    return out


@router.patch("/identity/{link_id}")
def update_link(conn: Conn, link_id: str, body: LinkPatch) -> dict:
    out = identity.update_link(conn, link_id, {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None})
    _settle(conn, out["asset_id"])
    return out


@router.delete("/identity/{link_id}", status_code=204)
def unlink(conn: Conn, link_id: str) -> None:
    asset_id = db.get(conn, "identity_links", link_id)["asset_id"]
    identity.unlink(conn, link_id)
    _settle(conn, asset_id)


@router.post("/assets/{asset_id}/manual-track", status_code=201)
def manual_track(conn: Conn, asset_id: str, body: ManualTrack) -> dict:
    out = identity.manual_track(conn, asset_id, body.player_id, [b.model_dump() for b in body.boxes])
    _settle(conn, asset_id)
    return out


# ── Campo y calibración ──────────────────────────────────────────────────────────────────────


class Point(BaseModel):
    name: str
    img: tuple[FiniteFloat, FiniteFloat]
    field: tuple[FiniteFloat, FiniteFloat]
    use: Literal["fit", "check"] = "fit"


class CalibrationPreview(BaseModel):
    t_ref: FiniteFloat = Field(ge=0)
    points: list[Point]


class NewCalibration(CalibrationPreview):
    t_start: FiniteFloat = Field(ge=0)
    t_end: FiniteFloat
    compensate_motion: bool = False
    notes: str = ""


@router.get("/matches/{match_id}/field-references")
def field_references(conn: Read, match_id: str) -> list[dict]:
    return calibration.match_references(conn, match_id)


@router.get("/assets/{asset_id}/calibrations")
def list_calibrations(conn: Read, asset_id: str) -> list[dict]:
    return calibration.list_views(conn, asset_id)


@router.post("/assets/{asset_id}/calibrations/preview")
def preview_calibration(conn: Conn, asset_id: str, body: CalibrationPreview) -> dict:
    return calibration.preview(conn, asset_id, body.model_dump())


@router.post("/assets/{asset_id}/calibrations", status_code=201)
def create_calibration(conn: Conn, cfg: Cfg, asset_id: str, body: NewCalibration) -> dict:
    return calibration.create(conn, cfg, asset_id, body.model_dump())


@router.delete("/calibrations/{calibration_id}", status_code=204)
def delete_calibration(conn: Conn, calibration_id: str) -> None:
    calibration.delete(conn, calibration_id)


@router.get("/matches/{match_id}/positions")
def positions(conn: Read, match_id: str, asset_id: str, t_from: float, t_to: float, player_id: str | None = None,
              hz: Annotated[float | None, Query(gt=0)] = None) -> list[dict]:
    if db.get(conn, "video_assets", asset_id)["match_id"] != match_id:
        raise AppError("video_de_otro_partido", "Ese vídeo es de otro partido.", {"asset_id": asset_id}, status=422)
    if player_id is None:          # de un solo jugador se puede pedir el partido entero
        _window(t_from, t_to)
    return paths.positions(conn, match_id, asset_id, t_from, t_to, player_id, hz)


# ── Bandeja de revisión ──────────────────────────────────────────────────────────────────────


class Resolution(BaseModel):
    action: Literal["accept", "correct", "merge", "reject", "defer", "reopen"]
    track_id: str | None = None
    player_id: str | None = None
    patch: EventPatch | None = None
    keep_id: str | None = None


@router.get("/matches/{match_id}/review")
def review_items(conn: Conn, match_id: str, status: Literal["open", "resolved", "dismissed", "deferred"] | None = None, kind: str | None = None) -> list[dict]:
    return review.items(conn, match_id, status, kind)


@router.get("/matches/{match_id}/review/summary")
def review_summary(conn: Conn, cfg: Cfg, match_id: str, player_id: str | None = None) -> dict:
    return summary.summary(conn, cfg, match_id, player_id)


@router.post("/review/{item_id}/resolve")
def resolve_review(conn: Conn, item_id: str, body: Resolution) -> dict:
    return review.resolve(conn, item_id, {**body.model_dump(exclude={"patch"}), "patch": body.patch.given() if body.patch else {}})
