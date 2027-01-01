"""Vídeos: subir, importar por ruta, servir lo que reproduce el navegador, sincronizar una segunda cámara y borrar."""

from __future__ import annotations

import errno
import secrets
import time
from pathlib import Path
from typing import Annotated, Literal

import anyio.to_thread
import numpy as np
from fastapi import APIRouter, Query, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.requests import ClientDisconnect

from .. import db, journal
from ..clocks import is_montage
from ..config import Settings
from ..domain import segments
from ..domain.matches import job_view
from ..errors import AppError, NotFound
from ..jobs import core
from ..media import folders, inspection, service, stills
from .deps import Cfg, Conn

router = APIRouter()
RecordedWith = Literal["", "veo", "fixed", "phone", "other"]
Material = Literal["", "full", "part", "speedrun", "clips"]

WRITE_BLOCK = 4 << 20
ABANDONED_S = 6 * 3600
# Los nombres de estos archivos llevan versión en la dirección (?v=): se pueden guardar en el navegador.
CACHE = {"Cache-Control": "private, max-age=31536000, immutable"}

MAX_DRIFT = 0.01          # 1 %: 36 s de diferencia por hora. Dos relojes de cámara reales difieren en centésimas por ciento
MIN_SPREAD_S = 10.0       # con dos puntos más juntos, el error de la mano pesa más que la deriva que se quiere medir


# ── Alta ─────────────────────────────────────────────────────────────────────────────────────


@router.post("/matches/{match_id}/assets", status_code=201)
async def upload(match_id: str, request: Request, conn: Conn, cfg: Cfg, filename: Annotated[str, Query(min_length=1)], label: str = "",
                 recorded_with: RecordedWith = "", material: Material = "") -> dict:
    """El cuerpo es el archivo tal cual. Se escribe a disco según llega; si se corta, no queda nada."""
    db.get(conn, "matches", match_id)
    announced = int(request.headers.get("content-length") or 0)
    if announced > cfg.max_upload_bytes:
        raise _too_big(cfg)
    service.require_space(cfg, announced)
    _sweep(cfg)
    part = cfg.tmp_dir / f"subida-{secrets.token_hex(8)}.part"
    try:
        received = await _receive(request, part, cfg)
        if announced and received != announced:
            raise ClientDisconnect()
        row = await anyio.to_thread.run_sync(lambda: service.register_asset(
            conn, cfg, match_id, part, filename=filename, storage="copied", label=label, recorded_with=recorded_with, material=material))
    except ClientDisconnect as exc:
        raise AppError("subida_cortada", "La subida se cortó antes de terminar. Vuelve a intentarlo.") from exc
    except OSError as exc:
        if exc.errno != errno.ENOSPC:
            raise
        raise service.disk_full() from exc
    finally:
        part.unlink(missing_ok=True)
    return service.asset_view(row)


async def _receive(request: Request, part: Path, cfg: Settings) -> int:
    size, block = 0, bytearray()
    with part.open("wb") as out:
        async for chunk in request.stream():
            size += len(chunk)
            if size > cfg.max_upload_bytes:
                raise _too_big(cfg)
            block += chunk
            if len(block) >= WRITE_BLOCK:
                await anyio.to_thread.run_sync(out.write, bytes(block))
                block.clear()
        out.write(block)
    return size


def _too_big(cfg: Settings) -> AppError:
    return AppError("demasiado_grande", f"El vídeo supera el límite de {cfg.max_upload_bytes / 1024**3:.0f} GB. Puedes enlazarlo por ruta sin copiarlo, "
                    "o subir el límite con ENTRELINEAS_MAX_GB.", {"max_bytes": cfg.max_upload_bytes}, status=413)


def _sweep(cfg: Settings) -> None:
    """Restos de subidas de un proceso que murió. Una subida viva escribe cada poco."""
    for old in cfg.tmp_dir.glob("subida-*.part"):
        if time.time() - old.stat().st_mtime > ABANDONED_S:
            old.unlink(missing_ok=True)


class FromPath(BaseModel):
    path: str = Field(min_length=1)
    storage: Literal["copied", "linked"]
    label: str = ""
    recorded_with: RecordedWith = ""
    material: Material = ""


@router.post("/matches/{match_id}/assets/from-path", status_code=201)
def import_from_path(match_id: str, body: FromPath, conn: Conn, cfg: Cfg) -> dict:
    path = folders.allowed(cfg, body.path)
    return service.asset_view(service.register_asset(conn, cfg, match_id, path, filename=path.name, **body.model_dump(exclude={"path"})))


class ToInspect(BaseModel):
    path: str = Field(min_length=1)


@router.post("/media/inspect")
def inspect_path(body: ToInspect, cfg: Cfg) -> dict:
    """Qué hay en un archivo de las carpetas permitidas, sin importarlo."""
    return inspection.of_path(cfg, folders.allowed(cfg, body.path))


# ── Datos y edición ──────────────────────────────────────────────────────────────────────────


@router.get("/assets/{asset_id}")
def asset(asset_id: str, conn: Conn) -> dict:
    return service.asset_view(db.get(conn, "video_assets", asset_id))


@router.get("/assets/{asset_id}/inspection")
def inspect_asset(asset_id: str, conn: Conn, cfg: Cfg) -> dict:
    return inspection.of_asset(cfg, db.get(conn, "video_assets", asset_id))


class SyncPoint(BaseModel):
    t_this: float = Field(ge=0, allow_inf_nan=False)
    t_ref: float = Field(ge=0, allow_inf_nan=False)


class AssetPatch(BaseModel):
    label: str | None = Field(default=None, max_length=200)
    ord: int | None = Field(default=None, ge=0)
    recorded_with: RecordedWith | None = None
    material: Material | None = None
    sync_ref_asset_id: str | None = None
    sync_points: list[SyncPoint] | None = None


@router.patch("/assets/{asset_id}")
def update_asset(asset_id: str, body: AssetPatch, conn: Conn) -> dict:
    row, sent = db.get(conn, "video_assets", asset_id), body.model_fields_set
    patch = {k: getattr(body, k) for k in ("label", "ord", "recorded_with", "material") if getattr(body, k) is not None}
    sync = bool(sent & {"sync_ref_asset_id", "sync_points"})
    if sync:
        ref_id = body.sync_ref_asset_id if "sync_ref_asset_id" in sent else row["sync_ref_asset_id"]
        kept = row["sync_points"] if ref_id == row["sync_ref_asset_id"] else []  # los puntos solo valen para su referencia
        points = [p.model_dump() for p in body.sync_points or []] if "sync_points" in sent else kept
        patch |= _synchronise(conn, row, ref_id, points)
    was = is_montage(row)
    with db.tx(conn):
        row = db.update(conn, "video_assets", asset_id, patch)
        cut = is_montage(row) != was
        if cut:
            segments.settle_clocks(conn, row, mark=not was)
        if sync or cut:  # mueve relojes: informes y exportaciones anteriores dejan de estar al día
            journal.bump(conn, row["match_id"])
    return service.asset_view(row)


def _synchronise(conn, row: db.Row, ref_id: str | None, points: list[dict]) -> db.Row:
    """Relación t_ref = t_este · (1 + deriva) + desfase, a partir de los puntos que ha marcado la persona."""
    off = {"sync_ref_asset_id": None, "sync_offset_s": None, "sync_drift": 0.0, "sync_points": []}
    if ref_id is None:
        if points:
            raise AppError("falta_referencia", "Elige primero con qué vídeo quieres sincronizar este.")
        return off
    ref = db.find(conn, "video_assets", ref_id)
    if ref is None or ref["match_id"] != row["match_id"]:
        raise NotFound("el vídeo de referencia en este partido", ref_id)
    if ref_id == row["id"]:
        raise AppError("referencia_no_valida", "Un vídeo no se puede sincronizar consigo mismo.")
    if ref["sync_ref_asset_id"] or db.one(conn, "SELECT 1 AS x FROM video_assets WHERE sync_ref_asset_id=?", (row["id"],)):
        raise AppError("referencia_encadenada", "Uno de los dos vídeos ya depende de otra sincronización. Usa el mismo vídeo de referencia para todas las cámaras.")
    if is_montage(row) or is_montage(ref):
        raise AppError("montaje_sin_sincronizar", "Uno de los dos vídeos es un montaje con cortes y no se puede sincronizar con otro: su tiempo no avanza como el del partido.", status=422)
    if not points:
        return {**off, "sync_ref_asset_id": ref_id}
    points = sorted(points, key=lambda p: p["t_this"])
    this, that = np.array([p["t_this"] for p in points]), np.array([p["t_ref"] for p in points])
    for name, values, video in (("este vídeo", this, row), ("el vídeo de referencia", that, ref)):
        if video["duration_s"] and values.max() > video["duration_s"] + 0.5:
            raise AppError("punto_fuera", f"Un punto de sincronización cae fuera de {name}.", {"t": float(values.max()), "duration_s": video["duration_s"]})
    drift, offset = 0.0, float(that[0] - this[0])
    if len(points) > 1:
        if this[-1] - this[0] < MIN_SPREAD_S:
            raise AppError("puntos_muy_juntos", f"Los puntos tienen que estar separados al menos {MIN_SPREAD_S:.0f} segundos: uno cerca del principio y otro cerca del final.")
        slope, offset = (float(x) for x in np.polyfit(this, that, 1))
        drift = slope - 1
        if abs(drift) > MAX_DRIFT:
            raise AppError("desfase_absurdo", f"Los puntos no pueden ser de los mismos instantes: entre el primero y el último pasan {this[-1] - this[0]:.1f} s en este vídeo "
                           f"y {that[-1] - that[0]:.1f} s en el de referencia. Revisa que marcaste las mismas dos acciones.", {"drift": round(drift, 5)})
    return {"sync_ref_asset_id": ref_id, "sync_offset_s": round(offset, 6), "sync_drift": round(drift, 9), "sync_points": points}


@router.delete("/assets/{asset_id}", status_code=204)
def delete_asset(asset_id: str, conn: Conn, cfg: Cfg) -> None:
    service.delete_asset(conn, cfg, db.get(conn, "video_assets", asset_id))


@router.post("/assets/{asset_id}/process", status_code=202)
def reprocess(asset_id: str, conn: Conn, cfg: Cfg) -> dict:
    row, payload = db.get(conn, "video_assets", asset_id), {"asset_id": asset_id, "force": True}
    # Si la copia no llegó a acabar, se repite desde donde se trajo.
    tried = db.one(conn, """SELECT json_extract(payload, '$.source') AS path FROM jobs WHERE kind='ingest' AND asset_id=? AND path IS NOT NULL
        ORDER BY created_at DESC LIMIT 1""", (asset_id,)) if row["storage"] == "copied" and row["sha256"] is None else None
    if tried and Path(tried["path"]).is_file():
        payload["source"] = tried["path"]
    else:
        service.find_original(cfg, row)
    job = core.enqueue(conn, "ingest", payload, match_id=row["match_id"], asset_id=asset_id, dedupe_key=f"ingest:{asset_id}")
    return job_view(job)


# ── Binarios ─────────────────────────────────────────────────────────────────────────────────


@router.get("/assets/{asset_id}/play")
def play(asset_id: str, conn: Conn, cfg: Cfg) -> FileResponse:
    """La copia de reproducción o, si no la hay, el original que el navegador pueda abrir. Admite Range."""
    row = db.get(conn, "video_assets", asset_id)
    source = service.asset_view(row)["play_source"]
    if source is None:
        raise AppError("sin_reproduccion", "Este vídeo todavía no se puede reproducir: su copia no está lista.", status=409)
    if source == "proxy" and not cfg.resolve(row["proxy"]["path"]).is_file():
        service.find_original(cfg, row)     # sin el original tampoco se puede rehacer la copia: que lo diga, en vez de mandar a prepararla
    path = _derived(cfg, row["proxy"]["path"]) if source == "proxy" else service.original_path(cfg, row)
    # Chrome no anuncia que entiende `video/quicktime`, pero un MOV con H.264 lo abre como MP4.
    return FileResponse(path, media_type="video/mp4", headers=CACHE)


@router.get("/assets/{asset_id}/poster")
def poster(asset_id: str, conn: Conn, cfg: Cfg) -> FileResponse:
    return _thumb(conn, cfg, asset_id, "poster")


@router.get("/assets/{asset_id}/sprite")
def sprite(asset_id: str, conn: Conn, cfg: Cfg) -> FileResponse:
    return _thumb(conn, cfg, asset_id, "sprite")


@router.get("/assets/{asset_id}/frames")
def frames(asset_id: str, conn: Conn, cfg: Cfg) -> Response:
    """Float64 little-endian con el instante de cada fotograma."""
    return Response(service.load_times(cfg, db.get(conn, "video_assets", asset_id)).tobytes(), media_type="application/octet-stream", headers=CACHE)


@router.get("/assets/{asset_id}/frame")
def frame(asset_id: str, conn: Conn, cfg: Cfg, t: Annotated[float, Query(ge=0, allow_inf_nan=False)], w: Annotated[int | None, Query(ge=16, le=8192)] = None) -> Response:
    row = db.get(conn, "video_assets", asset_id)
    times = service.load_times(cfg, row)
    image = stills.original_frame(service.original_path(cfg, row), row, times, t, w)
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


def _thumb(conn, cfg: Settings, asset_id: str, name: str) -> FileResponse:
    row = db.get(conn, "video_assets", asset_id)
    if not row["thumbs"]:
        raise AppError("sin_miniaturas", "Las miniaturas de este vídeo todavía no están listas.", status=404)
    return FileResponse(_derived(cfg, row["thumbs"][name]), media_type="image/jpeg", headers=CACHE)


def _derived(cfg: Settings, relative: str) -> Path:
    path = cfg.resolve(relative)
    if not path.is_file():
        raise AppError("archivo_perdido", "Falta un archivo generado por la aplicación. Vuelve a preparar el vídeo.", status=409)
    return path
