"""Escenarios sintéticos con nombre. Cada uno produce un vídeo y su verdad completa.

    clip = build(SCENARIOS["paneo"], carpeta)   # se reutiliza si ya existe con los mismos parámetros
    clip.path, clip.frames[i].boxes, clip.events, clip.segments …
"""

from __future__ import annotations

import hashlib
import json
import os
import pickle
from dataclasses import asdict, dataclass, field, replace
from pathlib import Path

import cv2
import numpy as np

from .coded import VideoWriter, cfr, stamp, vfr
from .render import Camera, FrameTruth, Renderer, Style
from .world import TruthEvent, World, simulate

VERSION = 3  # subir si cambia la simulación o el dibujo: invalida lo guardado


@dataclass(frozen=True)
class Insert:
    """Trozo de vídeo que no es la cámara principal. El juego sigue por debajo, como en una retransmisión."""

    at: float
    duration: float
    kind: str               # closeup|replay
    replay_back_s: float = 9.0
    replay_speed: float = 0.5


@dataclass(frozen=True)
class Scenario:
    id: str
    label: str
    duration: float = 30.0
    fps: float = 25.0
    vfr: bool = False
    seed: int = 7
    players: int = 11
    length: float = 105.0
    width: float = 68.0
    home_attacks_right: bool = True
    camera: dict = field(default_factory=dict)      # campos de render.Camera
    style: dict = field(default_factory=dict)       # campos de render.Style
    inserts: tuple[Insert, ...] = ()
    coded: bool = True                              # número de fotograma escrito en la imagen
    audio: bool = True
    warmup_s: float = 0.0                           # segundos de vídeo antes de empezar la parte
    split: str = "ajuste"                           # ajuste|evaluacion (el reservado no se usa para afinar)


@dataclass
class SynthClip:
    scenario: Scenario
    path: Path
    times: list[float]
    frames: list[FrameTruth | None]                 # None en primeros planos; en repeticiones, la verdad de lo que se ve
    world: World
    events: list[TruthEvent]                        # en tiempo de VÍDEO, solo los ocurridos con la cámara principal
    segments: list[tuple[str, float, float]]        # (closeup|replay, t0, t1)
    cuts: list[float]                               # instantes de cambio de plano
    n: int

    def frame_index(self, t: float) -> int:
        return int(np.clip(np.searchsorted(self.times, t + 1e-6) - 1, 0, len(self.times) - 1))


def _closeup(rng: np.random.Generator, w: int, h: int, t: float, colour) -> np.ndarray:
    img = np.zeros((h, w, 3), np.uint8)
    img[:] = (70, 62, 58)
    for i in range(24):
        cv2.circle(img, (int((i * 137) % w), int(h * .2 + (i * 53) % (h // 3))), h // 14, tuple(int(x) for x in rng.integers(40, 130, 3)), -1)
    img = cv2.GaussianBlur(img, (0, 0), h / 40)
    cx = int(w * (.5 + .04 * np.sin(t * 1.7)))
    cv2.ellipse(img, (cx, int(h * 1.05)), (int(h * .42), int(h * .5)), 0, 0, 360, colour, -1, cv2.LINE_AA)
    cv2.circle(img, (cx, int(h * .38)), int(h * .17), (120, 160, 205), -1, cv2.LINE_AA)
    cv2.ellipse(img, (cx, int(h * .30)), (int(h * .18), int(h * .12)), 0, 180, 360, (30, 40, 55), -1, cv2.LINE_AA)
    return img


def generate(sc: Scenario, path: Path) -> SynthClip:
    world = simulate(sc.duration, seed=sc.seed, n=sc.players, length=sc.length, width=sc.width, home_attacks_right=sc.home_attacks_right,
                     focus=5 if sc.players == 11 else 4)
    renderer = Renderer(world, Camera(**{"seed": sc.seed, **sc.camera}), Style(**sc.style))
    cam = renderer.cam
    times = [t for t in (vfr(sc.duration, sc.seed) if sc.vfr else cfr(sc.duration, sc.fps)) if t < sc.duration - 1e-6]
    frames: list[FrameTruth | None] = []
    beeps = [e.t for e in world.events if e.type == "shot"]
    with VideoWriter(path, cam.width_px, cam.height_px, nominal_fps=sc.fps, audio=sc.audio, beeps=beeps) as out:
        for i, t in enumerate(times):
            ins = next((s for s in sc.inserts if s.at <= t < s.at + s.duration), None)
            if ins and ins.kind == "closeup":
                img, truth = _closeup(np.random.default_rng(1), cam.width_px, cam.height_px, t, renderer.style.home), None
            elif ins:
                img, truth = renderer.frame(max(0.0, ins.at - ins.replay_back_s) + (t - ins.at) * ins.replay_speed)
                cv2.rectangle(img, (cam.width_px - 190, 24), (cam.width_px - 24, 62), (30, 30, 30), -1)
                cv2.putText(img, "REPETICION", (cam.width_px - 180, 51), cv2.FONT_HERSHEY_SIMPLEX, .75, (240, 240, 240), 2, cv2.LINE_AA)
            else:
                img, truth = renderer.frame(t)
            if sc.coded:
                stamp(img, i)
            out.write(img, t)
            frames.append(truth)
    segs = [(s.kind, s.at, s.at + s.duration) for s in sc.inserts]
    hidden = [(a, b) for _, a, b in segs]
    events = [e for e in world.events if not any(a <= e.t < b for a, b in hidden)]
    return SynthClip(sc, path, times, frames, world, events, segs, sorted({x for _, a, b in segs for x in (a, b) if x < sc.duration}), sc.players)


def build(sc: Scenario, folder: Path) -> SynthClip:
    """Genera o reutiliza. La clave incluye todos los parámetros y la versión del generador."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(json.dumps([VERSION, asdict(sc)], sort_keys=True, default=str).encode()).hexdigest()[:12]
    video, truth = folder / f"{sc.id}-{key}.mp4", folder / f"{sc.id}-{key}.verdad.pkl"
    if video.is_file() and truth.is_file():
        clip: SynthClip = pickle.loads(truth.read_bytes())  # archivo propio, generado aquí
        clip.path = video
        return clip
    tmp = folder / f".{sc.id}-{key}.{os.getpid()}.parcial.mp4"   # dos procesos pueden generar el mismo a la vez
    clip = generate(sc, tmp)
    clip.path = video
    tmp.replace(video)
    part = truth.with_suffix(f".{os.getpid()}.parcial")
    part.write_bytes(pickle.dumps(clip))
    part.replace(truth)
    return clip


SIMILAR = {"home": (60, 60, 200), "away": (60, 110, 215), "home_shorts": (50, 50, 160), "away_shorts": (50, 60, 160)}

SCENARIOS: dict[str, Scenario] = {s.id: s for s in [
    Scenario("fijo", "Cámara fija en grada", camera={"pan": "fixed", "hfov_deg": 74, "zoom_swing": 0}),
    Scenario("paneo", "Cámara que sigue el juego", camera={"shake_px": .5}),
    Scenario("movil", "Móvil en mano con temblor y frecuencia variable", vfr=True, seed=11, camera={"shake_px": 2.2, "hfov_deg": 60}),
    Scenario("lejano", "Jugadores pequeños", seed=13, camera={"pan": "fixed", "hfov_deg": 88, "behind_m": 34, "height_m": 17, "zoom_swing": 0}),
    Scenario("cortes", "Primer plano y repetición", duration=40, seed=17, inserts=(Insert(12, 4, "closeup"), Insert(24, 5, "replay"))),
    Scenario("colores", "Camisetas parecidas", seed=19, style=SIMILAR),
    Scenario("noche", "Luz artificial y ruido", seed=23, style={"brightness": .45, "noise": 6}),
    Scenario("sin_balon", "Balón que no se ve", seed=29, style={"ball_visible": False}),
    Scenario("reservado", "Tramo reservado para evaluar", duration=45, seed=101, camera={"shake_px": 1.0, "hfov_deg": 56, "lag_s": 1.2}, split="evaluacion"),
    Scenario("reservado_fijo", "Tramo reservado, cámara fija", duration=30, seed=103, camera={"pan": "fixed", "hfov_deg": 70, "zoom_swing": 0}, split="evaluacion"),
    Scenario("f7", "Fútbol 7", seed=31, players=7, length=65, width=45, camera={"behind_m": 14, "height_m": 9, "hfov_deg": 62}),
]}


def short(id_: str, duration: float, **changes) -> Scenario:
    """Versión corta de un escenario, para pruebas."""
    return replace(SCENARIOS[id_], duration=duration, **changes)
