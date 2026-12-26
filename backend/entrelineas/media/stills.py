"""Imágenes sueltas: fotograma exacto del original, póster y tira de miniaturas."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import av
import numpy as np
from PIL import Image

from . import ffmpeg, index
from .proxy import picture_filters, size_for

TILE_H, SPRITE_COLS, MAX_TILES = 90, 20, 400
INTERVALS = (1, 2, 5, 10, 15, 20, 30, 60, 120, 300)


def original_frame(src: Path, info: dict[str, Any], times: np.ndarray, t: float, width: int | None = None) -> bytes:
    """El fotograma del ORIGINAL que se ve en `t`, derecho, en JPEG. Sin `width`, a resolución completa."""
    k = index.frame_at(times, t)
    seek: list[str] = []
    exact: list[str] = []
    if info["probe"]["container"] == "mpegts":      # su búsqueda es aproximada: se empieza antes y se elige el fotograma por su PTS
        seek, exact = ["-copyts", *index.seek_before(src, info, float(times[k]), 0.0)], [f"trim=start_pts={index.to_pts(float(times[k]), info)}"]
    elif k > 0:
        # Buscar entre el fotograma anterior y el pedido deja fuera cualquier duda de redondeo.
        middle = float(times[k - 1] + times[k]) / 2 + info["start_pts"] * info["time_base_num"] / info["time_base_den"]
        seek = ["-ss", f"{max(0.0, middle - info['probe']['container_start_s']):.6f}"]
    w, h = info["width"], info["height"]
    if width and width < w:
        w, h = size_for(w, h, max(2, round(h * width / w)))
    return ffmpeg.capture([
        *ffmpeg.source(src, *seek), "-map", f"0:{info['probe']['stream']}", "-frames:v", "1",
        # JPEG se lee siempre con la matriz BT.601 y rango completo.
        "-vf", ",".join([*exact, *picture_filters(info, w, h), "scale=out_color_matrix=bt601:out_range=pc", "format=yuvj444p"]),
        "-c:v", "mjpeg", "-q:v", "2", "-f", "image2pipe", "pipe:1"])


def thumbnails(video: Path, duration: float, out_dir: Path, *, on_progress: ffmpeg.Progress | None = None) -> dict[str, Any]:
    """Póster y tira de miniaturas a partir de la copia de reproducción, que tiene un fotograma clave cada medio segundo.

    La casilla i enseña el último fotograma clave anterior a `i · interval_s`: como mucho medio segundo antes.
    """
    interval = next((s for s in INTERVALS if duration / s <= MAX_TILES), math.ceil(duration / MAX_TILES))
    count = max(1, math.ceil(duration / interval))
    cols = min(SPRITE_COLS, count)
    rows = math.ceil(count / cols)
    with av.open(str(video)) as container:
        stream = container.streams.video[0]
        stream.codec_context.skip_frame = "NONKEY"
        assert stream.time_base is not None
        tile_w, tile_h = size_for(stream.codec_context.width, stream.codec_context.height, TILE_H)
        sheet = Image.new("RGB", (cols * tile_w, rows * tile_h))

        def key_frame(t: float) -> av.VideoFrame | None:
            container.seek(round(t / stream.time_base), stream=stream, backward=True)
            return next(container.decode(stream), None)

        for i in range(count):
            frame = key_frame(i * interval)
            if frame is not None:
                sheet.paste(frame.to_image(width=tile_w, height=tile_h), (i % cols * tile_w, i // cols * tile_h))
            if on_progress:
                on_progress((i + 1) / count)
        poster = key_frame(min(duration * 0.1, 60.0))
        if poster is not None:
            w, h = size_for(poster.width, poster.height, 480)
            poster.to_image(width=w, height=h).save(out_dir / "poster.jpg", quality=82)
    sheet.save(out_dir / "sprite.jpg", quality=72)
    return {"sprite_cols": cols, "sprite_rows": rows, "tile_w": tile_w, "tile_h": tile_h, "interval_s": interval, "count": count}
