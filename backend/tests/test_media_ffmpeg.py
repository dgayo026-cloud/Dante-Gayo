"""FFmpeg como proceso: avanza de verdad, se cancela de verdad y falla con un motivo que se puede leer."""

from __future__ import annotations

import subprocess
import time

import pytest
from media_ayudas import ffmpeg as make_video

from entrelineas.errors import Unavailable
from entrelineas.jobs.core import Canceled
from entrelineas.media import ffmpeg


def test_progreso_real_y_creciente(tmp_path):
    seen: list[float] = []
    ffmpeg.run(["-f", "lavfi", "-i", "testsrc2=size=960x540:rate=30:duration=20", "-c:v", "libx264", "-preset", "veryfast", str(tmp_path / "v.mp4")],
               total_s=20, on_progress=seen.append)
    assert seen == sorted(seen) and seen[-1] == pytest.approx(1.0, abs=0.01)
    assert any(0.05 < p < 0.95 for p in seen)


def test_cancelar_mata_el_proceso(tmp_path):
    started = time.monotonic()

    def check() -> None:
        if time.monotonic() - started > 0.5:
            raise Canceled()

    mark = f"color=black:size=64x64:rate=25:duration=100000:c=0x{tmp_path.stat().st_ino % 0xFFFFFF:06x}"  # para reconocer el proceso
    with pytest.raises(Canceled):
        ffmpeg.run(["-re", "-f", "lavfi", "-i", mark, "-f", "null", "-"], check=check)
    assert time.monotonic() - started < 5
    assert mark not in subprocess.run(["ps", "-eo", "args"], capture_output=True, text=True).stdout


def test_error_legible(tmp_path):
    with pytest.raises(ffmpeg.FfmpegError) as e:
        ffmpeg.run(["-i", str(tmp_path / "no-existe.mp4"), str(tmp_path / "x.mp4")])
    assert e.value.code == "ffmpeg" and "No such file" in e.value.detail and "FFmpeg" in e.value.message


def test_ffmpeg_ausente(monkeypatch):
    ffmpeg.tool.cache_clear()
    monkeypatch.setattr(ffmpeg.shutil, "which", lambda _: None)
    with pytest.raises(Unavailable) as e:
        ffmpeg.tool("ffmpeg")
    assert "Instala FFmpeg" in e.value.message
    monkeypatch.undo()
    ffmpeg.tool.cache_clear()


def test_un_mp4_no_puede_abrir_otros_archivos(tmp_path):
    """Un guion de concatenación disfrazado de .mp4 haría leer otro archivo del disco."""
    make_video("-f", "lavfi", "-i", "testsrc=size=64x64:rate=5:duration=1", tmp_path / "secreto.mp4")
    trap = tmp_path / "trampa.mp4"
    trap.write_text(f"ffconcat version 1.0\nfile '{tmp_path / 'secreto.mp4'}'\n")
    with pytest.raises(ffmpeg.FfmpegError):
        ffmpeg.run([*ffmpeg.source(trap), "-f", "null", "-"])
    ffmpeg.run([*ffmpeg.source(tmp_path / "secreto.mp4"), "-f", "null", "-"])
