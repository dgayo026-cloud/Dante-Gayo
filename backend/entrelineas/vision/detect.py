"""Detectores de jugadores y balón. Todos cumplen `detect(img_bgr) -> array DETECTION` (cajas normalizadas, `t` sin rellenar).

* `BasicDetector`: color sobre césped, sin pesos. Es la base simple con la que se compara todo lo demás.
* `YoloxDetector`: YOLOX en ONNX, por mosaicos para que los jugadores lejanos no lleguen a la red con diez píxeles.

El balón tiene configuración propia y se evalúa aparte. Aquí solo hay candidatos: la clase `person` no distingue jugador,
portero y árbitro (eso sale del color de la pista, ver teams.py) y ver el balón no dice quién lo tiene.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field, replace
from typing import Any, Protocol

import cv2
import numpy as np

from ..config import Settings
from . import models
from .focus import BallFocus
from .samples import BALL, DETECTION, PERSON, empty

COCO_PERSON, COCO_BALL = 0, 32


class Detector(Protocol):
    model: dict[str, Any]     # forma de AnalysisRun.model
    grass: Grass | None       # césped del último fotograma, para no calcularlo dos veces

    def detect(self, img: np.ndarray) -> np.ndarray: ...

    def reset(self) -> None: ...


def to_detections(boxes_px: np.ndarray, conf: np.ndarray, cls: int, shape: tuple[int, ...]) -> np.ndarray:
    """Cajas x0, y0, x1, y1 en píxeles -> DETECTION recortadas al cuadro."""
    h, w = shape[:2]
    b = np.clip(np.asarray(boxes_px, float).reshape(-1, 4), 0, [w, h, w, h])
    out = np.zeros(len(b), DETECTION)
    out["cls"], out["conf"] = cls, conf
    out["x"], out["y"], out["w"], out["h"] = b[:, 0] / w, b[:, 1] / h, (b[:, 2] - b[:, 0]) / w, (b[:, 3] - b[:, 1]) / h
    return out[(out["w"] > 0) & (out["h"] > 0)]


# ── Césped ───────────────────────────────────────────────────────────────────────────────────


@dataclass
class Grass:
    mask: np.ndarray            # 255 donde el color es el del césped dominante
    ratio: float                # fracción de la imagen
    region: np.ndarray | None   # zona del campo sin agujeros; None si no hay campo a la vista


def find_grass(img: np.ndarray, min_ratio: float = .10) -> Grass:
    """Césped por color dominante. El tono se ajusta a cada imagen: hierba natural, artificial o con luz de focos."""
    hsv = cv2.cvtColor(cv2.GaussianBlur(img, (5, 5), 0), cv2.COLOR_BGR2HSV)
    hue, sat, val = cv2.split(hsv)
    greenish = (hue >= 28) & (hue <= 95) & (sat >= 40) & (val >= 18)
    if greenish.mean() < min_ratio:
        return Grass(np.zeros(hue.shape, np.uint8), float(greenish.mean()), None)
    hist = np.convolve(np.bincount(hue[greenish], minlength=180), np.ones(5), "same")
    peak = int(hist.argmax())
    sat_ref = float(np.median(sat[greenish & (np.abs(hue.astype(int) - peak) <= 8)]))
    mask = ((np.abs(hue.astype(np.int16) - peak) <= 16) & (sat >= max(30.0, .45 * sat_ref)) & (val >= 15)).astype(np.uint8) * 255
    ratio = float((mask > 0).mean())
    # La zona del campo se busca a baja resolución: basta para decidir qué está dentro y qué es fondo.
    small = cv2.resize(mask, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA)
    # El campo es ancho y seguido. Árboles, setos y taludes también son verdes, pero los separa una pista, una valla o un muro,
    # que van de lado a lado: ese hueco no se cierra, porque metería el fondo entero en el campo. El que deja una línea pintada
    # de abajo arriba sí: sin cerrarlo, la de medio campo parte el césped en dos y se perdía a todos los de una mitad.
    line, wide = np.ones((1, max(3, small.shape[1] // 64)), np.uint8), np.ones((3, max(5, small.shape[1] // 16)), np.uint8)
    small = cv2.morphologyEx(cv2.morphologyEx((small > 100).astype(np.uint8), cv2.MORPH_CLOSE, line), cv2.MORPH_OPEN, wide)
    contours, _ = cv2.findContours(small, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if ratio < min_ratio or not contours:
        return Grass(mask, ratio, None)
    biggest = max(contours, key=cv2.contourArea)
    if cv2.contourArea(biggest) < min_ratio * .6 * small.size:
        return Grass(mask, ratio, None)
    region = np.zeros(small.shape, np.uint8)
    cv2.drawContours(region, [cv2.convexHull(biggest)], -1, 255, -1)
    return Grass(mask, ratio, cv2.resize(region, (img.shape[1], img.shape[0]), interpolation=cv2.INTER_NEAREST))


# ── Básico (sin modelo) ──────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class BasicConfig:
    min_contrast: float = 22.0        # distancia de color al césped de alrededor (Lab)
    aspect: tuple[float, float] = (1.25, 4.5)   # alto / ancho de una persona de pie
    min_height_px: float = 11.0
    height_tolerance: float = .45     # desvío admitido frente a la altura esperada en esa fila
    min_conf: float = .3              # lo que encaja peor casi nunca es una persona
    split_height: float = 1.32        # más alto que esto: dos personas, una detrás de otra
    split_width: float = .8           # más ancho que esto: varias personas en fila
    ball: bool = True
    ball_diameter: tuple[float, float] = (.07, .20)  # respecto a la altura de un jugador en esa fila
    ball_min_conf: float = .5         # por debajo casi todo son botas: con .3 se seguía un balón inventado un 20 % del tiempo
    ball_whiteness: float = 38.0      # cuánto más claro que su entorno


class _HeightModel:
    """Altura en píxeles que tiene un jugador según la fila donde pisa. Se aprende de lo que se va viendo.

    En una cámara de grada la altura crece casi linealmente con la fila: con eso se descartan rótulos, líneas y sombras."""

    def __init__(self) -> None:
        self.seen: deque[np.ndarray] = deque(maxlen=60)
        self.line: tuple[float, float] | None = None

    def add(self, feet: np.ndarray, heights: np.ndarray) -> None:
        if len(feet):
            self.seen.append(np.c_[feet, heights])
        pts = np.concatenate(self.seen) if self.seen else np.zeros((0, 2))
        if len(pts) < 12 or np.ptp(pts[:, 0]) < 30:
            return
        # Theil-Sen con pares al azar: aguanta que un tercio de los candidatos sean basura.
        rng = np.random.default_rng(0)
        i, j = rng.integers(0, len(pts), (2, 800))
        far = np.abs(pts[i, 0] - pts[j, 0]) > .15 * np.ptp(pts[:, 0])
        if far.sum() < 20:
            return
        slope = float(np.median((pts[i, 1] - pts[j, 1])[far] / (pts[i, 0] - pts[j, 0])[far]))
        if slope > -.03:      # casi plana: cámara muy alta o jugadores todos a la misma distancia
            slope = max(0.0, slope)
            self.line = (slope, float(np.median(pts[:, 1] - slope * pts[:, 0])))

    def at(self, foot: np.ndarray | float) -> np.ndarray | float | None:
        return None if self.line is None else np.maximum(6.0, self.line[0] * foot + self.line[1])


class BasicDetector:
    model = models.BASIC_MODEL

    def __init__(self, config: BasicConfig | None = None):
        self.cfg = config or BasicConfig()
        self.reset()

    def reset(self) -> None:
        self.heights, self._row0, self.grass = _HeightModel(), 0, None

    def _expected(self, row: np.ndarray | float) -> np.ndarray | float | None:
        """Altura esperada de quien pisa en esa fila del recorte."""
        return self.heights.at(row + self._row0)

    def detect(self, img: np.ndarray) -> np.ndarray:
        self.grass = grass = find_grass(img)
        if grass.region is None:
            return empty(DETECTION)
        # Se trabaja solo en las filas del campo: el cielo y la grada son un tercio de la imagen y no aportan nada.
        rows = np.flatnonzero(grass.region.any(1))
        a, b = max(0, rows[0] - 40), rows[-1] + 1
        self._row0 = a
        part = Grass(grass.mask[a:b], grass.ratio, grass.region[a:b])
        diff, delta = self._contrast(img[a:b], part)
        people, conf = self._people(diff, delta, part)
        out = [to_detections(people + (0, a, 0, a), conf, PERSON, img.shape)]
        if self.cfg.ball and self.heights.line:
            balls, bconf = self._ball(img[a:b], delta, part, people)
            out.append(to_detections(balls + (0, a, 0, a), bconf, BALL, img.shape))
        return np.concatenate(out)

    def _contrast(self, img: np.ndarray, grass: Grass) -> tuple[np.ndarray, np.ndarray]:
        """Distancia de cada píxel al césped que lo rodea, y la diferencia Lab con signo (L positiva = más claro)."""
        lab = cv2.cvtColor(cv2.GaussianBlur(img, (3, 3), 0), cv2.COLOR_BGR2LAB).astype(np.float32)
        s, m = 1 / 8, (grass.mask > 0).astype(np.float32)
        small = cv2.resize(lab * m[..., None], None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        weight = cv2.resize(m, (small.shape[1], small.shape[0]), interpolation=cv2.INTER_AREA)
        # Media del césped cercano, ignorando lo que no es césped (convolución normalizada).
        num, den = cv2.blur(small, (9, 9)), cv2.blur(weight, (9, 9))
        mean = small.reshape(-1, 3).sum(0) / max(1e-6, weight.sum())
        local = np.where(den[..., None] > .05, num / np.maximum(den, 1e-6)[..., None], mean)
        delta = lab - cv2.resize(local.astype(np.float32), (lab.shape[1], lab.shape[0]), interpolation=cv2.INTER_LINEAR)
        light = delta[..., 0]
        chroma = np.hypot(delta[..., 1], delta[..., 2])
        # Una sombra oscurece sin cambiar el color: la claridad cuenta menos cuando el píxel es más oscuro.
        return np.hypot(chroma, np.where(light > 0, light * .8, light * .45)), delta

    def _people(self, diff: np.ndarray, delta: np.ndarray, grass: Grass) -> tuple[np.ndarray, np.ndarray]:
        cfg, shape = self.cfg, diff.shape
        # Se come el borde: ahí se mezclan césped y fondo, y una franja de fondo uniría a todos los de la banda lejana.
        inside = cv2.erode(grass.region, np.ones((7, 7), np.uint8), borderType=cv2.BORDER_CONSTANT, borderValue=255) > 0
        top = np.where(inside.any(0), inside.argmax(0), shape[0])
        noise = float(np.median(diff[grass.mask > 0][::16]))
        fg = ((diff > max(cfg.min_contrast, 3.5 * noise)) & inside).astype(np.uint8)
        raw, fg = fg, self._drop_lines(fg)
        fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, np.ones((5, 3), np.uint8))
        n, _, stats, _ = cv2.connectedComponentsWithStats(fg, connectivity=8)
        s = stats[1:n].astype(float)
        x, y, w, h, area = s.T if len(s) else np.zeros((5, 0))
        keep = (h >= cfg.min_height_px) & (area / np.maximum(w * h, 1) > .30) & (area / np.maximum(w * h, 1) < .96) & (y > 0)
        x, y, w, h, area = x[keep], y[keep], w[keep], h[keep], area[keep]
        beheaded = y <= top[np.clip(x + w / 2, 0, shape[1] - 1).astype(int)] + 2   # la cabeza asoma por encima del campo
        alone = (h / w >= cfg.aspect[0]) & (h / w <= cfg.aspect[1]) & (y + h < shape[0] - 2) & (x > 1) & (x + w < shape[1] - 2) & ~beheaded
        self.heights.add((y + h)[alone] + self._row0, h[alone])
        boxes, conf = [], []
        for bx, by, bw, bh, ar, cut in zip(x, y, w, h, area, beheaded, strict=True):
            if self._is_line(raw, delta, int(bx), int(by), int(bw), int(bh), ar):
                continue
            if cut and self.heights.line:
                foot = by + bh
                by = min(by, foot - float(self._expected(foot)))
                ar, bh = ar * (foot - by) / bh, foot - by
            boxes_, c = self._fit(bx, by, bw, bh, ar, fg)
            boxes += boxes_
            conf += [c] * len(boxes_)
        return np.array(boxes, float).reshape(-1, 4)[:, [0, 2, 1, 3]], np.array(conf, float)

    def _drop_lines(self, fg: np.ndarray) -> np.ndarray:
        """Quita las líneas pintadas: son más estrechas que un torso a la misma distancia."""
        out, shape, bands = np.zeros_like(fg), fg.shape, 8
        for i in range(bands):
            y0, y1 = i * shape[0] // bands, (i + 1) * shape[0] // bands
            expected = self._expected((y0 + y1) / 2 + 10) if self.heights.line else max(20, shape[0] * .06)
            k = int(np.clip(round(expected * .11 + 2.6), 3, 25))    # el suavizado ensancha todo unos 3 px, sea cual sea la escala
            pad = 3 * k + 4
            a, b = max(0, y0 - pad), min(shape[0], y1 + pad)
            part = fg[a:b]
            core = cv2.morphologyEx(part, cv2.MORPH_OPEN, np.ones((k, k), np.uint8))
            # Se recupera alrededor del torso lo que la apertura se comió: piernas, brazos y cabeza.
            grown = cv2.dilate(core, np.ones((int(expected * .75) | 1, int(expected * .14) | 1), np.uint8)) & part
            out[y0:y1] = (grown | core)[y0 - a:y0 - a + (y1 - y0)]
        return out

    @staticmethod
    def _is_line(raw: np.ndarray, delta: np.ndarray, x: int, y: int, w: int, h: int, area: float) -> bool:
        """Trozo estrecho, claro en casi todas sus filas y que sigue más allá de la caja: una línea o un arco vistos a lo largo.

        Un jugador de blanco pisando una línea no cae aquí: el pantalón o la cabeza rompen el blanco."""
        if area / h > .3 * h:
            return False
        rows = delta[y:y + h, x:x + w, 0].max(1)
        bright = (rows > .65 * rows.max()).mean()
        if rows.max() < 10 or bright < .86:
            return False
        pad, x0, x1 = max(3, h // 4), max(0, x - h // 6), x + w + h // 6
        above, below = (part.any(1).mean() if len(part) else 0.0 for part in (raw[max(0, y - pad):y, x0:x1], raw[y + h:y + h + pad, x0:x1]))
        return bool(bright >= .93 and max(above, below) > .8 or min(above, below) > .3)

    def _fit(self, x: float, y: float, w: float, h: float, area: float, fg: np.ndarray) -> tuple[list[tuple[float, float, float, float]], float]:
        """Un componente -> cero, una o varias personas (x0, x1, y0, y1), comparando con la altura esperada en esa fila."""
        cfg, foot = self.cfg, y + h
        expected = self._expected(foot)
        if expected is None:
            ok = cfg.aspect[0] <= h / w <= cfg.aspect[1]
            return ([(x, x + w, y, foot)], .35) if ok else ([], 0.0)
        cut = foot >= fg.shape[0] - 2 or x <= 1 or x + w >= fg.shape[1] - 2
        ratio = h / expected
        if not cut and ratio < 1 - cfg.height_tolerance or ratio > 3.2 or w > 4 * expected:
            return [], 0.0
        if ratio > cfg.split_height:  # uno detrás de otro: uno pisa abajo y el otro asoma arriba
            split = foot - expected
            upper = min(foot, y + float(self._expected(y + expected)))
            return [(*_extent(fg, x, w, y, split), y, upper), (*_extent(fg, x, w, max(upper, split), foot), split, foot)], .3
        cols = round(w / (.55 * expected)) if w > cfg.split_width * expected else 1
        if cols > 1:
            step = w / cols
            return [(x + i * step, x + (i + 1) * step, y, foot) for i in range(cols)], .3
        conf = .95 - .8 * abs(ratio - 1) - .5 * abs(area / (w * h) - .62)
        return ([(x, x + w, y, foot)], conf) if conf >= cfg.min_conf else ([], 0.0)

    def _ball(self, img: np.ndarray, delta: np.ndarray, grass: Grass, people: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Manchas blancas, redondas, rodeadas de césped y del tamaño que tocaría en esa fila."""
        cfg = self.cfg
        level = cfg.ball_whiteness * min(1.0, float(np.median(img[::8, ::8].max(2))) / 100)  # con focos o de noche el blanco es gris
        white = (delta[..., 0] > level) & (grass.region > 0)
        white = white.astype(np.uint8)
        n, _, stats, centers = cv2.connectedComponentsWithStats(white, connectivity=8)
        # Una línea lejana se ve a trazos del tamaño del balón: al unirlos con sus vecinos delatan lo que son.
        joined = cv2.morphologyEx(white, cv2.MORPH_CLOSE, np.ones((3, 9), np.uint8))
        _, labels, jstats, _ = cv2.connectedComponentsWithStats(joined, connectivity=8)
        x, y, w, h, area = stats[1:n].T.astype(int) if n > 1 else np.zeros((5, 0), int)
        cx, cy = centers[1:n].T if n > 1 else np.zeros((2, 0))
        expected = self._expected(cy)
        d = np.sqrt(area * 4 / np.pi)
        small = (d >= cfg.ball_diameter[0] * expected) & (d <= cfg.ball_diameter[1] * expected + 2) & (np.minimum(w, h) >= 2) & (np.maximum(w, h) <= 1.5 * np.minimum(w, h) + 1)
        boxes, conf = [], []
        for i in np.flatnonzero(small):
            r = int(max(3, round(d[i])))
            y0, y1, x0, x1 = max(0, y[i] - r), y[i] + h[i] + r, max(0, x[i] - r), x[i] + w[i] + r
            ring = grass.mask[y0:y1, x0:x1] > 0
            m = 1  # el borde difuminado del balón no es césped ni balón
            total = ring.size - (h[i] + 2 * m) * (w[i] + 2 * m)
            green = (ring.sum() - ring[y[i] - y0 - m:y[i] - y0 + h[i] + m, x[i] - x0 - m:x[i] - x0 + w[i] + m].sum()) / max(1, total)
            if jstats[labels[int(cy[i]), int(cx[i])], cv2.CC_STAT_WIDTH] > 1.5 * expected[i]:
                continue
            # Una media o una pierna tiene el pantalón justo encima; el balón, césped.
            above = grass.mask[y0:max(y0 + 1, y[i] - m), x[i]:x[i] + w[i]]
            if green < .55 or (above > 0).mean() < .5 or _core_chroma(img[y[i]:y[i] + h[i], x[i]:x[i] + w[i]]) > 24:
                continue
            # Delante de un jugador, una mancha blanca suele ser su camiseta. Los pies no cuentan: ahí es donde suele estar el balón.
            on_player = ((people[:, 0] < cx[i]) & (cx[i] < people[:, 2]) & (people[:, 1] < cy[i]) & (cy[i] < people[:, 3] - .3 * expected[i])).any()
            c = .2 + .6 * green * min(1.0, area[i] / (w[i] * h[i]) / .75)
            if c >= cfg.ball_min_conf and not on_player:
                boxes.append((x[i], y[i], x[i] + w[i], y[i] + h[i]))
                conf.append(c)
        return np.array(boxes, float).reshape(-1, 4), np.array(conf, float)


def _extent(fg: np.ndarray, x: float, w: float, y0: float, y1: float) -> tuple[float, float]:
    """Columnas ocupadas por la mancha entre dos filas."""
    used = np.flatnonzero(fg[int(y0):int(np.ceil(y1)), int(x):int(x + w)].any(0))
    return (x + used[0], x + used[-1] + 1) if len(used) else (x, x + w)


def _core_chroma(patch: np.ndarray) -> float:
    """Cuánto color tiene el núcleo claro de una mancha (0 = gris o blanco). El borde siempre se mezcla con el césped."""
    lab = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(float)
    core = lab[lab[:, 0] >= np.quantile(lab[:, 0], .7)]
    return float(np.hypot(*(core[:, 1:].mean(0) - 128)))


# ── YOLOX ────────────────────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class TileConfig:
    """Cómo se trocea la imagen para una clase. `view_px`: lado de la ventana en píxeles del vídeo (None = imagen entera)."""

    view_px: int | None = 640
    overlap: float = .2
    min_conf: float = .25
    nms_iou: float = .5
    max_height: float = .6            # fracción del alto de imagen; por encima no es un jugador visto desde la grada


@dataclass(frozen=True)
class YoloxConfig:
    model_id: str = "yolox_tiny"
    people: TileConfig = field(default_factory=TileConfig)
    ball: TileConfig | None = field(default_factory=lambda: TileConfig(view_px=480, min_conf=.12, nms_iou=.3, max_height=.08))


def letterbox(img: np.ndarray, size: int) -> tuple[np.ndarray, float]:
    """Preprocesado de YOLOX: escala conservando proporción, relleno 114 abajo y a la derecha, BGR 0..255 sin normalizar."""
    h, w = img.shape[:2]
    r = min(size / h, size / w)
    out = np.full((size, size, 3), 114, np.uint8)
    nh, nw = int(h * r), int(w * r)
    interp = cv2.INTER_LINEAR if r >= 1 else cv2.INTER_AREA
    out[:nh, :nw] = cv2.resize(img, (nw, nh), interpolation=interp)
    return out.transpose(2, 0, 1)[None].astype(np.float32), r


def decode_yolox(raw: np.ndarray, size: int) -> np.ndarray:
    """Salida cruda (N, 85) -> la misma con x, y, w, h en píxeles de la entrada. Rejillas de paso 8, 16 y 32."""
    grids, strides = [], []
    for s in (8, 16, 32):
        n = size // s
        gx, gy = np.meshgrid(np.arange(n), np.arange(n))
        grids.append(np.stack([gx, gy], -1).reshape(-1, 2))
        strides.append(np.full((n * n, 1), s))
    grid, stride = np.concatenate(grids), np.concatenate(strides)
    out = raw.copy()
    out[:, :2] = (raw[:, :2] + grid) * stride
    out[:, 2:4] = np.exp(raw[:, 2:4]) * stride
    return out


def tile_origins(length: int, view: int, overlap: float) -> list[int]:
    if length <= view:
        return [0]
    n = int(np.ceil((length - view * overlap) / (view * (1 - overlap))))
    return [round(v) for v in np.linspace(0, length - view, max(2, n))]


def merge_boxes(boxes: np.ndarray, conf: np.ndarray, cut: np.ndarray, iou: float) -> np.ndarray:
    """NMS que además junta mosaicos: una caja cortada por el borde interior de un mosaico cede ante la que la contiene.

    Devuelve los índices que quedan. `cut`: si la caja toca un borde interior."""
    order = np.lexsort((-conf, cut))
    area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
    keep: list[int] = []
    for i in order:
        if keep:
            k = np.array(keep)
            lt, rb = np.maximum(boxes[k, :2], boxes[i, :2]), np.minimum(boxes[k, 2:], boxes[i, 2:])
            inter = np.prod(np.clip(rb - lt, 0, None), axis=1)
            limit = inter / np.maximum(area[k] + area[i] - inter, 1e-9) > iou
            if cut[i]:
                limit |= inter / max(area[i], 1e-9) > .6
            if limit.any():
                continue
        keep.append(int(i))
    return np.array(keep, int)


class YoloxDetector:
    def __init__(self, config: YoloxConfig, settings: Settings | None = None):
        self.cfg, spec = config, models.MODELS[config.model_id]
        self.session = models.load_session(config.model_id, settings)
        self.size, self._input = spec.input_px, self.session.get_inputs()[0].name
        self.model = {**spec.as_run_model(), "provider": self.session.get_providers()[0].removesuffix("ExecutionProvider")}
        self.grass: Grass | None = None
        self.focus: BallFocus | None = None     # la segunda mirada al balón, si se ha pedido

    def reset(self) -> None:
        self.grass = None
        if self.focus:
            self.focus.reset()

    def detect(self, img: np.ndarray) -> np.ndarray:
        self.grass = find_grass(img)
        region, cfg, cache = self.grass.region, self.cfg, {}
        out = [self._class(img, region, COCO_PERSON, PERSON, cfg.people, cache)]
        if cfg.ball:
            out.append(self._class(img, region, COCO_BALL, BALL, cfg.ball, cache))
        return np.concatenate(out)

    def ball_window(self, img: np.ndarray, x: int, y: int, side: int, min_conf: float) -> np.ndarray:
        """Candidatos de balón en una sola ventana del último fotograma analizado. Ver `focus.py`."""
        cfg = replace(self.cfg.ball or TileConfig(nms_iou=.3, max_height=.08), view_px=side, min_conf=min_conf)
        return self._class(img, self.grass.region if self.grass else None, COCO_BALL, BALL, cfg, {}, [(x, y)])

    def _class(self, img: np.ndarray, region: np.ndarray | None, coco: int, cls: int, cfg: TileConfig, cache: dict,
               at: list[tuple[int, int]] | None = None) -> np.ndarray:
        """`at`: esquinas de las ventanas; sin ellas, un mosaico que cubre la imagen."""
        h, w = img.shape[:2]
        view_w, view_h = (min(w, cfg.view_px), min(h, cfg.view_px)) if cfg.view_px else (w, h)
        boxes, conf, cut = [], [], []
        for x, y in at if at is not None else [(x, y) for y in tile_origins(h, view_h, cfg.overlap) for x in tile_origins(w, view_w, cfg.overlap)]:
            if region is not None and not region[y:y + view_h, x:x + view_w].any():
                continue  # solo grada o cielo
            key = (x, y, view_w, view_h)
            if key not in cache:
                cache[key] = self._infer(img[y:y + view_h, x:x + view_w])
            raw = cache[key]
            score = raw[:, 4] * raw[:, 5 + coco]
            r = raw[score >= cfg.min_conf]
            b = np.c_[r[:, :2] - r[:, 2:4] / 2, r[:, :2] + r[:, 2:4] / 2]
            edge = ((b[:, 0] < 2) & (x > 0)) | ((b[:, 1] < 2) & (y > 0)) | ((b[:, 2] > view_w - 2) & (x + view_w < w)) | ((b[:, 3] > view_h - 2) & (y + view_h < h))
            boxes.append(b + (x, y, x, y))
            conf.append(score[score >= cfg.min_conf])
            cut.append(edge)
        if not boxes:
            return empty(DETECTION)
        b, c, e = np.concatenate(boxes), np.concatenate(conf), np.concatenate(cut)
        ok = (b[:, 3] - b[:, 1]) <= cfg.max_height * h
        if region is not None:  # el público y los banquillos quedan fuera: manda dónde pisa
            fx, fy = np.clip((b[:, 0] + b[:, 2]) / 2, 0, w - 1).astype(int), np.clip(b[:, 3], 0, h - 1).astype(int)
            ok &= region[fy, fx] > 0
        b, c, e = b[ok], c[ok], e[ok]
        k = merge_boxes(b, c, e, cfg.nms_iou)
        return to_detections(b[k], c[k], cls, img.shape)

    def _infer(self, tile: np.ndarray) -> np.ndarray:
        blob, r = letterbox(tile, self.size)
        out = decode_yolox(self.session.run(None, {self._input: blob})[0][0], self.size)
        out[:, :4] /= r
        return out
