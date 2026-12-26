"""Corte exacto de un clip a partir del ORIGINAL, recodificando.

Un clip contiene los fotogramas con t_start <= t < t_end, con las distancias reales entre ellos (también en frecuencia
variable). El primero queda en el instante 0 y el audio se corta en ese mismo punto. La salida se vuelve a leer y se
compara con el índice antes de darla por buena.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from ..errors import AppError
from . import ffmpeg, index, probe, proxy

PREROLL_S = 1.0  # se empieza a leer un poco antes para que el audio ya venga descodificado en el corte


def cut(src: Path, dst: Path, t_start: float, t_end: float, asset: dict[str, Any], *, audio: bool = True,
        on_progress: ffmpeg.Progress | None = None, check: ffmpeg.Check | None = None, times: np.ndarray | None = None,
        title: str = "", comment: str = "", master: bool = False) -> dict[str, Any]:
    """Escribe el clip en `dst` y devuelve ExportItem.result.

    `times` es el índice del vídeo; si falta se lee del archivo. `master` da una copia intermedia casi sin pérdida, con
    audio PCM estéreo a 48 kHz, para dibujar encima (render.py): va en contenedor MOV.
    """
    info = asset if (asset.get("probe") or {}).get("stream") is not None else {**asset, **probe.inspect(src)}
    if times is None:
        times = index.read_times(src, info)
    i, j = index.between(times, t_start, t_end)
    if i >= j:
        raise AppError("clip_vacio", "Entre el inicio y el fin del clip no hay ningún fotograma del vídeo. Alarga el clip o muévelo.",
                       {"t_start": t_start, "t_end": t_end})
    wanted = times[i:j]
    first = float(wanted[0])
    duration = min(t_end, float(times[-1]) + index.frame_step(times)) - first
    p, first_pts = info["probe"], index.to_pts(first, info)
    origin_s = first_pts * info["time_base_num"] / info["time_base_den"]
    lead = origin_s - p["container_start_s"] - PREROLL_S
    args = ["-copyts", *ffmpeg.source(src, *(["-ss", f"{lead:.6f}"] if lead > 0 else [])), "-map", f"0:{p['stream']}",
            "-vf", ",".join([f"trim=start_pts={first_pts}:end_pts={index.to_pts(float(wanted[-1]), info) + 1}", "setpts=PTS-STARTPTS",
                             *proxy.picture_filters(info, proxy.even(info["width"]), proxy.even(info["height"]))]),
            *proxy.video_output(info), *(["-preset", "ultrafast", "-crf", "8"] if master else ["-preset", "fast", "-crf", "19"])]
    if audio and p["audio_stream"] is not None:
        codec = ["-c:a", "pcm_s16le"] if master else ["-c:a", "aac", "-b:a", "160k"]
        args += ["-map", f"0:{p['audio_stream']}", *codec, "-ac", "2", "-ar", "48000",
                 "-af", f"atrim=start={origin_s!r}:end={origin_s + duration!r},asetpts=PTS-({origin_s!r})/TB,"
                        f"aresample=48000:async=1:first_pts=0,apad=whole_dur={duration!r},atrim=end={duration!r}"]
    # Los metadatos del móvil incluyen a veces la posición GPS: un clip para compartir no los lleva.
    args += ["-map_metadata", "-1", "-map_chapters", "-1", "-metadata", f"title={title}", "-metadata", f"comment={comment}",
             "-movflags", "+faststart", "-f", "mov" if master else "mp4", ffmpeg.target(dst)]
    ffmpeg.run(args, total_s=duration, on_progress=on_progress, check=check)
    return {**verify(dst, wanted - first, proxy.timescale(info), check), "first_t": first, "last_t": float(wanted[-1]), "duration_s": round(duration, 6)}


def verify(path: Path, expected: np.ndarray, timescale: int, check: ffmpeg.Check | None = None) -> dict[str, Any]:
    """Cuenta los fotogramas escritos y comprueba que cada uno está en su instante."""
    got = proxy.read_back(path, timescale, check)
    ok = len(got) == len(expected) and float(np.abs(got - expected).max(initial=0)) <= proxy.MAX_DRIFT_S
    return {"n_frames": len(got), "expected_frames": len(expected), "verified": bool(ok)}
