"""Dibujo sobre la imagen con Pillow: anotaciones, marcador del jugador y rótulos.

Las anotaciones siguen la misma geometría que el editor (types.ts › Annotation): x, r, rx y length en fracción del
ancho; y, ry en fracción del alto; ángulos en grados, sentido horario. El editor mide trazos y letra en píxeles de
pantalla: aquí se escalan suponiendo una imagen de 960 píxeles de lado mayor.
"""

from __future__ import annotations

import math
import re
import unicodedata
from functools import lru_cache
from typing import Any, NamedTuple

import numpy as np
from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFont

SCREEN = 960
SMOOTH = 2                 # se dibuja al doble y se reduce: bordes sin escalones
ACCENT = "#d4ee5e"
DIM = (5, 8, 9, 153)       # lo que oscurece un foco
FONTS = ("DejaVuSans-Bold.ttf", "Arial Bold.ttf", "arialbd.ttf", "LiberationSans-Bold.ttf", "NotoSans-Bold.ttf", "Arial.ttf", "Helvetica.ttc")


class Patch(NamedTuple):
    """Recorte listo para mezclar: color ya multiplicado por su opacidad, y cuánto queda de la imagen."""
    x: int
    y: int
    color: np.ndarray
    keep: np.ndarray


def patch(image: Image.Image, x: int = 0, y: int = 0) -> Patch | None:
    box = image.getchannel("A").getbbox()
    if box is None:
        return None
    rgba = np.asarray(image.crop(box)).astype(np.uint16)
    return Patch(x + box[0], y + box[1], rgba[..., :3] * rgba[..., 3:], 255 - rgba[..., 3:])


def blend(picture: np.ndarray, p: Patch) -> None:
    """Mezcla el recorte sobre `picture` (RGB), que se modifica. Lo que se sale de la imagen se ignora."""
    h, w = picture.shape[:2]
    x0, y0, x1, y1 = max(0, p.x), max(0, p.y), min(w, p.x + p.color.shape[1]), min(h, p.y + p.color.shape[0])
    if x0 >= x1 or y0 >= y1:
        return
    cut = (slice(y0 - p.y, y1 - p.y), slice(x0 - p.x, x1 - p.x))
    area = picture[y0:y1, x0:x1]
    area[:] = (area * p.keep[cut] + p.color[cut] + 127) // 255


# ── Texto ────────────────────────────────────────────────────────────────────────────────────


@lru_cache(maxsize=32)
def _font(size: int) -> tuple[ImageFont.FreeTypeFont | ImageFont.ImageFont, bool]:
    """Letra del sistema y si tiene tildes. La que trae Pillow no las tiene."""
    for name in FONTS:
        try:
            font = ImageFont.truetype(name, size)
        except OSError:
            continue
        if bytes(font.getmask("ñ")) != bytes(font.getmask("\U0010fffe")):
            return font, True
    return ImageFont.load_default(size), False


def _legible(text: str, accents: bool) -> str:
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", text).strip()
    if accents:
        return text
    plain = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return plain.encode("latin-1", "ignore").decode("latin-1").replace("·", "-").replace("–", "-")


def _wrap(draw: ImageDraw.ImageDraw, text: str, font: Any, width: float, max_lines: int) -> list[str]:
    lines: list[str] = []
    for word in text.split():
        if lines and draw.textlength(f"{lines[-1]} {word}", font=font) <= width:
            lines[-1] += f" {word}"
        else:
            lines.append(word)
    if len(lines) > max_lines:
        lines = [*lines[:max_lines - 1], f"{lines[max_lines - 1]}…"]
    return lines


def card(width: int, height: int, lines: tuple[str, ...]) -> np.ndarray:
    """Rótulo a pantalla completa: título, partido y minuto, y comentario si lo hay."""
    image = Image.new("RGB", (width, height), "#0b1113")
    draw = ImageDraw.Draw(image)
    margin, room = width * 0.08, width * 0.84
    blocks: list[tuple[list[str], Any, str, float]] = []
    for i, text in enumerate(t for t in lines if t):
        size = max(10, round(min(width / 16, height / 9) * (1.0 if i == 0 else 0.55)))
        font, accents = _font(size)
        blocks.append((_wrap(draw, _legible(text, accents), font, room, 3), font, "#ffffff" if i == 0 else "#aab6b4", size * 1.25))
    y = (height - sum(len(rows) * step for rows, _, _, step in blocks)) / 2
    draw.rectangle((margin, y - height * 0.05, margin + width * 0.07, y - height * 0.05 + max(2, height * 0.008)), fill=ACCENT)
    for rows, font, color, step in blocks:
        for row in rows:
            draw.text((margin, y), row, font=font, fill=color)
            y += step
        y += height * 0.02
    return np.asarray(image)


# ── Anotaciones ──────────────────────────────────────────────────────────────────────────────


def annotation(a: dict[str, Any], width: int, height: int) -> Patch | None:
    """Una anotación fija dibujada a la medida de la imagen."""
    s = SMOOTH
    W, H, unit = width * s, height * s, max(width, height) * s / SCREEN
    g, style = a["geometry"], a["style"]
    rgb = ImageColor.getrgb(style.get("color") or ACCENT)[:3]
    ink, stroke = (*rgb, 255), max(1, round((style.get("width") or 3) * unit))
    layer = Image.new("RGBA", (W, H), (*rgb, 0))
    draw = ImageDraw.Draw(layer)
    kind = a["kind"]
    if kind in ("arrow", "line"):
        _line(draw, g, W, H, ink, stroke, style.get("curve") or 0.0, (6 * unit + stroke * 2.5) if kind == "arrow" else 0.0)
    elif kind == "circle":
        _ellipse(draw, g["x"] * W, g["y"] * H, g["rx"] * W, g["ry"] * H, ink, stroke)
    elif kind == "spot":
        x, y, r = g["x"] * W, g["y"] * H, g["r"] * W
        draw.rectangle((0, 0, W, H), fill=DIM)
        draw.ellipse((x - r, y - r, x + r, y + r), fill=(*rgb, 0))
        _ellipse(draw, x, y, r, r, ink, max(1, round(2 * unit)))
    elif kind == "cone":
        x, y, r = g["x"] * W, g["y"] * H, g["length"] * W
        span = (x - r, y - r, x + r, y + r), g["angle"] - g["spread"] / 2, g["angle"] + g["spread"] / 2
        draw.pieslice(*span, fill=(*rgb, 61))
        draw.pieslice(*span, outline=ink, width=max(1, round(2 * unit)))
    elif kind == "text":
        font, accents = _font(max(8, round(22 * unit)))
        draw.text((g["x"] * W, g["y"] * H), _legible(a["text"], accents), font=font, fill=ink, anchor="ls",
                  stroke_width=max(1, round(2 * unit)), stroke_fill=(0, 0, 0, 191))
    opacity = style.get("opacity")
    if opacity is not None and opacity < 1:
        layer.putalpha(ImageChops.multiply(layer.getchannel("A"), Image.new("L", (W, H), round(255 * max(0.0, opacity)))))
    return patch(layer.resize((width, height), Image.Resampling.BOX))


def _ellipse(draw: ImageDraw.ImageDraw, x: float, y: float, rx: float, ry: float, ink: tuple, stroke: int) -> None:
    """Trazo centrado en el contorno, como en SVG (Pillow lo pinta hacia dentro)."""
    half = stroke / 2
    draw.ellipse((x - rx - half, y - ry - half, x + rx + half, y + ry + half), outline=ink, width=stroke)


def _line(draw: ImageDraw.ImageDraw, g: dict[str, float], W: int, H: int, ink: tuple, stroke: int, curve: float, head: float) -> None:
    x1, y1, x2, y2 = g["x1"] * W, g["y1"] * H, g["x2"] * W, g["y2"] * H
    # Curva cuadrática: el punto de control sube desde el centro del segmento, igual que en el editor.
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2 - curve * math.hypot(x2 - x1, y2 - y1)
    u = np.linspace(0, 1, 49 if curve else 2)
    points = [((1 - k) ** 2 * x1 + 2 * k * (1 - k) * cx + k * k * x2, (1 - k) ** 2 * y1 + 2 * k * (1 - k) * cy + k * k * y2) for k in u]
    draw.line(points, fill=ink, width=stroke, joint="curve")
    r = stroke / 2
    for x, y in (points[0], points[-1]):
        draw.ellipse((x - r, y - r, x + r, y + r), fill=ink)
    if head:
        a = math.atan2(y2 - cy, x2 - cx) if curve else math.atan2(y2 - y1, x2 - x1)
        draw.polygon([(x2, y2), *((x2 - head * math.cos(a + d), y2 - head * math.sin(a + d)) for d in (0.45, -0.45))], fill=ink)


# ── Marcador del jugador ─────────────────────────────────────────────────────────────────────


def ring(picture: np.ndarray, x: float, y: float, rx: float) -> None:
    """Anillo en el suelo, a los pies del jugador. Coordenadas en píxeles."""
    s, ry = 3, rx * 0.34
    stroke = max(2.0, max(picture.shape[:2]) * 3 / SCREEN)
    x0, y0 = math.floor(x - rx - 3 * stroke), math.floor(y - ry - 3 * stroke)
    w, h = math.ceil(2 * rx + 6 * stroke) + 1, math.ceil(2 * ry + 6 * stroke) + 1
    layer = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    at = ((x - x0) * s, (y - y0) * s, rx * s, ry * s)
    _ellipse(draw, *at, (0, 0, 0, 120), round(stroke * 2 * s))
    _ellipse(draw, *at, (*ImageColor.getrgb(ACCENT), 255), round(stroke * s))
    p = patch(layer.resize((w, h), Image.Resampling.BOX), x0, y0)
    if p:
        blend(picture, p)


_DARKER = (np.arange(256) * 0.45).astype(np.uint8)


def spotlight(picture: np.ndarray, x: float, y: float, r: float) -> np.ndarray:
    """La imagen oscurecida salvo un círculo de borde suave alrededor del jugador."""
    out, reach = _DARKER[picture], math.ceil(r * 1.15)
    h, w = picture.shape[:2]
    x0, y0, x1, y1 = max(0, round(x) - reach), max(0, round(y) - reach), min(w, round(x) + reach + 1), min(h, round(y) + reach + 1)
    if x0 < x1 and y0 < y1:
        yy, xx = np.ogrid[y0:y1, x0:x1]
        light = np.clip((1.15 - np.hypot(xx - x, yy - y) / r) / 0.3, 0, 1)[..., None]
        out[y0:y1, x0:x1] = picture[y0:y1, x0:x1] * light + out[y0:y1, x0:x1] * (1 - light)
    return out
