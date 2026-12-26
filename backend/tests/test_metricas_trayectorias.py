"""Carga, espacio y estructura de equipo sobre trayectorias de forma conocida.

Las posiciones pasan por las pistas, la identidad y la calibración reales de la aplicación. Son sintéticas: prueban las
fórmulas y el recorrido de los datos, no la precisión que se consigue con un vídeo de grada.
"""

from __future__ import annotations

from math import pi

import numpy as np
import pytest
from metricas_ayudas import FULL, at, calibrate, circle, match_with_player, track
from scipy.signal import savgol_filter
from verdad import make_view, seed_run

from entrelineas import db, geometry
from entrelineas.clocks import Timeline
from entrelineas.metrics import catalog_tracks, criteria, engine, load
from entrelineas.vision import calibration, samples

C = {k: d.default for k, d in criteria.DEFAULTS.items()}
LAP = 2 * pi * 20          # vuelta a un círculo de 20 m de radio: 125,66 m


def _seconds(a: float, b: float, hz: float = 12.5) -> np.ndarray:
    return a + np.arange(round((b - a) * hz) + 1) / hz


def _runner(conn, make, **kw):
    m = match_with_player(conn, make, stints=FULL, **kw)
    calibrate(m)
    return m


# ── Distancia ────────────────────────────────────────────────────────────────────────────────


def test_distancia_en_circulo(conn, make):
    m = _runner(conn, make)
    t = _seconds(100, 100 + LAP / 4)                       # una vuelta a 4 m/s: 31,4 s
    track(m, t, *circle(t, 4.0))
    v = m.ask("distance", "average_speed", "peak_speed", "sprints", "calibrated_minutes")
    assert v["distance"]["value"] == pytest.approx(LAP, rel=.01)
    assert v["average_speed"]["value"] == pytest.approx(14.4, rel=.01) and v["peak_speed"]["value"] == pytest.approx(14.4, rel=.02)       # 4 m/s
    assert v["sprints"]["value"] == 0
    # Aunque todo encaje, sin contraste con una referencia real nunca pasa de parcial, y no se extrapola: la tasa es por minuto rastreado.
    assert v["distance"]["status"] == "partial" and "sin contrastar" in v["distance"]["reason"]
    assert v["distance"]["rate"]["per_min"] == 1 and v["distance"]["rate"]["value"] == pytest.approx(240, rel=.01) and v["average_speed"]["rate"] is None
    assert v["distance"]["coverage"]["observed_min"] == pytest.approx(LAP / 4 / 60, abs=.01) and v["distance"]["coverage"]["scope_min"] == 90


def test_un_hueco_no_se_une(conn, make):
    m = _runner(conn, make)
    t = _seconds(100, 100 + LAP / 4)
    x, y = circle(t, 4.0)
    seen = (t < 110) | (t > 120)                           # 10 s sin verlo: 40 m que no se suman ni se atajan
    track(m, t[seen], x[seen], y[seen])
    v = m.ask("distance")
    assert v["value"] == pytest.approx(LAP - 40, rel=.02)
    assert {r["key"]: r["value"] for r in v["breakdown"]}["stretches"] == 2


def test_ruido_y_salto_imposible(conn, make):
    m = _runner(conn, make)
    t = _seconds(100, 160)
    x, y = circle(t, 4.0)
    rng = np.random.default_rng(1)
    x, y = x + rng.normal(0, .2, len(t)), y + rng.normal(0, .2, len(t))
    x[300] += 30                                           # una detección equivocada a 30 m: no son 60 m de carrera
    track(m, t, x, y)
    v = m.ask("distance", "sprints", "peak_speed")
    assert v["distance"]["value"] == pytest.approx(240, rel=.03)           # 4 m/s × 60 s con 20 cm de ruido por muestra
    assert v["sprints"]["value"] == 0 and v["peak_speed"]["value"] < 5.5 * 3.6
    raw = float(np.hypot(np.diff(x), np.diff(y)).sum())
    assert raw > 1.3 * 240                                                 # sumar muestra a muestra habría inventado más de un 30 %


def test_cortes_y_cambios_de_parte_no_cuentan(conn, make):
    m = _runner(conn, make)
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.asset, "kind": "replay", "t_start": 110.0, "t_end": 120.0})
    t = _seconds(100, 130)
    track(m, t, *circle(t, 4.0))
    late = _seconds(2750, 2770)                                            # 10 s de juego y 10 s de descanso
    track(m, late, *circle(late, 4.0))
    assert m.ask("distance")["value"] == pytest.approx(4 * (20 + 10), rel=.03)


def test_dos_camaras_no_suman_dos_veces(conn, make):
    m = _runner(conn, make)
    cam = make.asset(m.id, duration=6000.0, sync_ref_asset_id=m.asset, sync_offset_s=50.0, ord=1)["id"]
    calibrate(m, cam)
    t = _seconds(100, 130)
    x, y = circle(t, 4.0)
    track(m, t, x, y)
    late = _seconds(120, 140)                                              # la segunda repite 120–130 y añade 130–140
    x2, y2 = circle(np.r_[100.0, late], 4.0)
    track(m, late - 50.0, x2[1:], y2[1:], asset=cam)
    v = m.ask("distance", "occupancy_thirds")
    assert v["distance"]["value"] == pytest.approx(4 * 40, rel=.02)
    assert v["occupancy_thirds"]["denominator"] * 60 == pytest.approx(40, abs=.5)


def test_sin_medidas_sin_calibracion_o_sin_identidad_no_hay_metros(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    assert "identificado" in m.ask("distance")["reason"]
    t = _seconds(100, 130)
    track(m, t, *circle(t, 4.0))
    v = m.ask("distance", "visible_minutes")
    assert v["distance"]["status"] == "unavailable" and v["distance"]["value"] is None and "calibración" in v["distance"]["reason"]
    assert v["visible_minutes"]["value"] == .5
    calibrate(m)
    db.update(conn, "matches", m.id, {"field_source": "default"})
    v = m.ask("distance", "occupancy_thirds")
    assert v["distance"]["value"] is None and "largo y el ancho reales" in v["distance"]["reason"]
    assert v["occupancy_thirds"]["value"] is not None                       # las zonas son proporciones: valen con el campo por defecto


# ── Velocidad ────────────────────────────────────────────────────────────────────────────────


def _profile(*steps: tuple[float, float]) -> tuple[np.ndarray, np.ndarray]:
    """Carrera en línea recta con velocidades constantes: (segundos, m/s)…"""
    speed = np.concatenate([np.full(round(s * 50), v) for s, v in steps])
    t = np.arange(len(speed) + 1) / 50
    return t, np.r_[0, np.cumsum(speed) / 50]


@pytest.mark.parametrize(("seconds", "sprints"), [(3.0, 1), (0.5, 0)])
def test_sprint_exige_duracion_minima(seconds, sprints):
    """8 m/s durante 3 s es un sprint; durante 0,5 s, un tirón que no llega al segundo mínimo."""
    t, x = _profile((4, 3.0), (seconds, 8.0), (4, 3.0))
    s, = load.stretches("p", t, x, np.zeros_like(x), C)
    assert load.runs_above(s.speed, C["band_sprint_ms"], C["run_min_duration_s"]) == sprints
    assert load.distance(s, C) == pytest.approx(3 * 8 + 8 * seconds, rel=.02)


def test_bandas_suman_la_distancia_y_el_pico_es_sostenido():
    t, x = _profile((10, 1.0), (10, 3.0), (10, 5.0), (10, 6.0), (10, 8.0))
    s, = load.stretches("p", t, x, np.zeros_like(x), C)
    metres = {key: m for key, _, m, _ in load.by_band([s], C)}
    assert metres == pytest.approx({"walk": 10, "jog": 30, "run": 50, "fast": 60, "sprint": 80}, abs=4)       # los cambios de ritmo reparten unos metros
    assert sum(metres.values()) == pytest.approx(load.distance(s, C)) and load.distance(s, C) == pytest.approx(230, rel=.01)
    assert load.peak(s, C) == pytest.approx(8.0, abs=.05)


def test_quieto_con_ruido_apenas_suma():
    rng = np.random.default_rng(2)
    t = np.arange(0, 60, .08)
    items = load.stretches("p", t, rng.normal(0, .1, len(t)), rng.normal(0, .1, len(t)), C)
    raw = np.hypot(np.diff(rng.normal(0, .1, len(t))), np.diff(rng.normal(0, .1, len(t)))).sum()
    assert sum(load.distance(s, C) for s in items) < 3 < 100 < raw


# ── Espacio ──────────────────────────────────────────────────────────────────────────────────


def test_ocupacion_y_mapa_ponderan_por_tiempo_y_por_sentido(conn, make):
    m = _runner(conn, make)
    for t0, seconds, x, y in ((at(1, 1), 60, 20, 5), (at(1, 5), 30, 90, 34), (at(2, 1), 90, 15, 34)):
        t = _seconds(t0, t0 + seconds, hz=5)
        track(m, t, np.full(len(t), float(x)), np.full(len(t), float(y)))
    v = m.ask("occupancy_thirds", "occupancy_lanes", "typical_position")
    # 60 s en su campo; 30 s en x = 90 y, en la 2ª, 90 s en x = 15 atacando a la izquierda, que es x = 90: 120 de 180 s en el último tercio.
    assert v["occupancy_thirds"]["value"] == pytest.approx(100 * 120 / 180, abs=.5) and v["occupancy_thirds"]["denominator"] == pytest.approx(3.0, abs=.02)
    assert v["occupancy_lanes"]["value"] == pytest.approx(100 * 120 / 180, abs=.5)       # y = 34 es el carril central; y = 5, la banda izquierda
    assert v["typical_position"]["value"] == pytest.approx(100 * 90 / 105, abs=.1)
    grid = engine.heatmap(conn, {"match_ids": [m.id], "player_id": m.player["id"]})
    assert (grid["unit"], grid["status"], grid["minutes"]) == ("min", "partial", pytest.approx(3.0, abs=.02))
    # Celdas de 5 × 4,86 m: (20, 5) → fila 1, columna 4; (90, 34) → fila 7, columna 18.
    assert grid["values"][1][4] == pytest.approx(1.0, abs=.01) and grid["values"][7][18] == pytest.approx(2.0, abs=.02)
    assert sum(map(sum, grid["values"])) == pytest.approx(grid["minutes"], abs=.001)


def test_el_mapa_no_suma_mas_minutos_que_la_exposicion(conn, make):
    m = _runner(conn, make)
    for a in range(100, 160, 2):                                  # se le pierde medio segundo cada dos: tan corto que la trayectoria sigue, pero no se le ve
        t = _seconds(a, a + 1.5)
        track(m, t, np.full(len(t), 50.0), np.full(len(t), 34.0))
    q = {"match_ids": [m.id], "player_id": m.player["id"]}
    heat, seen = engine.heatmap(m.conn, {**q, "basis": "positions"}), engine.compute(m.conn, q)["exposure"]
    assert 0 < heat["minutes"] <= seen["calibrated_min"] + 1e-3 and heat["minutes"] == pytest.approx(seen["calibrated_min"], rel=.05)


def test_altura_con_y_sin_balon(conn, make):
    m = _runner(conn, make)
    for t0, x, team in ((at(1, 1), 63.0, m.home), (at(1, 3), 42.0, m.away)):
        t = _seconds(t0, t0 + 60, hz=5)
        track(m, t, np.full(len(t), x), np.full(len(t), 34.0))
        db.insert(conn, "control_intervals", {"match_id": m.id, "asset_id": m.asset, "t_start": t0, "t_end": t0 + 60, "state": "team", "team_id": team})
    assert m.ask("position_by_possession")["value"] == pytest.approx(20.0, abs=.01)      # 60 % del campo con balón, 40 % sin él


# ── Equipo ───────────────────────────────────────────────────────────────────────────────────

BLOCK = [(5, 34), (25, 10), (25, 26), (25, 42), (25, 58), (45, 14), (45, 34), (45, 54), (65, 14), (65, 34), (65, 54)]     # portero, 4-3-3


def _team(m, players, seconds):
    t = _seconds(at(1, 1), at(1, 1) + seconds - .5, hz=2)
    for x, y in players:
        track(m, t, np.full(len(t), float(x)), np.full(len(t), float(y)), player=None, team=m.home)


def test_estructura_con_el_bloque_a_la_vista(conn, make):
    m = _runner(conn, make)
    _team(m, BLOCK, 90)
    v = m.ask("team_width", "team_depth", "team_compactness", "line_height", "line_distance", "team_centroid", team_id=m.home)
    assert v["team_width"]["value"] == pytest.approx(48, abs=.05)               # de y = 10 a y = 58
    assert v["team_depth"]["value"] == pytest.approx(40, abs=.05)               # de x = 25 a x = 65, sin el portero
    # Trapecio entre x = 25 (48 m) y x = 65 (40 m): (48 + 40) ÷ 2 × 40.
    assert v["team_compactness"]["value"] == pytest.approx(1760, rel=.01)
    assert v["line_height"]["value"] == pytest.approx(25, abs=.05)              # media de los 4 más retrasados
    assert v["line_distance"]["value"] == pytest.approx(65 - 25, abs=.05)       # menos la de los 2 más adelantados
    assert v["team_centroid"]["value"] == pytest.approx((4 * 25 + 3 * 45 + 3 * 65) / 10, abs=.05)
    assert v["team_width"]["n"] == 90 and v["team_width"]["coverage"]["observed_min"] == pytest.approx(1.5, abs=.02)


def test_estructura_sin_bastantes_jugadores_o_tiempo_no_se_da(conn, make):
    m = _runner(conn, make)
    _team(m, BLOCK[:7], 90)                                                     # 7 de 11: hacen falta 8 (70 %)
    v = m.ask("team_width", team_id=m.home)
    assert v["value"] is None and v["status"] == "unavailable" and "8 jugadores" in v["reason"] and "Lo habitual son 7" in v["reason"]
    other = _runner(conn, make)
    _team(other, BLOCK, 40)
    assert "solo hay 40 s" in other.ask("line_height", team_id=other.home)["reason"]


def test_rival_mas_cercano_al_recibir(conn, make):
    m = _runner(conn, make)
    t = _seconds(at(1, 1), at(1, 1) + 10, hz=10)
    track(m, t, np.full(len(t), 50.0), np.full(len(t), 30.0))
    track(m, t, np.full(len(t), 53.0), np.full(len(t), 34.0), player=None, team=m.away)
    track(m, t, np.full(len(t), 51.0), np.full(len(t), 30.0), player=None, team=m.home)        # un compañero a 1 m no cuenta
    m.tag("reception", at(1, 1) + 5, "success")
    m.tag("reception", at(1, 30), "success")
    v = m.ask("nearest_opponent")
    assert v["value"] == pytest.approx(5.0, abs=.05) and (v["n"], v["unknown"], v["status"]) == (1, 1, "partial")       # 3-4-5


def test_la_carga_sigue_marcada_como_no_validada():
    """Si alguien activa la validación, que sea con su contraste documentado."""
    assert catalog_tracks.LOAD_IS_VALIDATED is False


def test_distancia_a_traves_de_la_camara_frente_a_la_simulacion(conn, settings, make):
    """Cámara en perspectiva desde la grada, calibración con puntos marcados con 1 px de error y cajas que tiemblan.

    La verdad es la distancia de la simulación mientras el jugador está a la vista. No sustituye a un recorrido real medido.
    El suavizado se come los vaivenes de menos de 1 s: aquí mide un 5 % menos. La cámara y la calibración añaden menos del 1 %.
    """
    view = make_view(30)
    s = make.match(periods=False)
    h1 = db.insert(conn, "periods", {"match_id": s.match["id"], "kind": "H1", "name": "1ª parte", "ord": 1, "nominal_s": 30, "home_attacks": "right"})
    db.insert(conn, "segments", {"match_id": s.match["id"], "asset_id": s.asset["id"], "period_id": h1["id"], "kind": "play", "t_start": 0.0, "t_end": 30.0, "period_start_s": 0.0})
    points = view.points(5.0, calibration.references(geometry.FORMATS["F11"], 105, 68), noise_px=1.0)
    calibration.create(conn, settings, s.asset["id"], {"t_ref": 5.0, "t_start": 0.0, "t_end": 30.0, "compensate_motion": False, "points": points})
    seeded = seed_run(conn, s, view, only=[3, 5, 6, 8], ball=False)
    rng = np.random.default_rng(4)
    measured, true, ideal = [], [], []
    for k, tracks in seeded.tracks.items():
        p = make.player(s.project_id, f"Jugador {k}", team_id=s.home["id"])
        expected = smooth = 0.0
        for tr in tracks:
            shaky = samples.read_track(conn, tr["id"])
            shaky["x"] += rng.normal(0, .5 / 1280, len(shaky))
            shaky["y"] += rng.normal(0, .5 / 720, len(shaky))
            samples.write_track(conn, tr["id"], shaky)
            db.insert(conn, "identity_links", {"match_id": s.match["id"], "asset_id": s.asset["id"], "track_id": tr["id"], "player_id": p["id"], "t_start": tr["t_start"], "t_end": tr["t_end"]})
            path = np.array([view.world.at(t)[0][k] for t in shaky["t"]])
            expected += float(np.hypot(*np.diff(path, axis=0).T).sum())
            smooth += sum(load.distance(x, C) for x in load.stretches("p", shaky["t"], path[:, 0], path[:, 1], C))
        v = engine.compute(conn, {"match_ids": [s.match["id"]], "player_id": p["id"], "metric_ids": ["distance"]})["metrics"][0]
        measured.append(v["value"])
        true.append(expected)
        ideal.append(smooth)
    assert min(true) > 70 and np.array(measured) == pytest.approx(np.array(true), rel=.07)
    assert np.array(measured) == pytest.approx(np.array(ideal), rel=.01)


# ── Tiempo de respuesta ──────────────────────────────────────────────────────────────────────


def test_la_calibracion_de_un_video_se_lee_una_vez_por_consulta(conn, make, monkeypatch):
    """Trae el movimiento de la cámara de una parte entera: leerlo en cada recepción y en cada minuto hacía esperar 25 s por filtro."""
    m = _runner(conn, make)
    t = _seconds(100, 340)
    track(m, t, np.full(len(t), 50.0), np.full(len(t), 34.0))
    track(m, t, np.full(len(t), 54.0), np.full(len(t), 34.0), player=None, team=m.away)
    for second in (110, 150, 210, 300):
        m.tag("reception", second, "success")
    m.review_all()
    seen, original = [], calibration.FieldMap.load.__func__
    monkeypatch.setattr(calibration.FieldMap, "load", classmethod(lambda cls, conn, asset, *a, **k: seen.append(asset) or original(cls, conn, asset, *a, **k)))
    for who in ({"player_id": m.player["id"]}, {"team_id": m.home}, {}):
        seen.clear()
        result = engine.compute(conn, {"match_ids": [m.id], **who})
        assert seen == [m.asset]
        near = next(v for v in result["metrics"] if v["id"] == "nearest_opponent")
        assert near["n"] == 4 and near["value"] == pytest.approx(4, abs=.1)
    seen.clear()
    engine.profile(conn, m.player["id"])        # la ficha pide cada partido y además el total
    assert seen == [m.asset]


@pytest.mark.parametrize("window", [5, 7, 11])
def test_el_suavizado_es_el_de_scipy(window):
    y = np.cumsum(np.random.default_rng(1).normal(size=60))
    for n in (window, window + 1, 60):
        for deriv in (0, 1):
            assert load._savgol(y[:n], window, deriv) == pytest.approx(savgol_filter(y[:n], window, 2, deriv=deriv, delta=1 / load.HZ), abs=1e-9)


def test_varios_instantes_a_la_vez_dan_el_mismo_reloj_que_uno_a_uno(conn, make):
    m = match_with_player(conn, make)
    for kind, a, b in (("replay", 200, 210), ("closeup", 2690, 2720)):
        db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.asset, "kind": kind, "t_start": a, "t_end": b, "review_status": "confirmed"})
    tl = Timeline.load(conn, m.id)
    t = np.r_[np.arange(0, 6600, 7.3), [s[k] for s in tl.play for k in ("t_start", "t_end")], 200, 210]
    period, clock = tl.period_clock(m.asset, t)
    for x, p, c in zip(t, period, clock, strict=True):
        loc = tl.locate(m.asset, float(x))
        here = loc.period_id if loc.observed else None
        assert (p or None) == here and (np.isnan(c) if here is None else c == pytest.approx(loc.period_s))
