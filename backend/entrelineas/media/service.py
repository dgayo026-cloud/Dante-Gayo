"""Vídeos de un partido: dónde está cada archivo, cómo se registra uno nuevo y cómo se enseña en la API."""

from __future__ import annotations

import os
import re
import shutil
import sqlite3
from pathlib import Path
from typing import Any

import numpy as np

from .. import db, journal
from ..config import Settings
from ..errors import AppError, Conflict
from ..ids import new_id
from ..jobs import core
from . import index, probe

EXTENSIONS = {".mp4", ".mov", ".m4v", ".mkv", ".webm"}
SPARE_BYTES = 1024**3  # hueco que se deja libre: la base de datos y la copia de reproducción también escriben


# ── Archivos ─────────────────────────────────────────────────────────────────────────────────


def home(settings: Settings, asset: db.Row) -> Path:
    """Carpeta propia del vídeo: original si es copiado, índice, copia de reproducción y miniaturas."""
    return settings.media_dir / asset["match_id"] / asset["id"]


def original_path(settings: Settings, asset: db.Row) -> Path:
    path = Path(asset["original_path"]) if asset["storage"] == "linked" else settings.resolve(asset["original_path"])
    if not path.is_file():
        raise AppError("original_no_encontrado", "No encuentro el vídeo original. Si está en un disco externo, conéctalo; si lo moviste, "
                       "vuelve a importarlo.", {"asset_id": asset["id"]}, status=409)
    return path


def load_times(settings: Settings, asset: db.Row) -> np.ndarray:
    path = home(settings, asset) / "index.f64"
    if not path.is_file():
        raise Conflict("video_sin_preparar", "El vídeo todavía se está preparando. Prueba en unos segundos.", {"asset_id": asset["id"]})
    return index.load(path)


def display_name(name: str) -> str:
    """Nombre original para enseñarlo: sin carpetas ni caracteres de control. Nunca se usa como ruta."""
    base = re.split(r"[\\/]", name)[-1]
    return re.sub(r"[\x00-\x1f\x7f]", "", base).strip()[:200] or "vídeo"


def require_space(settings: Settings, needed: int) -> None:
    free = shutil.disk_usage(settings.data_dir).free
    if needed + SPARE_BYTES > free:
        raise AppError("sin_espacio", f"No cabe en el disco: hacen falta {_gb(needed + SPARE_BYTES)} GB y quedan {_gb(free)} GB. "
                       "Libera espacio o enlaza el vídeo sin copiarlo.", {"needed": needed, "free": free}, status=507)


def disk_full() -> AppError:
    return AppError("sin_espacio", "Se ha llenado el disco mientras se guardaba el vídeo. Libera espacio y vuelve a intentarlo.", status=507)


def _gb(n: int) -> str:
    return f"{n / 1024**3:.1f}".replace(".", ",")


# ── Alta y baja ──────────────────────────────────────────────────────────────────────────────


def register_asset(conn: sqlite3.Connection, settings: Settings, match_id: str, path: Path, *, filename: str, storage: str,
                   origin: str = "personal", origin_note: str = "", label: str = "") -> db.Row:
    """Comprueba que es un vídeo, lo da de alta y encola su preparación. Devuelve la fila de `video_assets`.

    Un archivo que ya esté en la carpeta temporal de la aplicación (una subida) se mueve; cualquier otro se copia dentro
    del trabajo, con progreso, o solo se enlaza si `storage` es "linked".
    """
    db.get(conn, "matches", match_id)
    path = Path(path).resolve(strict=True)
    info = probe.inspect(path)
    asset_id, size = new_id("video_assets"), path.stat().st_size
    payload: dict[str, Any] = {"asset_id": asset_id}
    if storage == "linked":
        original = str(path)
    else:
        suffix = Path(filename).suffix.lower()
        target = settings.media_dir / match_id / asset_id / f"original{suffix if suffix in EXTENSIONS else '.mp4'}"
        original = target.relative_to(settings.data_dir).as_posix()
        if path.is_relative_to(settings.tmp_dir.resolve()):
            target.parent.mkdir(parents=True)
            os.replace(path, target)
        else:
            require_space(settings, size)
            payload["source"] = str(path)
    with db.tx(conn):
        last = db.one(conn, "SELECT max(ord) AS n FROM video_assets WHERE match_id=?", (match_id,))["n"]
        row = db.insert(conn, "video_assets", {
            **info, "id": asset_id, "match_id": match_id, "ord": 0 if last is None else last + 1, "label": label, "filename": display_name(filename),
            "storage": storage, "original_path": original, "size_bytes": size, "origin": origin, "origin_note": origin_note,
            "duration_s": info["probe"]["declared_duration_s"]})
        core.enqueue(conn, "ingest", payload, match_id=match_id, asset_id=asset_id, dedupe_key=f"ingest:{asset_id}")
    return row


def delete_asset(conn: sqlite3.Connection, settings: Settings, asset: db.Row) -> None:
    """Borra el vídeo, lo que cuelga de él y sus archivos. Un original enlazado no se toca."""
    with db.tx(conn):
        # Un trabajo en marcha se desliga antes de borrar: así ve la cancelación en vez de quedarse sin su propia fila.
        conn.execute("UPDATE jobs SET cancel_requested=1, asset_id=NULL WHERE asset_id=? AND status='running'", (asset["id"],))
        conn.execute("UPDATE video_assets SET sync_offset_s=NULL, sync_drift=0, sync_points='[]' WHERE sync_ref_asset_id=?", (asset["id"],))
        db.delete(conn, "video_assets", asset["id"])
        journal.bump(conn, asset["match_id"])
    shutil.rmtree(home(settings, asset), ignore_errors=True)


# ── Forma de la API ──────────────────────────────────────────────────────────────────────────

_PLAIN = ("id", "match_id", "ord", "label", "filename", "storage", "size_bytes", "origin", "origin_note", "status", "error", "duration_s",
          "usable_until_s", "width", "height", "rotation", "codec", "pix_fmt", "has_audio", "fps_avg", "is_vfr", "n_frames",
          "sync_ref_asset_id", "sync_offset_s", "sync_drift", "sync_points")


def asset_view(asset: db.Row) -> dict[str, Any]:
    """VideoAsset de types.ts."""
    base, p, proxy, thumbs = f"/api/assets/{asset['id']}", asset["probe"], asset["proxy"], asset["thumbs"]
    # `v` cambia al volver a preparar el vídeo: el navegador puede guardar los archivos sin quedarse con uno viejo.
    v, indexed = p.get("built"), p.get("built") is not None
    source = "proxy" if proxy else "original" if indexed and probe.browser_plays(asset) else None
    return {
        **{k: asset[k] for k in _PLAIN},
        "proxy": {k: proxy[k] for k in ("width", "height", "n_frames", "max_drift_s", "verified")} if proxy else None,
        "play_url": f"{base}/play?v={v}-{source}" if source else None,
        "play_source": source,
        "poster_url": f"{base}/poster?v={v}" if thumbs else None,
        "sprite": {"url": f"{base}/sprite?v={v}", "cols": thumbs["sprite_cols"], "rows": thumbs["sprite_rows"],
                   **{k: thumbs[k] for k in ("tile_w", "tile_h", "interval_s", "count")}} if thumbs and thumbs.get("count") else None,
        "frames_url": f"{base}/frames?v={v}" if indexed else None,
        "notices": p.get("notices", []),
    }
