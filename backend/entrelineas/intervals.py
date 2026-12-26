"""Álgebra de intervalos [inicio, fin). Base de toda la cobertura y de los denominadores en minutos."""

from __future__ import annotations

from collections.abc import Iterable

import numpy as np

Interval = tuple[float, float]
EPS = 1e-6


def union(items: Iterable[Interval], join_gap: float = 0.0) -> list[Interval]:
    out: list[Interval] = []
    for a, b in sorted((float(a), float(b)) for a, b in items if b - a > EPS):
        if out and a <= out[-1][1] + join_gap + EPS:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def intersect(xs: Iterable[Interval], ys: Iterable[Interval]) -> list[Interval]:
    a, b, out, i, j = union(xs), union(ys), [], 0, 0
    while i < len(a) and j < len(b):
        lo, hi = max(a[i][0], b[j][0]), min(a[i][1], b[j][1])
        if hi - lo > EPS:
            out.append((lo, hi))
        if a[i][1] < b[j][1]:
            i += 1
        else:
            j += 1
    return out


def subtract(xs: Iterable[Interval], ys: Iterable[Interval]) -> list[Interval]:
    out: list[Interval] = []
    cuts = union(ys)
    for a, b in union(xs):
        cur = a
        for c, d in cuts:
            if d <= cur or c >= b:
                continue
            if c - cur > EPS:
                out.append((cur, c))
            cur = max(cur, d)
        if b - cur > EPS:
            out.append((cur, b))
    return out


def total(items: Iterable[Interval]) -> float:
    return sum(b - a for a, b in union(items))


def contains(items: Iterable[Interval], t: float) -> bool:
    return any(a - EPS <= t < b + EPS for a, b in items)


def mask(items: Iterable[Interval], t: np.ndarray) -> np.ndarray:
    """`contains` para muchos instantes a la vez."""
    out = np.zeros(len(t), bool)
    for a, b in items:
        out |= (t >= a - EPS) & (t < b + EPS)
    return out
