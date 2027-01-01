"""Perfiles de análisis: qué detector, a qué resolución y a qué ritmo. Los costes son medidos, nunca estimados de memoria."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any

from .. import db
from ..config import Settings, get_settings
from ..errors import AppError
from . import models
from .detect import BasicConfig, BasicDetector, Detector, TileConfig, YoloxConfig, YoloxDetector
from .focus import BallFocus

# La más lenta de las dos tandas medidas con `entrelineas bench --caso real_jugadas` (ver docs/MODELOS.md). Se sustituye por lo medido en cada equipo.
REFERENCE = "referencia: CPU de 4 núcleos, partido real a 1920 × 1080"


@dataclass(frozen=True)
class Profile:
    id: str
    label: str
    description: str
    config: dict[str, Any]
    reference_cost: float | None      # minutos de cálculo por minuto de vídeo
    model_id: str | None = None


PROFILES: dict[str, Profile] = {p.id: p for p in (
    Profile("basico", "Básico (sin modelo)",
            "Busca figuras que destacan sobre el césped. No descarga nada, pero en vídeo real se deja desde un tercio de los jugadores hasta casi todos. Úsalo solo si no puedes instalar los modelos.",
            {"detector": "basico", "hz": 10.0, "max_width": 1280, "tracker": "dos_etapas", "ball": True}, 0.7),
    Profile("rapido", "Rápido",
            "YOLOX-tiny por mosaicos. Ve a casi todos los jugadores en un vídeo de grada. El balón, solo a ratos.",
            {"detector": "yolox_tiny", "hz": 8.0, "max_width": 1920, "tracker": "dos_etapas", "ball": True, "view_px": 416, "min_conf": .15}, 3.3, "yolox_tiny"),
    Profile("detallado", "Detallado",
            "YOLOX-s por mosaicos, con más resolución. Ve poco más que el Rápido y tarda más del doble: úsalo en los minutos que te interesen.",
            {"detector": "yolox_s", "hz": 10.0, "max_width": 1920, "tracker": "dos_etapas", "ball": True, "view_px": 640, "min_conf": .15}, 8.3, "yolox_s"),
)}
# El que se propone si está instalado. En vídeo real de grada el básico ve entre el 2 y el 70 % de los jugadores (docs/MODELOS.md).
RECOMMENDED = "rapido"
# Por debajo de 5 Hz alguien que esprinta ya no se solapa consigo mismo entre dos fotogramas.
# Ajustes que no están en ningún perfil porque no han demostrado dar más jugadas buenas (docs/MODELOS.md). Solo se prueban con el banco.
TRIALS = {"ventanas": "ball_focus"}
_LIMITS = {"hz": (5.0, 30.0), "max_width": (320, 3840), "view_px": (208, 1280), "min_conf": (.05, .9)}


def resolve(profile_id: str, overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    """Configuración completa de un perfil con los cambios pedidos, validados."""
    from .track import CONFIGS
    profile = PROFILES.get(profile_id)
    if profile is None:
        raise AppError("perfil_desconocido", "Ese perfil de análisis no existe.", {"profile": profile_id, "perfiles": list(PROFILES)}, status=422)
    config = dict(profile.config)
    for key, value in (overrides or {}).items():
        if key == "ball_focus" and value is True and profile.model_id and config["ball"]:
            config[key] = True      # solo consta si se pide: así lo ya analizado sin ella se sigue reutilizando
            continue
        low, high = _LIMITS.get(key, (None, None))
        ok = key in config and key != "detector" and (
            isinstance(value, (int, float)) and not isinstance(value, bool) and low <= value <= high if low is not None
            else isinstance(value, str) and value in CONFIGS if key == "tracker" else isinstance(value, bool))
        if not ok:
            raise AppError("ajuste_no_valido", f"El ajuste «{key}» no existe en este perfil o su valor no sirve.", {"campo": key, "valor": value}, status=422)
        config[key] = type(config[key])(value)
    return config


def default(settings: Settings | None = None) -> str:
    """Perfil cuando nadie elige: el recomendado si su modelo está instalado; si no, el que no necesita nada."""
    return RECOMMENDED if models.is_installed(PROFILES[RECOMMENDED].model_id or "", settings or get_settings()) else "basico"


def build_detector(config: dict[str, Any], settings: Settings | None = None) -> Detector:
    if config["detector"] == "basico":
        return BasicDetector(BasicConfig(ball=config["ball"]))
    people = TileConfig(view_px=config["view_px"], min_conf=config["min_conf"])
    # El balón se busca con la misma ventana (así no se repite la inferencia) pero con umbral, fusión y tamaño propios.
    ball = TileConfig(view_px=config["view_px"], min_conf=.12, nms_iou=.3, max_height=.08) if config["ball"] else None
    detector = YoloxDetector(YoloxConfig(config["detector"], people, ball), settings)
    if config.get("ball_focus"):
        detector.focus = BallFocus(lambda img, x, y, side: detector.ball_window(img, x, y, side, .12))
    return detector


def available(settings: Settings | None = None, conn: sqlite3.Connection | None = None) -> list[dict[str, Any]]:
    """Forma `AnalysisProfile` de types.ts."""
    settings = settings or get_settings()
    out = []
    for p in PROFILES.values():
        reason = None
        if p.model_id and not models.is_installed(p.model_id, settings):
            spec = models.MODELS[p.model_id]
            reason = f"Falta descargar {spec.name} ({spec.size_bytes / 1e6:.0f} MB)."
        out.append({"id": p.id, "label": p.label, "description": p.description, "recommended": p.id == RECOMMENDED, "available": reason is None, "unavailable_reason": reason,
                    "config": p.config, "cost": _cost(p, conn)})
    return out


def _cost(profile: Profile, conn: sqlite3.Connection | None) -> dict[str, Any]:
    if conn is not None:
        runs = db.rows(conn, "SELECT stats, created_at FROM analysis_runs WHERE kind='tracking' AND profile=? AND status IN ('done','superseded') ORDER BY created_at DESC LIMIT 5", (profile.id,))
        done = [r for r in runs if r["stats"].get("compute_s") and r["stats"].get("video_s", 0) >= 10]
        if done:
            spent, covered = (sum(r["stats"][k] for r in done) for k in ("compute_s", "video_s"))
            return {"minutes_per_minute": round(spent / covered, 2), "measured_on": f"este equipo, {done[0]['created_at'][:10]}"}
    return {"minutes_per_minute": profile.reference_cost, "measured_on": REFERENCE if profile.reference_cost else None}
