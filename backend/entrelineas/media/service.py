"""Vídeos de un partido: dónde está cada archivo, cómo se registra uno nuevo y cómo se enseña en la API."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import sqlite3
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from .. import db, journal
from ..clocks import is_montage
from ..config import Settings
from ..errors import AppError, Conflict
from ..ids import new_id
from ..jobs import core
from . import index, probe

EXTENSIONS = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".mts", ".m2ts", ".ts", ".avi"}
SPARE_BYTES = 1024**3  # hueco que se deja libre: la base de datos y la copia de reproducción también escriben


# ── Archivos ─────────────────────────────────────────────────────────────────────────────────


def home(settings: Settings, asset: db.Row) -> Path:
    """Carpeta propia del vídeo: original si es copiado, índice, copia de reproducción y miniaturas."""
    return settings.media_dir / asset["match_id"] / asset["id"]


def _stored(settings: Settings, asset: db.Row) -> Path:
    return Path(asset["original_path"]) if asset["storage"] == "linked" else settings.resolve(asset["original_path"])


def find_original(settings: Settings, asset: db.Row) -> Path:
    """Dónde está el original, sin comprobar que siga siendo el que se importó. Solo para volver a prepararlo."""
    path = _stored(settings, asset)
    if not path.is_file():
        raise AppError("original_no_encontrado", GONE, {"asset_id": asset["id"]}, status=409)
    return path


def original_path(settings: Settings, asset: db.Row) -> Path:
    """El original, con la seguridad de que es el que se etiquetó: un archivo enlazado lo puede sobrescribir cualquiera."""
    path = find_original(settings, asset)
    if asset["storage"] == "linked" and _replaced(path, asset):
        raise AppError("original_cambiado", CHANGED, {"asset_id": asset["id"]}, status=409)
    return path


GONE = ("No encuentro el vídeo original. Si está en un disco externo, conéctalo; si lo moviste o le cambiaste el nombre, vuelve a "
        "importarlo en este partido: lo que etiquetaste se conserva.")
CHANGED = ("El archivo enlazado ha cambiado desde que lo importaste. Vuelve a dejar el vídeo original en su sitio o, si el bueno es el de ahora, "
           "vuelve a prepararlo y comprueba que las etiquetas siguen cayendo en su sitio.")


def _replaced(path: Path, asset: db.Row, *, hashing: bool = True) -> bool:
    """¿Hay otro contenido en la ruta de un vídeo enlazado? Solo se lee entero si la fecha no es la que se apuntó."""
    now = path.stat()
    if now.st_size != asset["size_bytes"]:
        return True
    if now.st_mtime_ns == asset["linked_mtime_ns"] or not asset["sha256"] or not hashing:
        return False
    return _fingerprint(path, now.st_size, now.st_mtime_ns) != asset["sha256"]


@lru_cache(maxsize=256)
def _fingerprint(path: Path, size: int, mtime_ns: int) -> str:
    """sha256 de un archivo. Tamaño y fecha son parte de la clave: si cambian, se vuelve a leer."""
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _link_notice(asset: db.Row) -> list[dict[str, str]]:
    """Aviso de que el archivo enlazado ya no está o es otro, para saberlo antes de pedir un clip."""
    if asset["storage"] != "linked":
        return []
    path = Path(asset["original_path"])
    if not path.is_file():
        return [{"code": "original_no_encontrado", "message": GONE}]
    return [{"code": "original_cambiado", "message": CHANGED}] if _replaced(path, asset, hashing=False) else []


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
        raise AppError("sin_espacio", f"No cabe en el disco: hacen falta {gigabytes(needed + SPARE_BYTES)} GB y quedan {gigabytes(free)} GB. "
                       "Libera espacio o enlaza el vídeo sin copiarlo.", {"needed": needed, "free": free}, status=507)


def disk_full() -> AppError:
    return AppError("sin_espacio", "Se ha llenado el disco mientras se guardaba el vídeo. Libera espacio y vuelve a intentarlo.", status=507)


def gigabytes(n: int) -> str:
    return f"{n / 1024**3:.1f}".replace(".", ",")


# ── Alta y baja ──────────────────────────────────────────────────────────────────────────────


def register_asset(conn: sqlite3.Connection, settings: Settings, match_id: str, path: Path, *, filename: str, storage: str,
                   origin: str = "personal", origin_note: str = "", label: str = "", recorded_with: str = "", material: str = "") -> db.Row:
    """Comprueba que es un vídeo, lo da de alta y encola su preparación. Devuelve la fila de `video_assets`.

    Un archivo que ya esté en la carpeta temporal de la aplicación (una subida) se mueve; cualquier otro se copia dentro
    del trabajo, con progreso, o solo se enlaza si `storage` es "linked".
    """
    db.get(conn, "matches", match_id)
    path = Path(path).resolve(strict=True)
    info = probe.inspect(path)
    stat = path.stat()
    size, moved = stat.st_size, _moved(conn, settings, match_id, path, stat)
    asset_id = moved["id"] if moved else new_id("video_assets")
    payload: dict[str, Any] = {"asset_id": asset_id}
    if storage == "linked":
        original = str(path)
    else:
        suffix = Path(filename).suffix.lower()
        target = settings.media_dir / match_id / asset_id / f"original{suffix if suffix in EXTENSIONS else '.mp4'}"
        original = target.relative_to(settings.data_dir).as_posix()
        if path.is_relative_to(settings.tmp_dir.resolve()):
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(path, target)
        else:
            require_space(settings, size)
            payload["source"] = str(path)
    where = {"filename": display_name(filename), "storage": storage, "original_path": original, "size_bytes": size,
             "linked_mtime_ns": stat.st_mtime_ns if storage == "linked" else None}
    if moved:
        if _incomplete(settings, moved):    # se prepara desde cero: hasta entonces no hay copia ni miniaturas que enseñar
            where |= {"status": "pending", "error": None, "proxy": None, "thumbs": None, "probe": {k: v for k, v in moved["probe"].items() if k != "built"}}
        row = db.update(conn, "video_assets", asset_id, where)
        if "source" in payload or row["status"] not in ("ready", "partial"):
            core.enqueue(conn, "ingest", payload, match_id=match_id, asset_id=asset_id, dedupe_key=f"ingest:{asset_id}")
        return row
    with db.tx(conn):
        last = db.one(conn, "SELECT max(ord) AS n FROM video_assets WHERE match_id=?", (match_id,))["n"]
        row = db.insert(conn, "video_assets", {
            **info, **where, "id": asset_id, "match_id": match_id, "ord": 0 if last is None else last + 1, "label": label,
            "origin": origin, "origin_note": origin_note, "recorded_with": recorded_with, "material": material, "duration_s": info["probe"]["declared_duration_s"]})
        core.enqueue(conn, "ingest", payload, match_id=match_id, asset_id=asset_id, dedupe_key=f"ingest:{asset_id}")
    return row


def _moved(conn: sqlite3.Connection, settings: Settings, match_id: str, path: Path, stat: os.stat_result) -> db.Row | None:
    """El vídeo de este partido que ha perdido su original y es este mismo archivo: se le dice dónde está ahora en vez de crear
    otro sin sus etiquetas. Pasa con un enlazado que se ha movido y con uno copiado al recuperar una copia de seguridad sin
    vídeos. La huella solo se calcula si el tamaño coincide."""
    for a in db.rows(conn, "SELECT * FROM video_assets WHERE match_id=? AND size_bytes=? AND sha256 IS NOT NULL ORDER BY ord", (match_id, stat.st_size)):
        if not _stored(settings, a).is_file() and _fingerprint(path, stat.st_size, stat.st_mtime_ns) == a["sha256"]:
            return a
    return None


def _incomplete(settings: Settings, asset: db.Row) -> bool:
    """¿Falta en disco algo de lo que la base da por preparado? Una copia de seguridad sin vídeos trae la fila, pero no sus archivos."""
    made = [*(["index.f64"] if asset["probe"].get("built") is not None else []), *(["proxy.mp4"] if asset["proxy"] else []),
            *(["poster.jpg", "sprite.jpg"] if asset["thumbs"] else [])]
    return any(not (home(settings, asset) / name).is_file() for name in made)


def delete_asset(conn: sqlite3.Connection, settings: Settings, asset: db.Row) -> None:
    """Borra el vídeo, lo que cuelga de él y sus archivos. Un original enlazado no se toca."""
    idle = [r["id"] for r in db.rows(conn, "SELECT id FROM jobs WHERE asset_id=? AND status<>'running'", (asset["id"],))]
    with db.tx(conn):
        # Un trabajo en marcha se desliga antes de borrar: así ve la cancelación en vez de quedarse sin su propia fila.
        conn.execute("UPDATE jobs SET cancel_requested=1, asset_id=NULL WHERE asset_id=? AND status='running'", (asset["id"],))
        conn.execute("UPDATE video_assets SET sync_offset_s=NULL, sync_drift=0, sync_points='[]' WHERE sync_ref_asset_id=?", (asset["id"],))
        db.delete(conn, "video_assets", asset["id"])
        journal.bump(conn, asset["match_id"])
    # Lo que dejó a medias un trabajo que falló se guardaba para reintentarlo; uno en marcha limpia lo suyo al parar.
    for folder in (home(settings, asset), *(settings.tmp_dir / i for i in idle)):
        shutil.rmtree(folder, ignore_errors=True)


# ── Forma de la API ──────────────────────────────────────────────────────────────────────────

_PLAIN = ("id", "match_id", "ord", "label", "filename", "storage", "size_bytes", "origin", "origin_note", "recorded_with", "material", "status", "error", "duration_s",
          "usable_until_s", "width", "height", "rotation", "codec", "pix_fmt", "has_audio", "fps_avg", "is_vfr", "n_frames",
          "sync_ref_asset_id", "sync_offset_s", "sync_drift", "sync_points")


MONTAGE_NOTICE = {"code": "montaje", "message": "Este vídeo tiene cortes, así que su tiempo no es el del partido. Solo dan minuto los tramos de juego en los que "
                  "digas en qué minuto empiezan; en los demás se enseña el tiempo del vídeo. Lo etiquetado no cambia."}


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
        "notices": [*p.get("notices", []), *_link_notice(asset), *([MONTAGE_NOTICE] if is_montage(asset) else [])],
    }
