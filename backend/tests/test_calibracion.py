"""Calibración del campo contra la cámara verdadera de la simulación."""

from __future__ import annotations

import sys
from types import SimpleNamespace

import numpy as np
import pytest
from verdad import make_view, seed_players, seed_run

from entrelineas import db, geometry, journal
from entrelineas.errors import AppError
from entrelineas.jobs import core
from entrelineas.vision import calibration, motion, paths

F11 = geometry.FORMATS["F11"]
REFS = calibration.references(F11, 105.0, 68.0)
ASPECT = 1280 / 720
GRID = np.stack(np.meshgrid(np.linspace(8, 97, 7), np.linspace(3, 65, 6)), -1).reshape(-1, 2)


@pytest.fixture(scope="module")
def view():
    return make_view(20)


@pytest.fixture(scope="module")
def panning():
    return make_view(20, pan="ball", hfov_deg=60, zoom_swing=.12)


def _create(conn, settings, m, points, t_ref=5.0, t_start=0.0, t_end=20.0, **kw):
    return calibration.create(conn, settings, m.asset["id"], {"t_ref": t_ref, "t_start": t_start, "t_end": t_end, "points": points, "compensate_motion": False, **kw})


def _true_motion(view, monkeypatch, *, drift_px_s: float = 0.0, lost_after: float = 1e9):
    """Sustituye el flujo óptico por el movimiento verdadero de la cámara, con deriva añadida si se pide."""
    def estimate(asset, t_from, t_to, t_ref, *, hz=10.0, **_):
        t = np.arange(t_from, t_to, 1 / hz)
        H = []
        for x in t:
            h = view.h(t_ref) @ np.linalg.inv(view.h(x))
            shift = np.eye(3)
            shift[0, 2] = drift_px_s * (x - t_ref) / 1280
            h = shift @ h
            H.append(h / h[2, 2])
        return {"t": t, "H": np.array(H), "quality": np.where(t <= lost_after, .9, 0.0)}
    fake = SimpleNamespace(MIN_QUALITY=.35, estimate=estimate)
    monkeypatch.setitem(sys.modules, "entrelineas.vision.motion", fake)
    import entrelineas.vision as pkg
    monkeypatch.setattr(pkg, "motion", fake, raising=False)


def test_referencias_por_formato():
    by_name = {r["name"]: r["field"] for r in REFS}
    assert by_name["corner_near_right"] == [105, 68] and by_name["penalty_left"] == [11, 34] and by_name["area_right_far_front"] == [88.5, 13.84]
    assert by_name["arc_left_far"] == [16.5, pytest.approx(34 - 7.312, abs=.001)]  # √(9,15² − 5,5²) = 7,312
    assert len({r["label"] for r in REFS}) == len(REFS)
    # En sala el área es curva: no hay esquinas de área que marcar.
    assert not [r for r in calibration.references(geometry.FORMATS["sala"], 40, 20) if "area" in r["name"]]


def test_error_en_metros_por_zonas_con_ruido_de_clic(view):
    """Con 1 px de error al marcar, la mediana queda por debajo de 0,3 m y la banda lejana es la peor."""
    img = geometry.apply_h(view.h(5), GRID)
    seen = ((img > 0) & (img < 1)).all(1)
    for noise, median_max, p95_max in ((0.0, 1e-6, 1e-6), (1.0, .3, .8), (2.0, .6, 1.6)):
        errors = []
        for seed in range(12):
            sol = calibration.solve(view.points(5, REFS, noise_px=noise, checks=3, seed=seed), ASPECT)
            errors.append(np.linalg.norm(geometry.apply_h(sol.h, img[seen]) - GRID[seen], axis=1))
        errors = np.array(errors)
        assert np.median(errors) <= median_max and np.percentile(errors, 95) <= p95_max
    far, near = GRID[seen][:, 1] < 20, GRID[seen][:, 1] > 48
    assert errors[:, far].mean() > errors[:, near].mean()


def test_una_referencia_mal_puesta_no_arrastra_a_las_demas(view):
    points = view.points(5, REFS, noise_px=.5, checks=0)[:12]
    bad = next(p for p in points if p["name"] == "center")
    bad["img"][0] += .06  # 77 px
    sol = calibration.solve(points, ASPECT)
    others = np.array([e for p, e in zip(points, sol.errors, strict=True) if p is not bad])
    assert sol.errors[points.index(bad)] > 4 and np.median(others) < .8


def test_cuatro_puntos_exactos_no_demuestran_nada(conn, settings, make, view):
    m = make.match()
    four = view.points(5, REFS, ["corner_near_left", "corner_near_right", "corner_far_left", "corner_far_right"], checks=0)
    if len(four) < 4:
        four = view.points(5, REFS, ["area_left_near_front", "area_left_far_front", "area_right_near_front", "area_right_far_front"], checks=0)
    four[0]["img"][0] += .05  # un clic claramente malo: el ajuste sigue dando 0
    got = calibration.preview(conn, m.asset["id"], {"t_ref": 5.0, "points": four})
    assert got["fit_rms_m"] < 1e-3 and got["status"] == "low_quality" and got["check_rms_m"] is None and "quinta" in got["status_reason"]
    saved = _create(conn, settings, m, four)
    assert saved["status"] == "low_quality"
    assert calibration.field_at(conn, m.asset["id"], 5.0, [(.5, .5)]) == [None]
    # Con un punto de comprobación, el mismo error sale a la luz.
    five = four + view.points(5, REFS, ["center"], checks=1)
    assert calibration.solve(five, ASPECT).check_rms > 1.5


@pytest.mark.parametrize(("names", "code"), [
    (["halfway_far", "circle_far", "center", "circle_near", "halfway_near"], "referencias_alineadas"),
    (["halfway_far", "center", "halfway_near", "area_left_far_front"], "referencias_alineadas"),
    (["center", "circle_left"], "faltan_referencias"),
])
def test_referencias_que_no_fijan_el_campo(view, names, code):
    with pytest.raises(calibration.Degenerate) as exc:
        calibration.solve(view.points(5, REFS, names, checks=0), ASPECT)
    assert exc.value.code == code


def test_puntos_casi_iguales_repetidos_y_campo_volteado(view):
    points = view.points(5, REFS, checks=0)
    close = [dict(p) for p in points]
    close[1] = {**close[1], "img": [close[0]["img"][0] + .002, close[0]["img"][1]]}
    with pytest.raises(calibration.Degenerate) as exc:
        calibration.solve(close, ASPECT)
    assert exc.value.code == "referencias_juntas"
    with pytest.raises(calibration.Degenerate) as exc:  # reservar como comprobación un punto ya usado no comprueba nada
        calibration.solve([*points, {**points[0], "use": "check"}], ASPECT)
    assert exc.value.code == "referencias_repetidas"
    mirrored = [{**p, "field": [105 - p["field"][0], p["field"][1]]} for p in points]
    with pytest.raises(calibration.Degenerate) as exc:
        calibration.solve(mirrored, ASPECT)
    assert exc.value.code == "campo_en_espejo"
    turned = [{**p, "field": [105 - p["field"][0], 68 - p["field"][1]]} for p in points]
    with pytest.raises(calibration.Degenerate) as exc:
        calibration.solve(turned, ASPECT)
    assert exc.value.code == "campo_del_reves"


def test_vista_previa_explica_en_vez_de_fallar(conn, make, view):
    m = make.match()
    aid = m.asset["id"]
    two = calibration.preview(conn, aid, {"t_ref": 5.0, "points": view.points(5, REFS, ["center", "circle_left"], checks=0)})
    assert two["status"] == "draft" and "Llevas 2" in two["status_reason"] and two["h"] is None and two["overlay"] == []
    line = calibration.preview(conn, aid, {"t_ref": 5.0, "points": view.points(5, REFS, ["halfway_far", "circle_far", "circle_near", "halfway_near"], checks=0)})
    assert line["status"] == "invalid" and "línea" in line["status_reason"]
    good = calibration.preview(conn, aid, {"t_ref": 5.0, "points": view.points(5, REFS, noise_px=1, checks=3)})
    assert good["status"] == "valid" and good["n_check"] == 3 and all("error_m" in p for p in good["points"])
    # La línea de medio campo proyectada pasa por donde la ve la cámara.
    want = geometry.apply_h(view.h(5), np.array([[52.5, 34]]))[0]
    assert min(np.linalg.norm(np.array(q) - want) for line in good["overlay"] for q in line) < .02
    zones = {z["zone"]: z for z in good["zones"]}
    assert zones["far_middle"]["m_per_px"] > zones["near_middle"]["m_per_px"] > 0


def test_pies_de_jugadores_en_metros(conn, settings, make, view):
    """Un jugador proyectado desde el borde inferior de su caja cae a menos de 1 m de donde está, en todo el campo."""
    m = make.match()
    players = seed_players(conn, make, m)
    seeded = seed_run(conn, m, view, ball=False)
    for k, tracks in seeded.tracks.items():
        for tr in tracks:
            db.insert(conn, "identity_links", {"match_id": m.match["id"], "asset_id": m.asset["id"], "track_id": tr["id"], "player_id": players[k], "t_start": tr["t_start"], "t_end": tr["t_end"]})
    _create(conn, settings, m, view.points(5, REFS, noise_px=1, checks=3))
    got = paths.positions(conn, m.match["id"], m.asset["id"], 0, 20, hz=2)
    errors, third = [], []
    for p in got:
        true = view.world.at(p["t"])[0][players.index(p["player_id"])]
        errors.append(np.hypot(p["x"] - true[0], p["y"] - true[1]))
        third.append(int(true[1] // (68 / 3)))
    errors, third = np.array(errors), np.array(third)
    assert len(got) > 300 and np.percentile(errors, 95) < 1.0
    assert all((third == z).sum() > 20 and np.median(errors[third == z]) < .5 for z in range(3))
    assert got[0]["team_id"] in (m.home["id"], m.away["id"]) and all(b["t"] >= a["t"] for a, b in zip(got, got[1:], strict=False))
    me = paths.positions(conn, m.match["id"], m.asset["id"], 0, 20, player_id=players[5], hz=2)
    assert me and {p["player_id"] for p in me} == {players[5]}


def test_camara_en_movimiento_y_deriva_medida(conn, settings, make, panning, monkeypatch):
    m = make.match()
    aid = m.asset["id"]
    _true_motion(panning, monkeypatch, drift_px_s=0.0)
    got = _create(conn, settings, m, panning.points(5, REFS, noise_px=.5, checks=3), compensate_motion=True)
    assert got["status"] == "draft" and calibration.field_at(conn, aid, 5.0, [(.5, .6)]) == [None]
    jobs = db.rows(conn, "SELECT * FROM jobs WHERE kind='calibration_motion'")
    assert len(jobs) == 1 and jobs[0]["payload"] == {"calibration_id": got["id"]}
    done = calibration.run_motion(conn, settings, got["id"])
    assert done["status"] == "valid" and done["drift"]["max_m"] is None and done["drift"]["checked_at"] == []
    assert "sin medir" in calibration.list_views(conn, aid)[0]["status_reason"]
    # Punto fijo del campo visto en t = 14: el mismo píxel ya no es el mismo sitio, la calibración sí lo sabe.
    for t in (6.03, 9.0, 14.27):
        spot = np.array([[52.5, 40.0]])
        img = geometry.apply_h(panning.h(t), spot)[0]
        x, y = calibration.field_at(conn, aid, t, [tuple(img)])[0]
        assert np.hypot(x - 52.5, y - 40) < .6


def test_deshacer_la_calibracion_cancela_su_trabajo_en_cola(conn, settings, make, panning, monkeypatch):
    """Quien la deshace no tiene que encontrarse un fallo en Tareas: ya no hay nada que calcular."""
    m, points = make.match(), panning.points(5, REFS, noise_px=.5, checks=3)
    got = _create(conn, settings, m, points, compensate_motion=True)
    journal.undo(conn, m.match["id"])
    assert db.find(conn, "calibrations", got["id"]) is None
    job, = core.run_pending(conn, settings, "analysis")
    assert (job["kind"], job["status"], job["error"]) == ("calibration_motion", "canceled", None)

    # Lo mismo si se deshace mientras se sigue la cámara.
    again = _create(conn, settings, m, points, compensate_motion=True)
    monkeypatch.setattr(motion, "estimate", lambda *a, **k: calibration.delete(conn, again["id"]) or {"t": np.array([5.0]), "H": np.eye(3)[None], "quality": np.ones(1)})
    assert [j["status"] for j in core.run_pending(conn, settings, "analysis")] == ["canceled"]


def test_segundo_fotograma_mide_y_recorta_la_deriva(conn, settings, make, panning, monkeypatch):
    m = make.match()
    aid = m.asset["id"]
    _true_motion(panning, monkeypatch, drift_px_s=8.0)  # el seguimiento del fondo se va 8 px por segundo
    first = _create(conn, settings, m, panning.points(3, REFS, noise_px=.3, checks=3), t_ref=3.0, compensate_motion=True)
    calibration.run_motion(conn, settings, first["id"])
    spot = np.array([[52.5, 40.0]])

    def error(t):
        got = calibration.field_at(conn, aid, t, [tuple(geometry.apply_h(panning.h(t), spot)[0])])[0]
        return None if got is None else float(np.hypot(got[0] - 52.5, got[1] - 40))

    assert error(15.0) > 2.0  # sin segunda referencia el programa no puede saberlo, y así lo avisa
    second = _create(conn, settings, m, panning.points(15, REFS, noise_px=.3, checks=3), t_ref=15.0, compensate_motion=True)
    calibration.run_motion(conn, settings, second["id"])
    a, b = calibration.list_views(conn, aid)
    assert a["drift"]["checked_at"] == [15.0] and a["drift"]["max_m"] > 2.0 and 3.0 < a["drift"]["lost_from"] < 15.0
    assert b["drift"]["checked_at"] == [3.0] and b["drift"]["lost_before"] > 3.0
    assert error(15.0) < .3 and error(3.0) < .3
    assert all(e is None or e < 2.5 for e in map(error, np.arange(1, 19, .5)))
    # Quitar la segunda devuelve a la primera a "deriva sin medir", y deshacer recupera el recorte.
    calibration.delete(conn, second["id"])
    assert calibration.list_views(conn, aid)[0]["drift"]["max_m"] is None
    journal.undo(conn, m.match["id"])
    assert calibration.list_views(conn, aid)[0]["drift"]["checked_at"] == [15.0]


def test_dos_fotogramas_buenos_se_combinan(conn, settings, make, panning, monkeypatch):
    m = make.match()
    _true_motion(panning, monkeypatch, drift_px_s=1.5)
    for t in (4.0, 14.0):
        c = _create(conn, settings, m, panning.points(t, REFS, noise_px=.3, checks=3), t_ref=t, compensate_motion=True)
        calibration.run_motion(conn, settings, c["id"])
    field = calibration.FieldMap.load(conn, m.asset["id"])
    assert len(field.frames) == 2 and field.intervals()[0][1] > 19
    t = np.arange(4.0, 14.0, .1)
    spot = np.array([geometry.apply_h(panning.h(x), np.array([[52.5, 40.0]]))[0] for x in t])
    xy, key = field.project(t, spot)
    error = np.linalg.norm(xy - [52.5, 40.0], axis=1)
    assert error.max() < .9 and np.linalg.norm(np.diff(xy, axis=0), axis=1).max() < .15  # sin salto al cambiar de referencia
    alone, _ = calibration.FieldMap(field.frames[:1], 105, 68).project(t, spot)
    assert error.max() < np.linalg.norm(alone - [52.5, 40.0], axis=1).max()


def test_se_corta_donde_se_pierde_el_fondo(conn, settings, make, panning, monkeypatch):
    m = make.match()
    _true_motion(panning, monkeypatch, lost_after=11.0)
    c = _create(conn, settings, m, panning.points(5, REFS, checks=3), compensate_motion=True)
    done = calibration.run_motion(conn, settings, c["id"])
    assert done["drift"]["lost_from"] == pytest.approx(11.0, abs=.11)
    assert calibration.field_at(conn, m.asset["id"], 10.5, [(.5, .6)])[0] and calibration.field_at(conn, m.asset["id"], 12.0, [(.5, .6)]) == [None]


def test_camara_que_no_era_fija(conn, settings, make, panning):
    """Declarada fija, pero otro fotograma demuestra que se mueve: deja de dar posiciones."""
    m = make.match()
    _create(conn, settings, m, panning.points(3, REFS, checks=3), t_ref=3.0)
    t2 = max(np.arange(6, 19, .5), key=lambda t: np.abs(panning.h(t) / panning.h(t)[2, 2] - panning.h(3) / panning.h(3)[2, 2]).sum())
    _create(conn, settings, m, panning.points(t2, REFS, checks=3), t_ref=float(t2))
    got = calibration.list_views(conn, m.asset["id"])
    assert {c["status"] for c in got} == {"low_quality"} and "se mueve" in got[0]["status_reason"]


def test_cambiar_las_medidas_del_campo_invalida(conn, settings, make, view):
    m = make.match()
    _create(conn, settings, m, view.points(5, REFS, checks=3))
    assert calibration.homography_at(conn, m.asset["id"], 5.0) is not None
    db.update(conn, "matches", m.match["id"], {"field_length_m": 100.0})
    assert calibration.list_views(conn, m.asset["id"])[0]["status"] == "invalid"
    assert calibration.homography_at(conn, m.asset["id"], 5.0) is None


def test_recalibrar_el_mismo_fotograma_sustituye_y_se_deshace(conn, settings, make, view):
    m = make.match()
    a = _create(conn, settings, m, view.points(5, REFS, checks=3))
    b = _create(conn, settings, m, view.points(5, REFS, noise_px=1, checks=3))
    assert [c["id"] for c in calibration.list_views(conn, m.asset["id"])] == [b["id"]] and b["version"] == 2
    journal.undo(conn, m.match["id"])
    assert [c["id"] for c in calibration.list_views(conn, m.asset["id"])] == [a["id"]]


def _spans(conn, m):
    return [(c["t_start"], c["t_end"], c["version"]) for c in db.rows(conn, "SELECT * FROM calibrations WHERE asset_id=? ORDER BY t_start", (m.asset["id"],))]


def _table(conn, m):
    return db.rows(conn, "SELECT id, t_start, t_end, version, status, status_reason, drift, h FROM calibrations WHERE asset_id=? ORDER BY id", (m.asset["id"],))


def test_recalibrar_un_trozo_no_borra_la_calibracion_del_resto(conn, settings, make, view):
    m = make.match()
    old = _create(conn, settings, m, view.points(5, REFS, checks=3))
    before, center = _table(conn, m), calibration.field_at(conn, m.asset["id"], 15.0, [(.5, .5)])
    _create(conn, settings, m, view.points(5, REFS, noise_px=1, checks=3), t_start=3.0, t_end=8.0)
    assert _spans(conn, m) == [(0, 3, 1), (3, 8, 2), (8, 20, 1)]
    assert db.get(conn, "calibrations", old["id"])["t_end"] == 3 and {c["status"] for c in _table(conn, m)} == {"valid"}
    assert calibration.FieldMap.load(conn, m.asset["id"]).intervals() == [(0, 20)]
    assert calibration.field_at(conn, m.asset["id"], 15.0, [(.5, .5)]) == center, "fuera del tramo nuevo vale la de antes"
    assert calibration.field_at(conn, m.asset["id"], 5.0, [(.5, .5)]) != center, "dentro, la nueva"
    journal.undo(conn, m.match["id"])
    assert _table(conn, m) == before
    journal.redo(conn, m.match["id"])
    assert _spans(conn, m) == [(0, 3, 1), (3, 8, 2), (8, 20, 1)]
    # Otra vez el mismo fotograma, ahora hasta el final salvo un pico que es redondeo: no queda un trozo de centésimas.
    _create(conn, settings, m, view.points(5, REFS, checks=3), t_start=0.02, t_end=20.0)
    assert _spans(conn, m) == [(0.02, 20, 3)]


def test_recalibrar_un_trozo_con_la_camara_en_movimiento(conn, settings, make, panning, monkeypatch):
    m = make.match()
    aid = m.asset["id"]
    _true_motion(panning, monkeypatch)
    old = _create(conn, settings, m, panning.points(5, REFS, checks=3), compensate_motion=True)
    calibration.run_motion(conn, settings, old["id"])
    conn.execute("UPDATE jobs SET status='done'")
    img = [(.5, .6)]
    before, far = _table(conn, m), calibration.field_at(conn, aid, 15.0, img)
    assert far[0] == pytest.approx(tuple(geometry.apply_h(np.linalg.inv(panning.h(15)), img)[0]), abs=.3)
    new = _create(conn, settings, m, panning.points(5, REFS, checks=3), t_start=3.0, t_end=8.0, compensate_motion=True)
    # Cada trozo sigue a la cámara con su movimiento, sin esperar a ningún cálculo: solo la nueva lo tiene pendiente.
    assert _spans(conn, m) == [(0, 3, 1), (3, 8, 2), (8, 20, 1)]
    assert calibration.field_at(conn, aid, 15.0, img)[0] == pytest.approx(far[0], abs=1e-6)
    assert calibration.field_at(conn, aid, 1.0, img) != [None] and calibration.field_at(conn, aid, 5.0, img) == [None]
    assert [j["payload"]["calibration_id"] for j in db.rows(conn, "SELECT payload FROM jobs WHERE status='queued'")] == [new["id"]]
    calibration.run_motion(conn, settings, new["id"])
    assert calibration.FieldMap.load(conn, aid).intervals()[0][0] <= .1 and calibration.field_at(conn, aid, 5.0, img) != [None]
    journal.undo(conn, m.match["id"])
    assert _table(conn, m) == before and calibration.field_at(conn, aid, 15.0, img) == far
    # Al rehacer, el segundo trozo vuelve sin su movimiento: se calcula de nuevo desde su fotograma, que queda fuera de él.
    journal.redo(conn, m.match["id"])
    conn.execute("UPDATE jobs SET status='done'")
    calibration.list_views(conn, aid)
    last = db.one(conn, "SELECT id FROM calibrations WHERE t_start=8")
    assert last["id"] in [j["payload"]["calibration_id"] for j in db.rows(conn, "SELECT payload FROM jobs WHERE status='queued'")]
    calibration.run_motion(conn, settings, last["id"])
    assert calibration.field_at(conn, aid, 15.0, img)[0] == pytest.approx(far[0], abs=1e-6)


def test_lo_que_queda_de_una_calibracion_no_vale_mas_que_antes(conn, settings, make, panning):
    """Otro fotograma demostró que la cámara se movía. Lo que queda a los lados del tramo nuevo sigue sin valer, aunque dentro ya no haya con qué medirlo."""
    m = make.match()
    _create(conn, settings, m, panning.points(5, REFS, checks=3))
    _create(conn, settings, m, panning.points(9, REFS, checks=3), t_ref=9.0, t_start=8.5, t_end=9.5)
    status = lambda: {(c["t_start"], c["t_end"]): c["status"] for c in _table(conn, m)}  # noqa: E731
    assert status() == {(0, 20): "low_quality", (8.5, 9.5): "valid"}
    _create(conn, settings, m, panning.points(5, REFS, checks=3), t_start=4.5, t_end=5.5)     # solo donde aún no se había movido
    assert status() == {(0, 4.5): "low_quality", (4.5, 5.5): "valid", (5.5, 20): "low_quality", (8.5, 9.5): "valid"}
    assert calibration.field_at(conn, m.asset["id"], 15.0, [(.5, .6)]) == [None]


def test_deshacer_un_borrado_vuelve_a_calcular_el_movimiento(conn, settings, make, panning, monkeypatch):
    m = make.match()
    _true_motion(panning, monkeypatch)
    c = _create(conn, settings, m, panning.points(5, REFS, checks=3), compensate_motion=True)
    calibration.run_motion(conn, settings, c["id"])
    conn.execute("UPDATE jobs SET status='done'")
    calibration.delete(conn, c["id"])
    journal.undo(conn, m.match["id"])
    calibration.list_views(conn, m.asset["id"])
    assert [j["status"] for j in db.rows(conn, "SELECT status FROM jobs ORDER BY created_at")] == ["done", "queued"]


def test_sin_medidas_o_sin_encajar_se_rechaza_con_motivo(conn, settings, make, view):
    m = make.match(format="custom", field_length_m=None, field_width_m=None)
    assert calibration.match_references(conn, m.match["id"]) == []
    with pytest.raises(AppError) as exc:
        _create(conn, settings, m, view.points(5, REFS))
    assert exc.value.code == "campo_sin_medidas"
    m = make.match()
    swapped = view.points(5, REFS, checks=0)
    a, b = (next(p for p in swapped if p["name"] == n) for n in ("penalty_left", "penalty_right"))
    a["img"], b["img"] = b["img"], a["img"]
    got = calibration.solve(swapped, ASPECT)
    assert {swapped[i]["name"] for i in np.argsort(-got.errors)[:2]} == {"penalty_left", "penalty_right"}
    with pytest.raises(AppError) as exc:
        _create(conn, settings, m, swapped)
    assert exc.value.code == "calibracion_no_valida"
    assert not db.rows(conn, "SELECT id FROM calibrations")
