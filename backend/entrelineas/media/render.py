"""Clips con encuadre, marcador, anotaciones y rótulos, y montajes de varios clips.

Cada clip se corta primero del original con `clip.cut` a una copia intermedia casi sin pérdida; aquí se dibuja encima
fotograma a fotograma y se escribe conservando sus instantes. Un clip suelto es un montaje de uno.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass, field
from fractions import Fraction
from itertools import pairwise
from pathlib import Path
from typing import Any

import av
import numpy as np
from av.video.reformatter import ColorRange, Colorspace

from .. import intervals
from . import clip, draw, ffmpeg, index
from .proxy import even

TICKS, RATE = 90_000, 48_000        # base de tiempo del vídeo y muestras de audio por segundo
CARD_S = 2.0
MAX_SIDE = 1920                      # lado mayor de un montaje
MIN_FOLLOW = 0.4                     # parte del clip con pista fiable para que la cámara siga al jugador
FOLLOW_SMOOTH_S, MARK_SMOOTH_S = 0.6, 0.1
MAX_HOLD_S = 60.0


@dataclass
class Shot:
    """Un clip dentro del montaje, con todo lo que hace falta para dibujarlo ya leído de la base."""
    src: Path
    asset: dict[str, Any]
    times: np.ndarray
    t_start: float
    t_end: float
    render: dict[str, Any] = field(default_factory=dict)
    card: tuple[str, ...] = ()
    annotations: list[dict[str, Any]] = field(default_factory=list)
    path: dict[str, Any] | None = None      # vision.paths.player_paths del jugador en este vídeo

    @property
    def duration(self) -> float:
        return self.t_end - self.t_start

    @property
    def size(self) -> tuple[int, int]:
        return even(self.asset["width"]), even(self.asset["height"])

    @property
    def view(self) -> tuple[int, int]:
        """Medidas del encuadre dentro de la imagen. Nunca se amplía."""
        w, h = self.size
        ratio = {"9:16": 9 / 16, "1:1": 1.0}.get(self.render.get("aspect") or "source")
        return (w, h) if ratio is None else (min(w, even(h * ratio)), min(h, even(w / ratio)))

    @property
    def sound(self) -> bool:
        return self.render.get("audio") != "mute" and self.asset["probe"]["audio_stream"] is not None


def is_plain(render: dict[str, Any]) -> bool:
    """No hay nada que dibujar: basta con el corte exacto."""
    return ((render.get("aspect") or "source") == "source" and (render.get("highlight") or "none") == "none"
            and not render.get("annotations") and not render.get("title_card"))


def compose(shots: list[Shot], dst: Path, work: Path, *, title: str = "", comment: str = "",
            on_progress: ffmpeg.Progress | None = None, check: ffmpeg.Check | None = None) -> dict[str, Any]:
    """Escribe los clips seguidos en `dst` y devuelve ExportItem.result (con `notes`: lo que no se pudo hacer como se pedía)."""
    size, notes, exact, total = canvas(shots), [], True, sum(s.duration for s in shots)
    done = 0.0
    with _Writer(dst, size, any(s.sound for s in shots), title, comment) as out:
        for shot in shots:
            def report(fraction: float, before: float = done, length: float = shot.duration) -> None:
                if on_progress:
                    on_progress((before + fraction * length) / total)

            made = _add(out, shot, size, work, report, check, notes)
            exact &= made["verified"]
            done += shot.duration
    checked = clip.verify(dst, np.array(out.ticks) / TICKS, TICKS, check)
    return {**checked, "expected_frames": out.expected, "verified": checked["verified"] and exact and out.expected == len(out.ticks),
            "duration_s": round(out.end, 6), "notes": list(dict.fromkeys(notes)),
            **({k: made[k] for k in ("first_t", "last_t")} if len(shots) == 1 else {})}


def canvas(shots: list[Shot]) -> tuple[int, int]:
    """Medidas comunes: las del encuadre que más tiempo ocupa. El resto se ajusta dentro con bandas negras."""
    seconds: dict[tuple[int, int], float] = {}
    for s in shots:
        seconds[s.view] = seconds.get(s.view, 0.0) + s.duration
    w, h = max(seconds, key=lambda k: seconds[k])
    scale = min(1.0, MAX_SIDE / max(w, h)) if len(shots) > 1 else 1.0
    return even(w * scale), even(h * scale)


# ── Un clip ──────────────────────────────────────────────────────────────────────────────────


def _add(out: _Writer, shot: Shot, size: tuple[int, int], work: Path, report: Callable[[float], None],
         check: ffmpeg.Check | None, notes: list[str]) -> dict[str, Any]:
    step = min(0.1, index.frame_step(shot.times))
    master = work / "clip.mov"
    made = clip.cut(shot.src, master, shot.t_start, shot.t_end, shot.asset, audio=shot.sound, times=shot.times, master=True,
                    on_progress=lambda f: report(0.3 * f), check=check)
    i, j = index.between(shot.times, shot.t_start, shot.t_end)
    artist = _Artist(shot, size, shot.times[i:j], notes)
    holds = _holds(shot, shot.times[i:j])
    shift = 0.0
    with av.open(str(master)) as file:
        out.colour(file.streams.video[0].codec_context)
        if shot.card:
            image, n = draw.card(*size, shot.card), max(1, round(CARD_S / step))
            for k in range(n):
                out.picture(image, out.end + k * step)
            out.advance(n * step, n)
        first, base = made["first_t"], out.end
        for frame in file.decode():
            if check:
                check()
            at = float(frame.pts * frame.time_base)
            if isinstance(frame, av.AudioFrame):
                _sound(out, frame, base, holds)
                continue
            image = artist.paint(frame, first + at)
            out.picture(image, base + at + shift)
            hold = next((h for t, h in holds if abs(t - at) < 1e-4), 0.0)
            for k in range(1, math.floor(hold / step + 1e-6) + 1):
                out.picture(image, base + at + shift + k * step)
                out.expected += 1
            shift += hold
            report(0.3 + 0.7 * at / made["duration_s"])
    out.advance(made["duration_s"] + shift, made["expected_frames"])
    master.unlink()
    return made


def _holds(shot: Shot, times: np.ndarray) -> list[tuple[float, float]]:
    """Pausas dibujadas: (instante del fotograma congelado desde el inicio del clip, segundos). Se congela el primero que llega a la pausa."""
    found: dict[int, float] = {}
    if shot.render.get("annotations"):
        for a in shot.annotations:
            if a["kind"] == "pause" and shot.t_start - 1e-3 <= a["t_start"] < shot.t_end:
                k = min(int(np.searchsorted(times, a["t_start"] - 1e-3)), len(times) - 1)
                found[k] = max(found.get(k, 0.0), min(MAX_HOLD_S, max(0.0, float(a["geometry"].get("hold_s") or 0.0))))
    return [(float(times[k] - times[0]), found[k]) for k in sorted(found)]


def _sound(out: _Writer, frame: av.AudioFrame, base: float, holds: list[tuple[float, float]]) -> None:
    """Coloca el sonido del clip, partido donde haya una imagen congelada: durante la pausa hay silencio."""
    samples = frame.to_ndarray().reshape(-1, 2)
    a = round(frame.pts * frame.time_base * RATE)
    stops = [(round(t * RATE), h) for t, h in holds]
    edges = [a, *(s for s, _ in stops if a < s < a + len(samples)), a + len(samples)]
    for x, y in pairwise(edges):
        out.sound(samples[x - a:y - a], base + x / RATE + sum(h for s, h in stops if s <= x))


class _Artist:
    """Dibuja sobre cada fotograma de un clip y lo lleva al lienzo."""

    def __init__(self, shot: Shot, size: tuple[int, int], times: np.ndarray, notes: list[str]):
        self.shot, self.size = shot, size
        w, h = shot.size
        self.layers = [(a["t_start"], a["t_end"], p) for a in shot.annotations if shot.render.get("annotations") and a["kind"] != "pause"
                       if a["t_start"] < shot.t_end and a["t_end"] > shot.t_start and (p := draw.annotation(a, w, h))]
        self.centre = _framing(shot, notes) if shot.view[0] < w else None
        self.highlight = shot.render.get("highlight") or "none"
        self.times, self.marks = times, None
        if self.highlight != "none":
            self.marks = _marks(shot, times)
            if self.marks is None:
                notes.append("No hay una pista confirmada del jugador en este tramo: el marcador no se ha dibujado.")

    def paint(self, frame: av.VideoFrame, t: float) -> np.ndarray:
        w, h = self.shot.size
        image = frame.reformat(format="rgb24", src_colorspace=_matrix(frame)).to_ndarray()
        if self.marks is not None:
            x, y, bw, bh = self.marks[index.frame_at(self.times, t)] * (w, h, w, h)
            if not math.isnan(x):
                if self.highlight == "spot":
                    image = draw.spotlight(image, x, y - bh / 2, bh * 0.8)
                else:
                    draw.ring(image, x, y, max(bw * 0.65, bh * 0.2))
        for start, end, layer in self.layers:
            if start - 1e-3 <= t < end:
                draw.blend(image, layer)
        vw, vh = self.shot.view
        if (vw, vh) != (w, h):
            cx = 0.5 if self.centre is None else float(np.interp(t, *self.centre))
            x0, y0 = min(max(0, round(cx * w - vw / 2)), w - vw), (h - vh) // 2
            image = np.ascontiguousarray(image[y0:y0 + vh, x0:x0 + vw])
        return _fit(image, self.size)


MATRICES = {1: Colorspace.ITU709, 5: Colorspace.ITU601, 6: Colorspace.ITU601, 9: Colorspace.BT2020}
UNDECLARED = 2


def _matrix(image: av.VideoFrame | av.VideoCodecContext) -> Colorspace:
    """Matriz de color con la que leer la imagen. Si el archivo no la declara, la que supondría un reproductor."""
    return MATRICES.get(int(image.colorspace)) or (Colorspace.ITU709 if image.height > 576 else Colorspace.ITU601)


def _fit(image: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    (W, H), (h, w) = size, image.shape[:2]
    if (w, h) == (W, H):
        return image
    scale = min(W / w, H / h)
    nw, nh = min(W, round(w * scale)), min(H, round(h * scale))
    if (nw, nh) != (w, h):
        image = av.VideoFrame.from_ndarray(image, "rgb24").reformat(width=nw, height=nh, interpolation="BICUBIC").to_ndarray()
    page = np.zeros((H, W, 3), np.uint8)
    x, y = (W - nw) // 2, (H - nh) // 2
    page[y:y + nh, x:x + nw] = image
    return page


# ── Dónde está el jugador ────────────────────────────────────────────────────────────────────


def _framing(shot: Shot, notes: list[str]) -> tuple[np.ndarray, np.ndarray] | None:
    """Centro horizontal del encuadre a lo largo del tiempo: siguiendo al jugador o por las claves que puso la persona."""
    if shot.render.get("follow_player_id"):
        found = _follow(shot)
        if found:
            return found
        notes.append("No hay una pista fiable del jugador en este tramo: el encuadre no le sigue, usa "
                     + ("las posiciones que marcaste." if shot.render.get("crop") else "el centro de la imagen."))
    keys = sorted(shot.render.get("crop") or [], key=lambda k: k["t"])
    return (np.array([k["t"] for k in keys]), np.array([k["cx"] for k in keys])) if keys else None


def _follow(shot: Shot) -> tuple[np.ndarray, np.ndarray] | None:
    if shot.path is None:
        return None
    clear = intervals.intersect(shot.path["reliable"], [(shot.t_start, shot.t_end)])
    if intervals.total(clear) < MIN_FOLLOW * shot.duration:
        return None
    s = _within(shot.path["samples"], intervals.intersect(shot.path["reliable"], [(shot.t_start - 2, shot.t_end + 2)]))
    grid = np.arange(shot.t_start - 2, shot.t_end + 2, 0.1)
    # En los huecos se va en línea recta de donde se perdió a donde reaparece; el suavizado quita los tirones.
    return grid, _smooth(np.interp(grid, s["t"], s["x"] + s["w"] / 2), FOLLOW_SMOOTH_S / 0.1)


def _marks(shot: Shot, times: np.ndarray) -> np.ndarray | None:
    """Pies y tamaño del jugador (x, y, ancho, alto) en cada fotograma. NaN donde no se le ve."""
    from ..vision.paths import boxes_at

    if shot.path is None:
        return None
    seen = intervals.intersect(shot.path["visible"], [(shot.t_start - 1, shot.t_end + 1)])
    boxes = boxes_at(_within(shot.path["samples"], seen), times)
    boxes[~_inside(times, seen)] = np.nan
    known = ~np.isnan(boxes[:, 0])
    if not known.any():
        return None
    out = np.c_[boxes[:, 0] + boxes[:, 2] / 2, boxes[:, 1] + boxes[:, 3], boxes[:, 2:]]
    sigma = MARK_SMOOTH_S / index.frame_step(times)
    edges = np.flatnonzero(np.diff(np.r_[0, known.astype(np.int8), 0]))
    for a, b in zip(edges[::2], edges[1::2], strict=True):  # cada tramo visto por separado: suavizar no rellena huecos
        out[a:b] = np.stack([_smooth(out[a:b, k], sigma) for k in range(4)], axis=1)
    return out


def _inside(t: np.ndarray, spans: list[intervals.Interval]) -> np.ndarray:
    mask = np.zeros(len(t), bool)
    for a, b in spans:
        mask |= (t >= a - intervals.EPS) & (t <= b + intervals.EPS)
    return mask


def _within(samples: np.ndarray, spans: list[intervals.Interval]) -> np.ndarray:
    return samples[_inside(samples["t"], spans)]


def _smooth(values: np.ndarray, sigma: float) -> np.ndarray:
    """Media gaussiana que en los extremos repite el último valor."""
    reach = math.ceil(3 * sigma)
    if reach < 1:
        return values
    kernel = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
    return np.convolve(np.pad(values, reach, mode="edge"), kernel / kernel.sum(), mode="valid")


# ── Escritura ────────────────────────────────────────────────────────────────────────────────


class _Writer:
    """MP4 con fotogramas en su instante exacto y sonido colocado por número de muestra."""

    def __init__(self, dst: Path, size: tuple[int, int], sound: bool, title: str, comment: str):
        self.end = 0.0             # dónde empieza el siguiente trozo
        self.expected = 0
        self.ticks: list[int] = []
        self._samples = 0
        self._file = av.open(str(dst), "w", format="mp4", options={"movflags": "+faststart"})
        self._file.metadata.update({"title": title, "comment": comment})
        self._video = self._file.add_stream("libx264", rate=30, options={"preset": "fast", "crf": "19", "bf": "0"})
        codec = self._video.codec_context
        codec.width, codec.height, codec.pix_fmt, codec.time_base = *size, "yuv420p", Fraction(1, TICKS)
        codec.color_range = ColorRange.MPEG
        self._matrix: Colorspace | None = None
        self._audio = self._file.add_stream("aac", rate=RATE, layout="stereo") if sound else None

    def __enter__(self) -> _Writer:
        return self

    def __exit__(self, kind: object, *_: object) -> None:
        try:
            if kind is None:
                if self._audio:
                    self._silence(round(self.end * RATE))
                for stream in (self._video, self._audio):
                    if stream:
                        self._file.mux(stream.encode(None))
        finally:
            self._file.close()

    def colour(self, original: av.VideoCodecContext) -> None:
        """Se etiqueta como el primer clip y se convierte a su matriz: dibujar encima no puede cambiar los colores."""
        if self._matrix is None:
            codec, self._matrix, declared = self._video.codec_context, _matrix(original), int(original.colorspace)
            codec.color_primaries, codec.color_trc = original.color_primaries, original.color_trc
            # Lo no declarado sigue sin declarar mientras el reproductor vaya a suponer lo mismo con la medida de salida.
            guess = declared == UNDECLARED and (codec.height > 576) == (original.height > 576)
            codec.colorspace = declared if declared in MATRICES or guess else int(self._matrix)

    def advance(self, seconds: float, expected: int) -> None:
        self.end += seconds
        self.expected += expected

    def picture(self, image: np.ndarray, t: float) -> None:
        frame = av.VideoFrame.from_ndarray(image, "rgb24").reformat(format="yuv420p", dst_colorspace=self._matrix, dst_color_range=ColorRange.MPEG)
        frame.pts, frame.time_base = round(t * TICKS), Fraction(1, TICKS)
        self.ticks.append(frame.pts)
        self._file.mux(self._video.encode(frame))

    def sound(self, samples: np.ndarray, t: float) -> None:
        start = round(t * RATE)
        self._silence(start)
        self._write(samples[max(0, self._samples - start):])

    def _silence(self, until: int) -> None:
        while self._samples < until:
            self._write(np.zeros((min(RATE, until - self._samples), 2), np.int16))

    def _write(self, samples: np.ndarray) -> None:
        if self._audio is None or not len(samples):
            return
        frame = av.AudioFrame.from_ndarray(np.ascontiguousarray(samples).reshape(1, -1), format="s16", layout="stereo")
        frame.sample_rate, frame.pts, frame.time_base = RATE, self._samples, Fraction(1, RATE)
        self._samples += len(samples)
        self._file.mux(self._audio.encode(frame))
