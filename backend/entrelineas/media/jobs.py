"""Preparación de un vídeo recién importado.

Etapas: copiar → comprobar → huella → indice → copia → miniaturas. Cada una publica su resultado al terminar, así que un
trabajo interrumpido sigue por la que faltaba. Si la copia de reproducción falla, el vídeo queda `partial` y se dice
qué se puede hacer con él.
"""

from __future__ import annotations

import errno
import hashlib
import os
import shutil
import time
from pathlib import Path
from typing import Any

import numpy as np

from .. import db
from ..clocks import fmt
from ..errors import AppError
from ..jobs import core
from ..jobs.core import Canceled, JobContext, job
from . import ffmpeg, index, probe, proxy, service, stills

PIPELINE = 1          # subir si cambia el resultado de la preparación: lo ya hecho deja de reutilizarse
PROXY_BYTES_S = 400_000
DERIVED = ("index.f64", "proxy.mp4", "poster.jpg", "sprite.jpg")


@job("ingest", lane="media")
def ingest(ctx: JobContext) -> dict[str, Any]:
    asset_id = ctx.payload["asset_id"]
    ctx.check(force=True)
    db.update(ctx.conn, "video_assets", asset_id, {"status": "processing", "error": None})
    try:
        _prepare(ctx, asset_id)
    except Canceled:
        _stopped(ctx, asset_id, "cancelado", "Cancelaste la preparación del vídeo.")
        raise
    except AppError as exc:
        ctx.check(force=True)  # si borraron el vídeo mientras tanto, esto es una cancelación y no un fallo
        _stopped(ctx, asset_id, exc.code, exc.message)
        raise
    except Exception:
        _stopped(ctx, asset_id, "inesperado", "La preparación del vídeo falló por un error inesperado.")
        raise
    if "cuts" in core.load_registry():
        core.enqueue(ctx.conn, "cuts", {"asset_id": asset_id}, match_id=ctx.job["match_id"], asset_id=asset_id, dedupe_key=f"cuts:{asset_id}")
    done = db.get(ctx.conn, "video_assets", asset_id)
    _measure(ctx, done)
    return {"status": done["status"], "n_frames": done["n_frames"], "verified": bool((done["proxy"] or {}).get("verified"))}


def _measure(ctx: JobContext, asset: db.Row) -> None:
    folder = service.home(ctx.settings, asset)
    made = [p for name in DERIVED if (p := folder / name).is_file()]
    ctx.measure(video_s=asset["duration_s"], resolution=f"{asset['width']}x{asset['height']}", bytes_in=asset["size_bytes"],
                bytes_out=sum(p.stat().st_size for p in made) + (asset["size_bytes"] if asset["storage"] == "copied" else 0),
                reused="copia" not in {s["name"] for s in ctx.meter.data["stages"]})


def _stopped(ctx: JobContext, asset_id: str, code: str, message: str) -> None:
    asset = db.find(ctx.conn, "video_assets", asset_id)
    if asset is None:  # borrado mientras se preparaba
        return
    status, usable = _what_is_left(asset)
    db.update(ctx.conn, "video_assets", asset_id, {"status": status, "error": {"code": code, "message": message, "usable": usable}})


def _what_is_left(asset: db.Row) -> tuple[str, str]:
    source = service.asset_view(asset)["play_source"]
    if source == "proxy":
        return "partial", "La copia de reproducción anterior sigue disponible: puedes ver, etiquetar y exportar."
    if source == "original":
        return "partial", "El navegador puede abrir el original: puedes ver, etiquetar y exportar clips. No hay miniaturas y buscar puede ir más lento."
    return "error", "Lo que hayas etiquetado se conserva, pero ahora mismo este vídeo no se puede ver. Vuelve a prepararlo o conviértelo a MP4 (H.264)."


# ── Etapas ───────────────────────────────────────────────────────────────────────────────────


def _prepare(ctx: JobContext, asset_id: str) -> None:
    conn, settings = ctx.conn, ctx.settings
    asset = db.get(conn, "video_assets", asset_id)
    folder = service.home(settings, asset)
    folder.mkdir(parents=True, exist_ok=True)

    copied = "source" in ctx.payload
    if copied:
        with ctx.stage("copiar", 0.0, 0.1, "Copiando el vídeo a la carpeta de datos") as done:
            target = settings.resolve(asset["original_path"])
            if not (done and target.is_file()):
                asset = db.update(conn, "video_assets", asset_id, {"sha256": _copy(ctx, Path(ctx.payload["source"]), target)})

    with ctx.stage("comprobar", 0.1 if copied else 0.0, 0.11, "Comprobando el archivo"):
        src = service.find_original(settings, asset)
        info = probe.inspect(src)
        ctx.measure(video_s=info["probe"]["declared_duration_s"], resolution=f"{info['width']}x{info['height']}")

    with ctx.stage("huella", 0.11, 0.18, "Calculando la huella del archivo") as done:
        stat, before = src.stat(), asset["sha256"]
        size, dated = stat.st_size, stat.st_mtime_ns if asset["storage"] == "linked" else None
        if not (before and (done or copied) and (size, dated) == (asset["size_bytes"], asset["linked_mtime_ns"])):
            asset = db.update(conn, "video_assets", asset_id, {"sha256": _digest(ctx, src), "size_bytes": size, "linked_mtime_ns": dated})
            if before and before != asset["sha256"]:  # solo puede pasar con un original enlazado
                info["probe"]["notices"] = [{"code": "original_cambiado", "message": "El archivo enlazado ha cambiado desde que lo importaste. "
                                             "Comprueba que las etiquetas siguen cayendo en su sitio."}]

    repeated = _repeated(ctx, asset)
    info["probe"]["notices"] = [*info["probe"].get("notices", []), *repeated]
    if _reuse(ctx, asset, folder, repeated):
        return

    with ctx.stage("indice", 0.18, 0.28, "Leyendo el instante de cada fotograma") as done:
        if done and (folder / "index.f64").is_file():
            asset, times = db.get(conn, "video_assets", asset_id), index.load(folder / "index.f64")
        else:
            asset, times = _index(ctx, asset, src, info, folder)

    with ctx.stage("copia", 0.28, 0.94, "Creando la copia de reproducción") as done:
        if not (done and asset["proxy"] and (folder / "proxy.mp4").is_file()):
            asset, times = _proxy(ctx, asset, src, times, folder)

    with ctx.stage("miniaturas", 0.94, 1.0, "Creando las miniaturas") as done:
        if asset["proxy"] and not (done and asset["thumbs"]):
            asset = _thumbs(ctx, asset, folder)

    if asset["probe"]["pending"] is None:
        status, error = "ready", None
    else:
        status, error = "partial", asset["probe"]["pending"]
    db.update(conn, "video_assets", asset_id, {"status": status, "error": error})


def _digest(ctx: JobContext, src: Path, out=None) -> str:
    """sha256 de `src`, escribiéndolo a la vez en `out` si se pide."""
    sha, size, read = hashlib.sha256(), max(1, src.stat().st_size), 0
    with src.open("rb") as f:
        while chunk := f.read(8 << 20):
            sha.update(chunk)
            if out:
                out.write(chunk)
            read += len(chunk)
            ctx.progress(read / size)
    return sha.hexdigest()


def _copy(ctx: JobContext, src: Path, target: Path) -> str:
    if not src.is_file() or src.resolve() != src:
        raise AppError("origen_no_encontrado", "El archivo que querías importar ya no está en su sitio. Vuelve a elegirlo.", status=409)
    service.require_space(ctx.settings, src.stat().st_size)
    part = ctx.tmp() / "original.part"
    try:
        with part.open("wb") as out:
            sha = _digest(ctx, src, out)
    except OSError as exc:
        part.unlink(missing_ok=True)
        if exc.errno == errno.ENOSPC:
            raise service.disk_full() from exc
        raise
    os.replace(part, target)
    return sha


def _repeated(ctx: JobContext, asset: db.Row) -> list[dict[str, str]]:
    other = db.one(ctx.conn, "SELECT * FROM video_assets WHERE match_id=? AND sha256=? AND id<>? ORDER BY ord", (asset["match_id"], asset["sha256"], asset["id"]))
    return [{"code": "duplicado", "message": f"Es el mismo archivo que «{other['label'] or other['filename']}», que ya estaba en este partido. "
             "Si no lo querías dos veces, borra uno."}] if other else []


def _reuse(ctx: JobContext, asset: db.Row, folder: Path, repeated: list[dict[str, str]]) -> bool:
    """El mismo archivo ya preparado con la misma versión: se aprovecha en vez de repetir minutos de cálculo."""
    if ctx.payload.get("force"):
        return False
    twin = db.one(ctx.conn, "SELECT * FROM video_assets WHERE sha256=? AND id<>? AND status IN ('ready','partial') AND proxy IS NOT NULL AND thumbs IS NOT NULL",
                  (asset["sha256"], asset["id"]))
    if twin is None or twin["probe"].get("pipeline") != PIPELINE or not twin["proxy"]["verified"]:
        return False
    origin = service.home(ctx.settings, twin)
    if not all((origin / name).is_file() for name in DERIVED):
        return False
    for name in DERIVED:
        part = ctx.tmp() / name
        part.unlink(missing_ok=True)
        try:
            os.link(origin / name, part)  # mismo contenido sin ocupar el doble
        except OSError:
            shutil.copyfile(origin / name, part)
        os.replace(part, folder / name)
    rel = folder.relative_to(ctx.settings.data_dir).as_posix()
    same = ("duration_s", "usable_until_s", "width", "height", "coded_width", "coded_height", "rotation", "codec", "pix_fmt", "has_audio",
            "time_base_num", "time_base_den", "start_pts", "fps_avg", "is_vfr", "n_frames", "status", "error")
    db.update(ctx.conn, "video_assets", asset["id"], {
        **{k: twin[k] for k in same},
        "probe": {**twin["probe"], "built": time.time_ns() // 1_000_000, "notices": [*(n for n in twin["probe"]["notices"] if n["code"] != "duplicado"), *repeated]},
        "proxy": {**twin["proxy"], "path": f"{rel}/proxy.mp4"}, "thumbs": {**twin["thumbs"], "poster": f"{rel}/poster.jpg", "sprite": f"{rel}/sprite.jpg"}})
    return True


def _index(ctx: JobContext, asset: db.Row, src: Path, info: dict[str, Any], folder: Path) -> tuple[db.Row, np.ndarray]:
    p, tick = info["probe"], info["time_base_num"] / info["time_base_den"]
    declared = p["declared_duration_s"]

    def progress(pts: int) -> None:
        if declared:
            ctx.progress((pts - info["start_pts"]) * tick / declared)

    first = index.first_decodable(src, info)
    pts, cut_short = index.scan(src, p["stream"], on_pts=progress, check=ctx.check)
    pts = pts[pts >= first]
    info["start_pts"] = int(pts[0]) if len(pts) else first
    times = index.to_seconds(pts, info)
    facts = index.describe(times, tick)
    notices = p.pop("notices")
    if p["hdr"]:
        converted = ffmpeg.hdr_filter() is not None
        notices.append({"code": "hdr", "message": f"Grabación HDR ({p['hdr']}). " + (
            "La copia de reproducción y los clips se convierten a color normal; el brillo puede variar un poco respecto al móvil." if converted else
            "Tu FFmpeg no sabe convertirla y los colores se verán apagados. No afecta al análisis. Para evitarlo, desactiva el vídeo HDR en la cámara del móvil.")})
    pending, usable_until = None, None
    if cut_short:
        usable_until = facts["duration_s"]
        promised = f"debería durar {fmt(declared)} y " if declared and declared > usable_until else ""
        pending = {"code": "video_cortado", "message": f"El archivo está incompleto: {promised}solo se puede leer hasta {fmt(usable_until)}. "
                   "Suele pasar cuando la copia desde el móvil o la tarjeta se interrumpe.",
                   "usable": f"Puedes ver, etiquetar y exportar hasta {fmt(usable_until)}. Si el original está completo en el dispositivo, vuelve a copiarlo."}
    part = ctx.tmp() / "index.f64"
    index.save(part, times)
    os.replace(part, folder / "index.f64")
    row = db.update(ctx.conn, "video_assets", asset["id"], {
        **info, **facts, "usable_until_s": usable_until,
        "probe": {**p, "pipeline": PIPELINE, "built": time.time_ns() // 1_000_000, "notices": notices, "pending": pending}})
    return row, times


def _proxy(ctx: JobContext, asset: db.Row, src: Path, times: np.ndarray, folder: Path) -> tuple[db.Row, np.ndarray]:
    # Nombre por intento: si el proceso anterior murió, nadie más escribe en este archivo.
    for old in ctx.tmp().glob("proxy.*.mp4"):
        old.unlink()
    part = ctx.tmp() / f"proxy.{ctx.job['attempts']}.mp4"
    try:
        service.require_space(ctx.settings, round(float(times[-1]) * PROXY_BYTES_S))
        made = proxy.build(src, part, asset, times, on_progress=ctx.progress, check=ctx.check)
        got = proxy.read_back(part, proxy.timescale(asset), ctx.check)
        if not len(got):
            raise AppError("copia_vacia", "La copia de reproducción salió sin imagen.")
    except AppError as exc:
        part.unlink(missing_ok=True)
        _, usable = _what_is_left(asset)
        return _pending(ctx, asset, {"code": "copia_fallida", "message": f"No se pudo crear la copia de reproducción. {exc.message}", "usable": usable}), times
    kept, drift = proxy.compare(times, got)
    if kept is not None and len(kept) < len(times):
        times = times[kept]
        index.save(ctx.tmp() / "index.f64", times)
        os.replace(ctx.tmp() / "index.f64", folder / "index.f64")
        asset = _drop_unreadable(ctx, asset, times, lost=asset["n_frames"] - len(times))
    os.replace(part, folder / "proxy.mp4")
    asset = db.update(ctx.conn, "video_assets", asset["id"], {"proxy": {
        **made, "path": (folder / "proxy.mp4").relative_to(ctx.settings.data_dir).as_posix(), "n_frames": len(got),
        "max_drift_s": round(drift, 6), "verified": kept is not None}})
    if kept is None:
        asset = _pending(ctx, asset, {
            "code": "copia_no_cuadra", "message": f"La copia de reproducción no coincide fotograma a fotograma con el original (original {len(times)}, copia {len(got)}).",
            "usable": f"Puedes ver y etiquetar, con un posible desfase de hasta {drift:.2f} s. Los clips se cortan siempre del original."})
    return asset, times


def _drop_unreadable(ctx: JobContext, asset: db.Row, times: np.ndarray, lost: int) -> db.Row:
    """Fotogramas dañados que ningún reproductor enseña: salen del índice para que siga siendo uno a uno."""
    facts = index.describe(times, asset["time_base_num"] / asset["time_base_den"])
    if asset["probe"]["interlaced"]:    # cada imagen puede venir en dos paquetes, uno por campo: solo falta algo si queda un hueco
        lost = int((np.rint(np.diff(times) / index.frame_step(times)) - 1).clip(0).sum())
    notices = asset["probe"]["notices"]
    notice = {"code": "fotogramas_danados", "message": ("Hay un fotograma dañado que no se puede ver." if lost == 1 else f"Hay {lost} fotogramas dañados que no se pueden ver.")
              + " El resto conserva su instante."}
    return db.update(ctx.conn, "video_assets", asset["id"], {
        **facts, "usable_until_s": facts["duration_s"] if asset["usable_until_s"] is not None else None,
        "probe": {**asset["probe"], "notices": [*notices, notice] if lost else notices}})


def _pending(ctx: JobContext, asset: db.Row, problem: dict[str, str]) -> db.Row:
    """Apunta un problema que no impide seguir. Si ya había otro (vídeo cortado), se cuentan los dos."""
    before = asset["probe"]["pending"]
    if before:
        problem = {"code": before["code"], "message": f"{before['message']} {problem['message']}", "usable": problem["usable"]}
    return db.update(ctx.conn, "video_assets", asset["id"], {"probe": {**asset["probe"], "pending": problem}})


def _thumbs(ctx: JobContext, asset: db.Row, folder: Path) -> db.Row:
    work = ctx.tmp()
    made = stills.thumbnails(folder / "proxy.mp4", asset["duration_s"], work, on_progress=ctx.progress)
    for name in ("poster.jpg", "sprite.jpg"):
        os.replace(work / name, folder / name)
    rel = folder.relative_to(ctx.settings.data_dir).as_posix()
    return db.update(ctx.conn, "video_assets", asset["id"], {"thumbs": {"poster": f"{rel}/poster.jpg", "sprite": f"{rel}/sprite.jpg", **made}})
