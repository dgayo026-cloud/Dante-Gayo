"""Seguimiento y equipos con detecciones escritas a mano: aquí se sabe exactamente quién es quién y dónde está."""

from __future__ import annotations

from dataclasses import replace

import cv2
import numpy as np
import pytest

from entrelineas.vision import teams
from entrelineas.vision.motion import Pair
from entrelineas.vision.samples import BALL, DETECTION, INTERPOLATED, LOW_QUALITY, empty, make_samples
from entrelineas.vision.track import CONFIGS, Tracker, fill_gaps, track_ball

ASPECT = 16 / 9
W, H = .02, .10                       # una persona: 2 % de ancho y 10 % de alto de la imagen
RED, WHITE = (120.0, 190.0, 170.0), (220.0, 128.0, 128.0)
NOTHING = np.zeros((0, 4))


def dets(boxes, conf=.9, cls=0) -> np.ndarray:
    b = np.asarray(boxes, float).reshape(-1, 4)
    out = np.zeros(len(b), DETECTION)
    out["cls"], out["conf"] = cls, conf
    for i, k in enumerate("xywh"):
        out[k] = b[:, i]
    return out


def follow(frames, config="dos_etapas", motions=None, cuts=()):
    """frames: [(t, cajas, confianzas, colores|None)]."""
    tr = Tracker(CONFIGS[config], ASPECT)
    for i, (t, boxes, conf, colors) in enumerate(frames):
        if i in cuts:
            tr.cut()
        tr.step(t, dets(boxes, conf), motions[i] if motions else None, None if colors is None else np.array(colors, float))
    return tr.finish()


def at(x: float, y: float = .5) -> list[float]:
    return [x, y, W, H]


def test_una_persona_es_una_pista_con_sus_muestras_tal_cual():
    t = np.arange(30) / 10
    out = follow([(x, [at(.2 + .01 * x)], .9, None) for x in t])
    assert len(out) == 1
    assert (out[0].start_reason, out[0].end_reason) == ("start", "end")
    assert out[0].samples["t"].tolist() == t.tolist() and not out[0].samples["flags"].any()
    assert out[0].samples["x"] == pytest.approx(.2 + .01 * t)          # se guarda lo detectado, no lo suavizado


def test_hueco_corto_se_interpola_y_se_marca():
    # Se le deja de ver en 1,0 1,1 1,2 y vuelve en 1,3: hueco de 0,4 s.
    frames = [(i / 10, NOTHING if i in (10, 11, 12) else [at(.2 + .005 * i)], .9, None) for i in range(25)]
    out = follow(frames)
    assert len(out) == 1
    s = out[0].samples
    assert s["t"] == pytest.approx(np.arange(25) / 10)
    assert np.flatnonzero(s["flags"] & INTERPOLATED).tolist() == [10, 11, 12]
    assert s["x"][11] == pytest.approx(.255) and out[0].n_observed == 22


def test_hueco_largo_cierra_la_pista_y_no_inventa_nada_dentro():
    frames = [(i / 10, NOTHING if 10 <= i < 22 else [at(.5)], .9, None) for i in range(35)]
    first, second = follow(frames)
    assert first.samples["t"][-1] == pytest.approx(.9) and first.end_reason == "lost"
    assert second.samples["t"][0] == pytest.approx(2.2) and second.start_reason == "reappear"
    assert not first.samples["flags"].any() and not second.samples["flags"].any()


def test_motivos_salida_oclusion_y_corte():
    leaving = [(i / 10, [at(.90 + .01 * i)] if .90 + .01 * i < .99 else NOTHING, .9, None) for i in range(25)]
    assert [r.end_reason for r in follow(leaving)] == ["exit"]

    # El de detrás está quieto; otro se para justo delante y solo se le ve a él.
    hidden = [(i / 10, [at(.50), at(max(.505, .70 - .02 * i))] if i < 10 else [at(.505)], .9, None) for i in range(25)]
    assert sorted(r.end_reason for r in follow(hidden)) == ["end", "occlusion"]

    same_place = [(i / 10, [at(.5)], .9, None) for i in range(20)]
    first, second = follow(same_place, cuts={10})
    assert (first.end_reason, second.start_reason) == ("cut", "cut")
    assert first.samples["t"][-1] == pytest.approx(.9) and second.samples["t"][0] == pytest.approx(1.0)


def test_paneo_rapido_solo_lo_aguanta_quien_descuenta_la_camara():
    # La cámara gira y todo se desplaza 0,04 (dos anchos de persona) entre fotogramas; la persona no se mueve del sitio.
    step = np.array([[1, 0, -.04], [0, 1, 0], [0, 0, 1.0]])
    frames = [(i / 10, [at(.9 - .04 * i)], .9, None) for i in range(20)]
    motions = [None, *[Pair(step, .9)] * 19]
    assert len(follow(frames, "dos_etapas", motions)) == 1
    assert follow(frames, "sort", motions) == []            # sin compensar, ninguna pista llega a tres aciertos seguidos


def test_en_un_cruce_el_color_evita_el_cambio_de_persona():
    # Chocan en x=0,5 y cada uno rebota a su lado: por posición, lo natural sería que se atravesasen.
    def boxes(i):
        d = abs(i - 15) * .006
        return [at(.5 - d), at(.5 + d)]
    frames = [(i / 10, boxes(i), .9, [RED, WHITE]) for i in range(31)]
    out = follow(frames)
    assert len(out) == 2
    for r in out:
        assert np.ptp(r.colors, axis=0).max() == 0          # ninguna pista mezcla las dos camisetas
        side = np.sign(r.samples["x"] - .5)
        assert set(side[np.abs(np.arange(31) - 15) > 1]) in ({-1.0}, {1.0})


def test_frecuencia_variable_usa_el_tiempo_real():
    # Misma velocidad real (0,05 de imagen por segundo) con saltos de 40 ms a 200 ms.
    t = np.cumsum([0, *([.04, .2, .08, .16] * 8)])
    out = follow([(x, [at(.1 + .05 * x)], .9, None) for x in t])
    assert len(out) == 1 and len(out[0].samples) == len(t)


def test_lo_dudoso_continua_pistas_pero_no_las_abre():
    frames = [(i / 10, [at(.3), at(.7)], [.9 if i < 10 else .17, .17], None) for i in range(20)]
    out = follow(frames)
    assert len(out) == 1 and out[0].samples["x"][0] == pytest.approx(.3)
    assert (out[0].samples["flags"] == LOW_QUALITY).tolist() == [False] * 10 + [True] * 10


def test_lo_dudoso_del_balon_alarga_el_rastro_que_venia_y_no_inventa_otro():
    t = np.arange(40) / 10
    where = [ball(.2 + .01 * i) for i in range(40)]
    sure = [dets([b], .5 if i < 15 or i >= 30 else .04, BALL) for i, b in enumerate(where)]
    out = track_ball(t, sure, [None] * 40, set(), ASPECT)
    assert len(out) == 1 and out[0].n_observed == 40 and out[0].samples["x"] == pytest.approx(.2 + .01 * np.arange(40))
    # Lo mismo de dudoso, pero sin nadie que viniera hacia ahí: ni una pista.
    assert track_ball(t, [dets([b], .04, BALL) for b in where], [None] * 40, set(), ASPECT) == []
    # Una duda apartada de la trayectoria no la desvía: el hueco se queda como hueco.
    aside = [dets([ball(b[0], .4 if i < 15 or i >= 30 else .46)], .5 if i < 15 or i >= 30 else .04, BALL) for i, b in enumerate(where)]
    out = track_ball(t, aside, [None] * 40, set(), ASPECT)
    assert [r.n_observed for r in out] == [15, 10] and all(r.samples["y"] == pytest.approx(.4) for r in out)


def test_un_destello_no_es_una_pista():
    assert follow([(i / 10, [at(.3)] if i in (5, 6) else NOTHING, .9, None) for i in range(20)]) == []


def test_fill_gaps_a_mano():
    s = make_samples([0, .1, .2, .5, .6], [[0, 0, 1, 1], [.1, 0, 1, 1], [.2, 0, 1, 1], [.8, 0, 1, 2], [.9, 0, 1, 2]], conf=[.9, .9, .8, .6, .9])
    times = np.array([0, .1, .2, .3, .4, .5, .6])
    out = fill_gaps(s, times, .4)
    assert out["t"] == pytest.approx([0, .1, .2, .3, .4, .5, .6])
    assert out["x"][3:5] == pytest.approx([.4, .6]) and out["h"][3:5] == pytest.approx([4 / 3, 5 / 3])
    assert out["conf"][3] == pytest.approx(.6) and out["flags"].tolist() == [0, 0, 0, 1, 1, 0, 0]
    assert len(fill_gaps(s, times, .25)) == 5                      # 0,3 s ya es demasiado para ese límite


# ── Balón ────────────────────────────────────────────────────────────────────────────────────

B = .012                               # diámetro del balón respecto al alto
MARK = [.30, .60, B / ASPECT, B]       # punto de penalti


def ball(x: float, y: float = .4) -> list[float]:
    return [x, y, B / ASPECT, B]


def candidates(rows):
    return [dets(r, .7, BALL) if len(r) else empty(DETECTION) for r in rows]


def test_el_balon_que_se_mueve_gana_a_una_marca_del_campo():
    t = np.arange(40) / 10
    out = track_ball(t, candidates([[MARK, ball(.2 + .01 * i)] for i in range(40)]), [None] * 40, set(), ASPECT)
    assert len(out) == 1 and len(out[0].samples) == 40
    assert out[0].samples["x"] == pytest.approx(.2 + .01 * np.arange(40))


def test_sin_balon_a_la_vista_no_hay_balon():
    t = np.arange(40) / 10
    # Hueco de 1 s en medio: dos pistas y nada dentro. Uno de 0,3 s sí se rellena y se marca.
    gone = track_ball(t, candidates([[] if 15 <= i < 25 else [ball(.2 + .01 * i)] for i in range(40)]), [None] * 40, set(), ASPECT)
    assert [(round(float(r.samples["t"][0]), 1), round(float(r.samples["t"][-1]), 1)) for r in gone] == [(0.0, 1.4), (2.5, 3.9)]
    short = track_ball(t, candidates([[] if i in (15, 16) else [ball(.2 + .01 * i)] for i in range(40)]), [None] * 40, set(), ASPECT)
    assert len(short) == 1 and np.flatnonzero(short[0].samples["flags"]).tolist() == [15, 16]
    # Manchas sueltas en sitios al azar no forman una trayectoria.
    rng = np.random.default_rng(3)
    noise = track_ball(t, candidates([[ball(*rng.uniform(.05, .95, 2))] for _ in range(40)]), [None] * 40, set(), ASPECT)
    assert sum(len(r.samples) for r in noise) == 0


def test_nunca_hay_dos_balones_a_la_vez_y_un_corte_los_separa():
    t = np.arange(40) / 10
    two = track_ball(t, candidates([[ball(.2 + .01 * i), ball(.8 - .004 * i, .7)] for i in range(40)]), [None] * 40, set(), ASPECT)
    times = np.concatenate([r.samples["t"] for r in two])
    assert len(times) == len(np.unique(times)) == 40
    cut = track_ball(t, candidates([[ball(.2 + .01 * i)] for i in range(40)]), [None] * 40, {20}, ASPECT)
    assert [(r.start_reason, r.end_reason) for r in cut] == [("start", "cut"), ("cut", "end")]


def test_un_balon_de_repuesto_quieto_no_es_el_del_partido():
    """Muy bien visto y sin moverse respecto al campo, aunque la cámara gire: ni él ni una hoja son el balón en juego."""
    t = np.arange(60) / 10
    pan = [None] + [Pair(np.array([[1, 0, -.004], [0, 1, 0], [0, 0, 1.0]]), 1.0)] * 59
    spare = [ball(.6 - .004 * i, .3) for i in range(60)]
    assert track_ball(t, candidates([[b] for b in spare]), pan, set(), ASPECT) == []
    # El del partido se ve menos y a ratos, pero se mueve: donde está, gana él.
    real = [ball(.2 + .008 * i, .7) for i in range(60)]
    seen = candidates([[a, b] if i % 3 else [a] for i, (a, b) in enumerate(zip(spare, real, strict=True))])
    for c in seen:
        c["conf"][1:] = .4
    out = track_ball(t, seen, pan, set(), ASPECT)
    assert sum(len(r.samples) for r in out) >= 55 and all(np.allclose(r.samples["y"], .7) for r in out)


def test_el_balon_no_salta_a_una_mancha_cercana_cuando_se_tapa():
    """El balón se tapa medio segundo y al lado aparece otra mancha: el tirón parte la cadena y la mancha se queda fuera."""
    t = np.arange(50) / 10
    rows = [[] if 20 <= i < 25 else [ball(.2 + .01 * i)] for i in range(50)]
    rows[21], rows[23] = [ball(.47, .43)], [ball(.36, .35)]
    out = track_ball(t, candidates(rows), [None] * 50, set(), ASPECT)
    assert np.concatenate([r.samples["y"] for r in out]) == pytest.approx(.4) and sum(r.n_observed for r in out) == 45


# ── Equipos ──────────────────────────────────────────────────────────────────────────────────


def person(color, seconds=10.0, extreme=0.0, noise=0.0, seed=0):
    c = None if color is None else np.array(color, float) + np.random.default_rng(seed).normal(0, noise, 3)
    return teams.TrackColor(c, seconds, extreme)


def test_equipos_arbitro_y_portero_por_color_y_posicion():
    black, yellow = (30.0, 128, 128), (220.0, 120, 200)
    crowd = [person(RED, noise=3, seed=i) for i in range(8)] + [person(WHITE, noise=3, seed=20 + i) for i in range(8)]
    labels, groups = teams.classify([*crowd, person(black, extreme=.05), person(yellow, extreme=.95), person(None)], 10.0)
    assert [lab.cls for lab in labels] == ["player"] * 16 + ["referee", "goalkeeper", "person"]
    assert len({lab.team for lab in labels[:8]}) == len({lab.team for lab in labels[8:16]}) == 1 and labels[0].team != labels[8].team
    assert labels[16].team is None and labels[18].cluster is None
    assert sorted(g["kind"] for g in groups) == ["goalkeeper", "referee", "team", "team"]
    assert next(g for g in groups if g["cluster"] == labels[0].cluster)["presence"] == pytest.approx(8.0)   # 8 × 10 s en 10 s


def test_solo_un_grupo_puede_ser_el_arbitro():
    black, purple = (30.0, 128, 128), (110.0, 165, 95)
    crowd = [person(RED) for _ in range(8)] + [person(WHITE) for _ in range(8)]
    labels, groups = teams.classify([*crowd, person(purple, seconds=4.0, extreme=.1), person(black, extreme=.05)], 10.0)
    assert [lab.cls for lab in labels[16:]] == ["person", "referee"]    # un portero que sale poco no pasa por árbitro
    assert sorted(g["kind"] for g in groups) == ["other", "referee", "team", "team"]


def test_la_misma_camiseta_al_sol_y_a_la_sombra_es_un_equipo():
    blue, lime, dark_lime = (teams.rgb_to_lab(c) for c in ((45, 90, 170), (120, 205, 80), (80, 140, 55)))
    people = [person(blue, 10, noise=4, seed=i) for i in range(9)]
    people += [person(lime, 10, noise=4, seed=20 + i) for i in range(5)] + [person(dark_lime, 10, noise=4, seed=40 + i) for i in range(4)]
    labels, groups = teams.classify(people, 10)
    assert {x.cluster for x in labels[9:]} == {labels[9].cluster} != {labels[0].cluster}
    assert [round(g["presence"]) for g in groups if g["kind"] == "team"] == [9, 9]
    # Con los dos equipos completos no hay nada que juntar: quien viste parecido es otro (un portero, un árbitro).
    full = [*people[:9], *(person(lime, 10, noise=4, seed=20 + i) for i in range(9)), person(dark_lime, 10)]
    labels, _ = teams.classify(full, 10)
    assert labels[-1].cls != "player"


def test_un_equipo_en_varios_tonos_se_junta_y_su_portero_no():
    """Visto en vídeo real: los azules salían en tres grupos (al sol, a contraluz y lejos) y un tercio se quedaba sin equipo."""
    blue, light, lighter, red = (teams.rgb_to_lab(c) for c in ((33, 70, 110), (85, 127, 167), (120, 165, 205), (199, 90, 105)))
    people = [person(blue, noise=2, seed=i) for i in range(4)] + [person(light, noise=2, seed=10 + i) for i in range(3)] + [person(lighter, noise=2, seed=20 + i) for i in range(3)]
    people += [person(red, noise=2, seed=30 + i) for i in range(7)]
    labels, groups = teams.classify(people, 10)
    assert len({x.team for x in labels[:10]}) == len({x.team for x in labels[10:]}) == 1 and None not in {labels[0].team, labels[10].team} and labels[0].team != labels[10].team
    assert sorted(g["presence"] for g in groups) == [7, 10]
    # Una sola persona de ese tono puede ser el portero o el árbitro: con el equipo ya completo, no se le pone la camiseta.
    labels, _ = teams.classify([person(blue, noise=2, seed=i) for i in range(9)] + [person(light, extreme=.9)] + people[10:], 10)
    assert labels[9].cls != "player"


def test_un_banquillo_lleno_no_le_quita_el_sitio_a_un_equipo():
    """Visto en vídeo real: suplentes, técnicos y público de oscuro sumaban más gente que el rival, y el rival se quedaba sin equipo."""
    dark = (35.0, 128, 128)
    players = [person(RED, noise=3, seed=i) for i in range(9)] + [person(WHITE, noise=3, seed=20 + i) for i in range(5)]
    bench = [replace(person(dark, noise=3, seed=40 + i), planted=True) for i in range(12)]
    labels, groups = teams.classify([*players, *bench], 10)
    assert {x.cls for x in labels[:14]} == {"player"} and {x.team for x in labels[14:]} == {None}
    # Antes del saque no se mueve nadie: los dos equipos se reconocen igual.
    labels, _ = teams.classify([replace(p, planted=True) for p in players], 10)
    assert {x.cls for x in labels} == {"player"} and len({x.team for x in labels} - {None}) == 2


def test_los_colores_declarados_mandan_sobre_quien_mas_se_ve():
    """Visto en vídeo real: los suplentes calentando, de oscuro, eran más que los amarillos, que salían en dos tonos. No salía ni una jugada."""
    dark, blue, yellow, sunny = (teams.rgb_to_lab(c) for c in ((24, 25, 29), (42, 76, 118), (138, 138, 68), (198, 195, 105)))
    people = [person(c, noise=2, seed=100 * j + i) for j, (c, n) in enumerate(((blue, 8), (yellow, 4), (dark, 6), (sunny, 1))) for i in range(n)]
    kinds = lambda kits: [{x.cls for x in teams.classify(people, 10, kits)[0][a:b]} for a, b in ((0, 8), (8, 12), (12, 18))]  # noqa: E731
    assert kinds(("#1f55c8", "#f0dc28")) == [{"player"}, {"player"}, {"person"}]
    labels, _ = teams.classify(people, 10, ("#1f55c8", "#f0dc28"))
    assert labels[18].team == labels[8].team is not None                           # y el amarillo al sol se suma al suyo
    assert kinds((None, None)) == [{"player"}, {"person"}, {"player"}]             # sin decirlo, los dos que más se ven
    assert kinds(("#1f55c8", None)) == kinds(("#1f55c8", "#c02020")) == kinds((None, None))     # falta uno, o nadie viste así: igual
    # Un blanco y un negro también se reconocen: ahí no hay tono, manda la claridad.
    grey, pale = teams.rgb_to_lab((60, 62, 64)), teams.rgb_to_lab((205, 205, 198))
    people = [person(c, noise=2, seed=100 * j + i) for j, (c, n) in enumerate(((blue, 8), (pale, 4), (grey, 6))) for i in range(n)]
    assert kinds(("#1f55c8", "#ffffff")) == [{"player"}, {"player"}, {"person"}]
    assert kinds(("#1f55c8", "#101010")) == [{"player"}, {"person"}, {"player"}]


def test_quien_no_se_mueve_del_sitio_se_mide_sin_la_camara():
    from entrelineas.vision.jobs import Observed, _planted
    n, pan = 50, .004                                                   # 5 s a 10 Hz; la cámara gira y todo se va a la izquierda
    h = np.tile(np.array([[1, 0, -pan], [0, 1, 0], [0, 0, 1.0]]), (n, 1, 1))
    t = np.arange(n) / 10
    seen = Observed(t, np.zeros(n, int), h, np.r_[np.nan, np.full(n - 1, .9)], np.zeros(n, int), dets([]), np.zeros((0, 3)))
    sitting, running, followed = ([(i / 10, [at(x + v * i)], .9, None) for i in range(n)] for x, v in ((.9, -pan), (.3, .01), (.5, 0.0)))
    brief = [(i / 10, [at(.9 - pan * i)], .9, None) for i in range(12)]
    people = [follow(f, motions=[Pair(h[i], .9) if i else None for i in range(n)])[0] for f in (sitting, running, followed, brief)]
    assert _planted(seen, people, ASPECT).tolist() == [True, False, False, False]      # el tercero corre al ritmo de la cámara; del último no hay tiempo de saberlo
    seen.quality[:] = np.nan                                            # sin saber cómo se mueve la cámara no se afirma que nadie esté quieto
    assert not _planted(seen, people, ASPECT).any()


def test_camisetas_parecidas_no_se_fuerzan():
    grey = tuple(np.array(WHITE) - (12, 0, 0))
    labels, _ = teams.classify([person(WHITE, noise=2, seed=i) for i in range(8)] + [person(grey, noise=2, seed=20 + i) for i in range(8)], 10.0)
    assert all(lab.team is None for lab in labels)
    # Con dos equipos claros, un color a medio camino se queda sin equipo.
    middle = tuple((np.array(RED) + WHITE) / 2)
    labels, _ = teams.classify([person(RED) for _ in range(8)] + [person(WHITE) for _ in range(8)] + [person(middle, seconds=.5)], 10.0)
    assert (labels[-1].cls, labels[-1].team, labels[-1].conf) == ("person", None, None)


def test_equipo_del_partido_por_color_declarado_o_pendiente():
    groups = [{"cluster": 3, "rgb": [205, 60, 40], "kind": "team"}, {"cluster": 1, "rgb": [225, 225, 225], "kind": "team"}]
    assert teams.match_teams(groups, "#cc3322", "#ffffff") == {3: "home", 1: "away"}
    assert teams.match_teams(groups, "#ffffff", "#cc3322") == {3: "away", 1: "home"}
    assert teams.match_teams(groups, "#cc3322", None) == {3: "home", 1: "away"}
    assert teams.match_teams(groups, None, None) == {}
    assert teams.match_teams(groups, "#dd8877", "#dd8877") == {}       # los dos declarados iguales: no se puede saber


def test_de_noche_los_colores_se_apagan_pero_los_equipos_se_distinguen():
    dark = [{"cluster": 0, "rgb": [96, 100, 94], "kind": "team"}, {"cluster": 1, "rgb": [88, 27, 20], "kind": "team"}]     # medidos en «noche»
    assert teams.match_teams(dark, "#cd3c28", "#e1e1e1") == {1: "home", 0: "away"}
    assert teams.match_teams(dark, "#e1e1e1", "#cd3c28") == {1: "away", 0: "home"}
    assert teams.match_teams(dark, "#2040c0", "#f0d020") == {}         # esas no son las camisetas declaradas


def test_un_color_lavado_por_la_luz_sigue_siendo_de_su_equipo():
    """Colores reales de un minuto de partido: azul oscuro y rosa pálido, declarados azul y rojo."""
    seen = [{"cluster": 0, "kind": "team", "rgb": [34, 65, 104]}, {"cluster": 2, "kind": "team", "rgb": [225, 183, 188]}]
    assert teams.match_teams(seen, "#1f7fd0", "#c8203c") == {0: "home", 2: "away"}
    assert teams.match_teams(seen, "#c8203c", "#1f7fd0") == {0: "away", 2: "home"}
    assert teams.match_teams(seen, "#1f9f40", "#e0c020") == {}          # ninguno de los dos tonos está


def test_color_del_torso_ignora_el_cesped():
    from entrelineas.vision.detect import find_grass
    img = np.full((200, 300, 3), (50, 120, 60), np.uint8)               # BGR, verde
    img[60:120, 100:130] = (40, 60, 205)                                # camiseta roja de 30 × 60
    img[60:120, 200:203] = (40, 60, 205)                                # caja casi toda de césped
    d = dets([[100 / 300, 60 / 200, 30 / 300, 60 / 200], [170 / 300, 60 / 200, 60 / 300, 60 / 200]])
    lab = teams.torso_colors(img, d, find_grass(img))
    assert teams.lab_to_rgb(lab[0]) == pytest.approx([205, 60, 40], abs=3)
    assert np.isnan(lab[1]).all()


def test_una_pista_no_salta_a_otra_camiseta_por_cerca_que_pase():
    # El rojo desaparece detrás del blanco y el blanco ocupa su sitio: no puede heredar su pista.
    frames = []
    for i in range(30):
        white = at(.60 - .01 * i)
        if i < 10:
            frames.append((i / 10, [at(.50), white], .9, [RED, WHITE]))
        else:
            frames.append((i / 10, [white], .9, [WHITE]))
    out = follow(frames)
    assert len(out) == 2
    for tr in out:
        assert np.linalg.norm(tr.colors - tr.colors[0], axis=1).max() < 1


def test_sin_color_fiable_la_posicion_sigue_mandando():
    # Unos fotogramas en que la camiseta no se ve bien (NaN) no cortan la pista.
    nan = (np.nan,) * 3
    frames = [(i / 10, [at(.3 + .005 * i)], .9, [nan if 8 <= i < 14 else RED]) for i in range(25)]
    assert len(follow(frames)) == 1


@pytest.mark.parametrize("shirt", [(40, 215, 235), (60, 235, 170)], ids=["amarilla", "verde_lima"])
def test_una_camiseta_amarilla_o_lima_no_es_cesped(shirt):
    """Visto en vídeo real: por tono caen dentro del verde del campo, y 129 de 153 jugadores de amarillo se quedaban sin color."""
    from entrelineas.vision.detect import find_grass
    img = np.full((360, 640, 3), (45, 130, 85), np.uint8)
    img[100:125, 300:320], img[125:160, 300:320] = shirt, (235, 235, 235)
    d = dets([[300 / 640, 92 / 360, 20 / 640, 70 / 360], [500 / 640, 92 / 360, 20 / 640, 70 / 360]])
    lab = teams.torso_colors(img, d, find_grass(img))
    assert np.abs(lab[0] - cv2.cvtColor(np.uint8([[shirt]]), cv2.COLOR_BGR2LAB)[0, 0]).max() < 4
    assert np.isnan(lab[1]).all(), "donde solo hay césped sigue sin haber camiseta"
