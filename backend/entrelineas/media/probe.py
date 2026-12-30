"""Qué hay de verdad dentro de un archivo de vídeo. No se fía de la extensión ni de los datos que declara."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ..errors import AppError
from . import ffmpeg

ACCEPTED = "MP4, MOV, MKV, MTS o AVI"
MP4_BOXES = (b"ftyp", b"mdat", b"moov", b"wide", b"free", b"skip")  # con qué puede empezar un MP4 o MOV de verdad
HDR = {"arib-std-b67": "HLG", "smpte2084": "PQ"}


class NotUsable(AppError):
    """El archivo no se puede usar. Es un problema del archivo, no de la aplicación."""

    status = 422


def inspect(path: Path) -> dict[str, Any]:
    """Columnas de `video_assets` que se saben sin recorrer el archivo. Lanza NotUsable con el motivo.

    La duración, los fotogramas y el instante inicial definitivos salen después del índice (index.py).
    """
    if path.stat().st_size == 0:
        raise NotUsable("archivo_vacio", "El archivo está vacío (0 bytes). Vuelve a copiarlo desde el móvil o la cámara.")
    out, err, code = ffmpeg.probe(path, "-show_format", "-show_streams", "-of", "json")
    data = json.loads(out) if out.strip() else {}
    streams = data.get("streams") or []
    if code or not streams:
        raise _explain(path, err)
    # La carátula de un archivo de audio también aparece como «vídeo»: no cuenta.
    videos = [s for s in streams if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")]
    if not videos:
        raise NotUsable("sin_video", "El archivo no tiene imagen, solo audio u otros datos. Elige la grabación de vídeo.")
    v = videos[0]
    if not v.get("width") or not v.get("height") or v.get("codec_name") in (None, "none", "unknown"):
        raise NotUsable("codec_desconocido", "No se reconoce el formato de la imagen de este vídeo. Conviértelo a MP4 (H.264) y vuelve a importarlo.")
    if data.get("format", {}).get("format_name") == "avi" and (v.get("has_b_frames") or v["codec_name"] in ("h264", "hevc")):
        # El contenedor solo numera las imágenes según se guardaron. Si no van en su orden, cada versión de FFmpeg les pone un instante distinto.
        raise NotUsable("avi_sin_instantes", "Este AVI no dice en qué instante va cada imagen, así que las etiquetas no caerían en su sitio. "
                        "Conviértelo a MP4 (H.264) y vuelve a importarlo.")
    # Los iPhone recientes graban además una pista de audio espacial (APAC), a veces la primera, que FFmpeg reconoce y no sabe leer.
    audio = next((s for s in streams if s.get("codec_type") == "audio" and s.get("codec_name") not in (None, "none", "unknown", "apple_apac")), None)
    fmt = data.get("format", {})
    rotation, sar = _rotation(v), _sar(v)
    seen = (round(v["width"] * sar), v["height"])
    num, den = (int(x) for x in v["time_base"].split("/"))
    return {
        "width": seen[1] if rotation in (90, 270) else seen[0], "height": seen[0] if rotation in (90, 270) else seen[1],
        "coded_width": v["width"], "coded_height": v["height"], "rotation": rotation,
        "codec": v["codec_name"], "pix_fmt": v.get("pix_fmt"), "has_audio": audio is not None,
        "time_base_num": num, "time_base_den": den, "start_pts": int(v.get("start_pts") or 0),
        "probe": {
            "container": fmt.get("format_name", ""), "container_start_s": float(fmt.get("start_time") or 0),
            "stream": v["index"], "audio_stream": audio["index"] if audio else None, "sar": sar,
            "hdr": HDR.get(v.get("color_transfer", "")), "interlaced": v.get("field_order") in ("tt", "bb", "tb", "bt"),
            "declared_duration_s": _number(v.get("duration")) or _number(fmt.get("duration")),
        },
    }


def browser_plays(asset: dict[str, Any]) -> bool:
    """¿Puede el navegador reproducir el ORIGINAL con su reloj igual al de la aplicación?

    Si la imagen no empieza en el instante 0 del archivo, el tiempo del reproductor iría desplazado y las etiquetas
    quedarían mal puestas: mejor no ofrecerlo.
    """
    p, start = asset["probe"], (asset["start_pts"] or 0) * asset["time_base_num"] / asset["time_base_den"]
    return (asset["codec"] == "h264" and asset["pix_fmt"] in ("yuv420p", "yuvj420p") and p["container"].startswith("mov")
            and abs(start) < 1e-3 and p["container_start_s"] > -0.1)


def _explain(path: Path, stderr: str) -> NotUsable:
    with path.open("rb") as f:
        head = f.read(8)[4:]
    if "moov atom not found" in stderr and head in MP4_BOXES:
        return NotUsable("grabacion_interrumpida", "La grabación está incompleta: al vídeo le falta el índice que la cámara escribe al terminar. "
                         "Suele pasar si se agotó la batería o si se copió a medias. Vuelve a copiarlo del dispositivo; si allí "
                         "tampoco se abre, necesita una herramienta de reparación de MP4.")
    return NotUsable("no_es_video", f"El archivo no es un vídeo que se pueda leer. Se admiten {ACCEPTED}: si viene de una videocámara en otro formato, "
                     "conviértelo antes a MP4.", stderr.strip().splitlines()[-1:] or None)


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _rotation(stream: dict[str, Any]) -> int:
    """Grados en sentido horario que hay que girar para verlo derecho. ffprobe los da en antihorario."""
    for side in stream.get("side_data_list", []):
        if "rotation" in side:
            return round(-float(side["rotation"]) / 90) * 90 % 360
    return round(float(stream.get("tags", {}).get("rotate", 0)) / 90) * 90 % 360  # FFmpeg anterior a la 5


def _sar(stream: dict[str, Any]) -> float:
    """Proporción del píxel: algunas videocámaras graban 1440 × 1080 para verse a 1920."""
    num, _, den = str(stream.get("sample_aspect_ratio", "1:1")).partition(":")
    try:
        return int(num) / int(den) or 1.0
    except (ValueError, ZeroDivisionError):
        return 1.0
