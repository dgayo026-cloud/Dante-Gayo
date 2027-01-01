"""Lo que se sabe de un vídeo antes de esperar a que se prepare: imagen, sonido, ritmo, lo que ocupará y qué conviene revisar.

No dice qué cámara es ni si está el partido entero: eso solo lo sabe la persona (`recorded_with`, `material`).
"""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

import numpy as np

from .. import db
from ..config import Settings
from ..errors import AppError
from . import ffmpeg, index, probe, proxy, service
from .jobs import PROXY_BYTES_S

MEASURED_BYTES_MIN, MEASURED_PIXELS = 14.0e6, 1280 * 720     # docs/BENCHMARK.md: lo que ocupan la copia, el índice y las miniaturas
SAMPLE_S = 10.0             # del principio, para medir el ritmo sin recorrer el archivo entero
SMALL_SIDE = 720            # por debajo, el balón de una toma abierta son muy pocos píxeles
ASPECTS = {"16:9": 16 / 9, "4:3": 4 / 3, "3:2": 3 / 2, "21:9": 64 / 27, "1:1": 1.0, "9:16": 9 / 16, "3:4": 3 / 4}
USUAL = (1.3, 2.4)          # de 4:3 a panorámico


def of_path(settings: Settings, path: Path) -> dict[str, Any]:
    """`Inspection` de types.ts para un archivo que todavía no se ha importado."""
    return _view(settings, path.name, path.stat().st_size, read(path), copy_pending=True)


def of_asset(settings: Settings, asset: db.Row) -> dict[str, Any]:
    """La de un vídeo del partido: lo medido al prepararlo o, si aún se está preparando, lo que diga su archivo."""
    info = asset
    if asset["fps_avg"] is None:
        try:
            info = {**asset, **{k: v for k, v in read(service.find_original(settings, asset)).items() if v is not None}}
        except AppError:        # se está copiando, o ya no está: queda lo que se supo al importarlo
            pass
    return _view(settings, asset["filename"], asset["size_bytes"], info, copy_pending=asset["proxy"] is None)


def read(path: Path) -> dict[str, Any]:
    """Columnas de `video_assets` sin recorrer el archivo. El ritmo es el de los primeros segundos: el definitivo sale al prepararlo."""
    info = probe.inspect(path)
    return {**info, "duration_s": info["probe"]["declared_duration_s"], **_rhythm(path, info)}


def _rhythm(path: Path, info: dict[str, Any]) -> dict[str, Any]:
    pts: list[int] = []
    declared = 0.0
    out, _, _ = ffmpeg.probe(path, "-select_streams", str(info["probe"]["stream"]), "-read_intervals", f"%+{SAMPLE_S:g}",
                             "-show_entries", "packet=pts,flags:stream=avg_frame_rate", "-of", "compact=p=1:nk=1")
    for kind, value, *rest in (line.split("|") for line in out.splitlines() if "|" in line):
        if kind == "packet" and value.lstrip("-").isdigit() and "D" not in rest[0]:
            pts.append(int(value))
        elif kind == "stream":
            num, _, den = value.partition("/")
            declared = int(num) / int(den) if num.isdigit() and den.isdigit() and int(den) else 0.0
    times = index.to_seconds(np.unique(np.array(pts, dtype=np.int64)), info)
    if len(times) > 12:         # los últimos paquetes leídos pueden dejar huecos: van en orden de descodificación, no de imagen
        times = times[:-8]
    seen = index.describe(times, info["time_base_num"] / info["time_base_den"])
    if seen["fps_avg"] is None:
        return {"fps_avg": round(declared, 4) or None, "is_vfr": None}
    # Constante al principio y con otra media en el archivo entero: cambia más adelante.
    changes = bool(declared) and abs(declared / seen["fps_avg"] - 1) > .01
    return {"fps_avg": round(declared, 4) or seen["fps_avg"], "is_vfr": seen["is_vfr"] or changes}


def _view(settings: Settings, filename: str, size: int | None, info: dict[str, Any], *, copy_pending: bool) -> dict[str, Any]:
    free, seconds = shutil.disk_usage(settings.data_dir).free, info["duration_s"]
    width, height = info["width"], info["height"]
    estimate = None
    if seconds and width and height:
        w, h = proxy.size_for(width, height, proxy.MAX_HEIGHT)
        estimate = round(MEASURED_BYTES_MIN * w * h / MEASURED_PIXELS * seconds / 60)
    return {
        "filename": service.display_name(filename), "size_bytes": size, "duration_s": seconds, "width": width, "height": height,
        "aspect": _aspect(width, height), "rotation": info["rotation"] or 0, "codec": info["codec"], "fps_avg": info["fps_avg"], "is_vfr": info["is_vfr"],
        "has_audio": info["has_audio"], "start_s": (info["start_pts"] or 0) * info["time_base_num"] / info["time_base_den"] if info["time_base_den"] else None,
        "derived_estimate_bytes": estimate, "free_bytes": free,
        "warnings": [{"code": code, "message": message} for code, message in _warnings(info, free if copy_pending else None)],
    }


def _aspect(width: int | None, height: int | None) -> str | None:
    if not width or not height:
        return None
    ratio = width / height
    name = min(ASPECTS, key=lambda k: abs(ASPECTS[k] / ratio - 1))
    return name if abs(ASPECTS[name] / ratio - 1) < .01 else f"{ratio:.2f}:1".replace(".", ",")


def _warnings(info: dict[str, Any], free: int | None) -> list[tuple[str, str]]:
    out = []
    if info["has_audio"] is False:
        out.append(("sin_audio", "Este vídeo parece sin sonido: puede ser que Veo lo tuviera silenciado al descargarlo. Se puede usar igual. "
                    "Si lo quieres con sonido, vuelve a descargarlo con el audio activado."))
    width, height = info["width"], info["height"]
    if width and height and not USUAL[0] <= width / height <= USUAL[1]:
        shape = "está en vertical" if width < height else "tiene una proporción poco habitual"
        out.append(("aspecto_raro", f"La imagen {shape} ({width} × {height}). Comprueba en la vista previa que se ve derecha y entera; "
                    "si no, vuelve a exportarla antes de importarla."))
    if width and height and min(width, height) < SMALL_SIDE:
        out.append(("resolucion_baja", f"La imagen es pequeña ({width} × {height}): el balón ocupa muy pocos píxeles y el análisis automático lo perderá a menudo. "
                    "Si tienes una versión con más resolución, usa esa. Etiquetar a mano funciona igual."))
    if free is not None and info["duration_s"]:
        needed = round(info["duration_s"] * PROXY_BYTES_S) + service.SPARE_BYTES
        if needed > free:       # el mismo mínimo que exige la preparación
            out.append(("no_cabe_copia", f"No cabe la copia de reproducción: hacen falta {service.gigabytes(needed)} GB libres y quedan {service.gigabytes(free)} GB. "
                        "Libera espacio en el disco antes de importarlo."))
    return out
