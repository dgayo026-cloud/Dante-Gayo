"""Lectura de fotogramas del ORIGINAL para analizarlos: girados, con su instante exacto y por rango.

    with FrameReader(path, asset, hz=12.5, max_width=1280) as reader:
        for f in reader.read(60.0, 80.0):
            f.t, f.img            # segundos de vídeo (contrato) e imagen BGR ya derecha

El muestreo usa una rejilla absoluta de 1/hz: analizar 0–40 s de una vez o en dos trozos da los mismos fotogramas.
Los datos dañados se saltan y se cuentan en `reader.errors`; un archivo cortado acaba antes, sin lanzar nada.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import av
import cv2
import numpy as np

from ..config import Settings, get_settings
from ..errors import AppError
from ..media.ffmpeg import DEMUXERS

_ROTATE = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}
_EPS = 1e-6


@dataclass
class Frame:
    t: float
    img: np.ndarray


def source_path(asset: dict[str, Any], settings: Settings | None = None) -> Path:
    """Archivo original de un vídeo. Falla con un mensaje claro si ya no está."""
    settings = settings or get_settings()
    path = Path(asset["original_path"]) if asset["storage"] == "linked" else settings.resolve(asset["original_path"])
    if not path.is_file():
        raise AppError("original_no_encontrado", "No encuentro el vídeo original. Si lo moviste o está en un disco externo, "
                       "vuelve a conectarlo o impórtalo otra vez.", {"asset_id": asset["id"]}, status=409)
    return path


class FrameReader:
    def __init__(self, path: Path | str, asset: dict[str, Any] | None = None, *, hz: float | None = None,
                 max_width: int | None = None, check: Callable[[], None] | None = None):
        """`check` se llama en cada fotograma leído; si lanza (cancelación), la lectura se corta ahí."""
        asset = asset or {}
        self.hz, self.max_width, self.check, self.errors = hz, max_width, check, 0
        self._path, self._container = str(path), None
        self._index = (asset.get("probe") or {}).get("stream")          # la pista de vídeo que eligió la ingesta
        self._open()
        self._rotation = int(asset.get("rotation") or 0) % 360
        self._start = asset.get("start_pts")
        if self._start is None:
            self._start = self._stream.start_time or 0
        num, den = asset.get("time_base_num"), asset.get("time_base_den")
        self._tb = num / den if num and den else float(self._stream.time_base)

    def __enter__(self) -> FrameReader:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        if self._container:
            self._container.close()
        self._container = None

    def _open(self) -> None:
        """Abre el archivo por el principio: es la única forma de ir a él que no falla en ningún formato."""
        self.close()
        try:
            # Mismas barreras que FFmpeg en la ingesta: solo archivos locales y contenedores conocidos.
            self._container = av.open(f"file:{self._path}", options={"protocol_whitelist": "file", "format_whitelist": f"{DEMUXERS},mpegts"})
            self._stream = self._container.streams[self._index] if self._index is not None else self._container.streams.video[0]
        except (av.error.FFmpegError, IndexError) as exc:
            raise AppError("video_ilegible", "No se puede leer el vídeo original.", type(exc).__name__) from exc
        self._stream.codec_context.thread_type = "AUTO"

    def read(self, t_from: float = 0.0, t_to: float | None = None) -> Iterator[Frame]:
        """Fotogramas con t_from <= t < t_to, en orden, a la frecuencia de muestreo pedida."""
        slot = None
        for t, frame in self._from(t_from):
            if t_to is not None and t >= t_to - _EPS:
                return
            if self.hz:
                current = int(np.floor(t * self.hz + 1e-3))  # tolera el redondeo de la base de tiempo
                if current == slot:
                    continue
                slot = current
            if t >= t_from - _EPS:
                yield Frame(t, self._image(frame))

    def at(self, t: float) -> Frame | None:
        """El fotograma que se ve en `t` (el último con instante <= t), sin contar el muestreo."""
        last = None
        for ft, frame in self._from(t):
            if last is not None and ft > t + _EPS:
                break
            last = (ft, frame)
        return Frame(last[0], self._image(last[1])) if last else None

    def _from(self, t: float) -> Iterator[tuple[float, av.VideoFrame]]:
        """Todos los fotogramas desde un punto de acceso anterior a `t`."""
        # Un segundo de margen: con fotogramas B el punto de búsqueda puede caer pasado el instante pedido. En MPEG-TS (.mts de
        # videocámara) la búsqueda es aproximada y a veces se pasa de largo, así que se comprueba y se retrocede más.
        for back in (1.0, 12.0):
            if t <= back:
                break
            try:
                self._container.seek(self._start + round((t - back) / self._tb), stream=self._stream, backward=True)
            except av.error.FFmpegError:
                break
            frames = self._timed()
            first = next(frames, None)
            if first and first[0] <= t + _EPS:
                yield first
                yield from frames
                return
        self._open()
        yield from self._timed()

    def _timed(self) -> Iterator[tuple[float, av.VideoFrame]]:
        last = -np.inf
        for frame in self._decode():
            if self.check:
                self.check()
            t = -np.inf if frame.pts is None else (frame.pts - self._start) * self._tb
            if t <= last:         # tras un trozo dañado, el decodificador puede soltar fotogramas atrasados
                self.errors += 1
                continue
            last = t
            yield t, frame

    def _decode(self) -> Iterator[av.VideoFrame]:
        packets = self._container.demux(self._stream)
        while True:
            try:
                packet = next(packets)
            except StopIteration:
                return
            except av.error.FFmpegError:  # contenedor truncado: hasta aquí se puede leer
                self.errors += 1
                return
            try:
                frames = packet.decode()
            except av.error.FFmpegError:
                self.errors += 1
                continue
            for frame in frames:
                if frame.is_corrupt:
                    self.errors += 1
                else:
                    yield frame

    def _image(self, frame: av.VideoFrame) -> np.ndarray:
        w, h = frame.width, frame.height
        seen_w = h if self._rotation in (90, 270) else w
        if self.max_width and seen_w > self.max_width:
            scale = self.max_width / seen_w
            w, h = round(w * scale), round(h * scale)
        img = frame.to_ndarray(format="bgr24", width=w, height=h, interpolation="AREA")
        return cv2.rotate(img, _ROTATE[self._rotation]) if self._rotation else img
