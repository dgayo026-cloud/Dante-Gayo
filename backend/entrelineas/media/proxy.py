"""Copia de reproducción: los mismos fotogramas y los mismos instantes que el original, en algo que el navegador abra.

Tres decisiones la hacen fiable para etiquetar: un fotograma de salida por cada uno de entrada (sin convertir la
frecuencia), una base de tiempo múltiplo exacto de la original, y el primer fotograma siempre en el instante 0
—el audio se rellena o se recorta para seguir alineado con él—.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from . import ffmpeg, index

MAX_HEIGHT = 720
MAX_DRIFT_S = 0.001


def timescale(info: dict[str, Any]) -> int:
    """Base de tiempo de salida: múltiplo de la original, para no redondear ningún instante, y nunca por debajo de 1/10000."""
    den = info["time_base_den"]
    return den * -(-10_000 // den)


def even(value: float) -> int:
    """H.264 con 4:2:0 exige dimensiones pares."""
    return max(2, round(value / 2) * 2)


def size_for(width: int, height: int, max_height: int) -> tuple[int, int]:
    scale = min(1.0, max_height / height)
    return even(width * scale), even(height * scale)


def picture_filters(info: dict[str, Any], width: int, height: int) -> list[str]:
    """De la imagen girada del original a píxel cuadrado, 8 bits y color estándar."""
    scale = [f"scale={width}:{height}", "setsar=1"]
    if info["probe"].get("interlaced"):     # videocámara 1080i: sin esto, lo que se mueve sale con dientes de sierra
        scale.insert(0, "bwdif=mode=send_frame:deint=interlaced")
    # Sin este paso el HDR del móvil se ve lavado en pantallas normales. Se reduce antes para que cueste menos.
    how = ffmpeg.hdr_filter() if info["probe"].get("hdr") else None
    if how == "zscale":
        scale += ["zscale=t=linear:npl=100", "format=gbrpf32le", "zscale=p=bt709", "tonemap=tonemap=hable:desat=0", "zscale=t=bt709:m=bt709:r=tv"]
    elif how == "scale":
        scale.append("scale=out_primaries=bt709:out_transfer=bt709:out_color_matrix=bt709:out_range=tv")
    return [*scale, "format=yuv420p"]


def video_output(info: dict[str, Any], step_s: float) -> list[str]:
    """Opciones de salida que conservan cada instante. Sin fotogramas B el primero no necesita desplazarse.

    `step_s`: lo que dura el último fotograma, que no tiene otro detrás que lo diga.
    """
    scale = timescale(info)
    return [*ffmpeg.passthrough(), "-enc_time_base", f"1/{scale}", "-video_track_timescale", str(scale), "-c:v", "libx264", "-bf", "0",
            *ffmpeg.frame_duration(round(step_s * scale))]


def build(src: Path, dst: Path, info: dict[str, Any], times: np.ndarray, *, on_progress: ffmpeg.Progress | None = None,
          check: ffmpeg.Check | None = None) -> dict[str, Any]:
    """Crea la copia en `dst`. Devuelve los datos de `video_assets.proxy` sin comprobar (ver `compare`)."""
    width, height = size_for(info["width"], info["height"], MAX_HEIGHT)
    duration = float(times[-1]) + index.frame_step(times)
    p, num, den = info["probe"], info["time_base_num"], info["time_base_den"]
    args = ["-copyts", *ffmpeg.source(src), "-map", f"0:{p['stream']}",
            "-vf", ",".join([f"setpts=PTS-{info['start_pts']}" if info["start_pts"] >= 0 else f"setpts=PTS+{-info['start_pts']}", *picture_filters(info, width, height)]),
            *video_output(info, index.frame_step(times)), "-preset", "veryfast", "-crf", "24", "-maxrate", "6M", "-bufsize", "12M",
            "-force_key_frames", "expr:gte(t,n_forced*0.5)", "-sc_threshold", "0"]
    if p["audio_stream"] is not None:
        start_s = info["start_pts"] * num / den
        args += ["-map", f"0:{p['audio_stream']}", "-c:a", "aac", "-b:a", "128k", "-ac", "2",
                 "-af", f"asetpts=PTS-({start_s!r})/TB,aresample=48000:async=1:first_pts=0,atrim=end={duration!r}"]
    # Los metadatos del móvil incluyen a veces la posición GPS: no pasan a las copias.
    ffmpeg.run([*args, "-map_metadata", "-1", "-movflags", "+faststart", "-f", "mp4", ffmpeg.target(dst)],
               total_s=duration, on_progress=on_progress, check=check)
    return {"width": width, "height": height, "codec": "h264"}


def read_back(path: Path, scale: int, check: ffmpeg.Check | None = None) -> np.ndarray:
    """Instantes de los fotogramas de un archivo hecho por esta aplicación, en segundos absolutos."""
    pts, _ = index.scan(path, 0, check=check)
    return pts / scale


def compare(expected: np.ndarray, got: np.ndarray) -> tuple[np.ndarray | None, float]:
    """Empareja los fotogramas escritos con los del índice.

    Devuelve qué fotogramas del índice están en la copia y la deriva máxima en segundos. None si la copia no se
    corresponde con el índice (sobran fotogramas o están en otro instante).
    """
    if not len(got) or not len(expected):
        return None, float("inf")
    right = np.clip(np.searchsorted(expected, got), 0, len(expected) - 1)
    left = np.maximum(right - 1, 0)
    nearest = np.where(np.abs(expected[left] - got) <= np.abs(expected[right] - got), left, right)
    drift = float(np.abs(expected[nearest] - got).max())
    matched = np.unique(nearest)
    ok = drift <= MAX_DRIFT_S and len(matched) == len(got) and matched[0] == 0
    return (matched if ok else None), drift
