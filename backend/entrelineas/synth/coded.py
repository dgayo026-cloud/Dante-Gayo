"""Vídeos con el número de fotograma escrito en la imagen, para comprobar cortes y sincronía sin fiarse de nadie.

Cada fotograma lleva una tira de bloques blancos y negros con su número (20 bits + paridad). Sobrevive a la
recompresión y al reescalado, así que después de exportar un clip se puede leer qué fotogramas contiene.
El audio, si lo hay, lleva un pitido de 1 kHz en los instantes `beeps`, y el vídeo un destello en el mismo sitio.
"""

from __future__ import annotations

import subprocess
from collections.abc import Callable, Iterable, Iterator
from fractions import Fraction
from pathlib import Path

import av
import cv2
import numpy as np

BITS = 20
TIME_BASE = Fraction(1, 90000)
AUDIO_RATE = 48000


def stamp(img: np.ndarray, code: int) -> None:
    """Escribe el código en la esquina superior izquierda (ocupa ~1/3 del ancho y ~1/24 del alto)."""
    h, w = img.shape[:2]
    cell_w, cell_h = w / 72, max(6, round(h / 24))  # proporcional, para poder leerlo tras reescalar
    bits = [(code >> i) & 1 for i in range(BITS)]
    bits = [1, 0, *bits, sum(bits) % 2, 0]  # marca de inicio, datos, paridad, cierre
    for i, b in enumerate(bits):
        img[0:cell_h, round(i * cell_w):round((i + 1) * cell_w)] = 255 if b else 0


def read_stamp(img: np.ndarray) -> int | None:
    """Lee el código. None si no lo hay o la paridad falla."""
    h, w = img.shape[:2]
    gray = img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    cw, ch = w / 72, max(6, round(h / 24))
    vals = [gray[int(ch * .3):max(int(ch * .7), int(ch * .3) + 1), int((i + .3) * cw):max(int((i + .7) * cw), int((i + .3) * cw) + 1)].mean() for i in range(BITS + 4)]
    bits = [1 if v > 127 else 0 for v in vals]
    data = bits[2:2 + BITS]
    if bits[0] != 1 or bits[1] != 0 or bits[2 + BITS] != sum(data) % 2 or bits[3 + BITS] != 0:
        return None
    return sum(b << i for i, b in enumerate(data))


class VideoWriter:
    """Escribe H.264 + AAC con el timestamp exacto de cada fotograma (admite frecuencia variable)."""

    def __init__(self, path: Path, width: int, height: int, *, nominal_fps: float = 25, crf: int = 20, gop: int = 50,
                 audio: bool = True, beeps: Iterable[float] = (), codec: str = "libx264", bframes: int = 2):
        self.container = av.open(str(path), "w", options={"movflags": "+faststart"})
        self.stream = self.container.add_stream(codec, rate=Fraction(nominal_fps).limit_denominator(1001))
        self.stream.width, self.stream.height, self.stream.pix_fmt = width, height, "yuv420p"
        self.stream.time_base = TIME_BASE
        self.stream.codec_context.time_base = TIME_BASE
        self.stream.options = {"crf": str(crf), "preset": "veryfast", "g": str(gop), "bf": str(bframes)}
        self.beeps = list(beeps)
        self.audio = self.container.add_stream("aac", rate=AUDIO_RATE, layout="mono") if audio else None
        self._audio_pos = 0
        self.last_t = 0.0

    def write(self, img: np.ndarray, t: float) -> None:
        frame = av.VideoFrame.from_ndarray(img, format="bgr24")
        frame.pts, frame.time_base = round(t / TIME_BASE), TIME_BASE
        self.last_t = t
        for packet in self.stream.encode(frame):
            self.container.mux(packet)
        if self.audio:
            self._write_audio(t)

    def _write_audio(self, until: float) -> None:
        n = 1024
        while self._audio_pos / AUDIO_RATE < until:
            t = (self._audio_pos + np.arange(n)) / AUDIO_RATE
            sig = 0.01 * np.sin(2 * np.pi * 110 * t)
            for b in self.beeps:
                on = (t >= b) & (t < b + 0.12)
                sig = sig + on * 0.6 * np.sin(2 * np.pi * 1000 * t)
            frame = av.AudioFrame.from_ndarray(sig.astype(np.float32)[None], format="fltp", layout="mono")
            frame.sample_rate, frame.pts, frame.time_base = AUDIO_RATE, self._audio_pos, Fraction(1, AUDIO_RATE)
            for packet in self.audio.encode(frame):
                self.container.mux(packet)
            self._audio_pos += n

    def close(self) -> None:
        if self.audio:
            self._write_audio(self.last_t + 0.04)
            for packet in self.audio.encode(None):
                self.container.mux(packet)
        for packet in self.stream.encode(None):
            self.container.mux(packet)
        self.container.close()

    def __enter__(self) -> VideoWriter:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


def cfr(duration: float, fps: float = 25) -> list[float]:
    return [i / fps for i in range(round(duration * fps))]


def vfr(duration: float, seed: int = 1, lo: float = 1 / 60, hi: float = 1 / 15) -> list[float]:
    """Frecuencia variable como la de un móvil: intervalos irregulares entre lo y hi."""
    rng = np.random.default_rng(seed)
    out, t = [], 0.0
    while t < duration:
        out.append(round(t * 90000) / 90000)
        t += float(rng.uniform(lo, hi))
    return out


def write_coded_video(path: Path, times: list[float], size: tuple[int, int] = (640, 360), *, rotation: int = 0,
                      audio: bool = True, beeps: Iterable[float] = (), start_offset: float = 0.0,
                      draw: Callable[[np.ndarray, int, float], None] | None = None, **kw) -> Path:
    """Crea un vídeo de prueba. `size` es como se ve (ya girado). `rotation`: 0, 90, 180 o 270 en metadatos.

    `start_offset` desplaza todos los timestamps, como en grabaciones cuyo primer PTS no es 0.
    """
    path = Path(path)
    beeps = list(beeps)
    w, h = size
    cw, ch = (h, w) if rotation in (90, 270) else (w, h)
    target = path if rotation == 0 else path.with_name(path.stem + ".sin-girar" + path.suffix)
    fps = max(1.0, (len(times) - 1) / max(times[-1] - times[0], 1e-6)) if len(times) > 1 else 25
    with VideoWriter(target, cw, ch, nominal_fps=round(fps, 3), audio=audio, beeps=[b + start_offset for b in beeps], **kw) as out:
        for i, t in enumerate(times):
            img = np.full((h, w, 3), (52, 84, 46), np.uint8)
            x = int((0.1 + 0.8 * ((t / 4) % 1)) * w)
            cv2.circle(img, (x, h // 2), max(4, h // 16), (60, 200, 230), -1)
            if any(b <= t < b + 0.12 for b in beeps):
                img[int(h * .75):] = 255
            if draw:
                draw(img, i, t)
            stamp(img, i)
            # Se guarda girado al revés para que, aplicando los metadatos, se vea derecho.
            if rotation:
                img = np.ascontiguousarray(np.rot90(img, k={90: 1, 180: 2, 270: 3}[rotation]))
            out.write(img, t + start_offset)
    if rotation:
        # display_rotation es antihorario; `rotation` en esta aplicación es horario.
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-display_rotation", str(-rotation), "-i", str(target), "-c", "copy",
                        "-movflags", "+faststart", str(path)], check=True)
        target.unlink()
    return path


def decode_codes(path: Path) -> Iterator[tuple[float, int | None]]:
    """(tiempo desde el primer fotograma, código) de cada fotograma, ya girado como lo haría un reproductor."""
    proc = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "csv=p=0", str(path)],
                          capture_output=True, text=True, check=True)
    rot = 0
    for line in proc.stdout.split():
        parts = [p for p in line.split(",") if p]
        if len(parts) == 3:
            rot = round(-float(parts[2])) % 360
    first = None
    with av.open(str(path)) as c:
        for frame in c.decode(video=0):
            t = float(frame.pts * frame.time_base)
            first = t if first is None else first
            img = frame.to_ndarray(format="gray")
            if rot:
                img = np.rot90(img, k={90: 3, 180: 2, 270: 1}[rot])
            yield t - first, read_stamp(np.ascontiguousarray(img))
