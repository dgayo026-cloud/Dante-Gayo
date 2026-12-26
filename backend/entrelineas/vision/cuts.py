"""Cortes de plano, tramos sin campo, primeros planos y posibles repeticiones.

Se mira el vídeo a baja frecuencia y, donde algo cambia de golpe, se vuelve a mirar fotograma a fotograma: un corte es un salto
entre dos fotogramas seguidos; un barrido rápido reparte el cambio entre muchos. Los fundidos no se detectan.

Un corte no es un tramo: se guarda en `stats.cuts` de la ejecución. Los tramos se proponen (`source='auto'`,
`review_status='proposed'`) y no descuentan nada hasta que la persona los acepta.
"""

from __future__ import annotations

import sqlite3
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .. import db
from . import motion
from .detect import find_grass
from .frames import FrameReader


@dataclass(frozen=True)
class CutConfig:
    hz: float = 6.0
    width: int = 480
    hist_change: float = .28          # distancia entre histogramas (0..1) que obliga a mirar de cerca
    jump: float = .12                 # desplazamiento de la imagen entre muestras que obliga a mirar de cerca
    residual: float = 1.7             # veces el cambio habitual entre muestras que obliga a mirar de cerca
    sharp: float = 2.5                # un corte destaca al menos tanto sobre el par de fotogramas vecinos típico
    # Cuánto cambia (tanto por mil de la imagen, sin contar el movimiento de cámara), cuántas veces más que el vecino que más cambia
    # y cuántas veces más en diferencia directa. Los tirones del estabilizador se quedan en 5–16 ‰ y vienen de varios en varios.
    clear: tuple[float, float, float] = (12.0, 1.6, 1.15)
    faint: tuple[float, float, float] = (5.0, 4.0, 1.5)      # cambia poco (mismo encuadre), pero completamente aislado
    field_ratio: float = .15          # césped mínimo para decir que se ve el campo
    min_segment_s: float = 1.0
    closeup_max_s: float = 25.0
    replay_s: tuple[float, float] = (2.0, 25.0)


@dataclass
class Shots:
    """Resultado del análisis: cortes, muestras y tramos propuestos."""

    cuts: list[float] = field(default_factory=list)
    segments: list[dict[str, Any]] = field(default_factory=list)    # {kind, t_start, t_end, confidence, label}
    field_share: float | None = None                                # fracción de las muestras en que se ve el campo


@dataclass
class _Look:
    t: float
    hist: np.ndarray
    img: np.ndarray
    grass: float
    occupied: float               # fracción de la zona de campo que no es césped: un primer plano sobre el césped la llena


def analyze(path: Path | str, asset: dict[str, Any], t_from: float, t_to: float, config: CutConfig | None = None, *,
            check: Callable[[], None] | None = None, on_progress: Callable[[float], None] | None = None) -> Shots:
    cfg = config or CutConfig()
    looks: list[_Look] = []
    suspects: list[tuple[float, float]] = []
    prev, usual = None, deque(maxlen=30)
    with FrameReader(path, asset, hz=cfg.hz, max_width=cfg.width, check=check) as reader:
        for f in reader.read(t_from, t_to):
            look = _look(f.t, f.img)
            if prev is not None and _suspicious(prev, look, usual, cfg):
                suspects.append((prev.t, look.t))
            looks.append(look)
            if prev is not None:
                prev.img = np.zeros((0, 0, 3), np.uint8)    # solo hace falta la última: el resto ocuparía memoria sin uso
            prev = look
            if on_progress:
                on_progress(.8 * (f.t - t_from) / max(t_to - t_from, 1e-6))
    with FrameReader(path, asset, max_width=cfg.width, check=check) as reader:
        cuts = []
        for i, (a, b) in enumerate(suspects):
            cuts += _confirm(reader, a, b, cfg)
            if on_progress:
                on_progress(.8 + .2 * (i + 1) / len(suspects))
    out = Shots(cuts=sorted(set(cuts)))
    if looks:
        out.field_share = round(float(np.mean([_sees_field(q, cfg) for q in looks])), 4)
        out.segments = _segments(looks, out.cuts, t_from, min(t_to, looks[-1].t + 1 / cfg.hz), cfg)
        _find_replays(path, asset, out, t_from, min(t_to, looks[-1].t), cfg, check)
    return out


def _look(t: float, img: np.ndarray) -> _Look:
    small = cv2.resize(img, (160, 90), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [12, 4, 6], [0, 180, 0, 256, 0, 256])
    cv2.normalize(hist, hist, 1, 0, cv2.NORM_L1)
    grass = find_grass(img)
    occupied = float((grass.mask[grass.region > 0] == 0).mean()) if grass.region is not None else 1.0
    return _Look(t, cv2.GaussianBlur(hist.reshape(12, 24), (3, 3), 0).ravel(), img, grass.ratio, occupied)


def _change(a: np.ndarray, b: np.ndarray) -> tuple[float, float]:
    """(tanto por mil de píxeles que cambian una vez descontado el movimiento de cámara, desplazamiento del centro).

    Entre dos fotogramas seguidos los jugadores apenas se mueven: si todos saltan a la vez, el plano es otro aunque la cámara
    encuadre lo mismo. Se compara en color, porque una camiseta roja sobre césped casi desaparece en gris. Infinito si no casan."""
    ga, gb = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY), cv2.cvtColor(b, cv2.COLOR_BGR2GRAY)
    pair = motion.match(ga, gb, motion.features(ga))
    if not pair.ok:
        return np.inf, np.inf
    h, w = ga.shape
    s = np.diag([w, h, 1.0])
    to_b = s @ pair.h @ np.linalg.inv(s)
    common = cv2.erode(cv2.warpPerspective(np.full((h, w), 255, np.uint8), to_b, (w, h)), np.ones((7, 7), np.uint8)) > 0   # lo que se ve en los dos
    moved = cv2.warpPerspective(a, to_b, (w, h))
    diff = cv2.absdiff(cv2.GaussianBlur(moved, (5, 5), 0), cv2.GaussianBlur(b, (5, 5), 0)).max(2)
    level = float(np.clip(.6 * gb.std(), 10, 25))
    center = motion.geometry.apply_h(pair.h, np.array([[.5, .5]]))[0]
    return float((diff[common] > level).mean() * 1000) if common.any() else np.inf, float(np.abs(center - .5).max())


def _suspicious(a: _Look, b: _Look, usual: deque[float], cfg: CutConfig) -> bool:
    residual, shift = _change(a.img, b.img)
    typical = float(np.median(usual)) if usual else np.inf
    if np.isfinite(residual):
        usual.append(residual)
    return (cv2.compareHist(a.hist, b.hist, cv2.HISTCMP_BHATTACHARYYA) > cfg.hist_change or shift > cfg.jump
            or not np.isfinite(residual) or residual > max(cfg.faint[0], cfg.residual * typical))


def _confirm(reader: FrameReader, a: float, b: float, cfg: CutConfig) -> list[float]:
    """Mira todos los fotogramas entre dos muestras (y un poco más a cada lado) y busca un salto entre dos seguidos."""
    margin = .25
    times, images = [], []
    for f in reader.read(max(0.0, a - margin), b + margin):
        times.append(f.t)
        images.append(f.img)
    if len(times) < 4:
        return []
    pairs = list(zip(images, images[1:], strict=False))
    change = np.array([_change(p, q)[0] for p, q in pairs])
    direct = np.array([float(cv2.absdiff(p, q).mean()) for p, q in pairs])
    k = _jump(change, direct, cfg)
    return [times[k + 1]] if k is not None and a - 1e-6 < times[k + 1] <= b + 1e-6 else []


def _jump(change: np.ndarray, direct: np.ndarray, cfg: CutConfig) -> int | None:
    """Índice del par de fotogramas seguidos entre los que hay un corte, si lo hay."""
    k = int(np.lexsort((direct, change))[-1])
    others, near = np.delete(change, k), np.delete(direct, k)
    around = float(np.median(others))   # infinito si el barrido emborrona varios seguidos: no es un corte
    if not np.isfinite(around):
        return None
    # Que dos fotogramas no casen puede ser una imagen lisa o movida: además tienen que parecerse mucho menos que los de al lado.
    if not np.isfinite(change[k]):
        return k if direct[k] > 1.8 * float(np.median(near)) else None
    if change[k] <= cfg.sharp * max(around, .5):
        return None
    alone = change[k] / max(1.0, float(others[np.isfinite(others)].max()))
    differs = direct[k] / max(1e-6, float(near.max()))
    return k if any(change[k] > c and alone > n and differs > d for c, n, d in (cfg.clear, cfg.faint)) else None


def _sees_field(q: _Look, cfg: CutConfig) -> bool:
    return q.grass >= cfg.field_ratio and q.occupied < .45


def _segments(looks: list[_Look], cuts: list[float], t_from: float, t_to: float, cfg: CutConfig) -> list[dict[str, Any]]:
    """Tramos seguidos sin campo a la vista. Entre dos cortes y breve, primer plano; si no, tramo sin campo."""
    t = np.array([q.t for q in looks])
    hidden = np.array([not _sees_field(q, cfg) for q in looks])
    # Un corte tiene el instante exacto; sin corte cerca, el borde queda entre dos muestras.
    edges = np.flatnonzero(np.diff(hidden.astype(int))) + 1
    bounds = [t_from, *(_snap(t[i - 1], t[i], cuts) for i in edges), t_to]
    out = []
    for k, (a, b) in enumerate(zip(bounds, bounds[1:], strict=False)):
        state = bool(hidden[0]) ^ bool(k % 2)
        if not state or b - a < cfg.min_segment_s:
            continue
        by_cut = (a in cuts) + (b in cuts)
        if by_cut and b - a <= cfg.closeup_max_s:
            out.append({"kind": "closeup", "t_start": a, "t_end": b, "confidence": .5 + .15 * by_cut, "label": "Primer plano (detectado)"})
        else:
            out.append({"kind": "no_field", "t_start": a, "t_end": b, "confidence": .7, "label": "Sin campo a la vista (detectado)"})
    return out


def _snap(a: float, b: float, cuts: list[float]) -> float:
    near = [c for c in cuts if a - .05 <= c <= b + .05]
    return near[0] if near else (a + b) / 2


def _find_replays(path: Path | str, asset: dict[str, Any], out: Shots, t_from: float, t_to: float, cfg: CutConfig, check: Callable[[], None] | None) -> None:
    """Plano breve con campo, metido entre dos planos que son continuación uno del otro: el juego seguía y algo se insertó.

    No distingue una repetición de otra cámara en directo, así que la seguridad es baja y siempre decide la persona."""
    hidden = [(s["t_start"], s["t_end"]) for s in out.segments]
    seen = lambda a, b: not any(max(a, c) < min(b, d) - .1 for c, d in hidden)  # noqa: E731
    edges = [t_from, *out.cuts, t_to]
    shots = list(zip(edges, edges[1:], strict=False))
    with FrameReader(path, asset, max_width=cfg.width, check=check) as reader:
        for i in range(1, len(shots) - 1):
            (a, b), before, after = shots[i], shots[i - 1], shots[i + 1]
            if not cfg.replay_s[0] <= b - a <= cfg.replay_s[1] or not (seen(a, b) and seen(*before) and seen(*after)):
                continue
            left, right = reader.at(max(before[0], a - .06)), reader.at(b)
            if left is None or right is None:
                continue
            ga, gb = (cv2.cvtColor(q.img, cv2.COLOR_BGR2GRAY) for q in (left, right))
            if motion.match(ga, gb, motion.features(ga), max_shift=1.0).ok:
                out.segments.append({"kind": "replay", "t_start": a, "t_end": b, "confidence": .4, "label": "Posible repetición (detectada)"})
    out.segments.sort(key=lambda s: s["t_start"])


def store_segments(conn: sqlite3.Connection, asset: dict[str, Any], segments: list[dict[str, Any]], t_from: float, t_to: float) -> int:
    """Sustituye las propuestas automáticas sin revisar de ese rango. Lo que la persona ya decidió se respeta: un tramo que
    coincide con uno revisado (también si lo rechazó) no se vuelve a proponer."""
    with db.tx(conn):
        conn.execute("DELETE FROM segments WHERE asset_id=? AND source='auto' AND review_status='proposed' AND t_start<? AND t_end>?",
                     (asset["id"], t_to, t_from))
        reviewed = db.rows(conn, "SELECT kind, t_start, t_end FROM segments WHERE asset_id=? AND kind<>'play'", (asset["id"],))
        n = 0
        for s in segments:
            size = s["t_end"] - s["t_start"]
            if any(min(s["t_end"], r["t_end"]) - max(s["t_start"], r["t_start"]) > .5 * size for r in reviewed):
                continue
            db.insert(conn, "segments", {**s, "match_id": asset["match_id"], "asset_id": asset["id"], "source": "auto", "review_status": "proposed"})
            n += 1
    return n
