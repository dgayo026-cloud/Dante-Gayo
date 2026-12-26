"""Criterios editables de la aplicación: cada umbral con su unidad, su grupo y qué cambia si lo tocas.

Los umbrales de distancia se expresan como fracción del largo o del ancho del campo, así un mismo criterio
sirve para fútbol 11, fútbol 7 y sala sin presets aparte: 0,15 del largo son 15,75 m en 105 m y 6 m en 40 m.
Los de velocidad van en m/s porque una carrera no depende del tamaño del campo.
"""

from __future__ import annotations

import json
import sqlite3
import zlib
from dataclasses import dataclass
from typing import Any

from .. import db
from ..errors import AppError

# Versión de los valores de fábrica. Súbela si cambias un valor por defecto.
BASE_VERSION = 1


@dataclass(frozen=True)
class CriteriaDef:
    label: str
    unit: str
    group: str
    default: float | int | bool | str
    description: str
    min: float | None = None
    max: float | None = None


def _d(label: str, unit: str, group: str, default: Any, description: str, lo: float | None = None, hi: float | None = None) -> CriteriaDef:
    return CriteriaDef(label, unit, group, default, description, lo, hi)


CLIPS, FIELD, PASS, PLAY, PRESS, PHYS, SHAPE, SAMPLE, VISION = (
    "Clips", "Zonas del campo", "Pase y progresión", "Jugadas", "Presión", "Carga observada", "Estructura de equipo", "Cobertura y muestra", "Seguimiento y propuestas")

DEFAULTS: dict[str, CriteriaDef] = {
    "clip_before_s": _d("Margen antes", "s", CLIPS, 5.0, "Segundos de vídeo que se incluyen antes del evento.", 0, 60),
    "clip_after_s": _d("Margen después", "s", CLIPS, 5.0, "Segundos de vídeo que se incluyen después del evento.", 0, 60),

    "third_own_end": _d("Fin del tercio propio", "× largo", FIELD, 1 / 3, "Fracción del largo, desde la portería propia, donde acaba el tercio propio.", 0.1, 0.5),
    "third_final_start": _d("Inicio del último tercio", "× largo", FIELD, 2 / 3, "Fracción del largo, desde la portería propia, donde empieza el último tercio.", 0.5, 0.9),
    "lane_outer": _d("Ancho del carril de banda", "× ancho", FIELD, 0.2, "Fracción del ancho que ocupa cada carril exterior. En 68 m son 13,6 m, casi el borde del área.", 0.05, 0.3),
    "lane_half": _d("Fin del carril intermedio", "× ancho", FIELD, 0.365, "Fracción del ancho donde acaba el carril intermedio y empieza el central. En 68 m son 24,8 m, el borde del área pequeña.", 0.2, 0.49),

    "progressive_own_third": _d("Avance mínimo desde el tercio propio", "× largo", PASS, 0.24, "Para que un pase o conducción sea progresivo saliendo del tercio propio, la distancia al centro de la portería rival debe bajar al menos esta fracción del largo (25 m en 105 m).", 0.02, 0.6),
    "progressive_middle_third": _d("Avance mínimo desde el tercio medio", "× largo", PASS, 0.15, "Lo mismo saliendo del tercio medio (15,75 m en 105 m).", 0.02, 0.6),
    "progressive_final_third": _d("Avance mínimo desde el último tercio", "× largo", PASS, 0.10, "Lo mismo saliendo del último tercio (10,5 m en 105 m).", 0.02, 0.6),
    "progressive_min_fraction": _d("Parte de la distancia que hay que ganar", "× distancia", PASS, 0.15, "Además del avance mínimo, el balón debe acercarse a la portería al menos esta fracción de la distancia que había al salir.", 0.0, 0.9),
    "switch_min_width": _d("Cambio de orientación", "× ancho", PASS, 0.5, "Desplazamiento lateral mínimo del balón, como fracción del ancho (34 m en 68 m).", 0.2, 1.0),
    "direction_angle_deg": _d("Ángulo de adelante y atrás", "°", PASS, 45.0, "Un pase va adelante si se desvía menos de este ángulo del sentido de ataque, atrás si se desvía menos de este ángulo del contrario, y lateral en el resto.", 10, 80),
    "long_pass_length": _d("Pase o saque largo", "× largo", PASS, 0.3, "Longitud a partir de la cual es largo (31,5 m en 105 m).", 0.1, 0.8),
    "short_pass_length": _d("Pase o saque corto", "× largo", PASS, 0.14, "Longitud hasta la que es corto (14,7 m en 105 m). Entre corto y largo es medio.", 0.02, 0.5),
    "pass_count_crosses": _d("Los centros cuentan como pase", "sí/no", PASS, True, "Un centro es un pase con destino al área: cuenta como intento y como completado si lo toca un compañero. Se aplica igual en pantallas, informes, comparaciones y CSV."),
    "pass_count_restarts": _d("Los saques con el pie cuentan como pase", "sí/no", PASS, True, "Saque de centro, de puerta, córner y falta etiquetados como Pase. Los eventos de balón parado (Córner, Falta…) nunca suman pases."),
    "pass_count_throw_ins": _d("Los saques de banda cuentan como pase", "sí/no", PASS, False, "Se hacen con la mano: por defecto quedan fuera de los pases."),

    "intervention_gap_s": _d("Pausa entre intervenciones", "s", PLAY, 3.0, "Toques seguidos del mismo jugador con menos de esta pausa forman una sola intervención.", 0.5, 15),
    "same_touch_s": _d("Mismo toque", "s", PLAY, 0.4, "Dos etiquetas del mismo jugador más cercanas que esto son el mismo toque (por ejemplo, un pase interceptado marcado también como pérdida).", 0.0, 2),
    "recovery_after_loss_s": _d("Recuperación tras pérdida", "s", PLAY, 5.0, "Una recuperación del equipo cuenta como respuesta a la pérdida si llega dentro de esta ventana, en la misma parte.", 1, 30),
    "shot_after_recovery_s": _d("Tiro tras recuperación", "s", PLAY, 20.0, "Ventana para enlazar una recuperación con un tiro del mismo equipo.", 3, 90),
    "assist_window_s": _d("Ventana de asistencia", "s", PLAY, 10.0, "Tiempo máximo entre un pase y el siguiente pase o gol para tratarlos como la misma acción en asistencias y segundas asistencias.", 2, 30),

    "ppda_zone": _d("Zona de PPDA", "× largo", PRESS, 0.6, "Cuentan los pases rivales en la parte del campo más lejana a la portería que defiendes: esta fracción del largo desde la portería rival. Las acciones defensivas se cuentan en la misma zona.", 0.3, 1.0),
    "ppda_min_minutes": _d("Minutos mínimos para PPDA y dominio territorial", "min", PRESS, 15.0, "Minutos en que se han revisado los pases y la defensa de los dos equipos. Por debajo no se da valor.", 1, 90),
    "ppda_min_located": _d("Eventos con ubicación para PPDA y dominio territorial", "× eventos", PRESS, 0.8, "Parte mínima de los eventos implicados que debe tener ubicación y sentido de ataque.", 0.3, 1.0),

    "smooth_window_s": _d("Ventana de suavizado", "s", PHYS, 1.0, "Filtro de Savitzky-Golay de orden 2 sobre la trayectoria. Más ventana quita ruido y también recorta los picos de velocidad.", 0.3, 5),
    "track_max_gap_s": _d("Hueco máximo dentro de un tramo", "s", PHYS, 0.6, "Si faltan muestras durante más tiempo, el tramo se parte y el hueco no suma distancia.", 0.1, 2),
    "track_min_s": _d("Duración mínima de un tramo", "s", PHYS, 2.0, "Los tramos continuos más cortos se descartan.", 0.5, 30),
    "max_speed_ms": _d("Velocidad imposible", "m/s", PHYS, 11.0, "Un cambio de posición que exija ir más rápido se trata como error de seguimiento y se descarta.", 7, 13),
    "jump_tolerance_m": _d("Tolerancia de salto", "m", PHYS, 1.0, "Margen añadido a la regla anterior para no confundir el temblor normal de la detección con un salto.", 0, 5),
    "still_speed_ms": _d("Velocidad de parado", "m/s", PHYS, 0.3, "Por debajo se considera parado y no suma distancia: es del orden del ruido del seguimiento.", 0, 1),
    "band_jog_ms": _d("Inicio de trote", "m/s", PHYS, 2.0, "Por debajo es andar (7,2 km/h).", 0.5, 5),
    "band_run_ms": _d("Inicio de carrera", "m/s", PHYS, 4.0, "Entre trote y carrera (14,4 km/h).", 2, 7),
    "band_fast_ms": _d("Inicio de carrera rápida", "m/s", PHYS, 5.5, "A partir de aquí cuenta como carrera rápida (19,8 km/h).", 3, 9),
    "band_sprint_ms": _d("Inicio de sprint", "m/s", PHYS, 7.0, "Velocidad que hay que superar para un sprint (25,2 km/h). Es un criterio de esta aplicación, no un estándar.", 4, 10),
    "run_min_duration_s": _d("Duración mínima de carrera o sprint", "s", PHYS, 1.0, "La velocidad debe mantenerse al menos este tiempo seguido.", 0.2, 5),
    "peak_window_s": _d("Ventana del pico de velocidad", "s", PHYS, 1.0, "El pico es la mayor velocidad media mantenida durante este tiempo, no el máximo de una muestra suelta.", 0.2, 5),
    "accel_min_ms2": _d("Aceleración destacable", "m/s²", PHYS, 2.0, "Umbral para contar aceleraciones y, en negativo, desaceleraciones.", 0.5, 6),
    "accel_min_duration_s": _d("Duración mínima de aceleración", "s", PHYS, 0.5, "Tiempo seguido por encima del umbral de aceleración.", 0.1, 3),

    "shape_min_visible": _d("Jugadores visibles para medir estructura", "× plantilla", SHAPE, 0.7, "En cada instante deben verse al menos esta parte de los jugadores del equipo (8 de 11, 5 de 7, 4 de 5) con calibración válida.", 0.3, 1.0),
    "shape_min_s": _d("Tiempo mínimo de estructura", "s", SHAPE, 60.0, "Segundos en que se cumple la regla de jugadores visibles. Por debajo no se da valor.", 5, 1800),
    "line_players": _d("Jugadores de la línea defensiva", "× jugadores de campo", SHAPE, 0.4, "Parte de los jugadores de campo que forman la línea más retrasada (4 de 10, 2 de 6, 2 de 4).", 0.1, 0.6),
    "front_players": _d("Jugadores de la línea de ataque", "× jugadores de campo", SHAPE, 0.2, "Parte de los jugadores de campo que forman la línea más adelantada (2 de 10, 1 de 6, 1 de 4).", 0.1, 0.5),
    "keeper_gap_m": _d("Separación para reconocer al portero", "m", SHAPE, 8.0, "Si el portero no está identificado, el jugador más retrasado se deja fuera cuando está a más de esta distancia del siguiente.", 2, 30),

    "coverage_complete": _d("Cobertura para dar un valor por completo", "× tiempo", SAMPLE, 0.95, "Parte del ámbito que hay que haber revisado para que un recuento deje de ser parcial y para que un cero sea un cero.", 0.5, 1.0),
    "small_sample_n": _d("Muestra pequeña", "acciones", SAMPLE, 10, "Con menos acciones, el dato se enseña con aviso y no se ordena en comparaciones.", 1, 100),
    "small_sample_min": _d("Minutos de muestra pequeña", "min", SAMPLE, 20.0, "Con menos minutos observados, la comparación se marca como muestra pequeña.", 1, 90),
    "compare_coverage_gap": _d("Diferencia de cobertura comparable", "× cobertura", SAMPLE, 0.25, "Si la cobertura de dos columnas difiere más, sus recuentos no se consideran comparables.", 0.05, 1.0),

    "calib_check_max_m": _d("Error máximo de una calibración válida", "m", VISION, 1.5, "Error medio en los puntos de comprobación. Por encima, la calibración no da posiciones de campo.", 0.2, 5),
    "calib_reject_m": _d("Error que descarta una calibración", "m", VISION, 5.0, "Con un error mayor se marca como no válida: casi siempre hay una referencia mal puesta.", 1, 20),
    "calib_drift_max_m": _d("Deriva máxima al seguir la cámara", "m", VISION, 2.0, "Error medido en otro fotograma calibrado del mismo tramo. Donde se supera, la calibración deja de usarse.", 0.5, 10),
    "identity_gap_s": _d("Hueco máximo para enlazar tramos", "s", VISION, 4.0, "Tiempo sin ver al jugador a partir del cual ya no se propone una continuación por posición.", 0.5, 20),
    "identity_min_score": _d("Parecido mínimo para proponer una identidad", "0–1", VISION, 0.55, "Por debajo no se propone nada: se pide que lo señales.", 0.3, 0.95),
    "identity_margin": _d("Ventaja sobre la segunda opción", "0–1", VISION, 0.2, "Si dos candidatos quedan más cerca que esto, decides tú en la bandeja.", 0.05, 0.6),
    "identity_max_ahead_s": _d("Propagación máxima de una identidad propuesta", "s", VISION, 60.0, "Segundos que se puede proponer sin que confirmes nada por el camino.", 5, 600),
    "control_distance": _d("Distancia de control", "× altura del jugador", VISION, 0.6, "Balón a los pies: distancia en la imagen dividida entre la altura de la caja. 0,6 es algo más de un metro.", 0.2, 1.5),
    "control_speed": _d("Velocidad relativa de control", "alturas/s", VISION, 2.2, "Por encima, el balón pasa cerca del jugador pero no lo controla. 2,2 alturas por segundo son unos 4 m/s.", 0.5, 8),
    "control_min_s": _d("Duración mínima de control", "s", VISION, 0.35, "Menos tiempo se considera un toque: no cambia la posesión.", 0.1, 2),
    "contested_margin": _d("Margen de balón disputado", "× altura del jugador", VISION, 0.15, "Si un rival está casi igual de cerca del balón, el estado es disputado.", 0.0, 0.6),
    "ball_max_gap_s": _d("Hueco máximo del balón", "s", VISION, 2.0, "Si el balón deja de verse durante más tiempo, no se propone nada a través de ese hueco. Con menos segundos salen menos propuestas y algo más seguras.", 0.1, 4),
    "proposal_tolerance_s": _d("Tolerancia para no repetir una jugada", "s", VISION, 1.0, "Una propuesta más cercana que esto a un evento del mismo tipo ya revisado no se vuelve a proponer.", 0.2, 5),
}

CriteriaDict = dict[str, Any]


def _coerce(key: str, value: Any) -> Any:
    """Valor del tipo y rango del criterio, o ValueError con un texto para la persona."""
    d = DEFAULTS[key]
    if isinstance(d.default, bool):
        if isinstance(value, bool):
            return value
        raise ValueError(f"«{d.label}» se contesta con sí o no.")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"«{d.label}» tiene que ser un número.")
    if (d.min is not None and value < d.min) or (d.max is not None and value > d.max) or value != value:
        raise ValueError(f"«{d.label}» tiene que estar entre {d.min:g} y {d.max:g} {d.unit}.")
    return int(value) if isinstance(d.default, int) else float(value)


def validate(overrides: dict[str, Any]) -> dict[str, Any]:
    """Comprueba los criterios que manda la persona antes de guardarlos en projects.settings."""
    out, errors = {}, []
    for key, value in overrides.items():
        if key == "version":
            continue
        if key not in DEFAULTS:
            errors.append({"campo": key, "motivo": "No existe ese criterio."})
            continue
        try:
            out[key] = _coerce(key, value)
        except ValueError as exc:
            errors.append({"campo": key, "motivo": str(exc)})
    values = {**{k: d.default for k, d in DEFAULTS.items()}, **out}
    for lower, upper in (("third_own_end", "third_final_start"), ("lane_outer", "lane_half"), ("short_pass_length", "long_pass_length"),
                         ("band_jog_ms", "band_run_ms"), ("band_run_ms", "band_fast_ms"), ("band_fast_ms", "band_sprint_ms"), ("calib_check_max_m", "calib_reject_m")):
        if values[lower] >= values[upper]:
            errors.append({"campo": lower, "motivo": f"«{DEFAULTS[lower].label}» tiene que ser menor que «{DEFAULTS[upper].label}»."})
    if errors:
        raise AppError("criterio_no_valido", errors[0]["motivo"], errors, status=422)
    return out


def with_version(overrides: dict[str, Any] | None = None) -> CriteriaDict:
    """Valores vigentes. Un valor guardado que ya no sea válido se ignora y vuelve al de fábrica."""
    values: CriteriaDict = {k: d.default for k, d in DEFAULTS.items()}
    for key, value in (overrides or {}).items():
        if key in DEFAULTS:
            try:
                values[key] = _coerce(key, value)
            except ValueError:
                continue
    # La versión sale del contenido: cambia si cambia un valor y vuelve a ser la misma si se deshace.
    changed = {k: v for k, v in values.items() if v != DEFAULTS[k].default}
    version = BASE_VERSION
    if changed:
        version = 100_000 + zlib.crc32(json.dumps([BASE_VERSION, changed], sort_keys=True).encode()) % 900_000
    return {**values, "version": version}


def for_project(conn: sqlite3.Connection, project_id: str) -> CriteriaDict:
    settings = db.get(conn, "projects", project_id)["settings"] or {}
    return with_version(settings.get("criteria"))


def cards() -> list[dict[str, Any]]:
    """CriteriaCard de types.ts."""
    return [{"key": k, "label": d.label, "unit": d.unit, "description": d.description, "default": d.default, "group": d.group}
            for k, d in DEFAULTS.items()]
