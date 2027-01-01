"""Segunda mirada al balón: ventanas pequeñas y ampliadas que se desplazan con él y con la cámara.

Los mosaicos reparten la resolución por igual y el balón mide unos 10 px, así que a ratos se deja de ver. Aquí, fotograma a
fotograma, se guarda por dónde iba, se lleva al encuadre nuevo con el movimiento de la cámara y se mira solo ahí con más aumento.
Si no hay rastro reciente, se mira donde hay más jugadores juntos. Son como mucho unas pocas inferencias por fotograma.

No decide cuál es el balón: solo añade candidatos. Lo decide `track_ball` con todo el rango a la vista.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from .. import geometry
from .motion import Pair
from .samples import BALL, DETECTION, empty


@dataclass(frozen=True)
class FocusConfig:
    view_px: int = 288                # lado de la ventana en píxeles del vídeo. Más pequeña empeora (docs/MODELOS.md)
    trails: int = 2                   # rastros que se persiguen a la vez: uno puede ser una mancha
    crowd: int = 1                    # ventanas sobre el grupo de jugadores cuando no hay rastro
    hold_s: float = 1.5               # cuánto se sigue mirando donde debería estar sin haberlo visto
    trust: float = .12                # seguridad mínima para abrir un rastro o corregirlo
    static_s: float = 1.5             # quieto más que esto respecto al campo no es el balón en juego
    max_speed: float = 1.6            # en alturas de imagen por segundo, como `BallConfig`


@dataclass
class _Trail:
    at: np.ndarray                    # dónde debería estar en este fotograma, 0..1
    first: np.ndarray                 # dónde empezó, llevado a este encuadre
    velocity: np.ndarray
    size: float                       # alto, 0..1
    began: float
    seen: float
    score: float


class BallFocus:
    """`look(img, x, y, lado)` devuelve los candidatos de balón de una ventana con su esquina en (x, y) píxeles."""

    def __init__(self, look: Callable[[np.ndarray, int, int, int], np.ndarray], config: FocusConfig | None = None):
        self.look, self.cfg, self.trails, self.last, self.windows = look, config or FocusConfig(), [], None, 0

    def reset(self) -> None:
        self.trails, self.last = [], None

    def step(self, img: np.ndarray, dets: np.ndarray, pair: Pair | None, t: float) -> np.ndarray:
        """Candidatos de balón nuevos de este fotograma. `dets`: lo que ya dieron los mosaicos."""
        cfg, (height, width) = self.cfg, img.shape[:2]
        aspect = np.array([width / height, 1.0])
        dt = t - self.last if self.last is not None else 0.0
        self.last = t
        if pair is not None and not pair.ok:
            self.trails = []
        for tr in self.trails:
            if pair is not None:
                tr.at, tr.first = geometry.apply_h(pair.h, np.stack([tr.at, tr.first]))
            tr.at = tr.at + tr.velocity * dt
            tr.score *= .9
        balls = dets[dets["cls"] == BALL]
        sure = balls[balls["conf"] >= cfg.trust]
        free = set(range(len(sure)))
        found, looked = [], []
        # Con un encuadre casi degenerado el punto se va al infinito: ese rastro ya no dice dónde mirar.
        self.trails = sorted((tr for tr in self.trails if t - tr.seen <= cfg.hold_s + 1e-6 and np.isfinite([tr.at, tr.first]).all()), key=lambda tr: -tr.score)
        for n, tr in enumerate(self.trails):
            k = self._nearest(tr, sure, free, dt, aspect)
            if k is not None:
                free.discard(k)
                self._hit(tr, sure[k], t, dt)
                continue
            tr.velocity = tr.velocity * .85
            if n >= cfg.trails:
                continue
            new = self._window(img, tr.at, looked)
            if new is None:
                continue
            found.append(new)
            good = new[new["conf"] >= cfg.trust]
            k = self._nearest(tr, good, set(range(len(good))), dt, aspect)
            if k is not None:
                self._hit(tr, good[k], t, dt)
        for k in free:
            c = _center(sure[k])
            self.trails.append(_Trail(c, c, np.zeros(2), float(sure[k]["h"]), t, t, float(sure[k]["conf"])))
        self.trails = [tr for tr in self.trails if (tr.at > 0).all() and (tr.at < 1).all() and not self._still(tr, t, aspect)]
        if not self.trails and cfg.crowd:
            people = dets[dets["cls"] != BALL]
            feet = np.c_[people["x"] + people["w"] / 2, people["y"] + people["h"]].astype(float)
            for _ in range(cfg.crowd):
                if not len(feet):
                    break
                near = np.abs(feet[:, None] - feet[None]) * (width, height) < cfg.view_px / 2
                spot = near.all(2).sum(1).argmax()
                inside = near.all(2)[spot]
                new = self._window(img, feet[inside].mean(0), looked)
                found += [new] if new is not None else []
                for k in np.flatnonzero(new["conf"] >= cfg.trust) if new is not None else ():
                    c = _center(new[k])
                    self.trails.append(_Trail(c, c, np.zeros(2), float(new[k]["h"]), t, t, float(new[k]["conf"])))
                feet = feet[~inside]
        return _new(np.concatenate(found), balls) if found else empty(DETECTION)

    def _window(self, img: np.ndarray, at: np.ndarray, looked: list[tuple[int, int]]) -> np.ndarray | None:
        side, (h, w) = self.cfg.view_px, img.shape[:2]
        x, y = (int(np.clip(round(c * n - side / 2), 0, max(0, n - side))) for c, n in zip(at, (w, h), strict=True))
        if any(abs(x - a) < side / 4 and abs(y - b) < side / 4 for a, b in looked):
            return None
        looked.append((x, y))
        self.windows += 1
        return self.look(img, x, y, side)

    def _nearest(self, tr: _Trail, balls: np.ndarray, free: set[int], dt: float, aspect: np.ndarray) -> int | None:
        if not free:
            return None
        k = np.array(sorted(free))
        far = np.linalg.norm((np.c_[balls["x"] + balls["w"] / 2, balls["y"] + balls["h"] / 2][k] - tr.at) * aspect, axis=1)
        i = int(far.argmin())
        return int(k[i]) if far[i] <= self.cfg.max_speed * max(dt, .04) + 2 * tr.size else None

    @staticmethod
    def _hit(tr: _Trail, ball: np.void, t: float, dt: float) -> None:
        c, gap = _center(ball), max(t - tr.seen, 1e-3)
        # `at` ya llevaba la velocidad: lo que sobra es lo que le faltaba.
        tr.velocity = tr.velocity + .5 * (c - tr.at) / gap
        tr.at, tr.size, tr.seen, tr.score = c, float(ball["h"]), t, tr.score + float(ball["conf"])

    def _still(self, tr: _Trail, t: float, aspect: np.ndarray) -> bool:
        return t - tr.began > self.cfg.static_s and float(np.linalg.norm((tr.at - tr.first) * aspect)) < 2.5 * tr.size


def _center(ball: np.void) -> np.ndarray:
    return np.array([ball["x"] + ball["w"] / 2, ball["y"] + ball["h"] / 2], float)


def _new(found: np.ndarray, known: np.ndarray) -> np.ndarray:
    """Los que no son otra vista de algo que ya estaba. Entre dos ventanas gana el más seguro."""
    keep: list[np.void] = []
    for b in found[np.argsort(-found["conf"], kind="stable")]:
        if not any(np.abs(_center(b) - _center(o)).max() < .6 * max(b["h"], o["h"]) for o in [*known, *keep]):
            keep.append(b)
    return np.array(keep, dtype=DETECTION) if keep else empty(DETECTION)
