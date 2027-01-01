"""Archivos de un partido: cuánto ocupan y cómo se borran de verdad. Los vídeos enlazados nunca se tocan."""

from __future__ import annotations

import os
import shutil
import sqlite3
import time
from pathlib import Path
from typing import Any

from .. import db
from ..config import Settings
from ..errors import AppError
from ..jobs.core import STALE_AFTER_S
from . import people


def delete_match(conn: sqlite3.Connection, settings: Settings, match_id: str, *, wait_s: float = 3.0) -> None:
    """Borra un partido, lo que cuelga de él y sus archivos dentro de la carpeta de datos."""
    db.get(conn, "matches", match_id)
    clips = {r["id"] for r in db.rows(conn, "SELECT id FROM clips WHERE match_id=?", (match_id,))}
    left = {r["id"] for r in db.rows(conn, "SELECT id FROM matches WHERE id<>?", (match_id,))}
    # Un montaje o un informe de varios partidos se va con el último de ellos que quedaba en la biblioteca.
    reports = [r["id"] for r in db.rows(conn, "SELECT id, match_ids FROM reports") if r["match_ids"] and left.isdisjoint(r["match_ids"])]
    exports = [e for e in db.rows(conn, "SELECT * FROM exports") if e["match_id"] == match_id or e["params"].get("report_id") in reports
               or (e["source_revisions"] and left.isdisjoint(e["source_revisions"]))]
    jobs = db.rows(conn, "SELECT id, status FROM jobs WHERE match_id=?", (match_id,))
    running = [j["id"] for j in jobs if j["status"] == "running"]
    with db.tx(conn):
        # Un trabajo en marcha se desliga en vez de borrarse: así ve la cancelación y termina limpio.
        conn.execute("UPDATE jobs SET cancel_requested=1, match_id=NULL, asset_id=NULL, message='Cancelando…' WHERE match_id=? AND status='running'", (match_id,))
        for e in exports:
            db.delete(conn, "exports", e["id"])
        for r in reports:
            db.delete(conn, "reports", r)
        _forget_clips(conn, clips)
        db.delete(conn, "matches", match_id)
        people.forget_deleted(conn)
    _wait_until_stopped(conn, running, wait_s)
    _remove([settings.media_dir / match_id, *(settings.tmp_dir / j["id"] for j in jobs), *(settings.resolve(e["path"]) for e in exports if e["path"])])


def delete_project(conn: sqlite3.Connection, settings: Settings, project_id: str) -> None:
    db.get(conn, "projects", project_id)
    for m in db.rows(conn, "SELECT id FROM matches WHERE project_id=?", (project_id,)):
        delete_match(conn, settings, m["id"])
    # Quedan los montajes e informes que reunían varios partidos.
    paths = [settings.resolve(e["path"]) for e in db.rows(conn, "SELECT path FROM exports WHERE project_id=? AND path IS NOT NULL", (project_id,))]
    with db.tx(conn):
        db.delete(conn, "projects", project_id)
    _remove(paths)


def _forget_clips(conn: sqlite3.Connection, clips: set[str]) -> None:
    """Objetivos y patrones guardan listas de clips: se quitan los que desaparecen."""
    for table, column in (("objectives", "clip_ids"), ("rival_patterns", "clip_ids"), ("rival_patterns", "counter_clip_ids")):
        for r in db.rows(conn, f"SELECT id, {column} FROM {table}"):
            if clips & set(r[column]):
                db.update(conn, table, r["id"], {column: [c for c in r[column] if c not in clips]})


def _wait_until_stopped(conn: sqlite3.Connection, job_ids: list[str], wait_s: float) -> None:
    """Da tiempo a que el proceso suelte los archivos. Uno que ya no late no se espera."""
    deadline = time.monotonic() + wait_s
    while job_ids and time.monotonic() < deadline:
        alive = db.rows(conn, "SELECT id FROM jobs WHERE status='running' AND heartbeat_at > ? AND id IN (SELECT value FROM json_each(?))",
                        (time.time() - STALE_AFTER_S, job_ids))
        if not alive:
            return
        time.sleep(0.1)


def _remove(paths: list[Path]) -> None:
    left = 0
    for path in paths:
        try:
            if path.is_dir() and not path.is_symlink():
                shutil.rmtree(path)
            else:
                path.unlink(missing_ok=True)
        except OSError:
            left += 1
    if left:
        raise AppError("borrado_incompleto", "Se ha borrado de la biblioteca, pero el sistema no dejó borrar algunos archivos de la carpeta de datos. "
                       "Comprueba los permisos y bórralos a mano.", {"elementos": left}, status=500)


# ── Espacio ──────────────────────────────────────────────────────────────────────────────────


def _size(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    return sum((Path(root) / f).lstat().st_size for root, _, files in os.walk(path) for f in files)


def storage(conn: sqlite3.Connection, settings: Settings) -> dict[str, Any]:
    """`Storage` de types.ts. Los originales enlazados viven fuera y no cuentan como espacio de la aplicación."""
    copied: dict[str, int] = {}
    for a in db.rows(conn, "SELECT match_id, original_path FROM video_assets WHERE storage='copied'"):
        copied[a["match_id"]] = copied.get(a["match_id"], 0) + _size(settings.resolve(a["original_path"]))
    exported: dict[str | None, int] = {}
    for e in db.rows(conn, "SELECT match_id, path FROM exports WHERE path IS NOT NULL"):
        exported[e["match_id"]] = exported.get(e["match_id"], 0) + _size(settings.resolve(e["path"]))
    matches = []
    for m in db.rows(conn, "SELECT id, title FROM matches ORDER BY date DESC, created_at DESC"):
        original = copied.get(m["id"], 0)
        matches.append({"match_id": m["id"], "title": m["title"], "originals_bytes": original,
                        "derived_bytes": max(0, _size(settings.media_dir / m["id"]) - original), "exports_bytes": exported.get(m["id"], 0)})
    return {
        "originals_bytes": sum(m["originals_bytes"] for m in matches), "derived_bytes": sum(m["derived_bytes"] for m in matches),
        "exports_bytes": sum(exported.values()),
        # Con la base van los archivos a medio escribir: no son de ningún partido, pero ocupan.
        "db_bytes": sum(_size(p) for p in (*settings.data_dir.glob(f"{settings.db_path.name}*"), settings.tmp_dir)),
        "free_bytes": shutil.disk_usage(settings.data_dir).free, "matches": matches,
    }
