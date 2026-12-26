"""Campo, homografías y coordenadas normalizadas al sentido de ataque."""

from __future__ import annotations

from typing import Any

import numpy as np

# Marcas en metros. En F11 son las del reglamento; en F7 y sala varían por federación y se pueden editar.
FORMATS: dict[str, dict[str, Any]] = {
    "F11": {
        "label": "Fútbol 11", "players": 11, "length_m": 105.0, "width_m": 68.0,
        "periods": [("H1", "1ª parte", 2700, 0), ("H2", "2ª parte", 2700, 2700)],
        "extra": [("ET1", "Prórroga 1", 900, 5400), ("ET2", "Prórroga 2", 900, 6300)],
        "per": 90, "area_depth_m": 16.5, "area_width_m": 40.32, "goal_area_depth_m": 5.5, "goal_area_width_m": 18.32,
        "goal_width_m": 7.32, "penalty_m": 11.0, "circle_r_m": 9.15,
        "note": "Marcas reglamentarias. El largo y el ancho varían por campo: 105 × 68 es solo el valor de dibujo.",
    },
    "F7": {
        "label": "Fútbol 7", "players": 7, "length_m": 65.0, "width_m": 45.0,
        "periods": [("H1", "1ª parte", 1800, 0), ("H2", "2ª parte", 1800, 1800)], "extra": [],
        "per": 60, "area_depth_m": 13.0, "area_width_m": 26.0, "goal_area_depth_m": 4.5, "goal_area_width_m": 15.0,
        "goal_width_m": 6.0, "penalty_m": 9.0, "circle_r_m": 6.0,
        "note": "Medidas orientativas: cambian según categoría y federación.",
    },
    "sala": {
        "label": "Fútbol sala", "players": 5, "length_m": 40.0, "width_m": 20.0,
        "periods": [("H1", "1ª parte", 1200, 0), ("H2", "2ª parte", 1200, 1200)], "extra": [],
        "per": 40, "area_depth_m": 6.0, "area_width_m": 15.0, "goal_area_depth_m": 0.0, "goal_area_width_m": 0.0,
        "goal_width_m": 3.0, "penalty_m": 6.0, "circle_r_m": 3.0,
        "note": "El área real es curva; aquí se aproxima con un rectángulo para clasificar zonas.",
    },
    "custom": {
        "label": "Entrenamiento o ejercicio", "players": 0, "length_m": None, "width_m": None,
        "periods": [("BLOCK", "Bloque 1", None, 0)], "extra": [],
        "per": 10, "area_depth_m": None, "area_width_m": None, "goal_area_depth_m": None, "goal_area_width_m": None,
        "goal_width_m": None, "penalty_m": None, "circle_r_m": None,
        "note": "Sin dimensiones: solo etiquetas, tiempos y clips hasta que las declares.",
    },
}


def field_dims(match: dict[str, Any]) -> tuple[float, float] | None:
    """Dimensiones declaradas, o las de dibujo del formato. None si el formato no las tiene."""
    f = FORMATS.get(match["format"], FORMATS["custom"])
    length = match.get("field_length_m") or f["length_m"]
    width = match.get("field_width_m") or f["width_m"]
    return (float(length), float(width)) if length and width else None


def dims_are_known(match: dict[str, Any]) -> bool:
    """Solo con medidas declaradas o medidas en campo se dan resultados en metros como tales."""
    return bool(match.get("field_length_m") and match.get("field_width_m") and match.get("field_source") in ("declared", "measured"))


def to_attack(x: float, y: float, length: float, width: float, attacks_right: bool) -> tuple[float, float]:
    """Gira el campo para que el equipo ataque siempre hacia x = largo. Rotación de 180°, no espejo."""
    return (x, y) if attacks_right else (length - x, width - y)


def apply_h(h: np.ndarray, pts: np.ndarray) -> np.ndarray:
    """Aplica una homografía 3x3 a puntos (n, 2). Los puntos en el horizonte o detrás salen NaN."""
    pts = np.asarray(pts, dtype=float).reshape(-1, 2)
    q = np.c_[pts, np.ones(len(pts))] @ np.asarray(h, dtype=float).T
    w = q[:, 2]
    sign = np.sign(np.median(w)) if len(w) else 1.0
    out = np.full((len(pts), 2), np.nan)
    ok = (np.abs(w) > 1e-9) & (np.sign(w) == (sign or 1.0))
    out[ok] = q[ok, :2] / w[ok, None]
    return out


def foot_point(x: float, y: float, w: float, h: float) -> tuple[float, float]:
    """Punto de contacto aproximado con el suelo de una caja (x, y = esquina superior izquierda)."""
    return x + w / 2, y + h
