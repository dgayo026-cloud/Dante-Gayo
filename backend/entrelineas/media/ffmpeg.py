"""FFmpeg y ffprobe como procesos aparte: argumentos en lista, progreso real, cancelación y errores legibles.

Los vídeos no son de confianza. Cada entrada limita protocolos y formatos: un «.mp4» que en realidad sea una lista
de reproducción o un guion de concatenación no puede hacer que se abran otros archivos ni direcciones de red.
"""

from __future__ import annotations

import os
import re
import select
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path

from ..errors import AppError, Unavailable

Check = Callable[[], None]
Progress = Callable[[float], None]

DEMUXERS = "mov,matroska,mpegts,avi"  # los únicos contenedores con pruebas: MP4/MOV, MKV/WebM, MTS/M2TS de videocámara y AVI
_GUARD = ["-protocol_whitelist", "file,pipe", "-format_whitelist", DEMUXERS]


class FfmpegError(AppError):
    status = 500

    def __init__(self, stderr: str, code: int):
        tail = "\n".join(stderr.strip().splitlines()[-6:])
        if "No space left on device" in stderr:
            super().__init__("sin_espacio", "Se ha llenado el disco mientras se escribía el vídeo. Libera espacio y vuelve a intentarlo.", tail)
        else:
            super().__init__("ffmpeg", "FFmpeg no pudo terminar de procesar el vídeo. El detalle técnico está más abajo.", tail or f"código {code}")
        self.stderr = stderr


@lru_cache(maxsize=2)
def tool(name: str) -> str:
    path = shutil.which(name)
    if path is None:
        raise Unavailable("ffmpeg_ausente", f"No encuentro {name}. Instala FFmpeg (incluye ffprobe) y vuelve a abrir la aplicación.")
    return path


@lru_cache(maxsize=1)
def passthrough() -> list[str]:
    """Un fotograma de salida por cada uno de entrada. La opción se llamaba `-vsync` antes de FFmpeg 5.1."""
    out = subprocess.run([tool("ffmpeg"), "-version"], capture_output=True, text=True, check=False).stdout
    m = re.search(r"ffmpeg version n?(\d+)\.(\d+)", out)
    old = m is not None and (int(m[1]), int(m[2])) < (5, 1)
    return ["-vsync" if old else "-fps_mode", "passthrough"]


@lru_cache(maxsize=1)
def filters() -> frozenset[str]:
    out = subprocess.run([tool("ffmpeg"), "-hide_banner", "-filters"], capture_output=True, text=True, check=False).stdout
    return frozenset(parts[1] for line in out.splitlines() if len(parts := line.split()) >= 3)


@lru_cache(maxsize=1)
def hdr_filter() -> str | None:
    """Con qué puede pasar HDR a color normal: `zscale`, que no viene en todos (el de Homebrew no lo trae), o `scale`, que sabe desde FFmpeg 8."""
    if {"zscale", "tonemap"} <= filters():
        return "zscale"
    out = subprocess.run([tool("ffmpeg"), "-hide_banner", "-h", "filter=scale"], capture_output=True, text=True, check=False).stdout
    return "scale" if re.search(r"^\s+out_transfer\s", out, re.M) else None


@lru_cache(maxsize=1)
def _can_set_duration() -> bool:
    out = subprocess.run([tool("ffmpeg"), "-hide_banner", "-h", "bsf=setts"], capture_output=True, text=True, check=False).stdout
    return re.search(r"^\s+-?duration\s", out, re.M) is not None


def frame_duration(ticks: int) -> list[str]:
    """Duración con la que se escribe cada fotograma, en unidades de la base de tiempo de salida. En MP4 solo cuenta la del último.

    Sin decirla, depende de la versión: en FFmpeg 7.1 `setpts` la borra, el último fotograma se queda en cero, la lista de edición
    acaba justo en su instante y ningún reproductor lo enseña. Con frecuencia variable se libraba solo por el redondeo a milisegundos.
    """
    return ["-bsf:v", f"setts=duration={max(1, ticks)}"] if _can_set_duration() else []     # antes de FFmpeg 5 no se puede, ni hace falta


def source(path: Path, *options: str) -> list[str]:
    """Argumentos de una entrada. `file:` evita que el nombre se interprete como opción o como otro protocolo."""
    return [*_GUARD, *options, "-i", f"file:{path}"]


def target(path: Path) -> str:
    return f"file:{path}"


@lru_cache(maxsize=1)
def _wrapper() -> list[str]:
    """Prioridad baja y, en Linux, muerte conjunta: si cae el proceso de trabajo, FFmpeg no se queda huérfano.

    Se hace con programas externos y no con `preexec_fn`, que puede bloquearse para siempre en un servidor con hilos.
    """
    wrapper = ["nice", "-n", "10"] if shutil.which("nice") else []
    linked = ["setpriv", "--pdeathsig", "KILL"]
    if shutil.which("setpriv") and subprocess.run([*linked, "true"], capture_output=True, check=False).returncode == 0:
        wrapper += linked
    return wrapper


def _execute(cmd: list[str], feed: Callable[[bytes], None], check: Check | None) -> tuple[int, str]:
    """Ejecuta y entrega la salida a trozos. Si `check` lanza (cancelación), mata el proceso antes de propagar."""
    with tempfile.TemporaryFile() as err:
        # Sesión propia: un Ctrl+C en la terminal lo gestiona el proceso de trabajo, no FFmpeg por su cuenta.
        proc = subprocess.Popen([*_wrapper(), *cmd], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=err, start_new_session=True)
        assert proc.stdout is not None
        try:
            while True:
                if check:
                    check()
                if not select.select([proc.stdout], [], [], 0.3)[0]:
                    continue
                chunk = os.read(proc.stdout.fileno(), 1 << 16)
                if not chunk:
                    break
                feed(chunk)
            code = proc.wait()
        except BaseException:
            proc.kill()
            proc.wait()
            raise
        finally:
            proc.stdout.close()
        err.seek(0, os.SEEK_END)
        err.seek(max(0, err.tell() - 20_000))
        return code, err.read().decode("utf-8", "replace")


def _by_lines(on_line: Callable[[str], None]) -> Callable[[bytes], None]:
    pending = b""

    def feed(chunk: bytes) -> None:
        nonlocal pending
        *lines, pending = (pending + chunk).split(b"\n")
        for line in lines:
            on_line(line.decode("utf-8", "replace").strip())
    return feed


def run(args: list[str], *, total_s: float | None = None, on_progress: Progress | None = None, check: Check | None = None) -> None:
    """Ejecuta ffmpeg. `on_progress` recibe 0..1 según el tiempo ya escrito respecto a `total_s`."""
    def line(text: str) -> None:
        key, _, value = text.partition("=")
        if key == "out_time_us" and on_progress and total_s and value.lstrip("-").isdigit():
            on_progress(min(1.0, max(0.0, int(value) / 1e6 / total_s)))

    code, err = _execute([tool("ffmpeg"), "-hide_banner", "-nostdin", "-y", "-v", "error", "-progress", "pipe:1", *args], _by_lines(line), check)
    if code:
        raise FfmpegError(err, code)


def capture(args: list[str]) -> bytes:
    """Ejecuta ffmpeg y devuelve lo que escriba en `pipe:1` (un fotograma, por ejemplo)."""
    out = bytearray()
    code, err = _execute([tool("ffmpeg"), "-hide_banner", "-nostdin", "-v", "error", *args], out.extend, None)
    if code or not out:
        raise FfmpegError(err, code)
    return bytes(out)


def probe(path: Path, *args: str, on_line: Callable[[str], None] | None = None, check: Check | None = None) -> tuple[str, str, int]:
    """Ejecuta ffprobe. Devuelve (salida, errores, código); con `on_line`, la salida se entrega por líneas."""
    out = bytearray()
    code, err = _execute([tool("ffprobe"), "-hide_banner", "-v", "error", *_GUARD, *args, f"file:{path}"],
                         _by_lines(on_line) if on_line else out.extend, check)
    return out.decode("utf-8", "replace"), err, code
