"""Movimiento de cámara: homografía entre fotogramas por flujo óptico, con una calidad por par.

Una cámara que gira y hace zoom desde un punto fijo de la grada cumple una homografía para toda la imagen, fondo incluido.
Los jugadores no la cumplen: se enmascaran si se conocen sus cajas y, si no, RANSAC los descarta.

Las homografías van en coordenadas normalizadas (0..1). `quality` es 0..1; por debajo de `MIN_QUALITY` el par no es fiable
y no se debe encadenar nada a través de él (corte de plano, barrido borroso, imagen sin textura).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from .. import geometry
from ..config import Settings
from .frames import FrameReader, source_path

MIN_QUALITY = 0.35
_LK = {"winSize": (21, 21), "maxLevel": 4, "criteria": (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 20, 0.03)}
_CORNERS = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], float)
_RANSAC_PX = 1.5
_MIN_INLIERS = 12
_BLOCK_S = 10.0


@dataclass
class Pair:
    """Paso de un fotograma a otro. `h` lleva puntos normalizados del primero al segundo."""

    h: np.ndarray
    quality: float

    @property
    def ok(self) -> bool:
        return self.quality >= MIN_QUALITY


FAILED = Pair(np.eye(3), 0.0)


def to_gray(img: np.ndarray, width: int) -> np.ndarray:
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return gray if w <= width else cv2.resize(gray, (width, round(h * width / w)), interpolation=cv2.INTER_AREA)


def features(gray: np.ndarray, boxes: np.ndarray | None = None) -> np.ndarray:
    """Esquinas repartidas por la imagen (n, 2), en píxeles, fuera de las cajas de jugadores."""
    h, w = gray.shape
    mask = np.full((h, w), 255, np.uint8)
    for x, y, bw, bh in np.asarray(boxes if boxes is not None else [], float).reshape(-1, 4):
        cv2.rectangle(mask, (int((x - .2 * bw) * w), int((y - .1 * bh) * h)), (int((x + 1.2 * bw) * w), int((y + 1.1 * bh) * h)), 0, -1)
    # Por celdas: un rótulo o una valla con mucho contraste no puede quedarse con todas las esquinas.
    out = []
    for r in range(4):
        for c in range(6):
            y0, y1, x0, x1 = r * h // 4, (r + 1) * h // 4, c * w // 6, (c + 1) * w // 6
            p = cv2.goodFeaturesToTrack(gray[y0:y1, x0:x1], 40, .02, 7, mask=mask[y0:y1, x0:x1])
            if p is not None:
                out.append(p.reshape(-1, 2) + (x0, y0))
    return np.concatenate(out).astype(np.float32) if out else np.zeros((0, 2), np.float32)


def _normalize(h_px: np.ndarray, shape: tuple[int, int]) -> np.ndarray:
    s = np.diag([shape[1], shape[0], 1.0])
    h = np.linalg.inv(s) @ h_px @ s
    return h / h[2, 2]


def _plausible(h: np.ndarray, max_shift: float) -> bool:
    """Descarta espejos, colapsos y saltos que ninguna cámara hace en ese intervalo."""
    p = geometry.apply_h(h, _CORNERS)
    if not np.isfinite(p).all() or np.abs(p - _CORNERS).max() > max_shift:
        return False
    d1, d2 = p[2] - p[0], p[3] - p[1]
    area = 0.5 * (d1[0] * d2[1] - d1[1] * d2[0])
    return bool(.4 < area < 2.5)


def match(a: np.ndarray, b: np.ndarray, pts: np.ndarray, guess: np.ndarray | None = None, max_shift: float = .5) -> Pair:
    """Homografía de `a` a `b` siguiendo los puntos `pts` de `a`. `guess`: estimación previa (normalizada), si la hay."""
    if len(pts) < _MIN_INLIERS:
        return FAILED
    flags, start = 0, None
    if guess is not None:
        size = np.array([a.shape[1], a.shape[0]], float)
        start = geometry.apply_h(guess, pts / size) * size
        seen = np.isfinite(start).all(1) & (start > 0).all(1) & (start < size).all(1)
        pts, start = pts[seen], start[seen].astype(np.float32)
        if len(pts) < _MIN_INLIERS:
            return FAILED
        flags = cv2.OPTFLOW_USE_INITIAL_FLOW
    fwd, st1, _ = cv2.calcOpticalFlowPyrLK(a, b, pts, None if start is None else start.copy(), flags=flags, **_LK)
    back, st2, _ = cv2.calcOpticalFlowPyrLK(b, a, fwd, pts.copy(), flags=cv2.OPTFLOW_USE_INITIAL_FLOW, **_LK)
    good = (st1.ravel() == 1) & (st2.ravel() == 1) & (np.linalg.norm(back - pts, axis=1) < 1.0)
    p, q = pts[good], fwd[good]
    if len(p) < _MIN_INLIERS:
        return FAILED
    h_px, inliers = cv2.findHomography(p, q, cv2.USAC_MAGSAC, _RANSAC_PX, maxIters=2000, confidence=.999)
    if h_px is None:
        return FAILED
    n_in = int(inliers.sum())
    if n_in < _MIN_INLIERS:
        return FAILED
    h = _normalize(h_px, a.shape)
    if not _plausible(h, max_shift):
        return FAILED
    # Pocos puntos, muchos atípicos o puntos amontonados en una esquina restan confianza por separado.
    hull = cv2.contourArea(cv2.convexHull(p[inliers.ravel() == 1])) / (a.shape[0] * a.shape[1])
    followed = good.mean()
    quality = min(1.0, n_in / 40) * min(1.0, n_in / len(p) / .5) * min(1.0, hull / .15) * min(1.0, followed / .25)
    return Pair(h, float(quality))


class CameraMotion:
    """Movimiento entre fotogramas consecutivos, en flujo. Lo usa el seguimiento."""

    def __init__(self, width: int = 640):
        self.width, self._gray, self._boxes = width, None, None

    def reset(self) -> None:
        self._gray = None

    def step(self, img: np.ndarray) -> Pair | None:
        """Paso del fotograma anterior a este. None en el primero (o tras `reset`)."""
        prev, self._gray = self._gray, to_gray(img, self.width)
        if prev is None:
            return None
        pair = match(prev, self._gray, features(prev, self._boxes))
        # Por debajo de medio píxel es ruido de medida: con cámara fija no debe arrastrar a nadie.
        if pair.ok and np.abs(geometry.apply_h(pair.h, _CORNERS) - _CORNERS).max() < .5 / self.width:
            pair = Pair(np.eye(3), pair.quality)
        return pair

    def mask(self, boxes: np.ndarray) -> None:
        """Cajas de jugadores del último fotograma, para no usarlas como fondo en el paso siguiente."""
        self._boxes = boxes


class _Chain:
    """Acumula hacia la referencia comparando con un fotograma clave, no solo con el anterior: así la deriva crece por
    cada cambio de fotograma clave y no por cada fotograma."""

    def __init__(self, gray: np.ndarray, boxes: np.ndarray | None):
        self.to_ref = np.eye(3)        # del fotograma clave a la referencia
        self.key, self.pts = gray, features(gray, boxes)
        self.prev, self.prev_pts, self.prev_to_key = gray, self.pts, np.eye(3)
        self.lost = False

    def step(self, gray: np.ndarray, boxes: np.ndarray | None) -> tuple[np.ndarray, float]:
        """Homografía de este fotograma a la referencia y su calidad. Tras una pérdida devuelve NaN y 0 hasta el final."""
        if self.lost:
            return np.full((3, 3), np.nan), 0.0
        local = match(self.prev, gray, self.prev_pts)
        if not local.ok:
            self.lost = True
            return np.full((3, 3), np.nan), 0.0
        key_to_now = local.h @ np.linalg.inv(self.prev_to_key)
        direct = match(self.key, gray, self.pts, guess=key_to_now, max_shift=1.0)
        if direct.quality >= .5:
            key_to_now = direct.h
        now_to_key = np.linalg.inv(key_to_now / key_to_now[2, 2])
        now_to_key /= now_to_key[2, 2]
        h = self.to_ref @ now_to_key
        h /= h[2, 2]
        self.prev, self.prev_pts, self.prev_to_key = gray, features(gray, boxes), now_to_key
        if direct.quality < .7 or _overlap(key_to_now) < .6:
            self.key, self.pts, self.to_ref, self.prev_to_key = gray, self.prev_pts, h, np.eye(3)
        return h, local.quality


def _overlap(h: np.ndarray) -> float:
    """Fracción del fotograma clave que sigue en cuadro."""
    g = np.stack(np.meshgrid(np.linspace(.05, .95, 10), np.linspace(.05, .95, 10)), -1).reshape(-1, 2)
    p = geometry.apply_h(h, g)
    return float(((p >= 0) & (p <= 1)).all(1).mean())


def estimate(asset: dict[str, Any], t_from: float, t_to: float, t_ref: float, *, settings: Settings | None = None, hz: float = 10.0,
             width: int = 960, boxes_at: Callable[[float], np.ndarray] | None = None, check: Callable[[], None] | None = None,
             on_progress: Callable[[float], None] | None = None) -> dict[str, np.ndarray]:
    """Homografía de cada instante de [t_from, t_to] hacia el fotograma de `t_ref`.

    Devuelve {"t": (n,), "H": (n, 3, 3), "quality": (n,)}. `H[i]` lleva puntos normalizados de la imagen en `t[i]` a la imagen
    en `t_ref`. Donde la calidad cae por debajo de MIN_QUALITY se corta: de ahí en adelante (alejándose de `t_ref`) la calidad
    es 0 y `H` es NaN. `boxes_at(t)` da cajas x, y, w, h de jugadores que no deben contar como fondo.
    """
    lo, hi = max(0.0, min(t_from, t_ref)), max(t_to, t_ref)
    done = 0.0
    rows: list[tuple[float, np.ndarray, float]] = []

    def load(a: float, b: float) -> list[tuple[float, np.ndarray, np.ndarray | None]]:
        return [(f.t, cv2.cvtColor(f.img, cv2.COLOR_BGR2GRAY), boxes_at(f.t) if boxes_at else None) for f in reader.read(a, b)]

    def advance(seconds: float) -> None:
        nonlocal done
        done += seconds
        if on_progress:
            on_progress(min(1.0, done / max(hi - lo, 1e-6)))

    with FrameReader(source_path(asset, settings), asset, hz=hz, max_width=width, check=check) as reader:
        # Por bloques: una parte entera no cabe en memoria. Hacia atrás se lee cada bloque del derecho y se recorre del revés.
        ref = reader.at(t_ref)
        if ref is None:
            return {"t": np.zeros(0), "H": np.zeros((0, 3, 3)), "quality": np.zeros(0)}
        rows.append((ref.t, np.eye(3), 1.0))
        gray, boxes = cv2.cvtColor(ref.img, cv2.COLOR_BGR2GRAY), boxes_at(ref.t) if boxes_at else None
        chain, a = _Chain(gray, boxes), ref.t + 1e-4
        while a < hi:
            b = min(hi, a + _BLOCK_S)
            rows += [(t, *chain.step(g, m)) for t, g, m in load(a, b)]
            advance(b - a)
            a = b
        chain, b = _Chain(gray, boxes), ref.t
        while b > lo:
            a = max(lo, b - _BLOCK_S)
            rows += [(t, *chain.step(g, m)) for t, g, m in reversed(load(a, b))]
            advance(b - a)
            b = a
    rows = sorted((r for r in rows if t_from - 1e-6 <= r[0] < t_to + 1e-6), key=lambda r: r[0])
    return {"t": np.array([r[0] for r in rows]), "H": np.array([r[1] for r in rows]).reshape(-1, 3, 3), "quality": np.array([r[2] for r in rows])}
