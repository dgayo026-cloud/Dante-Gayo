"""Movimiento de cámara y lectura de fotogramas contra transformaciones conocidas."""

from __future__ import annotations

import subprocess

import cv2
import numpy as np
import pytest

from entrelineas import geometry
from entrelineas.errors import AppError
from entrelineas.synth import coded
from entrelineas.vision import motion
from entrelineas.vision.frames import FrameReader

W, HT = 640, 360
POINTS = np.array([[.1, .2], [.9, .2], [.5, .5], [.2, .9], [.8, .8]])


def texture(size: int = 1400) -> np.ndarray:
    """Césped con líneas y manchas: hay esquinas repartidas por toda la imagen."""
    rng = np.random.default_rng(5)
    img = np.zeros((size, size, 3), np.uint8)
    img[:] = (50, 120, 60)
    for _ in range(500):
        x, y = rng.integers(0, size, 2)
        cv2.rectangle(img, (int(x), int(y)), (int(x + rng.integers(6, 40)), int(y + rng.integers(6, 40))), tuple(int(v) for v in rng.integers(30, 220, 3)), -1)
    return cv2.GaussianBlur(img, (3, 3), 0)


WORLD = texture()


def view(x: float, y: float = 300.0, zoom: float = 1.0) -> np.ndarray:
    """Lo que ve una cámara con la esquina en (x, y) del mundo."""
    return cv2.warpPerspective(WORLD, np.array([[zoom, 0, -x * zoom], [0, zoom, -y * zoom], [0, 0, 1.0]]), (W, HT))


def error_px(h: np.ndarray, true: np.ndarray) -> float:
    return float(np.abs((geometry.apply_h(h, POINTS) - geometry.apply_h(true, POINTS)) * (W, HT)).max())


def shift(dx: float, dy: float = 0.0) -> np.ndarray:
    return np.array([[1, 0, dx / W], [0, 1, dy / HT], [0, 0, 1.0]])


def test_paso_entre_dos_fotogramas_con_desplazamiento_y_zoom():
    cam = motion.CameraMotion()
    assert cam.step(view(200)) is None                       # el primero no tiene con quién compararse
    pair = cam.step(view(212, 296))                          # la cámara va 12 px a la derecha y 4 hacia arriba
    assert pair.ok and error_px(pair.h, shift(-12, 4)) < .7
    pair = cam.step(view(212, 296, 1.05))
    assert pair.ok and error_px(pair.h, np.diag([1.05, 1.05, 1.0])) < 1.0


def test_camara_quieta_da_identidad_aunque_se_muevan_los_jugadores():
    a, b = view(200), view(200)
    for k in range(8):
        cv2.rectangle(a, (40 + 70 * k, 150), (56 + 70 * k, 200), (30, 30, 220), -1)
        cv2.rectangle(b, (48 + 70 * k, 152), (64 + 70 * k, 202), (30, 30, 220), -1)
    cam = motion.CameraMotion()
    cam.step(a)
    cam.mask(np.array([[(40 + 70 * k) / W, 150 / HT, 16 / W, 50 / HT] for k in range(8)]))
    pair = cam.step(b)
    assert pair.ok and (pair.h == np.eye(3)).all()


def test_otro_plano_o_una_imagen_lisa_no_son_fiables():
    cam = motion.CameraMotion()
    cam.step(view(0))
    assert not cam.step(view(740, 900)).ok
    cam.reset()
    flat = np.full((HT, W, 3), 128, np.uint8)
    cam.step(flat)
    pair = cam.step(flat)
    assert not pair.ok and pair.quality < motion.MIN_QUALITY


@pytest.fixture(scope="module")
def panning(tmp_path_factory):
    """3 s a 20 fps: la cámara va 3 px por fotograma a la derecha y en t=2 s salta a otro sitio."""
    path = tmp_path_factory.mktemp("cam") / "paneo.mp4"
    with coded.VideoWriter(path, W, HT, nominal_fps=20, audio=False) as out:
        for i in range(60):
            out.write(view(100 + 3 * i) if i < 40 else view(700, 900), i / 20)
    return {"original_path": str(path), "storage": "linked", "id": "x", "match_id": "m", "size_bytes": path.stat().st_size, "linked_mtime_ns": path.stat().st_mtime_ns, "sha256": None}


def test_acumulado_hacia_la_referencia_y_corte(panning, settings):
    est = motion.estimate(panning, 0.0, 3.0, 1.0, settings=settings, hz=10)
    t, h, q = est["t"], est["H"], est["quality"]
    assert t == pytest.approx(np.arange(30) / 10) and h.shape == (30, 3, 3)
    assert h[10] == pytest.approx(np.eye(3), abs=2e-3)
    for i in (0, 5, 15, 19):
        assert q[i] >= motion.MIN_QUALITY
        # El fotograma 2i está 3·(2i − 20) px a la derecha de la referencia: sus puntos caen ese tanto más allá.
        assert error_px(h[i], shift(3 * (2 * i - 20))) < 2.0
    # Tras el salto no se sabe dónde se está: ni homografía ni calidad.
    assert (q[20:] == 0).all() and np.isnan(h[20:]).all()


# ── Fotogramas ───────────────────────────────────────────────────────────────────────────────


def codes(frames):
    return [(round(f.t, 3), coded.read_stamp(f.img)) for f in frames]


def test_fotogramas_a_ritmo_fijo_con_su_instante_exacto(tmp_path):
    path = tmp_path / "v.mp4"
    coded.write_coded_video(path, coded.cfr(4.0, 25), start_offset=.5, audio=False)
    with FrameReader(path, hz=5) as r:
        whole = codes(r.read(0, 4.0))
        assert whole == [(k / 5, 5 * k) for k in range(20)]                    # 25 fps a 5 Hz: uno de cada cinco
        # Por trozos sale exactamente lo mismo que de una vez.
        assert codes(r.read(0, 1.3)) + codes(r.read(1.3, 4.0)) == whole
        assert codes([r.at(2.01)]) == [(2.0, 50)]                               # el que se está viendo en ese instante
        assert r.errors == 0


def test_fotogramas_girados_reducidos_y_cancelables(tmp_path):
    path = tmp_path / "v.mp4"
    coded.write_coded_video(path, coded.cfr(1.0, 25), (360, 640), rotation=90, audio=False)
    asset = {"rotation": 90}
    with FrameReader(path, asset, hz=5) as r:
        full = next(r.read(0, 1)).img
    with FrameReader(path, asset, hz=5, max_width=160) as r:
        img = next(r.read(0, 1)).img
    assert full.shape[0] > full.shape[1]                                        # vertical, como lo grabó el móvil
    assert img.shape[1] == 160 and img.shape[0] / img.shape[1] == pytest.approx(full.shape[0] / full.shape[1], rel=.02)

    calls = []

    def stop():
        calls.append(1)
        if len(calls) > 3:
            raise RuntimeError("cancelado")
    with FrameReader(path, asset, check=stop) as r, pytest.raises(RuntimeError):
        list(r.read(0, 1))
    assert len(calls) == 4


def test_formato_de_videocamara_y_archivo_dañado(tmp_path):
    path = tmp_path / "v.ts"
    coded.write_coded_video(tmp_path / "v.mp4", coded.cfr(4.0, 25), audio=False)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(tmp_path / "v.mp4"), "-c", "copy", str(path)], check=True)
    with FrameReader(path, hz=5) as r:                                          # en MPEG-TS buscar el principio cae más allá
        assert codes(r.read(0, 4)) == [(k / 5, 5 * k) for k in range(20)]
        assert codes(r.read(2.4, 2.9)) == [(2.4, 60), (2.6, 65), (2.8, 70)]
    data = bytearray(path.read_bytes())
    data[len(data) // 2:len(data) // 2 + 4000] = b"\xff" * 4000                 # un trozo dañado en medio
    path.write_bytes(data)
    with FrameReader(path, hz=25) as r:
        got = [f.t for f in r.read(0, 4)]
    assert len(got) > 60 and got == sorted(got) and got[-1] > 3.5
    (tmp_path / "no.mp4").write_bytes(b"esto no es un video")
    with pytest.raises(AppError):
        FrameReader(tmp_path / "no.mp4")
