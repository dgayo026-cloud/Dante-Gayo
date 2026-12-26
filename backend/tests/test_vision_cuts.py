"""Cortes de plano, tramos sin campo, primeros planos y posibles repeticiones."""

from __future__ import annotations

import cv2
import numpy as np
import pytest

from entrelineas import db
from entrelineas.synth.coded import VideoWriter
from entrelineas.synth.scenarios import Insert, Scenario, build
from entrelineas.vision import cuts

FPS = 20


def scene(x: float, players: np.ndarray, stand: bool = True) -> np.ndarray:
    """Campo visto desde `x`, con rayas de césped, dos líneas y jugadores en coordenadas del mundo."""
    img = np.zeros((360, 640, 3), np.uint8)
    img[:] = (60, 130, 70)
    for k in range(-1, 12):
        cv2.rectangle(img, (int(k * 160 - x % 160), 0), (int(k * 160 + 80 - x % 160), 360), (54, 118, 62), -1)
    if stand:
        img[:60] = (100, 95, 92)
        for k in range(0, 2600, 37):
            cv2.circle(img, (int(k - x), 20 + k * 7 % 30), 5, (int(k * 13 % 255), int(k * 29 % 255), int(k * 53 % 255)), -1)
    cv2.line(img, (int(700 - x), 60), (int(640 - x), 360), (235, 235, 235), 3)
    for k in range(-3, 24):
        cv2.line(img, (int(k * 120 - x), 200), (int(k * 120 + 60 - x), 204), (235, 235, 235), 2)
    for px, py in players:
        cv2.rectangle(img, (int(px - x), int(py)), (int(px - x) + 9, int(py) + 26), (40, 60, 205), -1)
    return img


CROWD, EARLIER = np.random.default_rng(2).uniform((0, 70), (1400, 320), (2, 40, 2))


@pytest.fixture(scope="module")
def video(tmp_path_factory):
    """14 s: juego · 4,00 primer plano · 6,00 juego · 8,00 repetición con la misma cámara · 10,50 juego · barrido rápido en 12 s."""
    path = tmp_path_factory.mktemp("planos") / "v.mp4"
    face = np.full((360, 640, 3), (70, 62, 58), np.uint8)
    cv2.circle(face, (320, 180), 110, (120, 160, 205), -1)
    with VideoWriter(path, 640, 360, nominal_fps=FPS, audio=False) as out:
        for i in range(14 * FPS):
            t = i / FPS
            drift = np.array([14 * t, 0])
            if 4 <= t < 6:
                img = np.roll(face, int(12 * np.sin(t * 3)), 1)
            elif 8 <= t < 10.5:
                img = scene(100, EARLIER + (7 * (t - 8), 0))
            else:
                pan = 300 * np.clip((t - 12) / .8, 0, 1)
                img = scene(100 + pan, CROWD + drift)
            out.write(img, t)
    return path


def test_encuentra_cada_corte_en_su_fotograma(video):
    shots = cuts.analyze(video, {}, 0.0, 14.0)
    assert shots.cuts == pytest.approx([4.0, 6.0, 8.0, 10.5])            # y el barrido de 12 s no es un corte
    kinds = [(s["kind"], s["t_start"], s["t_end"]) for s in shots.segments]
    assert kinds == [("closeup", pytest.approx(4.0), pytest.approx(6.0)), ("replay", pytest.approx(8.0), pytest.approx(10.5))]
    assert shots.field_share == pytest.approx(12 / 14, abs=.02)
    closeup, replay = shots.segments
    assert replay["confidence"] < closeup["confidence"]                 # una repetición no se distingue de otra cámara


def test_sin_campo_sin_corte(tmp_path):
    """La cámara baja al suelo de la grada poco a poco: no hay corte, pero sí un rato sin campo."""
    path = tmp_path / "v.mp4"
    floor = cv2.resize(np.random.default_rng(1).integers(60, 150, (18, 32, 3), np.uint8), (640, 360), interpolation=cv2.INTER_CUBIC)
    with VideoWriter(path, 640, 360, nominal_fps=FPS, audio=False) as out:
        for i in range(8 * FPS):
            t = i / FPS
            down = float(np.clip(min(t - 3, 6.5 - t), 0, 1))           # 3 s: empieza a bajar; 4: solo suelo; 5,5: vuelve
            k = round(360 * down)
            out.write(np.vstack([scene(100, CROWD), floor])[k:k + 360], t)
    shots = cuts.analyze(path, {}, 0.0, 8.0)
    assert shots.cuts == []
    (s,) = shots.segments
    assert s["kind"] == "no_field" and 3.3 < s["t_start"] < 4.1 and 5.4 < s["t_end"] < 6.2


def _segments(conn, asset):
    return db.rows(conn, "SELECT kind, t_start, t_end, source, review_status FROM segments WHERE asset_id=? AND source='auto' ORDER BY t_start", (asset["id"],))


def test_las_propuestas_no_pisan_lo_revisado(conn, make):
    m = make.match()
    found = [{"kind": "closeup", "t_start": 10.0, "t_end": 14.0, "confidence": .8, "label": "x"}, {"kind": "replay", "t_start": 30.0, "t_end": 36.0, "confidence": .4, "label": "x"}]
    assert cuts.store_segments(conn, m.asset, found, 0, 100) == 2
    assert all(s["review_status"] == "proposed" for s in _segments(conn, m.asset))
    # La persona rechaza la primera y acepta la segunda con otros bordes. Repetir el análisis no las trae de vuelta.
    conn.execute("UPDATE segments SET review_status='rejected' WHERE kind='closeup'")
    conn.execute("UPDATE segments SET review_status='corrected', t_start=31, t_end=36.5 WHERE kind='replay'")
    assert cuts.store_segments(conn, m.asset, found, 0, 100) == 0
    assert [(s["kind"], s["t_start"], s["review_status"]) for s in _segments(conn, m.asset)] == [("closeup", 10.0, "rejected"), ("replay", 31.0, "corrected")]
    # Las que nadie ha mirado sí se sustituyen por las nuevas.
    late = [{"kind": "no_field", "t_start": 60.0, "t_end": 70.0, "confidence": .7, "label": "x"}]
    assert cuts.store_segments(conn, m.asset, late, 0, 100) == 1
    assert cuts.store_segments(conn, m.asset, [{**late[0], "t_start": 61.0}], 0, 100) == 1
    assert [s["t_start"] for s in _segments(conn, m.asset)] == [10.0, 31.0, 61.0]


@pytest.mark.lento
def test_sobre_video_sintetico_con_insertos(synth_dir):
    sc = Scenario("cortes_corto", "Primer plano y repetición", duration=14, seed=17, inserts=(Insert(4, 2.4, "closeup"), Insert(9, 3, "replay")))
    clip = build(sc, synth_dir)
    shots = cuts.analyze(clip.path, {}, 0.0, 14.0)
    assert shots.cuts == pytest.approx(clip.cuts)
    assert [(s["kind"], round(s["t_start"], 3), round(s["t_end"], 3)) for s in shots.segments] == [("closeup", 4.0, 6.4), ("replay", 9.0, 12.0)]


@pytest.mark.parametrize(("change", "direct", "at"), [
    # Medidos en dos partidos reales grabados desde la grada (docs/MODELOS.md): (‰ de imagen que cambia, diferencia directa).
    ([1, 1.5, 7.5, 6.7, 1.5, 1], [4.8, 5, 7.7, 8.9, 5, 4.8], None),                       # tirón del estabilizador
    ([2.2, 2, 16, 10.8, 2.2, 2], [6.1, 6, 6.2, 8.2, 6, 6.1], None),                       # el tirón más fuerte
    ([.1, .1, 7.2, 1, .1, .1], [2, 2, 5, 4.4, 2, 2], None),                               # aislado, pero la imagen es casi la misma
    ([13, 13.5, 51.9, 14.9, 13, 14], [14, 14.3, 22.8, 17.7, 14, 14], 2),                  # corte en plena panorámica
    ([.7, .8, 8.8, 1.2, .7, .8], [9.4, 9.4, 17, 9.8, 9.4, 9], 2),                         # corte que deja el mismo encuadre
    ([7.5, 7.9, np.inf, 10.2, 7, 8], [12, 13, 45.8, 13.6, 12, 12], 2),                    # otro sitio del campo
], ids=["tiron", "tiron_fuerte", "tiron_aislado", "en_panoramica", "mismo_encuadre", "otro_sitio"])
def test_un_tiron_de_camara_no_es_un_corte(change, direct, at):
    assert cuts._jump(np.array(change, float), np.array(direct, float), cuts.CutConfig()) == at
