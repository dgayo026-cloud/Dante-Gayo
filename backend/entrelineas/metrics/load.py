"""Distancia, velocidad y aceleración a partir de una trayectoria en metros. Solo números, sin base de datos.

Método, con los valores de criteria.py:
1. Un tramo se parte donde falten muestras más de `track_max_gap_s`. Nunca se une a través de un hueco.
2. Una muestra que exija ir más rápido que `max_speed_ms` (más `jump_tolerance_m`) se descarta. Si el salto no se
   deshace antes de `track_max_gap_s`, el tramo se parte ahí.
3. Dentro del tramo se pasa a 10 Hz usando los instantes reales y se aplica Savitzky-Golay de orden 2 con ventana
   `smooth_window_s`. La velocidad es la derivada del polinomio ajustado, no la resta de dos muestras.
4. Distancia = suma de velocidad × tiempo, sin contar lo que vaya por debajo de `still_speed_ms`.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from ..db import Row

HZ = 10.0


@dataclass(frozen=True)
class Stretch:
    """Tramo continuo suavizado. `speed` y `accel` tienen un valor por paso de 1/HZ segundos."""

    key: str            # parte a la que pertenece
    t0: float           # reloj de periodo
    speed: np.ndarray
    accel: np.ndarray
    residual_m: float   # diferencia típica entre lo medido y lo suavizado

    @property
    def seconds(self) -> float:
        return (len(self.speed) - 1) / HZ


def _split(t: np.ndarray, x: np.ndarray, y: np.ndarray, c: Row) -> list[np.ndarray]:
    """Índices de cada tramo continuo, sin las muestras que exigirían un salto imposible."""
    runs: list[list[int]] = []
    current: list[int] = []
    for i in range(len(t)):
        if current:
            j = current[-1]
            dt = t[i] - t[j]
            if dt <= 0:
                continue
            if dt <= c["track_max_gap_s"] + 1e-6:
                if np.hypot(x[i] - x[j], y[i] - y[j]) > c["max_speed_ms"] * dt + c["jump_tolerance_m"]:
                    continue
            else:
                runs.append(current)
                current = []
        current.append(i)
    if current:
        runs.append(current)
    return [np.asarray(r) for r in runs]


@lru_cache(maxsize=16)
def _window_fit(window: int, deriv: int) -> np.ndarray:
    """Fila i: pesos que dan, en la muestra i de la ventana, el valor (o la pendiente) de la parábola ajustada a toda ella."""
    x = np.arange(window) - window // 2
    fit = np.linalg.pinv(np.vander(x, 3, increasing=True).astype(float))
    return (np.vander(x, 3, increasing=True) if deriv == 0 else np.c_[np.zeros(window), np.ones(window), 2 * x] * HZ) @ fit


def _savgol(y: np.ndarray, window: int, deriv: int = 0) -> np.ndarray:
    """Savitzky-Golay de orden 2; en los bordes vale la parábola de la primera y de la última ventana. Es el de SciPy, sin rehacer el mismo
    ajuste en cada uno de los cientos de tramos de un partido."""
    fit, half = _window_fit(window, deriv), window // 2
    return np.r_[fit[:half] @ y[:window], np.correlate(y, fit[half], "valid"), fit[half + 1:] @ y[-window:]]


def stretches(key: str, t: np.ndarray, x: np.ndarray, y: np.ndarray, c: Row) -> list[Stretch]:
    out: list[Stretch] = []
    runs = _split(np.asarray(t, float), np.asarray(x, float), np.asarray(y, float), c)
    window = max(5, int(round(c["smooth_window_s"] * HZ)) | 1)
    for idx in runs:
        rt, rx, ry = t[idx], x[idx], y[idx]
        if rt[-1] - rt[0] < max(c["track_min_s"], (window - 1) / HZ) - 1e-6:
            continue
        grid = np.arange(rt[0], rt[-1] + 1e-6, 1 / HZ)
        gx, gy = np.interp(grid, rt, rx), np.interp(grid, rt, ry)
        speed = np.hypot(_savgol(gx, window, 1), _savgol(gy, window, 1))
        accel = _savgol(speed, window, 1)
        sx, sy = _savgol(gx, window), _savgol(gy, window)
        residual = float(np.sqrt(np.mean((np.interp(rt, grid, sx) - rx) ** 2 + (np.interp(rt, grid, sy) - ry) ** 2)))
        out.append(Stretch(key, float(rt[0]), speed, accel, residual))
    return out


def step_speeds(s: Stretch) -> np.ndarray:
    """Velocidad media de cada paso entre dos instantes de la rejilla."""
    return (s.speed[:-1] + s.speed[1:]) / 2


def distance(s: Stretch, c: Row) -> float:
    v = step_speeds(s)
    return float(v[v >= c["still_speed_ms"]].sum() / HZ)


def peak(s: Stretch, c: Row) -> float | None:
    """Mayor velocidad media mantenida durante `peak_window_s`."""
    v = step_speeds(s)
    n = max(1, int(round(c["peak_window_s"] * HZ)))
    return float(np.convolve(v, np.ones(n) / n, "valid").max()) if len(v) >= n else None


BANDS = (("walk", "Andando", None, "band_jog_ms"), ("jog", "Trote", "band_jog_ms", "band_run_ms"), ("run", "Carrera", "band_run_ms", "band_fast_ms"),
         ("fast", "Carrera rápida", "band_fast_ms", "band_sprint_ms"), ("sprint", "Sprint", "band_sprint_ms", None))


def by_band(items: list[Stretch], c: Row) -> list[tuple[str, str, float, float]]:
    """(id, nombre, metros, segundos) por banda de velocidad. Los metros suman la distancia total."""
    out = []
    speeds = np.concatenate([step_speeds(s) for s in items]) if items else np.zeros(0)
    for key, label, lower, upper in BANDS:
        mask = (speeds >= (c[lower] if lower else 0.0)) & (speeds < (c[upper] if upper else np.inf))
        moving = mask & (speeds >= c["still_speed_ms"])
        out.append((key, label, float(speeds[moving].sum() / HZ), float(mask.sum() / HZ)))
    return out


def runs_above(values: np.ndarray, threshold: float, min_s: float) -> int:
    """Veces que se supera un umbral de forma seguida durante al menos `min_s`."""
    above = np.r_[False, values >= threshold, False].astype(int)
    edges = np.flatnonzero(np.diff(above))
    return int(sum(1 for a, b in zip(edges[::2], edges[1::2], strict=True) if (b - a) / HZ >= min_s - 1e-6))
