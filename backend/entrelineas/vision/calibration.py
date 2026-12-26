"""Del vídeo al campo: homografías por tramo, con su error medido en metros.

* Los puntos `fit` calculan la homografía; los `check` quedan fuera y miden el error de verdad. Con 4 puntos justos el
  ajuste pasa por todos y su error es 0 siempre: por eso, sin puntos de comprobación, el estado no pasa de `low_quality`.
* Solo las calibraciones `valid` dan posiciones (`FieldMap`). El resto se enseña con su motivo.
* Con la cámara en movimiento, `calibration_motion` guarda la homografía de cada instante hacia `t_ref`. Donde se pierde el
  seguimiento del fondo, o donde otro fotograma calibrado mide demasiada deriva, la calibración deja de valer.
* Con dos fotogramas calibrados en el mismo tramo, entre ambos se usan los dos, con más peso para el más cercano.
* Recalibrar un fotograma sustituye a la anterior solo en el tramo nuevo. Fuera de él sigue valiendo la de antes, partida en dos si hace
  falta: por eso el tramo de una calibración puede no contener su `t_ref`.
"""

from __future__ import annotations

import itertools
import math
import sqlite3
import zlib
from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass
from typing import Any

import numpy as np

from .. import db, geometry, intervals, journal
from ..config import Settings
from ..errors import AppError
from ..intervals import EPS, Interval

MOTION = np.dtype([("t", "<f8"), ("h", "<f8", (3, 3)), ("q", "<f4")])
MOTION_GAP_S = 0.5              # entre dos muestras de movimiento más separadas no se interpola
MOTION_HZ = 10.0
MIN_REST_S = 0.1                # lo que sobra de un tramo recalibrado y es más corto que esto es redondeo, no tramo
STATIC_REACH_S = 0.05           # sin movimiento calculado, una calibración `compensated` solo vale en su fotograma
MIN_IMG_GAP = 0.012             # dos referencias más juntas que esto (en alturas de imagen) son la misma a efectos prácticos
MIN_FLAT_IMG, MIN_FLAT_M = 0.02, 1.5  # altura mínima de los triángulos que forman las referencias, en imagen y en metros
ZONES_X = (("left", "izquierda"), ("middle", "centro"), ("right", "derecha"))
ZONES_Y = (("far", "Banda lejana"), ("mid", "Franja central"), ("near", "Banda cercana"))


# ── Referencias del campo ────────────────────────────────────────────────────────────────────


def references(fmt: dict[str, Any], length: float, width: float) -> list[dict[str, Any]]:
    """Puntos reconocibles del campo, nombrados como se ven desde la cámara. Solo los que existen pintados en ese formato."""
    mid, half = width / 2, length / 2
    refs: list[tuple[str, str, float, float]] = [
        ("corner_far_left", "Esquina lejana izquierda", 0, 0), ("corner_far_right", "Esquina lejana derecha", length, 0),
        ("corner_near_left", "Esquina cercana izquierda", 0, width), ("corner_near_right", "Esquina cercana derecha", length, width),
        ("halfway_far", "Medio campo con la banda lejana", half, 0), ("halfway_near", "Medio campo con la banda cercana", half, width),
        ("center", "Punto central", half, mid),
    ]
    if r := fmt["circle_r_m"]:
        refs += [("circle_far", "Círculo central: corte lejano con el medio campo", half, mid - r), ("circle_near", "Círculo central: corte cercano con el medio campo", half, mid + r),
                 ("circle_left", "Círculo central: extremo izquierdo", half - r, mid), ("circle_right", "Círculo central: extremo derecho", half + r, mid)]
    for side, name, sign, x0 in (("left", "izquierda", 1, 0.0), ("right", "derecha", -1, length)):
        if p := fmt["penalty_m"]:
            refs.append((f"penalty_{side}", f"Punto de penalti {'izquierdo' if side == 'left' else 'derecho'}", x0 + sign * p, mid))
        if g := fmt["goal_width_m"]:
            refs += [(f"post_{side}_far", f"Portería {name}: pie del poste lejano", x0, mid - g / 2), (f"post_{side}_near", f"Portería {name}: pie del poste cercano", x0, mid + g / 2)]
        # En sala el área es curva: el rectángulo sirve para clasificar zonas, pero sus esquinas no están pintadas.
        if not fmt["goal_area_depth_m"]:
            continue
        for key, label, depth, across in (("area", f"Área {name}", fmt["area_depth_m"], fmt["area_width_m"]),
                                          ("goal_area", f"Área pequeña {name}", fmt["goal_area_depth_m"], fmt["goal_area_width_m"])):
            for end, end_label, y in (("far", "lejana", mid - across / 2), ("near", "cercana", mid + across / 2)):
                refs += [(f"{key}_{side}_{end}_line", f"{label}: unión {end_label} con la línea de fondo", x0, y),
                         (f"{key}_{side}_{end}_front", f"{label}: esquina {end_label}", x0 + sign * depth, y)]
        if r and (inner := r * r - (fmt["area_depth_m"] - p) ** 2) > 1:  # la media luna corta la frontal
            for end, end_label, s in (("far", "lejano", -1), ("near", "cercano", 1)):
                refs.append((f"arc_{side}_{end}", f"Media luna {name}: corte {end_label} con la frontal", x0 + sign * fmt["area_depth_m"], mid + s * math.sqrt(inner)))
    return [{"name": n, "label": label, "field": [round(float(x), 3), round(float(y), 3)]} for n, label, x, y in refs]


def match_references(conn: sqlite3.Connection, match_id: str) -> list[dict[str, Any]]:
    """Referencias de este partido. Vacío si el formato no tiene medidas y nadie las ha declarado."""
    match = db.get(conn, "matches", match_id)
    dims = geometry.field_dims(match)
    return references(geometry.FORMATS.get(match["format"], geometry.FORMATS["custom"]), *dims) if dims else []


def field_lines(fmt: dict[str, Any], length: float, width: float) -> list[np.ndarray]:
    """Líneas pintadas como polilíneas densas en metros: al proyectarlas, una recta puede salir del cuadro a mitad."""
    mid, half = width / 2, length / 2

    def seg(*pts: tuple[float, float]) -> np.ndarray:
        parts = [np.linspace(a, b, 24)[:-1] for a, b in itertools.pairwise(np.array(pts, float))]
        return np.concatenate([*parts, np.array([pts[-1]], float)])

    lines = [seg((0, 0), (length, 0), (length, width), (0, width), (0, 0)), seg((half, 0), (half, width))]
    if r := fmt["circle_r_m"]:
        a = np.linspace(0, 2 * np.pi, 49)
        lines.append(np.c_[half + r * np.cos(a), mid + r * np.sin(a)])
    for x0, sign in ((0.0, 1), (length, -1)):
        for depth, across in ((fmt["area_depth_m"], fmt["area_width_m"]), (fmt["goal_area_depth_m"], fmt["goal_area_width_m"])):
            if depth and across and fmt["goal_area_depth_m"]:
                x1 = x0 + sign * depth
                lines.append(seg((x0, mid - across / 2), (x1, mid - across / 2), (x1, mid + across / 2), (x0, mid + across / 2)))
    return lines


# ── Homografía ───────────────────────────────────────────────────────────────────────────────


@dataclass
class Solution:
    h: np.ndarray                 # imagen normalizada → metros
    errors: np.ndarray            # error de cada punto en metros, en el orden recibido
    fit_rms: float
    fit_max: float
    check_rms: float | None
    check_max: float | None
    n_check: int


class Degenerate(AppError):
    """Las referencias no determinan el campo. Se puede arreglar marcando otras."""

    status = 422


def _altitude(p: np.ndarray) -> float:
    """Altura menor de un triángulo: 0 si los tres puntos están en línea."""
    d = [np.linalg.norm(p[i] - p[j]) for i, j in ((0, 1), (1, 2), (2, 0))]
    u, v = p[1] - p[0], p[2] - p[0]
    return float(abs(u[0] * v[1] - u[1] * v[0]) / max(*d, 1e-12))


def _check_spread(img: np.ndarray, field: np.ndarray, fit: np.ndarray, names: list[str]) -> None:
    for i, j in itertools.combinations(range(len(img)), 2):
        if np.linalg.norm(field[i] - field[j]) < 0.05:  # ni como comprobación: repetir un punto de ajuste no comprueba nada
            raise Degenerate("referencias_repetidas", "Has marcado dos veces la misma referencia del campo. Quita una.", {"names": [names[i], names[j]]})
        if fit[i] and fit[j] and np.linalg.norm(img[i] - img[j]) < MIN_IMG_GAP:
            raise Degenerate("referencias_juntas", "Dos referencias están casi en el mismo punto de la imagen. Sepáralas o quita una.", {"names": [names[i], names[j]]})
    img, field = img[fit], field[fit]

    def quad(pts: np.ndarray, idx: tuple[int, ...]) -> float:
        return min(_altitude(pts[list(c)]) for c in itertools.combinations(idx, 3))

    # Hace falta al menos un grupo de cuatro sin tres en línea; con eso la solución es única.
    if not any(quad(img, c) >= MIN_FLAT_IMG and quad(field, c) >= MIN_FLAT_M for c in itertools.combinations(range(len(img)), 4)):
        raise Degenerate("referencias_alineadas", "Las referencias están casi en línea y no fijan el campo. Marca cuatro que formen un cuadrilátero, con puntos cerca y lejos de la cámara.")


def _normalizer(p: np.ndarray) -> np.ndarray:
    c = p.mean(0)
    s = math.sqrt(2) / max(np.linalg.norm(p - c, axis=1).mean(), 1e-9)
    return np.array([[s, 0, -s * c[0]], [0, s, -s * c[1]], [0, 0, 1]])


def _dlt(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    a = []
    for (x, y), (u, v) in zip(src, dst, strict=True):
        a += [[-x, -y, -1, 0, 0, 0, u * x, u * y, u], [0, 0, 0, -x, -y, -1, v * x, v * y, v]]
    return np.linalg.svd(np.array(a))[2][-1].reshape(3, 3)


def solve(points: list[dict[str, Any]], aspect: float) -> Solution:
    """Homografía imagen → campo con los puntos `fit`, y su error en metros en todos.

    El error humano está en el clic, así que se minimiza la distancia en la imagen (con pérdida robusta: una referencia mal
    puesta no arrastra a las demás) y luego se expresa en metros. `aspect` = ancho / alto, para que x e y pesen lo mismo.
    """
    from scipy.optimize import least_squares
    fit = np.array([p["use"] != "check" for p in points], bool)
    img = np.array([p["img"] for p in points], float).reshape(-1, 2)
    field = np.array([p["field"] for p in points], float).reshape(-1, 2)
    if fit.sum() < 4:
        raise Degenerate("faltan_referencias", f"Marca al menos 4 referencias de ajuste. Llevas {int(fit.sum())}.")
    px = img * [aspect, 1.0]
    _check_spread(px, field, fit, [str(p["name"]) for p in points])

    ti, tf = _normalizer(px[fit]), _normalizer(field[fit])
    p, q = geometry.apply_h(ti, px[fit]), geometry.apply_h(tf, field[fit])
    h0 = _dlt(q, p)                                          # campo → imagen, en coordenadas normalizadas
    scale = 0.0025 * ti[0, 0]                                # unos 2 px a 720p: a partir de ahí un punto empieza a pesar menos
    k = np.unravel_index(np.abs(h0).argmax(), (3, 3))
    free = np.ones(9, bool)
    free[np.ravel_multi_index(k, (3, 3))] = False
    h0 = h0 / h0[k]

    def full(v: np.ndarray) -> np.ndarray:
        h = np.ones(9)
        h[free] = v
        return h.reshape(3, 3)

    def residuals(v: np.ndarray) -> np.ndarray:
        r = np.c_[q, np.ones(len(q))] @ full(v).T
        w = np.where(np.abs(r[:, 2]) < 1e-9, 1e-9, r[:, 2])
        return ((r[:, :2] / w[:, None] - p) / scale).ravel()

    refined = least_squares(residuals, h0.ravel()[free], loss="soft_l1", max_nfev=200)
    to_img = np.linalg.inv(ti) @ full(refined.x) @ tf
    if not np.isfinite(to_img).all() or abs(np.linalg.det(to_img)) < 1e-15:
        raise Degenerate("sin_solucion", "Con estas referencias no se puede calcular el campo. Prueba con otras más separadas.")
    h = np.linalg.inv(to_img) @ np.diag([aspect, 1.0, 1.0])
    _check_orientation(h, img)
    h /= (h @ [*img[fit].mean(0), 1.0])[2]                   # escala con denominador 1 en el centro de lo marcado
    err = np.linalg.norm(geometry.apply_h(h, img) - field, axis=1)
    if not np.isfinite(err).all():
        raise Degenerate("campo_en_horizonte", "Alguna referencia cae en el horizonte. Comprueba que cada punto lleva el nombre correcto.")
    rms = lambda e: float(np.sqrt(np.mean(e ** 2)))  # noqa: E731
    checks = err[~fit]
    return Solution(h, err, rms(err[fit]), float(err[fit].max()), rms(checks) if len(checks) else None,
                    float(checks.max()) if len(checks) else None, len(checks))


def _check_orientation(h: np.ndarray, img: np.ndarray) -> None:
    """La cámara ve el campo desde la banda cercana: derecha de la imagen = x mayor, abajo = más cerca. Nunca en espejo."""
    w = np.c_[img, np.ones(len(img))] @ h[2]
    if (np.sign(w) != np.sign(w[0])).any():
        raise Degenerate("campo_en_horizonte", "Con estas referencias parte del campo queda detrás de la cámara. Comprueba que cada punto lleva el nombre correcto.")
    c = img.mean(0)
    p0, px, py = geometry.apply_h(h, np.array([c, c + [1e-3, 0], c + [0, 1e-3]]))
    dx, dy = px - p0, py - p0
    if dx[0] * dy[1] - dx[1] * dy[0] <= 0:
        raise Degenerate("campo_en_espejo", "El campo sale en espejo: has cambiado izquierda por derecha, o banda cercana por lejana, en alguna referencia.")
    if dx[0] < 0 and dy[1] < 0:
        raise Degenerate("campo_del_reves", "El campo sale girado: la banda cercana es la de la cámara, y la izquierda, la de la imagen.")


def assess(sol: Solution, limits: dict[str, Any]) -> tuple[str, str]:
    """Estado y motivo a partir de los errores medidos."""
    ok, reject = limits["calib_check_max_m"], limits["calib_reject_m"]
    n_fit = len(sol.errors) - sol.n_check
    worst = max(sol.fit_rms, sol.check_rms or 0.0)
    if worst > reject:
        return "invalid", f"Las referencias no encajan entre sí: error medio de {_m(worst)}. Revisa la de mayor error."
    if sol.n_check == 0:
        if n_fit == 4:
            return "low_quality", "Con 4 referencias exactas el ajuste siempre da error 0 y no demuestra nada. Marca una quinta como comprobación."
        return "low_quality", f"Sin puntos de comprobación no se conoce el error real (ajuste: {_m(sol.fit_rms)}). Pasa una referencia a comprobación."
    if sol.check_rms > ok:
        return "low_quality", f"Error medio de {_m(sol.check_rms)} en los puntos de comprobación; el máximo admitido es {_m(ok)}."
    if sol.fit_rms > ok:
        return "low_quality", f"Las referencias de ajuste no encajan del todo: error medio de {_m(sol.fit_rms)}."
    points = "punto" if sol.n_check == 1 else "puntos"
    return "valid", f"Error medio de {_m(sol.check_rms)} en {sol.n_check} {points} de comprobación."


def _m(v: float) -> str:
    return f"{v:.2f} m".replace(".", ",")


# ── Mapa del campo en el tiempo ──────────────────────────────────────────────────────────────


def pack_motion(t: np.ndarray, h: np.ndarray, q: np.ndarray) -> bytes:
    out = np.zeros(len(t), MOTION)
    out["t"], out["h"], out["q"] = t, h, q
    return zlib.compress(out.tobytes(), 6)


def _load_motion(conn: sqlite3.Connection, ids: list[str]) -> dict[str, np.ndarray]:
    rows = db.rows(conn, f"SELECT calibration_id, data FROM calibration_motion WHERE calibration_id IN ({','.join('?' * len(ids))})", ids) if ids else []
    return {r["calibration_id"]: np.frombuffer(zlib.decompress(r["data"]), MOTION) for r in rows}


class _Frame:
    """Una calibración lista para usar en cualquier instante de su tramo."""

    def __init__(self, row: dict[str, Any], motion: np.ndarray | None):
        self.row, self.motion, self.t_ref = row, motion, row["t_ref"]
        self.h = np.array(row["h"], float)
        if motion is not None:      # columnas seguidas: buscar sobre un campo del registro lo copia entero en cada llamada
            self.times, self.steps = motion["t"].copy(), motion["h"].copy()

    def spans(self) -> list[Interval]:
        r, drift = self.row, self.row["drift"] or {}
        a, b = max(r["t_start"], drift.get("lost_before") or -np.inf), min(r["t_end"], drift.get("lost_from") or np.inf)
        if r["motion"] == "compensated":
            if self.motion is None or not len(self.motion):
                a, b = max(a, self.t_ref - STATIC_REACH_S), min(b, self.t_ref + STATIC_REACH_S)
            else:
                a, b = max(a, self.motion["t"][0] - MOTION_GAP_S / 2), min(b, self.motion["t"][-1] + MOTION_GAP_S / 2)
        return [(a, b)] if b - a > EPS else []

    def at(self, t: np.ndarray) -> np.ndarray:
        """(n, 3, 3) imagen → metros en cada instante, con denominador 1 en el centro de la imagen."""
        if self.motion is None or not len(self.motion):
            h = np.broadcast_to(self.h, (len(t), 3, 3)).copy()
        else:
            known = self.times
            i = np.clip(np.searchsorted(known, t), 1, max(1, len(known) - 1))
            lo, hi = (i - 1, i) if len(known) > 1 else (np.zeros(len(t), int),) * 2
            span = np.maximum(known[hi] - known[lo], 1e-9)
            f = np.clip((t - known[lo]) / span, 0, 1)[:, None, None]
            h = self.h @ (self.steps[lo] * (1 - f) + self.steps[hi] * f)
        w = h[:, 2] @ np.array([.5, .6, 1.0])
        return h / np.where(np.abs(w) < 1e-12, np.nan, w)[:, None, None]


class FieldMap:
    """Todas las calibraciones válidas de un vídeo. Es falso si no hay ninguna."""

    def __init__(self, frames: list[_Frame], length: float = 0.0, width: float = 0.0):
        self.frames = sorted(frames, key=lambda f: (f.t_ref, f.row["version"]))
        self.length, self.width = length, width

    def __bool__(self) -> bool:
        return bool(self.frames)

    @classmethod
    def load(cls, conn: sqlite3.Connection, asset_id: str, status: tuple[str, ...] = ("valid",)) -> FieldMap:
        asset = db.get(conn, "video_assets", asset_id)
        dims = geometry.field_dims(db.get(conn, "matches", asset["match_id"]))
        rows = db.rows(conn, f"SELECT * FROM calibrations WHERE asset_id=? AND status IN ({','.join('?' * len(status))})", (asset_id, *status))
        rows = [r for r in rows if r["h"] and dims and same_field(r, dims)]
        motions = _load_motion(conn, [r["id"] for r in rows if r["motion"] == "compensated"])
        return cls([_Frame(r, motions.get(r["id"])) for r in rows], *(dims or (0.0, 0.0)))

    def intervals(self) -> list[Interval]:
        return intervals.union(s for f in self.frames for s in f.spans())

    def homographies(self, t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """(n, 3, 3) y la clave del tramo de calibración de cada instante; −1 donde no hay calibración."""
        t = np.atleast_1d(np.asarray(t, float))
        n = len(self.frames)
        left, right = np.full(len(t), -1), np.full(len(t), -1)
        covers = [np.any([(t >= a - EPS) & (t <= b + EPS) for a, b in f.spans()] or [np.zeros(len(t), bool)], axis=0) for f in self.frames]
        for k in range(n):
            left[covers[k] & (self.frames[k].t_ref <= t)] = k
        for k in reversed(range(n)):
            right[covers[k] & (self.frames[k].t_ref > t)] = k
        out = np.full((len(t), 3, 3), np.nan)
        for a, b in {(int(x), int(y)) for x, y in zip(left, right, strict=True)}:
            idx = np.flatnonzero((left == a) & (right == b))
            if a >= 0 and b >= 0:
                fa, fb = self.frames[a], self.frames[b]
                u = ((t[idx] - fa.t_ref) / (fb.t_ref - fa.t_ref))[:, None, None]
                out[idx] = fa.at(t[idx]) * (1 - u) + fb.at(t[idx]) * u
            elif max(a, b) >= 0:
                out[idx] = self.frames[max(a, b)].at(t[idx])
        key = np.where((left < 0) & (right < 0), -1, (left + 1) * (n + 1) + right + 1)
        return out, key

    def project(self, t: np.ndarray, img: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Lleva un punto de imagen por instante a metros. NaN sin calibración o si el punto cae en el horizonte."""
        t, img = np.atleast_1d(np.asarray(t, float)), np.asarray(img, float).reshape(-1, 2)
        if not self.frames:
            return np.full((len(t), 2), np.nan), np.full(len(t), -1)
        h, key = self.homographies(t)
        q = np.einsum("nij,nj->ni", h, np.c_[img, np.ones(len(img))])
        with np.errstate(invalid="ignore", divide="ignore"):
            # El denominador vale 1 en el centro de la imagen: si cambia de signo, el punto está por encima del horizonte.
            xy = np.where(q[:, 2:] > 1e-6, q[:, :2] / q[:, 2:], np.nan)
        return xy, key


def same_field(row: dict[str, Any], dims: tuple[float, float]) -> bool:
    return abs(row["field_length_m"] - dims[0]) < 0.01 and abs(row["field_width_m"] - dims[1]) < 0.01


def field_at(conn: sqlite3.Connection, asset_id: str, t: float, img_points: list) -> list[tuple[float, float] | None]:
    """Metros de cada punto de imagen en el instante t, o None si ahí no hay calibración válida."""
    pts = np.asarray(img_points, float).reshape(-1, 2)
    if not len(pts):
        return []
    xy, _ = FieldMap.load(conn, asset_id).project(np.full(len(pts), float(t)), pts)
    return [(round(float(x), 3), round(float(y), 3)) if np.isfinite(x) else None for x, y in xy]


def homography_at(conn: sqlite3.Connection, asset_id: str, t: float) -> np.ndarray | None:
    """3x3 de imagen normalizada a metros en el instante t, o None sin calibración válida."""
    h, key = FieldMap.load(conn, asset_id).homographies(np.array([float(t)]))
    return None if key[0] < 0 else h[0]


# ── Lectura para la interfaz ─────────────────────────────────────────────────────────────────


def _aspect(asset: dict[str, Any]) -> float:
    return asset["width"] / asset["height"] if asset["width"] and asset["height"] else 16 / 9


def _to_img(h: np.ndarray, field: np.ndarray) -> np.ndarray:
    """Metros → imagen normalizada. NaN detrás de la cámara: ahí el denominador sale negativo, porque `h` lleva denominador
    positivo en la parte visible."""
    q = np.c_[field, np.ones(len(field))] @ np.linalg.inv(h).T
    return np.divide(q[:, :2], q[:, 2:], out=np.full((len(q), 2), np.nan), where=q[:, 2:] > 1e-9)


def _overlay(h: np.ndarray, fmt: dict[str, Any], length: float, width: float) -> list[list[list[float]]]:
    out = []
    for line in field_lines(fmt, length, width):
        p = _to_img(h, line)
        with np.errstate(invalid="ignore"):
            ok = ((p > -.25) & (p < 1.25)).all(1)
        for part in np.split(np.arange(len(p)), np.flatnonzero(np.diff(ok.astype(int)) != 0) + 1):
            if len(part) > 1 and ok[part[0]]:
                out.append([[round(float(x), 5), round(float(y), 5)] for x, y in p[part]])
    return out


def _zones(points: list[dict], errors: np.ndarray, h: np.ndarray, length: float, width: float) -> list[dict[str, Any]]:
    """Error medido y metros que vale un píxel (a 720p) en cada novena parte del campo que se ve en t_ref."""
    out = []
    for j, (yk, yl) in enumerate(ZONES_Y):
        for i, (xk, xl) in enumerate(ZONES_X):
            c = np.array([[length * (2 * i + 1) / 6, width * (2 * j + 1) / 6]])
            img = _to_img(h, c)[0]
            inside = [k for k, p in enumerate(points) if min(2, int(p["field"][0] / length * 3)) == i and min(2, int(p["field"][1] / width * 3)) == j]
            if not inside and not (np.isfinite(img).all() and (img >= 0).all() and (img <= 1).all()):
                continue
            checks = [k for k in inside if points[k]["use"] == "check"]
            step = geometry.apply_h(h, np.array([img, img + [0, 1 / 720]]))
            out.append({"zone": f"{yk}_{xk}", "label": f"{yl}, {xl}", "n": len(inside), "n_check": len(checks),
                        "check_max_m": round(float(errors[checks].max()), 3) if checks else None,
                        "m_per_px": round(float(np.linalg.norm(step[1] - step[0])), 3) if np.isfinite(step).all() else None})
    return out


def view(conn: sqlite3.Connection, row: dict[str, Any]) -> dict[str, Any]:
    """Calibration de types.ts: añade las líneas proyectadas, el error de cada punto y el error por zonas."""
    match = db.get(conn, "matches", row["match_id"])
    out = {k: row[k] for k in ("id", "match_id", "asset_id", "t_start", "t_end", "t_ref", "version", "method", "motion", "points", "h", "field_length_m",
                               "field_width_m", "fit_rms_m", "fit_max_m", "check_rms_m", "check_max_m", "n_check", "drift", "status", "status_reason", "notes")}
    out |= {"overlay": [], "zones": []}
    dims = geometry.field_dims(match)
    if not dims or not same_field(row, dims):
        out |= {"status": "invalid", "status_reason": "Las medidas del campo han cambiado desde esta calibración. Vuelve a crearla."}
    if row["h"]:
        h = np.array(row["h"], float)
        errors = np.linalg.norm(geometry.apply_h(h, [p["img"] for p in row["points"]]) - [p["field"] for p in row["points"]], axis=1)
        out["points"] = [{**p, "error_m": round(float(e), 3)} for p, e in zip(row["points"], errors, strict=True)]
        fmt = geometry.FORMATS.get(match["format"], geometry.FORMATS["custom"])
        out["overlay"] = _overlay(h, fmt, row["field_length_m"], row["field_width_m"])
        out["zones"] = _zones(row["points"], errors, h, row["field_length_m"], row["field_width_m"])
    return out


def list_views(conn: sqlite3.Connection, asset_id: str) -> list[dict[str, Any]]:
    db.get(conn, "video_assets", asset_id)
    _requeue_motion(conn, asset_id)
    return [view(conn, r) for r in db.rows(conn, "SELECT * FROM calibrations WHERE asset_id=? ORDER BY t_ref, version", (asset_id,))]


# ── Crear, comprobar la deriva y borrar ──────────────────────────────────────────────────────


def _clean_points(refs: list[dict[str, Any]], points: list[dict[str, Any]], dims: tuple[float, float]) -> list[dict[str, Any]]:
    """El campo manda sobre lo que envíe la interfaz: una referencia con nombre usa siempre su posición oficial."""
    known = {r["name"]: r["field"] for r in refs}
    out = []
    for p in points:
        field = known.get(p["name"]) or [float(v) for v in p["field"]]
        img = [float(v) for v in p["img"]]
        if not all(math.isfinite(v) for v in (*field, *img)) or not all(-.5 <= v <= 1.5 for v in img):
            raise AppError("punto_no_valido", "Hay una referencia fuera de la imagen. Márcala otra vez.", {"name": p["name"]}, status=422)
        if not (-10 <= field[0] <= dims[0] + 10 and -10 <= field[1] <= dims[1] + 10):
            raise AppError("punto_no_valido", "Hay una referencia propia fuera del campo.", {"name": p["name"]}, status=422)
        out.append({"name": str(p["name"]), "img": img, "field": field, "use": "check" if p.get("use") == "check" else "fit"})
    return out


def _context(conn: sqlite3.Connection, asset_id: str) -> tuple[dict, dict, tuple[float, float]]:
    asset = db.get(conn, "video_assets", asset_id)
    match = db.get(conn, "matches", asset["match_id"])
    dims = geometry.field_dims(match)
    if dims is None:
        raise AppError("campo_sin_medidas", "Este formato no tiene medidas. Declara el largo y el ancho del campo en los datos del partido y vuelve a calibrar.", status=409)
    return asset, match, dims


def _fields(sol: Solution | None) -> dict[str, Any]:
    if sol is None:
        return {"h": None, "fit_rms_m": None, "fit_max_m": None, "check_rms_m": None, "check_max_m": None, "n_check": 0}
    r = lambda v: None if v is None else round(v, 4)  # noqa: E731
    return {"h": sol.h.tolist(), "fit_rms_m": r(sol.fit_rms), "fit_max_m": r(sol.fit_max), "check_rms_m": r(sol.check_rms), "check_max_m": r(sol.check_max), "n_check": sol.n_check}


def preview(conn: sqlite3.Connection, asset_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Calcula sin guardar. Con referencias insuficientes o degeneradas devuelve el motivo, no un error: se está marcando."""
    from .paths import limits
    asset, match, dims = _context(conn, asset_id)
    points = _clean_points(match_references(conn, match["id"]), body["points"], dims)
    sol = None
    try:
        sol = solve(points, _aspect(asset))
        status, reason = assess(sol, limits(conn, match["id"]))
    except Degenerate as exc:
        status, reason = ("draft" if exc.code == "faltan_referencias" else "invalid"), exc.message
    t = float(body["t_ref"])
    return view(conn, {"id": "", "match_id": match["id"], "asset_id": asset_id, "t_start": t, "t_end": t, "t_ref": t, "version": 0, "method": "manual", "motion": "static",
                       "points": points, "field_length_m": dims[0], "field_width_m": dims[1], "drift": None, "status": status, "status_reason": reason, "notes": "", **_fields(sol)})


def create(conn: sqlite3.Connection, settings: Settings, asset_id: str, body: dict[str, Any], *, author: str = "local") -> dict[str, Any]:
    """Guarda la calibración de un tramo. Con `compensate_motion` encola el seguimiento de la cámara."""
    from .paths import limits
    asset, match, dims = _context(conn, asset_id)
    t_ref, t0, t1 = float(body["t_ref"]), float(body["t_start"]), float(body["t_end"])
    if not (t0 <= t_ref <= t1 and t1 - t0 > EPS):
        raise AppError("tramo_no_valido", "El fotograma marcado tiene que estar dentro del tramo que quieres calibrar.", {"t_ref": t_ref, "t_start": t0, "t_end": t1}, status=422)
    if asset["duration_s"]:
        t0, t1 = max(0.0, t0), min(t1, asset["duration_s"])
    points = _clean_points(match_references(conn, match["id"]), body["points"], dims)
    sol = solve(points, _aspect(asset))
    lim = limits(conn, match["id"])
    status, reason = assess(sol, lim)
    if status == "invalid":
        raise Degenerate("calibracion_no_valida", reason, {"errors_m": [round(float(e), 2) for e in sol.errors]})
    moving = bool(body.get("compensate_motion"))
    with journal.change(conn, match["id"], "Calibrar el campo", author) as ch:
        same = db.rows(conn, "SELECT * FROM calibrations WHERE asset_id=? AND t_start<? AND t_end>?", (asset_id, t1, t0))
        version = 1 + max((r["version"] for r in same), default=0)
        for r in same:
            if abs(r["t_ref"] - t_ref) < 0.02:
                _give_way(ch, r, (t0, t1))
        row = ch.insert("calibrations", {
            "asset_id": asset_id, "t_start": t0, "t_end": t1, "t_ref": t_ref, "version": version, "method": "manual", "motion": "compensated" if moving else "static",
            "points": points, "field_length_m": dims[0], "field_width_m": dims[1], "status": "draft" if moving else status,
            "status_reason": "Siguiendo el movimiento de la cámara. Mientras tanto no da posiciones." if moving else reason, "notes": body.get("notes") or "", **_fields(sol)})
        _refresh(conn, asset_id, lim, lambda id_, patch: ch.update("calibrations", id_, patch))
    if moving:
        _enqueue_motion(conn, row)
    _requeue_motion(conn, asset_id)     # un trozo de otra que aún no tenía su movimiento
    _place_events(conn, match["id"], asset_id)
    return view(conn, db.get(conn, "calibrations", row["id"]))


def _give_way(ch: journal.Change, row: dict[str, Any], taken: Interval) -> None:
    """El fotograma de esta calibración se ha vuelto a marcar para el tramo `taken`: fuera de él, sigue siendo la que hay.

    El primer trozo se queda con la fila y con su movimiento de cámara, que no está en el diario: así deshacer lo deja todo como estaba.
    El segundo lleva una copia, y entera: lo que hay entre `t_ref` y el trozo es lo que permite medir su deriva.
    """
    motion = _load_motion(ch.conn, [row["id"]]).get(row["id"])
    rests = [x for x in intervals.subtract([(row["t_start"], row["t_end"])], [taken])
             if x[1] - x[0] >= MIN_REST_S and (motion is None or intervals.intersect([x], [(motion["t"][0], motion["t"][-1])]))]
    if not rests:
        ch.delete("calibrations", row["id"])
        return
    ch.update("calibrations", row["id"], {"t_start": rests[0][0], "t_end": rests[0][1]})
    for a, b in rests[1:]:
        copy = ch.insert("calibrations", {**{k: v for k, v in row.items() if k not in ("id", "created_at", "updated_at")}, "t_start": a, "t_end": b})
        ch.conn.execute("INSERT INTO calibration_motion (calibration_id, n, data) SELECT ?, n, data FROM calibration_motion WHERE calibration_id=?", (copy["id"], row["id"]))


def _place_events(conn: sqlite3.Connection, match_id: str, asset_id: str) -> None:
    """Las jugadas ya etiquetadas se sitúan en el campo, o se recolocan, con lo que dicen ahora las calibraciones."""
    from ..domain import locations
    locations.refresh(conn, match_id, asset_id)


def delete(conn: sqlite3.Connection, calibration_id: str, *, author: str = "local", change: journal.Change | None = None) -> None:
    from .paths import limits
    row = db.get(conn, "calibrations", calibration_id)
    with nullcontext(change) if change else journal.change(conn, row["match_id"], "Borrar calibración", author) as ch:
        ch.delete("calibrations", calibration_id)
        _refresh(conn, row["asset_id"], limits(conn, row["match_id"]), lambda id_, patch: ch.update("calibrations", id_, patch))
    if change is None:              # dentro de otro cambio, lo hace quien lo abrió
        _place_events(conn, row["match_id"], row["asset_id"])


def _refresh(conn: sqlite3.Connection, asset_id: str, limits: dict[str, Any], write: Callable[[str, dict], Any]) -> None:
    """Recalcula deriva y estado de las calibraciones del vídeo: añadir o quitar una cambia lo que se sabe de las demás."""
    rows = [r for r in db.rows(conn, "SELECT * FROM calibrations WHERE asset_id=? ORDER BY t_ref", (asset_id,)) if r["h"]]
    motions = _load_motion(conn, [r["id"] for r in rows if r["motion"] == "compensated"])
    for r in rows:
        if r["motion"] == "compensated" and r["id"] not in motions:
            continue
        errors = np.linalg.norm(geometry.apply_h(np.array(r["h"]), [p["img"] for p in r["points"]]) - [p["field"] for p in r["points"]], axis=1)
        fit = np.array([p["use"] != "check" for p in r["points"]])
        sol = Solution(np.array(r["h"]), errors, r["fit_rms_m"], r["fit_max_m"], r["check_rms_m"], r["check_max_m"], int((~fit).sum()))
        status, reason = assess(sol, limits)
        drift, note = _measure_drift(r, motions.get(r["id"]), rows, limits["calib_drift_max_m"])
        if note and r["motion"] == "static" and drift["max_m"] > limits["calib_drift_max_m"]:
            status = "low_quality" if status == "valid" else status
        patch = {"drift": drift, "status": status, "status_reason": " ".join(x for x in (reason, note) if x)}
        if any(r[k] != v for k, v in patch.items()):
            write(r["id"], patch)


def reassess(conn: sqlite3.Connection, project_id: str) -> None:
    """Tras cambiar los criterios: qué calibraciones valen con los nuevos límites, y las posiciones que dependen de ellas."""
    from .paths import limits
    for a in db.rows(conn, "SELECT DISTINCT c.asset_id, c.match_id FROM calibrations c JOIN matches m ON m.id=c.match_id WHERE m.project_id=?", (project_id,)):
        _refresh(conn, a["asset_id"], limits(conn, a["match_id"]), lambda id_, patch: db.update(conn, "calibrations", id_, patch))
        _place_events(conn, a["match_id"], a["asset_id"])


def _reach(row: dict[str, Any]) -> Interval:
    """Tramo por el que hay que haber seguido la cámara: el suyo y lo que lo separa de su fotograma, si quedó fuera al recalibrarlo."""
    return min(row["t_start"], row["t_ref"]), max(row["t_end"], row["t_ref"])


def _measure_drift(row: dict[str, Any], motion: np.ndarray | None, others: list[dict[str, Any]], limit: float) -> tuple[dict[str, Any] | None, str]:
    """Error de esta calibración en los puntos marcados en otros fotogramas de su tramo.

    Es la única medida real de la deriva: los puntos del otro fotograma tienen posición conocida. Si supera el límite, con
    cámara compensada se supone que creció de forma lineal desde t_ref y se recorta donde lo cruza.
    """
    lost_from = lost_before = None
    if row["motion"] == "compensated":
        if motion is None or not len(motion):
            return None, ""
        a, b = float(motion["t"][0]), float(motion["t"][-1])
        lost_from = round(b, 3) if b < row["t_end"] - 1.0 else None
        lost_before = round(a, 3) if a > row["t_start"] + 1.0 else None
    a, b = _reach(row)
    if row["motion"] == "static" and not row["t_start"] - EPS <= row["t_ref"] <= row["t_end"] + EPS:
        # Un trozo de otra más larga: lo que demostró que la cámara no estaba fija sigue contando, aunque caiga en lo recalibrado.
        same = [o for o in others if abs(o["t_ref"] - row["t_ref"]) < 0.02]
        a, b = min(o["t_start"] for o in same), max(o["t_end"] for o in same)
    frame = _Frame({**row, "drift": None, "t_start": a, "t_end": b}, motion)
    checked, worst = [], None
    for o in others:
        t = o["t_ref"]
        if o["id"] == row["id"] or abs(t - row["t_ref"]) < 0.02 or not intervals.contains(frame.spans(), t):
            continue
        got = geometry.apply_h(frame.at(np.array([t]))[0], [p["img"] for p in o["points"]])
        err = float(np.sqrt(np.mean(np.sum((got - [p["field"] for p in o["points"]]) ** 2, axis=1))))
        err = err if math.isfinite(err) else 99.0
        checked.append(round(t, 3))
        worst = max(worst or 0.0, err)
        if err > limit and row["motion"] == "compensated":
            reach = row["t_ref"] + (t - row["t_ref"]) * limit / err
            if t > row["t_ref"]:
                lost_from = round(min(reach, lost_from or np.inf), 3)
            else:
                lost_before = round(max(reach, lost_before or -np.inf), 3)
    drift = {"max_m": None if worst is None else round(worst, 3), "checked_at": sorted(checked), "lost_from": lost_from, "lost_before": lost_before}
    if row["motion"] == "static":
        if not checked:
            return None, ""
        return drift, (f"En otro fotograma del tramo el error es de {_m(worst)}: la cámara se mueve. Activa la compensación de movimiento." if worst > limit
                       else f"Comprobada en otro fotograma: {_m(worst)}.")
    notes = []
    if worst is None:
        notes.append("La deriva al mover la cámara está sin medir: calibra otro fotograma del tramo, lejos de este.")
    else:
        notes.append(f"Deriva medida en otro fotograma: {_m(worst)}.")
    if lost_from is not None or lost_before is not None:
        notes.append("No cubre todo el tramo: calibra un fotograma de la parte que falta.")
    return drift, " ".join(notes)


# ── Movimiento de cámara ─────────────────────────────────────────────────────────────────────


def _enqueue_motion(conn: sqlite3.Connection, row: dict[str, Any]) -> dict[str, Any]:
    from ..jobs import core
    return core.enqueue(conn, "calibration_motion", {"calibration_id": row["id"]}, match_id=row["match_id"], asset_id=row["asset_id"], dedupe_key=f"calibration_motion:{row['id']}")


def _requeue_motion(conn: sqlite3.Connection, asset_id: str) -> None:
    """Deshacer un borrado devuelve la calibración, pero no su movimiento (no está en el diario): se vuelve a calcular.
    Si el trabajo falló o se canceló no se insiste: lo decide la persona."""
    for r in db.rows(conn, """SELECT c.* FROM calibrations c LEFT JOIN calibration_motion m ON m.calibration_id=c.id
            WHERE c.asset_id=? AND c.motion='compensated' AND m.calibration_id IS NULL""", (asset_id,)):
        last = db.one(conn, "SELECT status FROM jobs WHERE dedupe_key=? ORDER BY created_at DESC LIMIT 1", (f"calibration_motion:{r['id']}",))
        if last is None or last["status"] == "done":
            _enqueue_motion(conn, r)


def run_motion(conn: sqlite3.Connection, settings: Settings, calibration_id: str, *, check: Callable[[], None] | None = None,
               on_progress: Callable[[float], None] | None = None) -> dict[str, Any]:
    """Cuerpo del trabajo `calibration_motion`: sigue el fondo desde t_ref, lo guarda y pone la calibración en servicio."""
    from ..jobs.core import Canceled
    from . import motion, paths
    row = db.find(conn, "calibrations", calibration_id)
    if row is None:
        raise Canceled      # se borró, o se deshizo el paso que la creó, antes de que le llegara el turno: no hay nada que seguir
    asset = db.get(conn, "video_assets", row["asset_id"])
    t0, t1 = _reach(row)
    tracks = [t["samples"] for t in paths.window_tracks(conn, asset["id"], t0, t1, classes=(*paths.PEOPLE, "referee"))]

    def boxes_at(t: float) -> np.ndarray:
        near = [s for s in tracks if s["t"][0] - .2 <= t <= s["t"][-1] + .2]
        boxes = np.concatenate([paths.boxes_at(s, np.array([t])) for s in near]) if near else np.zeros((0, 4))
        return boxes[np.isfinite(boxes[:, 0])]

    est = motion.estimate(asset, t0, t1, row["t_ref"], settings=settings, hz=MOTION_HZ, boxes_at=boxes_at if tracks else None, check=check, on_progress=on_progress)
    good = est["quality"] >= motion.MIN_QUALITY
    if not good.any():
        raise AppError("camara_no_seguida", "No se ha podido seguir el fondo de la imagen desde ese fotograma. Calibra otro más nítido del mismo plano.")
    with db.tx(conn):
        if db.find(conn, "calibrations", calibration_id) is None:
            raise Canceled
        conn.execute("INSERT OR REPLACE INTO calibration_motion (calibration_id, n, data) VALUES (?,?,?)",
                     (calibration_id, int(good.sum()), pack_motion(est["t"][good], est["H"][good], est["quality"][good])))
        _refresh(conn, asset["id"], paths.limits(conn, row["match_id"]), lambda id_, patch: db.update(conn, "calibrations", id_, patch))
        journal.bump(conn, row["match_id"])
        _place_events(conn, row["match_id"], asset["id"])
    done = db.get(conn, "calibrations", calibration_id)
    return {"calibration_id": calibration_id, "n": int(good.sum()), "status": done["status"], "drift": done["drift"]}
