"""Índice temporal: instante de presentación de cada fotograma del original.

Se guarda como float64 little-endian (`index.f64`), en segundos desde el primer fotograma. Es la referencia para
buscar, avanzar fotograma a fotograma y comprobar cada copia y cada clip.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from ..intervals import EPS
from . import ffmpeg
from .probe import NotUsable

CUT_SHORT = ("partial file", "File ended prematurely")  # así lo dicen los lectores de MP4 y de MKV


def scan(path: Path, stream: int = 0, *, on_pts: Callable[[int], None] | None = None, check: ffmpeg.Check | None = None) -> tuple[np.ndarray, bool]:
    """PTS (en unidades de la base de tiempo) de los fotogramas que se presentan, ordenados, y si al archivo le falta el final.

    Los que una lista de edición deja fuera (vídeos recortados en el móvil) llevan la marca D: el reproductor no los enseña.
    """
    shown: list[int] = []

    def line(text: str) -> None:
        pts, _, flags = text.partition(",")
        if pts.lstrip("-").isdigit() and "D" not in flags:
            shown.append(int(pts))
            if on_pts and len(shown) % 2000 == 0:
                on_pts(int(pts))

    _, err, _ = ffmpeg.probe(path, "-select_streams", str(stream), "-show_entries", "packet=pts,flags", "-of", "csv=p=0", on_line=line, check=check)
    return np.unique(np.array(shown, dtype=np.int64)), any(sign in err for sign in CUT_SHORT)


def first_decodable(path: Path, info: dict[str, Any]) -> int:
    """PTS del primer fotograma que FFmpeg llega a dibujar. Un archivo cortado sin recodificar puede empezar a mitad de un grupo."""
    try:
        out = ffmpeg.capture(["-copyts", *ffmpeg.source(path), "-map", f"0:{info['probe']['stream']}", "-frames:v", "1", *ffmpeg.passthrough(),
                              "-enc_time_base", f"{info['time_base_num']}/{info['time_base_den']}", "-f", "framecrc", "pipe:1"]).decode()
        return int(out.splitlines()[-1].split(",")[2])  # flujo, dts, pts, duración, tamaño, crc
    except (ffmpeg.FfmpegError, ValueError, IndexError) as exc:
        raise NotUsable("imagen_ilegible", "El vídeo se abre, pero no se puede descifrar ni un fotograma. Conviértelo a MP4 (H.264) y vuelve a importarlo.") from exc


def to_seconds(pts: np.ndarray, info: dict[str, Any]) -> np.ndarray:
    return (pts - info["start_pts"]) * info["time_base_num"] / info["time_base_den"]


def to_pts(t: float, info: dict[str, Any]) -> int:
    return info["start_pts"] + round(t * info["time_base_den"] / info["time_base_num"])


def seek_before(path: Path, info: dict[str, Any], t: float, margin: float) -> list[str]:
    """Opción de entrada para empezar a leer al menos `margin` segundos antes de `t`, con todo lo que hace falta para dibujar `t`.

    Los contenedores con índice buscan solos el fotograma clave anterior. MPEG-TS no lo tiene: la búsqueda cae en cualquier punto y
    las imágenes no salen hasta el siguiente fotograma clave, que puede ser posterior. Ahí se mira antes desde dónde hay uno.
    """
    p, at = info["probe"], info["start_pts"] * info["time_base_num"] / info["time_base_den"] + t
    wanted = to_pts(t, info)
    for back in (margin,) if p["container"] != "mpegts" else (max(margin, 3.0), 12.0, 60.0):
        lead = at - p["container_start_s"] - back
        if lead <= 0:
            break
        if p["container"] != "mpegts":
            return ["-ss", f"{lead:.6f}"]
        out, _, _ = ffmpeg.probe(path, "-select_streams", str(p["stream"]), "-read_intervals", f"{at - back:.6f}%{at + 1:.6f}",
                                 "-show_entries", "packet=pts,flags", "-of", "csv=p=0")
        if any(pts.lstrip("-").isdigit() and int(pts) <= wanted and flags.startswith("K") for pts, _, flags in (x.partition(",") for x in out.split())):
            return ["-ss", f"{lead:.6f}"]
    return []


def read_times(path: Path, info: dict[str, Any]) -> np.ndarray:
    """Índice leído directamente del archivo, para cuando todavía no hay `index.f64`."""
    pts, _ = scan(path, info["probe"]["stream"])
    return to_seconds(pts[pts >= info["start_pts"]], info)


def frame_step(times: np.ndarray) -> float:
    """Duración típica de un fotograma. Con uno solo no se puede medir: 1/25 s."""
    return float(np.median(np.diff(times))) if len(times) > 1 else 0.04


def describe(times: np.ndarray, tick_s: float) -> dict[str, Any]:
    """Frecuencia media y si es variable, medidas en los intervalos reales y no en lo que declara el archivo."""
    if len(times) < 2:
        return {"n_frames": len(times), "fps_avg": None, "is_vfr": None, "duration_s": frame_step(times)}
    steps, step = np.diff(times), frame_step(times)
    # Una base de tiempo gruesa (1/600 en el móvil) alterna intervalos que difieren en una unidad: eso no es variable.
    tolerance = max(1.5 * tick_s, 0.05 * step)
    return {"n_frames": len(times), "fps_avg": round((len(times) - 1) / float(times[-1] - times[0]), 4),
            "is_vfr": bool(np.abs(steps - step).max() > tolerance), "duration_s": round(float(times[-1]) + step, 6)}


def frame_at(times: np.ndarray, t: float) -> int:
    """Fotograma que se ve en `t`: el último con instante <= t."""
    return int(np.clip(np.searchsorted(times, t + EPS, side="right") - 1, 0, len(times) - 1))


def between(times: np.ndarray, t_start: float, t_end: float) -> tuple[int, int]:
    """Rango [i, j) de fotogramas con t_start <= t < t_end."""
    i, j = np.searchsorted(times, [t_start - EPS, t_end - EPS])
    return int(i), int(j)


def save(path: Path, times: np.ndarray) -> None:
    times.astype("<f8").tofile(path)


def load(path: Path) -> np.ndarray:
    return np.fromfile(path, dtype="<f8")
