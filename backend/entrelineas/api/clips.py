"""Clips, colecciones y exportaciones."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .. import db
from ..errors import AppError
from ..media import clip_store, exports
from .deps import Cfg, Conn, Read

router = APIRouter()

MEDIA_TYPES = {".mp4": "video/mp4", ".html": "text/html; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".json": "application/json"}
Seconds = Annotated[float, Field(allow_inf_nan=False)]
Margin = Annotated[float | None, Field(ge=0, le=600, allow_inf_nan=False)]


class CropKey(BaseModel):
    t: Seconds
    cx: float = Field(ge=0, le=1)


class ClipRender(BaseModel):
    aspect: Literal["source", "9:16", "1:1"] = "source"
    crop: list[CropKey] = Field(default=[], max_length=500)
    follow_player_id: str | None = None
    highlight: Literal["none", "circle", "spot"] = "none"
    annotations: bool = False
    audio: Literal["original", "mute"] = "original"
    title_card: bool = False


def _given(body: BaseModel) -> dict:
    return body.model_dump(exclude_unset=True)


# ── Clips ────────────────────────────────────────────────────────────────────────────────────


class ClipFields(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    comment: str = Field(default="", max_length=5000)
    favorite: bool = False
    tags: list[str] = []
    event_id: str | None = None
    sequence_id: str | None = None
    player_id: str | None = None
    render: ClipRender = ClipRender()


class NewClip(ClipFields):
    match_id: str
    asset_id: str
    t_start: Seconds
    t_end: Seconds


class ClipPatch(ClipFields):
    t_start: Seconds = 0.0
    t_end: Seconds = 0.0


@router.get("/clips")
def list_clips(conn: Read, match_id: str | None = None, project_id: str | None = None, favorite: bool | None = None, player_id: str | None = None,
               event_id: str | None = None, ids: Annotated[list[str] | None, Query()] = None) -> list[dict]:
    return clip_store.views(conn, clip_store.find(conn, ids=ids, match_id=match_id, project_id=project_id, favorite=favorite, player_id=player_id, event_id=event_id))


@router.post("/clips", status_code=201)
def create_clip(body: NewClip, conn: Conn) -> dict:
    return clip_store.views(conn, [clip_store.create(conn, _given(body))])[0]


class FromEvents(BaseModel):
    event_ids: list[str] = Field(min_length=1, max_length=2000)
    before_s: Margin = None
    after_s: Margin = None
    merge_overlaps: bool = False
    collection_id: str | None = None
    collection_name: str | None = Field(default=None, max_length=200)


@router.post("/clips/from-events", status_code=201)
def clips_from_events(body: FromEvents, conn: Conn) -> dict:
    with db.tx(conn):
        clips = clip_store.from_events(conn, list(dict.fromkeys(body.event_ids)), before_s=body.before_s, after_s=body.after_s, merge_overlaps=body.merge_overlaps)
        collection_id = body.collection_id
        if collection_id is None and (name := (body.collection_name or "").strip()):
            project_id = db.get(conn, "matches", clips[0]["match_id"])["project_id"]
            collection_id = db.insert(conn, "collections", {"project_id": project_id, "name": name})["id"]
        if collection_id:
            clip_store.append(conn, collection_id, [c["id"] for c in clips])
    return {"clips": clip_store.views(conn, clips), "collection_id": collection_id}


@router.patch("/clips/{clip_id}")
def update_clip(clip_id: str, body: ClipPatch, conn: Conn) -> dict:
    return clip_store.views(conn, [clip_store.update(conn, clip_id, _given(body))])[0]


@router.delete("/clips/{clip_id}", status_code=204)
def delete_clip(clip_id: str, conn: Conn) -> None:
    """Quita el clip de sus colecciones. Los archivos ya exportados se conservan."""
    db.get(conn, "clips", clip_id)
    db.delete(conn, "clips", clip_id)


class ExportClip(BaseModel):
    render: ClipRender = ClipRender()


@router.post("/clips/{clip_id}/export", status_code=202)
def export_clip(clip_id: str, body: ExportClip, conn: Conn, cfg: Cfg) -> dict:
    clip = db.get(conn, "clips", clip_id)
    row = exports.request(conn, cfg, [clip], title=clip["title"], project_id=db.get(conn, "matches", clip["match_id"])["project_id"], render=_given(body.render))
    return exports.views(conn, [row])[0]


# ── Colecciones ──────────────────────────────────────────────────────────────────────────────


class CollectionPatch(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    kind: str | None = Field(default=None, max_length=40)


class NewCollection(CollectionPatch):
    project_id: str
    name: str = Field(max_length=200)
    clip_ids: list[str] = []


class CollectionItem(BaseModel):
    clip_id: str
    comment: str | None = Field(default=None, max_length=5000)


class CollectionItems(BaseModel):
    items: list[CollectionItem] = Field(max_length=2000)
    expected_updated_at: str | None = None


def _named(body: CollectionPatch) -> dict:
    data = {k: v for k, v in _given(body).items() if v is not None and k in ("name", "description", "kind")}
    if "name" in data and not data["name"].strip():
        raise AppError("falta_nombre", "La colección necesita un nombre.")
    return data


@router.get("/collections")
def list_collections(project_id: str, conn: Read) -> list[dict]:
    db.get(conn, "projects", project_id)
    return clip_store.collections(conn, project_id=project_id)


@router.get("/collections/{collection_id}")
def get_collection(collection_id: str, conn: Read) -> dict:
    return clip_store.collection(conn, collection_id)


@router.post("/collections", status_code=201)
def create_collection(body: NewCollection, conn: Conn) -> dict:
    db.get(conn, "projects", body.project_id)
    with db.tx(conn):
        row = db.insert(conn, "collections", {"project_id": body.project_id, **_named(body)})
        clip_store.append(conn, row["id"], body.clip_ids)
    return clip_store.collection(conn, row["id"])


@router.patch("/collections/{collection_id}")
def update_collection(collection_id: str, body: CollectionPatch, conn: Conn) -> dict:
    db.get(conn, "collections", collection_id)
    db.update(conn, "collections", collection_id, _named(body))
    return clip_store.collection(conn, collection_id)


@router.delete("/collections/{collection_id}", status_code=204)
def delete_collection(collection_id: str, conn: Conn) -> None:
    """Los clips siguen en su partido y los montajes exportados se conservan."""
    db.get(conn, "collections", collection_id)
    db.delete(conn, "collections", collection_id)


@router.put("/collections/{collection_id}/items")
def set_collection_items(collection_id: str, body: CollectionItems, conn: Conn) -> dict:
    clip_store.set_items(conn, collection_id, [(i.clip_id, i.comment) for i in body.items], body.expected_updated_at)
    return clip_store.collection(conn, collection_id)


class ExportCollection(ExportClip):
    titles: bool = False


@router.post("/collections/{collection_id}/export", status_code=202)
def export_collection(collection_id: str, body: ExportCollection, conn: Conn, cfg: Cfg) -> dict:
    row, items = db.get(conn, "collections", collection_id), clip_store.items(conn, collection_id)
    made = exports.request(conn, cfg, clip_store.find(conn, ids=[i["clip_id"] for i in items]), title=row["name"], project_id=row["project_id"], render=_given(body.render),
                           comments={i["clip_id"]: i["comment"] for i in items}, titles=body.titles, collection_id=collection_id)
    return exports.views(conn, [made])[0]


# ── Exportaciones ────────────────────────────────────────────────────────────────────────────


@router.get("/exports")
def list_exports(conn: Read, match_id: str | None = None, project_id: str | None = None) -> list[dict]:
    if not match_id and not project_id:
        raise AppError("falta_filtro", "Indica de qué partido o de qué proyecto quieres las exportaciones.")
    # Un montaje de varios partidos no tiene match_id, pero también es de cada uno de ellos.
    return exports.views(conn, db.rows(conn, """SELECT x.* FROM exports x WHERE (:project IS NULL OR x.project_id=:project)
        AND (:match IS NULL OR x.match_id=:match OR EXISTS (SELECT 1 FROM json_each(x.source_revisions) WHERE key=:match))
        ORDER BY x.created_at DESC, x.id""", {"match": match_id, "project": project_id}))


@router.get("/exports/{export_id}")
def get_export(export_id: str, conn: Read) -> dict:
    return exports.views(conn, [db.get(conn, "exports", export_id)])[0]


@router.delete("/exports/{export_id}", status_code=204)
def delete_export(export_id: str, conn: Conn, cfg: Cfg) -> None:
    exports.delete(conn, cfg, db.get(conn, "exports", export_id))


@router.get("/exports/{export_id}/file")
def export_file(export_id: str, conn: Conn, cfg: Cfg) -> FileResponse:
    row = db.get(conn, "exports", export_id)
    if not row["path"]:
        raise AppError("exportacion_pendiente", "Esta exportación todavía no ha terminado.", status=409)
    path = cfg.resolve(row["path"])
    if not path.is_file():
        raise AppError("archivo_perdido", "El archivo exportado ya no está en su carpeta. Vuelve a exportarlo.", status=404)
    # Un informe se abre en el navegador para leerlo o imprimirlo; lo demás se descarga (y un <video> lo reproduce igual).
    return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix, "application/octet-stream"), filename=exports.download_name(row, path.suffix),
                        content_disposition_type="inline" if row["kind"] == "report_html" else "attachment")
