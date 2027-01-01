"""Salud, espacio, formatos, equipo, trabajos y copias de seguridad."""

from __future__ import annotations

import shlex
import shutil
import sqlite3
import time
from typing import Annotated, Any

from fastapi import APIRouter, Query, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .. import __version__, backup, db, geometry
from ..config import LOADED, Settings
from ..domain import sharing
from ..domain.matches import job_view
from ..errors import PROGRAM, NotFound
from ..jobs import core
from ..media import folders
from .deps import Cfg, Conn

router = APIRouter(tags=["sistema"])
WAITING_LIMIT_S = 20.0  # un proceso vivo mira la cola cada medio segundo


@router.get("/health")
def health(conn: Conn, cfg: Cfg) -> dict:
    return {
        "ok": True, "version": __version__, "code": LOADED, "schema": db.schema_version(conn), "data_dir": str(cfg.data_dir),
        "program_cd": f"cd {shlex.quote(str(PROGRAM))}",      # para enseñar órdenes que se puedan pegar tal cual
        "free_gb": round(shutil.disk_usage(cfg.data_dir).free / 1024**3, 1),
        "workers": [_worker(conn, cfg, lane, kinds) for lane, kinds in core.LANES.items()],
    }


def _worker(conn: sqlite3.Connection, cfg: Settings, lane: str, kinds: tuple[str, ...]) -> dict[str, Any]:
    """Ocupado, late en su trabajo. Libre, toca su archivo cada 10 s: si se queda viejo, el proceso murió sin despedirse.

    Sin archivo (aún arrancando, o parado) solo se da por parado si hay trabajo esperándole."""
    busy = db.one(conn, "SELECT 1 AS x FROM jobs WHERE status='running' AND heartbeat_at > ? AND kind IN (SELECT value FROM json_each(?))",
                  (time.time() - core.STALE_AFTER_S, list(kinds))) is not None
    stuck = db.one(conn, """SELECT 1 AS x FROM jobs j LEFT JOIN jobs d ON d.id=j.depends_on WHERE j.status='queued'
        AND j.kind IN (SELECT value FROM json_each(?)) AND (d.id IS NULL OR d.status='done')
        AND unixepoch('now') - unixepoch(max(j.updated_at, coalesce(d.finished_at, ''))) > ?""", (list(kinds), WAITING_LIMIT_S)) is not None
    try:
        silent = time.time() - core.alive_file(cfg, lane).stat().st_mtime > core.STALE_AFTER_S
    except FileNotFoundError:
        silent = False
    return {"lane": lane, "alive": busy or not (stuck or silent), "busy": busy}


@router.get("/storage")
def storage(conn: Conn, cfg: Cfg) -> dict:
    return sharing.storage(conn, cfg)


class ImportDirs(BaseModel):
    paths: list[str]


@router.get("/system/import-dirs")
def import_dirs(cfg: Cfg) -> dict:
    return folders.listing(cfg)


@router.put("/system/import-dirs")
def set_import_dirs(cfg: Cfg, body: ImportDirs) -> dict:
    return folders.save(cfg, body.paths)


@router.get("/meta/formats")
def formats() -> list[dict]:
    return [{"id": k, **v} for k, v in geometry.FORMATS.items()]


@router.get("/meta/hardware")
def hardware(conn: Conn, cfg: Cfg) -> dict:
    from ..vision import models  # carga el motor de inferencia: solo cuando se pide

    return models.hardware_info(cfg, conn)


@router.post("/system/models", status_code=202)
def download_models(conn: Conn) -> dict:
    """Baja los detectores que falten. Es la única petición a internet que hace la aplicación, y solo cuando se pide."""
    return job_view(core.enqueue(conn, "models", dedupe_key="models"))


# ── Trabajos ─────────────────────────────────────────────────────────────────────────────────


@router.get("/jobs")
def list_jobs(conn: Conn, match_id: str | None = None, status: Annotated[list[str] | None, Query()] = None,
              limit: Annotated[int, Query(ge=1, le=500)] = 100) -> list[dict]:
    rows = db.rows(conn, """SELECT * FROM jobs WHERE (:match IS NULL OR match_id=:match)
        AND (:status IS NULL OR status IN (SELECT value FROM json_each(:status)))
        ORDER BY status IN ('running','queued') DESC, created_at DESC, rowid DESC LIMIT :limit""", {"match": match_id, "status": status or None, "limit": limit})
    return [job_view(r, conn) for r in rows]


@router.get("/jobs/{job_id}")
def get_job(conn: Conn, job_id: str) -> dict:
    return job_view(db.get(conn, "jobs", job_id), conn)


@router.post("/jobs/{job_id}/cancel")
def cancel_job(conn: Conn, job_id: str) -> dict:
    return job_view(core.cancel(conn, job_id))


@router.post("/jobs/{job_id}/retry")
def retry_job(conn: Conn, job_id: str) -> dict:
    return job_view(core.retry(conn, job_id))


# ── Copias ───────────────────────────────────────────────────────────────────────────────────


class NewBackup(BaseModel):
    include_video: bool = True
    background: bool = False


@router.get("/backups")
def list_backups(cfg: Cfg) -> list[dict]:
    return backup.listing(cfg)


@router.post("/backups", status_code=201)
def create_backup(conn: Conn, cfg: Cfg, body: NewBackup, response: Response) -> dict:
    """Con `background` se encola y devuelve el trabajo, con progreso y cancelación; su resultado es la copia. Sin él, espera."""
    if body.background:
        response.status_code = 202
        return job_view(backup.enqueue(conn, include_video=body.include_video))
    return backup.describe(backup.create(include_video=body.include_video, settings=cfg))


@router.get("/backups/{name}")
def download_backup(cfg: Cfg, name: str) -> FileResponse:
    if name not in {b["name"] for b in backup.listing(cfg)}:
        raise NotFound("la copia", name)
    return FileResponse(cfg.backups_dir / name, media_type="application/zip", filename=name)
