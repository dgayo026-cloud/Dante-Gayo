"""Partes, tramos, cobertura revisada, historial, control del balón, secuencias y anotaciones."""

from __future__ import annotations

import math
import sqlite3
from collections.abc import Callable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel

from .. import db, journal
from ..clocks import Timeline
from ..domain import events, segments
from ..errors import AppError
from .deps import Conn, Read
from .library import Patch

router = APIRouter(tags=["relojes y tramos"])
Review = Literal["proposed", "confirmed", "corrected", "rejected", "deferred"]


# ── Partes ───────────────────────────────────────────────────────────────────────────────────


class PeriodPatch(Patch):
    kind: Literal["H1", "H2", "ET1", "ET2", "PENS", "Q", "BLOCK"] | None = None
    name: str | None = None
    ord: int | None = None
    nominal_s: float | None = None
    clock_start_s: float | None = None
    duration_s: float | None = None
    home_attacks: Literal["right", "left"] | None = None
    notes: str | None = None


class NewPeriod(PeriodPatch):
    kind: Literal["H1", "H2", "ET1", "ET2", "PENS", "Q", "BLOCK"]
    name: str


PERIOD_NULLABLE = ("nominal_s", "duration_s", "home_attacks")


def _check_period(row: dict) -> dict:
    if "name" in row and not row["name"].strip():
        raise AppError("parte_no_valida", "La parte necesita un nombre.", status=422)
    if any((row.get(k) or 0) < 0 for k in ("nominal_s", "clock_start_s", "duration_s")):
        raise AppError("parte_no_valida", "Las duraciones no pueden ser negativas.", status=422)
    return row


@router.post("/matches/{match_id}/periods", status_code=201)
def create_period(conn: Conn, match_id: str, body: NewPeriod) -> dict:
    data = _check_period(body.given(*PERIOD_NULLABLE))
    last = db.one(conn, "SELECT * FROM periods WHERE match_id=? ORDER BY ord DESC LIMIT 1", (match_id,))
    # Sin indicarlo, va detrás de la última y su reloj sigue donde acaba el tiempo reglamentario de aquella.
    defaults = {"ord": last["ord"] + 1, "clock_start_s": last["clock_start_s"] + (last["nominal_s"] or 0)} if last else {"ord": 1}
    with journal.change(conn, match_id, f"Añadir {data['name']}") as ch:
        return ch.insert("periods", {**defaults, **data})


@router.patch("/periods/{period_id}")
def update_period(conn: Conn, period_id: str, body: PeriodPatch) -> dict:
    row = db.get(conn, "periods", period_id)
    with journal.change(conn, row["match_id"], f"Editar {row['name']}") as ch:
        return ch.update("periods", period_id, _check_period(body.given(*PERIOD_NULLABLE)))


@router.delete("/periods/{period_id}", status_code=204)
def delete_period(conn: Conn, period_id: str) -> None:
    row = db.get(conn, "periods", period_id)
    with journal.change(conn, row["match_id"], f"Borrar {row['name']}") as ch:
        for p in db.rows(conn, "SELECT id, stints FROM participations WHERE match_id=?", (row["match_id"],)):
            ch.update("participations", p["id"], {"stints": [s for s in p["stints"] if s["period_id"] != period_id]})
        ch.delete("periods", period_id)


# ── Tramos ───────────────────────────────────────────────────────────────────────────────────


class SegmentPatch(Patch):
    asset_id: str | None = None
    kind: str | None = None
    period_id: str | None = None
    t_start: float | None = None
    t_end: float | None = None
    period_start_s: float | None = None
    label: str | None = None
    review_status: Review | None = None


class NewSegment(SegmentPatch):
    asset_id: str
    kind: str
    t_start: float
    t_end: float


class SegmentEdit(SegmentPatch):
    id: str


class SegmentEdits(BaseModel):
    items: list[SegmentEdit]


SEGMENT_NULLABLE = ("period_id", "period_start_s")


@router.post("/matches/{match_id}/segments", status_code=201)
def create_segment(conn: Conn, match_id: str, body: NewSegment) -> dict:
    with journal.change(conn, match_id, "Marcar tramo") as ch:
        blank = {"period_id": None, "period_start_s": None, "review_status": "confirmed"}
        return ch.insert("segments", segments.check_segment(conn, match_id, {**blank, **body.given()}))


@router.patch("/segments/{segment_id}")
def update_segment(conn: Conn, segment_id: str, body: SegmentPatch) -> dict:
    match_id = db.get(conn, "segments", segment_id)["match_id"]
    return segments.edit_segments(conn, match_id, [{"id": segment_id, **body.given(*SEGMENT_NULLABLE)}])[0]


@router.patch("/matches/{match_id}/segments")
def update_segments(conn: Conn, match_id: str, body: SegmentEdits) -> list[dict]:
    db.get(conn, "matches", match_id)
    return segments.edit_segments(conn, match_id, [i.given(*SEGMENT_NULLABLE) for i in body.items])


@router.delete("/segments/{segment_id}", status_code=204)
def delete_segment(conn: Conn, segment_id: str) -> None:
    _delete(conn, "segments", segment_id, "Borrar tramo")


def _current(conn: sqlite3.Connection, table: str, id_: str) -> dict:
    """Fila de partida de una edición, sin la fecha de modificación para que se ponga la nueva."""
    return {k: v for k, v in db.get(conn, table, id_).items() if k != "updated_at"}


def _delete(conn: sqlite3.Connection, table: str, id_: str, label: str) -> None:
    row = db.get(conn, table, id_)
    with journal.change(conn, row["match_id"], label) as ch:
        ch.delete(table, id_)


# ── Cobertura revisada y reloj ───────────────────────────────────────────────────────────────


class NewCoverage(Patch):
    asset_id: str
    scope: Literal["player", "team", "all"]
    player_id: str | None = None
    team_id: str | None = None
    families: list[str] = ["*"]
    t_start: float
    t_end: float


@router.post("/matches/{match_id}/coverage", status_code=201)
def add_coverage(conn: Conn, match_id: str, body: NewCoverage) -> dict:
    return segments.add_coverage(conn, match_id, body.model_dump())


@router.delete("/coverage/{coverage_id}", status_code=204)
def delete_coverage(conn: Conn, coverage_id: str) -> None:
    _delete(conn, "review_coverage", coverage_id, "Quitar rango revisado")


@router.get("/matches/{match_id}/locate")
def locate(conn: Read, match_id: str, asset_id: str, t: float) -> dict:
    timeline = Timeline.load(conn, match_id)
    if asset_id not in timeline.assets:
        raise AppError("video_no_valido", "Ese vídeo no es de este partido.", status=422)
    return timeline.locate(asset_id, t).as_dict()


# ── Deshacer ─────────────────────────────────────────────────────────────────────────────────


def _group(conn: sqlite3.Connection, group: db.Row | None) -> dict[str, Any]:
    if group is None:
        return {"group": None}
    changes = db.rows(conn, "SELECT entity, entity_id, before, after FROM changes WHERE group_id=? ORDER BY id", (group["id"],))
    return {"group": {**db.get(conn, "change_groups", group["id"]), "changes": changes}}


def _step(conn: sqlite3.Connection, match_id: str, expected: str | None, move: Callable[..., db.Row | None]) -> dict[str, Any]:
    """Un paso del diario y lo que se deduce de él: posiciones calculadas y asuntos que vuelven a la bandeja."""
    from ..domain import locations
    from ..vision import review

    db.get(conn, "matches", match_id)
    group = move(conn, match_id, expected)
    if group:
        for asset in db.rows(conn, "SELECT * FROM video_assets WHERE match_id=?", (match_id,)):
            segments.settle_clocks(conn, asset)      # el vídeo pudo pasar a ser un montaje después de ese paso, o dejar de serlo
        if any("kits" in c["after"] for c in db.rows(conn, "SELECT after FROM changes WHERE group_id=? AND entity='matches'", (group["id"],))):
            from ..vision import shirts

            shirts.resettle(conn, match_id)
        locations.refresh(conn, match_id)
        review.sync(conn, match_id)
    return _group(conn, group)


@router.post("/matches/{match_id}/undo")
def undo(conn: Conn, match_id: str, expected_group_id: str | None = None) -> dict:
    return _step(conn, match_id, expected_group_id, journal.undo)


@router.post("/matches/{match_id}/redo")
def redo(conn: Conn, match_id: str, expected_group_id: str | None = None) -> dict:
    return _step(conn, match_id, expected_group_id, journal.redo)


@router.get("/matches/{match_id}/history")
def history(conn: Read, match_id: str, limit: Annotated[int, Query(ge=1, le=1000)] = 100) -> list[dict]:
    db.get(conn, "matches", match_id)
    return journal.history(conn, match_id, limit)


# ── Control del balón ────────────────────────────────────────────────────────────────────────


class ControlPatch(Patch):
    asset_id: str | None = None
    t_start: float | None = None
    t_end: float | None = None
    state: str | None = None
    team_id: str | None = None
    player_id: str | None = None
    review_status: Review | None = None


class NewControl(ControlPatch):
    asset_id: str
    t_start: float
    t_end: float
    state: str


class ControlReview(BaseModel):
    ids: list[str]
    review_status: Literal["confirmed", "rejected"]


@router.get("/matches/{match_id}/control")
def list_control(conn: Read, match_id: str) -> list[dict]:
    db.get(conn, "matches", match_id)
    return db.rows(conn, "SELECT * FROM control_intervals WHERE match_id=? AND review_status<>'rejected' ORDER BY asset_id, t_start", (match_id,))


@router.post("/matches/{match_id}/control", status_code=201)
def add_control(conn: Conn, match_id: str, body: NewControl) -> dict:
    return segments.set_control(conn, match_id, {"review_status": "confirmed", **body.given()})


@router.patch("/matches/{match_id}/control")
def review_control(conn: Conn, match_id: str, body: ControlReview) -> list[dict]:
    db.get(conn, "matches", match_id)
    return segments.review_control(conn, match_id, body.ids, body.review_status)


@router.patch("/control/{control_id}")
def update_control(conn: Conn, control_id: str, body: ControlPatch) -> dict:
    old = _current(conn, "control_intervals", control_id)
    patch = body.given("team_id", "player_id")
    if old["source"] == "auto" and "review_status" not in patch:
        patch["review_status"] = "corrected"
    return segments.set_control(conn, old["match_id"], {**old, **patch}, control_id=control_id)


@router.delete("/control/{control_id}", status_code=204)
def delete_control(conn: Conn, control_id: str) -> None:
    _delete(conn, "control_intervals", control_id, "Borrar control del balón")


# ── Secuencias ───────────────────────────────────────────────────────────────────────────────


class SequencePatch(Patch):
    asset_id: str | None = None
    phase: Literal["build_up", "attack", "defence", "transition_off", "transition_def", "set_piece", "other"] | None = None
    team_id: str | None = None
    t_start: float | None = None
    t_end: float | None = None
    title: str | None = None
    event_ids: list[str] | None = None
    tags: list[str] | None = None
    outcome: str | None = None
    notes: str | None = None
    review_status: Review | None = None


class NewSequence(SequencePatch):
    asset_id: str
    phase: Literal["build_up", "attack", "defence", "transition_off", "transition_def", "set_piece", "other"]
    t_start: float
    t_end: float


def _check_sequence(conn: sqlite3.Connection, match_id: str, row: dict) -> dict:
    row = segments.check_range(conn, match_id, row)
    if row.get("team_id"):
        db.get(conn, "teams", row["team_id"])
    events.of_match(conn, match_id, row.get("event_ids") or [])
    return row


def _with_clock(timeline: Timeline, row: dict) -> dict:
    return {**row, "clock": timeline.locate(row["asset_id"], row["t_start"]).as_dict()}


@router.get("/matches/{match_id}/sequences")
def list_sequences(conn: Read, match_id: str) -> list[dict]:
    timeline = Timeline.load(conn, match_id)
    return [_with_clock(timeline, s) for s in db.rows(conn, "SELECT * FROM sequences WHERE match_id=? ORDER BY asset_id, t_start", (match_id,))]


@router.post("/matches/{match_id}/sequences", status_code=201)
def create_sequence(conn: Conn, match_id: str, body: NewSequence) -> dict:
    with journal.change(conn, match_id, "Añadir secuencia") as ch:
        row = ch.insert("sequences", _check_sequence(conn, match_id, body.given()))
    return _with_clock(Timeline.load(conn, match_id), row)


@router.patch("/sequences/{sequence_id}")
def update_sequence(conn: Conn, sequence_id: str, body: SequencePatch) -> dict:
    old = _current(conn, "sequences", sequence_id)
    with journal.change(conn, old["match_id"], "Editar secuencia") as ch:
        row = ch.update("sequences", sequence_id, _check_sequence(conn, old["match_id"], {**old, **body.given("team_id", "outcome")}))
    return _with_clock(Timeline.load(conn, old["match_id"]), row)


@router.delete("/sequences/{sequence_id}", status_code=204)
def delete_sequence(conn: Conn, sequence_id: str) -> None:
    _delete(conn, "sequences", sequence_id, "Borrar secuencia")


# ── Anotaciones ──────────────────────────────────────────────────────────────────────────────

Drawing = Literal["arrow", "line", "circle", "spot", "cone", "text", "pause"]
GEOMETRY = {"arrow": ("x1", "y1", "x2", "y2"), "line": ("x1", "y1", "x2", "y2"), "circle": ("x", "y", "rx", "ry"), "spot": ("x", "y", "r"),
            "cone": ("x", "y", "angle", "spread", "length"), "text": ("x", "y"), "pause": ("hold_s",)}
POINTS = ("x", "y", "x1", "y1", "x2", "y2")


class AnnotationPatch(Patch):
    asset_id: str | None = None
    event_id: str | None = None
    kind: Drawing | None = None
    t_start: float | None = None
    t_end: float | None = None
    geometry: dict[str, float] | None = None
    style: dict[str, Any] | None = None
    text: str | None = None


class NewAnnotation(AnnotationPatch):
    asset_id: str
    kind: Drawing
    t_start: float
    t_end: float
    geometry: dict[str, float]


def _check_annotation(conn: sqlite3.Connection, match_id: str, row: dict) -> dict:
    row = segments.check_range(conn, match_id, row)
    if row.get("event_id"):
        events.of_match(conn, match_id, [row["event_id"]])
    missing = [k for k in GEOMETRY[row["kind"]] if not math.isfinite(row["geometry"].get(k, math.nan))]
    if missing:
        raise AppError("dibujo_no_valido", f"Al dibujo le faltan datos: {', '.join(missing)}.", status=422)
    # Una flecha puede acabar algo fuera de la imagen; muy lejos es un error de unidades.
    if any(not -1 <= row["geometry"][k] <= 2 for k in POINTS if k in row["geometry"]):
        raise AppError("dibujo_no_valido", "Las coordenadas del dibujo van de 0 a 1 sobre la imagen.", status=422)
    return row


@router.get("/matches/{match_id}/annotations")
def list_annotations(conn: Read, match_id: str, asset_id: str | None = None) -> list[dict]:
    db.get(conn, "matches", match_id)
    return db.rows(conn, "SELECT * FROM annotations WHERE match_id=:m AND (:a IS NULL OR asset_id=:a) ORDER BY asset_id, t_start", {"m": match_id, "a": asset_id})


@router.post("/matches/{match_id}/annotations", status_code=201)
def create_annotation(conn: Conn, match_id: str, body: NewAnnotation) -> dict:
    with journal.change(conn, match_id, "Dibujar anotación") as ch:
        return ch.insert("annotations", _check_annotation(conn, match_id, body.given()))


@router.patch("/annotations/{annotation_id}")
def update_annotation(conn: Conn, annotation_id: str, body: AnnotationPatch) -> dict:
    old = _current(conn, "annotations", annotation_id)
    with journal.change(conn, old["match_id"], "Editar anotación") as ch:
        return ch.update("annotations", annotation_id, _check_annotation(conn, old["match_id"], {**old, **body.given("event_id")}))


@router.delete("/annotations/{annotation_id}", status_code=204)
def delete_annotation(conn: Conn, annotation_id: str) -> None:
    _delete(conn, "annotations", annotation_id, "Borrar anotación")
