"""Trabajos que escriben los MP4: un clip o un montaje. Lo pedido viaja en la fila de `exports`."""

from __future__ import annotations

import hashlib
import os
import shutil
from pathlib import Path
from typing import Any

from .. import db
from ..errors import AppError
from ..jobs.core import Canceled, JobContext, job
from . import clip, exports, service

BYTES_S = 12_000_000  # holgura por segundo de clip: la copia intermedia va casi sin comprimir


@job("export_clip", lane="export")
@job("export_montage", lane="export")
def export(ctx: JobContext) -> dict[str, Any]:
    row = db.find(ctx.conn, "exports", ctx.payload["export_id"])
    if row is None:  # la borraron mientras esperaba
        raise Canceled()
    asked = row["params"]["clips"]
    service.require_space(ctx.settings, round(max(c["t_end"] - c["t_start"] for c in asked) * BYTES_S))
    ctx.measure(video_s=round(sum(c["t_end"] - c["t_start"] for c in asked), 3))
    out, target = ctx.tmp() / "salida.mp4", ctx.settings.exports_dir / exports.stored_name(row)
    with ctx.stage("video", 0.0, 0.98, "Escribiendo el vídeo"):
        try:
            result = _write(ctx, row, asked, out)
        except BaseException:
            shutil.rmtree(ctx.tmp())  # nada de esto sirve para otro intento, y puede ocupar mucho
            raise
        if not result["n_frames"]:
            raise AppError("exportacion_vacia", "La exportación salió sin imagen. Puede que el vídeo original esté dañado en ese tramo.")
    with ctx.stage("guardar", 0.98, 1.0, "Guardando el archivo"):
        with out.open("rb") as f:
            sha = hashlib.file_digest(f, "sha256").hexdigest()
        ctx.measure(bytes_out=out.stat().st_size)
        with db.tx(ctx.conn):
            if db.find(ctx.conn, "exports", row["id"]) is None:
                raise Canceled()
            os.replace(out, target)
            db.update(ctx.conn, "exports", row["id"], {
                "status": "done", "path": target.relative_to(ctx.settings.data_dir).as_posix(), "size_bytes": target.stat().st_size, "sha256": sha, "result": result})
    return {"export_id": row["id"], "verified": result["verified"]}


def _write(ctx: JobContext, row: db.Row, asked: list[dict[str, Any]], out: Path) -> dict[str, Any]:
    from . import render  # arrastra PyAV y Pillow: solo cuando toca exportar

    settings, titles = ctx.settings, row["params"]["titles"]
    options = {"title": row["title"], "comment": " | ".join(dict.fromkeys(f"{c['origin']} ({c['t_start']:.2f}–{c['t_end']:.2f} s del vídeo)" for c in asked))[:900],
               "on_progress": ctx.progress, "check": ctx.check}
    shots = []
    for c in asked:
        asset = db.get(ctx.conn, "video_assets", c["asset_id"])
        card = (c["title"], c["origin"], c["comment"]) if titles or c["render"].get("title_card") else ()
        shots.append(render.Shot(
            service.original_path(settings, asset), asset, service.load_times(settings, asset), c["t_start"], c["t_end"], c["render"], card,
            _annotations(ctx, c), _path(ctx, c)))
    if row["kind"] == "clip" and render.is_plain(shots[0].render) and not shots[0].card:
        s = shots[0]
        return clip.cut(s.src, out, s.t_start, s.t_end, s.asset, audio=s.sound, times=s.times, **options)
    return render.compose(shots, out, ctx.tmp(), **options)


def _annotations(ctx: JobContext, c: dict[str, Any]) -> list[db.Row]:
    if not c["render"].get("annotations"):
        return []
    return db.rows(ctx.conn, "SELECT * FROM annotations WHERE asset_id=? AND t_start<? AND t_end>? ORDER BY t_start, created_at", (c["asset_id"], c["t_end"], c["t_start"]))


def _path(ctx: JobContext, c: dict[str, Any]) -> dict[str, Any] | None:
    """Ruta confirmada del jugador al que hay que seguir o marcar. None si no hay jugador o no hay pistas."""
    r = c["render"]
    player_id = r.get("follow_player_id") or c["player_id"]
    if not player_id or not (r.get("follow_player_id") or (r.get("highlight") or "none") != "none"):
        return None
    from ..vision.paths import player_paths

    return next((p for p in player_paths(ctx.conn, c["match_id"], player_id, c["asset_id"]) if len(p["samples"])), None)
