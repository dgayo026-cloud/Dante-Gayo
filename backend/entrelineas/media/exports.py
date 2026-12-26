"""Exportaciones: qué se pidió, con qué versión de los datos y en qué estado está.

La fila guarda una foto de lo pedido (`params.clips`), así que tocar o borrar el clip después no cambia un trabajo en
cola. Si los datos cambian, la exportación se marca `stale`, pero el archivo se conserva.
"""

from __future__ import annotations

import re
import sqlite3
from typing import Any

from .. import db
from ..clocks import Timeline
from ..config import Settings
from ..domain.text import slug
from ..errors import AppError
from ..ids import new_id
from ..jobs import core
from . import service

_COLUMNS = ("id", "project_id", "match_id", "kind", "title", "status", "job_id", "size_bytes", "params", "source_revisions", "result", "error", "created_at")
_SNAPSHOT = ("t_start", "t_end", "title", "player_id")


# ── Enseñar ──────────────────────────────────────────────────────────────────────────────────


def views(conn: sqlite3.Connection, rows: list[db.Row]) -> list[dict[str, Any]]:
    """ExportItem de types.ts."""
    def lookup(table: str, ids: set[str]) -> dict[str, db.Row]:
        return {r["id"]: r for r in db.rows(conn, f"SELECT * FROM {table} WHERE id IN (SELECT value FROM json_each(?))", (list(ids),))} if ids else {}

    jobs = lookup("jobs", {r["job_id"] for r in rows if r["job_id"] and r["status"] != "done"})
    revisions = {m["id"]: m["revision"] for m in lookup("matches", {m for r in rows for m in r["source_revisions"]}).values()}
    clips = lookup("clips", {c["id"] for r in rows for c in r["params"].get("clips", [])})
    out = []
    for r in rows:
        status, error = _state(r, jobs.get(r["job_id"]))
        out.append({**{k: r[k] for k in _COLUMNS}, "status": status, "error": error, "stale": _stale(r, revisions, clips),
                    "url": f"/api/exports/{r['id']}/file" if status == "done" and r["path"] else None})
    return out


def _state(row: db.Row, job: db.Row | None) -> tuple[str, dict[str, Any] | None]:
    """El estado sale del trabajo: cancelarlo o reintentarlo desde el panel de trabajos se refleja aquí sin copiar nada."""
    if row["status"] == "done":
        return "done", None
    if job is None:
        return "error", row["error"] or {"code": "sin_trabajo", "message": "Esta exportación se quedó sin terminar. Vuelve a exportar."}
    if job["status"] == "canceled":
        return "error", {"code": "cancelado", "message": "Cancelaste esta exportación."}
    if job["status"] == "error":
        return "error", job["error"]
    return "pending", None


def _stale(row: db.Row, revisions: dict[str, int], clips: dict[str, db.Row]) -> bool:
    if any(revisions.get(m) != n for m, n in row["source_revisions"].items()):
        return True
    asked, titles = row["params"].get("render") or {}, row["params"].get("titles")
    for shot in row["params"].get("clips", []):
        now = clips.get(shot["id"])
        if now is None or _shown(now, _render(now, asked), titles) != _shown(shot, shot["render"], titles):
            return True
    return False


def _shown(clip: db.Row, render: dict[str, Any], titles: bool) -> tuple:
    """Lo que de un clip acaba en el archivo. Cambiarle el título no lo deja anticuado si no salía escrito."""
    return (clip["t_start"], clip["t_end"], render, clip["title"] if titles or render.get("title_card") else None,
            clip["player_id"] if (render.get("highlight") or "none") != "none" else None)


def _render(clip: db.Row, asked: dict[str, Any]) -> dict[str, Any]:
    """Opciones del clip con las pedidas al exportar por encima."""
    return {k: v for k, v in {**clip["render"], **asked}.items() if k != "event_ids"}


# ── Pedir ────────────────────────────────────────────────────────────────────────────────────


def request(conn: sqlite3.Connection, settings: Settings, clips: list[db.Row], *, title: str, project_id: str, render: dict[str, Any] | None = None,
            comments: dict[str, str] | None = None, titles: bool = False, collection_id: str | None = None) -> db.Row:
    """Encola la exportación de un clip o, si se pide desde una colección, de un montaje. Lo mismo ya hecho o en marcha no se repite."""
    if not clips:
        raise AppError("coleccion_vacia", "La colección no tiene clips. Añade alguno antes de exportar el montaje.")
    for asset_id in dict.fromkeys(c["asset_id"] for c in clips):  # mejor avisar ahora que cuando le toque al trabajo
        asset = db.get(conn, "video_assets", asset_id)
        service.original_path(settings, asset)
        service.load_times(settings, asset)
    kind, asked = "montage" if collection_id else "clip", render or {}
    match_ids = list(dict.fromkeys(c["match_id"] for c in clips))
    lines = {m: Timeline.load(conn, m) for m in match_ids}
    params: dict[str, Any] = {
        "clip_ids": [c["id"] for c in clips], "render": asked, "titles": titles,
        "clips": [{"id": c["id"], "match_id": c["match_id"], "asset_id": c["asset_id"], **{k: c[k] for k in _SNAPSHOT}, "render": _render(c, asked),
                   "comment": (comments or {}).get(c["id"]) or c["comment"],
                   "origin": f"{lines[c['match_id']].match['title']} · {lines[c['match_id']].locate(c['asset_id'], c['t_start']).label}"} for c in clips],
        **({"collection_id": collection_id} if collection_id else {"clip_id": clips[0]["id"]})}
    revisions = {m: line.match["revision"] for m, line in lines.items()}
    with db.tx(conn):
        for old in db.rows(conn, "SELECT * FROM exports WHERE project_id=? AND kind=? AND title=? ORDER BY created_at DESC", (project_id, kind, title)):
            if old["params"] == params and old["source_revisions"] == revisions and _reusable(conn, settings, old):
                return old
        export_id = new_id("exports")
        job = core.enqueue(conn, f"export_{kind}", {"export_id": export_id}, project_id=project_id, match_id=match_ids[0] if len(match_ids) == 1 else None)
        return db.insert(conn, "exports", {"id": export_id, "project_id": project_id, "match_id": match_ids[0] if len(match_ids) == 1 else None, "kind": kind,
                                           "title": title, "job_id": job["id"], "params": params, "source_revisions": revisions})


def _reusable(conn: sqlite3.Connection, settings: Settings, row: db.Row) -> bool:
    status = views(conn, [row])[0]["status"]
    return status == "pending" or (status == "done" and settings.resolve(row["path"]).is_file())


# ── Archivos ─────────────────────────────────────────────────────────────────────────────────


def stored_name(row: db.Row) -> str:
    """Nombre dentro de la carpeta de exportaciones: legible, sin tildes y sin choques."""
    return f"{slug(row['title']).replace('_', '-')[:60].strip('-') or row['kind']}-{row['id'][-6:]}.mp4"


def download_name(row: db.Row, suffix: str) -> str:
    """Nombre con el que se descarga: el título tal cual, menos lo que Windows o macOS no admiten."""
    name = re.sub(r'[<>"/\\|?*\x00-\x1f]', " ", row["title"].replace(":", "."))
    return f"{' '.join(name.split()).strip('. ')[:120] or 'exportación'}{suffix}"


def delete(conn: sqlite3.Connection, settings: Settings, row: db.Row) -> None:
    if row["job_id"] and db.find(conn, "jobs", row["job_id"]):
        core.cancel(conn, row["job_id"])
    db.delete(conn, "exports", row["id"])
    if row["path"]:
        settings.resolve(row["path"]).unlink(missing_ok=True)
