"""Propuestas de eventos contra la verdad de la simulación y contra jugadas dibujadas a mano."""

from __future__ import annotations

import numpy as np
import pytest
from verdad import make_view, seed_players, seed_run

from entrelineas import db, geometry, intervals, journal
from entrelineas.domain import events
from entrelineas.vision import calibration, identity, paths, proposals, samples

HELD_OUT = (31, 47, 101)     # semillas que no se usaron para elegir los umbrales


def _truth(view, m, players):
    return [{"type": e.type, "t": e.t, "t_end": e.t_end, "player_id": players[e.player], "team_id": (m.home if e.team == 0 else m.away)["id"]} for e in view.world.events]


def _scored(conn, make, seed, *, confirm=False, **kw):
    view = make_view(60, seed=seed)
    m = make.match(periods=False)
    players = seed_players(conn, make, m)
    seeded = seed_run(conn, m, view, **kw)
    if confirm:
        for k, tracks in seeded.tracks.items():
            for tr in tracks if k >= 0 else []:
                identity.link(conn, m.asset["id"], {"track_id": tr["id"], "player_id": players[k]})
    stats = proposals.run(conn, m.asset["id"])
    pred = db.rows(conn, "SELECT * FROM events WHERE match_id=? ORDER BY t", (m.match["id"],))
    return m, view, players, stats, pred, proposals.evaluate(pred, _truth(view, m, players), .5)


def test_con_pistas_y_balon_verdaderos(conn, make):
    for seed in HELD_OUT:
        *_, pred, got = _scored(conn, make, seed, confirm=True)
        print(seed, {k: v for k, v in got.items() if "f1" in k or k in ("precision", "recall", "duplicados", "autor")})
        assert got["precision"] >= .85 and got["recall"] >= .8 and got["duplicados"] == 0 and got["autor"] >= .97
        assert got["f1_reception"] >= .9 and got["f1_pass"] >= .85 and got["f1_loss"] >= .6 and got["f1_recovery"] >= .6
        assert all(0 < e["confidence"] < 1 and e["source"] == "auto" and e["review_status"] == "proposed" for e in pred)


def test_si_el_balon_se_pierde_baja_la_cobertura_no_la_precision(conn, make):
    """El 30 % de las muestras al azar y, además, 1,5 s enteros de cada 8 s sin balón."""
    for seed in HELD_OUT:
        rng = np.random.default_rng(seed)
        *_, full = _scored(conn, make, seed)
        _, _, _, stats, pred, got = _scored(conn, make, seed, ball_seen=lambda t, r=rng: (r.random(len(t)) > .3) & (t % 8 > 1.5))
        print(seed, {k: v for k, v in got.items() if "f1" in k or k in ("precision", "recall", "duplicados")})
        assert got["precision"] >= .8 and got["recall"] < full["recall"]
        assert stats["ball_visible_s"] < 52
        # Lo que se deduce a través de un rato sin balón lo dice y vale menos; de quién era en ese rato no se dice.
        blind = [e for e in pred if e["t_end"] and int(e["t"] // 8) != int(e["t_end"] // 8) and e["t_end"] % 8 > .6]
        assert blind and all("sin_ver_el_balon" in e["evidence"]["factors"] and "sin verse" in e["evidence"]["reasons"][0] for e in blind)
        assert np.median([e["confidence"] for e in blind]) < np.median([e["confidence"] for e in pred if e not in blind])
        owned = db.rows(conn, "SELECT t_start, t_end FROM control_intervals WHERE match_id=? AND state='team'", (pred[0]["match_id"],))
        assert owned and not [c for c in owned if c["t_start"] // 8 != c["t_end"] // 8 or c["t_start"] % 8 < 1.4]


def test_sin_huecos_largos_solo_se_propone_lo_que_se_ve(conn, make):
    """Quien prefiera pocas propuestas y más seguras baja el criterio «Hueco máximo del balón»."""
    from entrelineas.vision import paths
    real = paths.limits
    try:
        paths.limits = lambda c, i: {**real(c, i), "ball_max_gap_s": .5}
        *_, pred, _ = _scored(conn, make, HELD_OUT[0], ball_seen=lambda t: t % 8 > 1.5)
    finally:
        paths.limits = real
    assert pred and not [e for e in pred if e["t_end"] and int(e["t"] // 8) != int(e["t_end"] // 8) and e["t_end"] % 8 > .6]


def test_los_datos_de_una_propuesta(conn, make):
    m, _, players, stats, pred, _ = _scored(conn, make, 31, confirm=True)
    link = db.rows(conn, "SELECT * FROM event_links WHERE match_id=?", (m.match["id"],))[0]
    by_id = {e["id"]: e for e in pred}
    r, p = by_id[link["from_id"]], by_id[link["to_id"]]
    assert (r["type"], p["type"], link["kind"]) == ("reception", "pass", "reception_of_pass") and p["t_end"] == r["t"]
    assert p["participants"] == [{"player_id": r["player_id"], "role": "receiver"}]
    ev = r["evidence"]
    assert {"track_id", "other_track_id", "ball_track_ids", "distance_h", "control_s", "factors", "reasons"} <= set(ev)
    # La confianza es la media geométrica de los factores que se enseñan.
    assert r["confidence"] == pytest.approx(np.prod(list(ev["factors"].values())) ** (1 / len(ev["factors"])), abs=.01)
    assert stats["proposed"] == len(pred)
    shown = events.load(conn, match_ids=[m.match["id"]])
    assert not any(e["counts"] for e in shown)  # nada cuenta hasta que se confirma


def test_quien_tiene_el_balon_en_cada_momento(conn, make):
    m, view, *_ = _scored(conn, make, 31)
    rows = db.rows(conn, "SELECT * FROM control_intervals WHERE match_id=? ORDER BY t_start", (m.match["id"],))
    assert all(a["t_end"] <= b["t_start"] + 1e-3 for a, b in zip(rows, rows[1:], strict=False))
    right = wrong = 0.0
    for t in np.arange(.1, 59.8, .1):
        true = next((c for c in view.world.control if c[0] <= t < c[1]), None)
        mine = next((c for c in rows if c["t_start"] <= t < c["t_end"]), None)
        if true and true[2] == "team" and mine and mine["state"] == "team":
            same = mine["team_id"] == (m.home if true[3] == 0 else m.away)["id"]
            right, wrong = right + same, wrong + (not same)
    assert right > 350 and right / (right + wrong) > .97
    assert {r["review_status"] for r in rows} == {"proposed"} and "unknown" in {r["state"] for r in rows}


def test_repetir_no_duplica_ni_resucita_lo_rechazado(conn, make):
    m, _, _, _, pred, _ = _scored(conn, make, 31)
    aid = m.asset["id"]
    ids = [e["id"] for e in pred]
    again = proposals.run(conn, aid)
    assert again["new"] == 0 and again["withdrawn"] == 0 and sorted(ids) == sorted(r["id"] for r in db.rows(conn, "SELECT id FROM events"))
    n_links = len(db.rows(conn, "SELECT id FROM event_links"))
    # Rechaza una, confirma otra moviéndola 0,4 s y marca una tercera a mano sin pista.
    rejected, moved, noted = (next(e for e in pred[i:] if e["type"] == "reception") for i in (0, 10, 20))
    events.update(conn, rejected["id"], {"review_status": "rejected"})
    events.update(conn, moved["id"], {"t": moved["t"] + .4})
    db.update(conn, "events", noted["id"], {"notes": "Revisar con calma"})
    for _ in range(2):
        proposals.run(conn, aid)
        now = {e["id"]: e for e in db.rows(conn, "SELECT * FROM events")}
        assert set(now) == set(ids) and now[rejected["id"]]["review_status"] == "rejected"
        assert now[moved["id"]]["review_status"] == "corrected" and now[moved["id"]]["t"] == pytest.approx(moved["t"] + .4)
        assert now[noted["id"]]["notes"] == "Revisar con calma"
        assert len(db.rows(conn, "SELECT id FROM event_links")) == n_links
    # Deshacer el rechazo devuelve la propuesta, no una copia.
    journal.undo(conn, m.match["id"])
    journal.undo(conn, m.match["id"])
    assert db.get(conn, "events", rejected["id"])["review_status"] == "proposed"
    assert proposals.run(conn, aid)["new"] == 0


def test_no_repite_lo_que_ya_etiqueto_la_persona(conn, make):
    view = make_view(30, seed=31)
    m = make.match(periods=False)
    players = seed_players(conn, make, m)
    seed_run(conn, m, view)
    true = next(e for e in view.world.events if e.type == "reception")
    mine = events.create(conn, m.match["id"], {"type": "reception", "t": true.t - .3, "player_id": players[true.player]})
    proposals.run(conn, m.asset["id"])
    near = [e for e in db.rows(conn, "SELECT * FROM events WHERE type='reception'") if abs(e["t"] - true.t) < 1]
    assert [e["id"] for e in near] == [mine["id"]]


def test_una_repeticion_no_genera_propuestas(conn, make):
    view = make_view(30, seed=31)
    m = make.match(periods=False)
    seed_run(conn, m, view)
    db.insert(conn, "segments", {"match_id": m.match["id"], "asset_id": m.asset["id"], "kind": "replay", "t_start": 0.0, "t_end": 15.0})
    proposals.run(conn, m.asset["id"])
    found = db.rows(conn, "SELECT t FROM events")
    assert found and min(e["t"] for e in found) >= 15.0
    assert not db.rows(conn, "SELECT id FROM control_intervals WHERE t_start<14.9")


# ── Jugadas dibujadas a mano ──
# Imagen de 1280 × 720 y jugadores de 0,1 de alto (1,8 m): 0,1 en x son 1,78 alturas, unos 3,2 m.


def _drawn(conn, make, people, ball, *, hz=25.0, team_conf=.95, seen=None):
    """people: {nombre: (equipo 0|1|None, [(t, x)])}; ball: [(t, x, y)], con y = altura de los pies salvo que se diga otra cosa.
    seen: {nombre: (desde, hasta)} para quien no sale en todo el vídeo."""
    m = make.match(periods=False)
    aid = m.asset["id"]
    end = ball[-1][0]
    run = db.insert(conn, "analysis_runs", {"match_id": m.match["id"], "asset_id": aid, "kind": "tracking", "profile": "a mano", "config_hash": "x", "t_start": 0.0, "t_end": end, "status": "done", "is_active": True})
    t = np.arange(0, end + 1e-6, 1 / hz)
    m.tracks = {}

    def add(name, cls, team, boxes):
        a, b = (seen or {}).get(name, (0.0, end))
        on = (t >= a - 1e-6) & (t <= b + 1e-6)
        row = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.match["id"], "asset_id": aid, "cls": cls, "t_start": float(t[on][0]), "t_end": float(t[on][-1]), "n": int(on.sum()), "mean_conf": .9,
                                         "team_id": None if team is None else (m.home, m.away)[team]["id"], "team_conf": None if team is None else team_conf})
        samples.write_track(conn, row["id"], samples.make_samples(t[on], boxes[on], .9))
        m.tracks[name] = row["id"]
    for name, (team, way) in people.items():
        x = np.interp(t, *zip(*way, strict=True))
        add(name, "player", team, np.c_[x - .02, np.full(len(t), .5), np.full(len(t), .04), np.full(len(t), .1)])
    bt, bx, by = zip(*ball, strict=True)
    x, y = np.interp(t, bt, bx), np.interp(t, bt, by)
    add("balon", "ball", None, np.c_[x - .004, y - .012, np.full(len(t), .008), np.full(len(t), .012)])
    m.stats = proposals.run(conn, aid)
    names = {v: k for k, v in m.tracks.items()}
    m.found = [(e["type"], e["outcome"], names[e["evidence"]["track_id"]], e["t"]) for e in db.rows(conn, "SELECT * FROM events WHERE match_id=? ORDER BY t, type", (m.match["id"],))]
    return m


def _is(found, *expected, tol=.15):
    """Mismas jugadas, en el mismo orden y con el instante a menos de `tol`."""
    assert [f[:3] for f in found] == [x[:3] for x in expected]
    assert [f[3] for f in found] == pytest.approx([x[3] for x in expected], abs=tol)


def test_pase_interceptado(conn, make):
    m = _drawn(conn, make, {"ana": (0, [(0, .2)]), "rival": (1, [(0, .6)]), "bea": (0, [(0, .8)])},
               [(0, .2, .6), (2, .2, .6), (3, .6, .6), (5, .6, .6)])
    _is(m.found, ("loss", None, "ana", 2.0), ("pass", "intercepted", "ana", 2.0), ("recovery", None, "rival", 3.0))
    assert db.one(conn, "SELECT attrs FROM events WHERE type='loss'")["attrs"] == {"loss_context": "pass"}


def test_pase_al_primer_toque(conn, make):
    """La pared: el balón llega a Bea y sale rebotado al instante hacia Cris."""
    m = _drawn(conn, make, {"ana": (0, [(0, .2)]), "bea": (0, [(0, .6)]), "cris": (0, [(0, .3)]), "rival": (1, [(0, .95)])},
               [(0, .2, .6), (2, .2, .6), (2.8, .6, .6), (3.4, .3, .6), (5, .3, .6)])
    _is(m.found, ("pass", "success", "ana", 2.0), ("pass", "success", "bea", 2.8), ("reception", "success", "bea", 2.8), ("reception", "success", "cris", 3.4))
    assert [e["attrs"].get("first_touch") for e in db.rows(conn, "SELECT attrs FROM events WHERE type='reception' ORDER BY t")] == ["one_touch", None]


def test_rechace_de_un_rival_no_cambia_la_posesion(conn, make):
    """El rival desvía el pase (el balón frena de golpe a sus pies) y aun así llega a Bea."""
    m = _drawn(conn, make, {"ana": (0, [(0, .15)]), "rival": (1, [(0, .55)]), "bea": (0, [(0, .8)])},
               [(0, .15, .6), (2, .15, .6), (2.5, .55, .6), (4.0, .8, .6), (6, .8, .6)])
    _is(m.found, ("pass", "success", "ana", 2.0), ("reception", "success", "bea", 4.0))
    assert db.one(conn, "SELECT attrs FROM events WHERE type='pass'")["attrs"] == {"deflected": True}
    assert {c["team_id"] for c in db.rows(conn, "SELECT * FROM control_intervals WHERE state='team'")} == {m.home["id"]}


def test_un_balon_que_pasa_cerca_no_es_un_toque(conn, make):
    m = _drawn(conn, make, {"ana": (0, [(0, .15)]), "rival": (1, [(0, .5)]), "bea": (0, [(0, .85)])},
               [(0, .15, .6), (2, .15, .6), (3, .85, .6), (5, .85, .6)])
    _is(m.found, ("pass", "success", "ana", 2.0), ("reception", "success", "bea", 3.0))
    assert db.one(conn, "SELECT attrs FROM events WHERE type='pass'")["attrs"] == {}


def test_robo_en_un_duelo_y_disputa_sin_robo(conn, make):
    ball = [(0, .3, .6), (3, .3, .6), (5, .5, .6), (7, .5, .6)]
    # El rival llega a los 2,6 s, se la lleva andando y Ana se queda donde estaba.
    robbed = _drawn(conn, make, {"ana": (0, [(0, .295)]), "rival": (1, [(0, .6), (2, .6), (2.8, .305), (3, .305), (5, .505)])}, ball)
    _is(robbed.found, ("loss", None, "ana", 3.1), ("recovery", None, "rival", 3.1), tol=.4)
    # El rival llega igual de cerca un segundo, pero Ana sale con el balón y se la da a Bea: nunca la perdió.
    kept = _drawn(conn, make, {"ana": (0, [(0, .31), (3, .31), (5, .51)]), "rival": (1, [(0, .6), (1, .6), (1.6, .3), (2.8, .3), (3.4, .1)]), "bea": (0, [(0, .8)])},
                  [*ball[:3], (6, .8, .6), (8, .8, .6)])
    assert [f[:3] for f in kept.found] == [("pass", "success", "ana"), ("reception", "success", "bea")]
    assert "contested" in {c["state"] for c in db.rows(conn, "SELECT state FROM control_intervals WHERE match_id=?", (kept.match["id"],))}


def test_sin_equipo_o_sin_punto_de_partida_no_se_propone(conn, make):
    line = [(0, .2, .6), (2, .2, .6), (3, .6, .6), (5, .6, .6)]
    assert _drawn(conn, make, {"ana": (0, [(0, .2)]), "bea": (None, [(0, .6)])}, line).found == []
    assert _drawn(conn, make, {"ana": (0, [(0, .2)]), "bea": (0, [(0, .6)])}, line, team_conf=.2).found == []
    # El vídeo empieza con el balón en el aire: no se sabe de quién venía.
    assert _drawn(conn, make, {"bea": (0, [(0, .6)]), "ana": (0, [(0, .05)])}, [(0, .3, .6), (.6, .6, .6), (4, .6, .6)]).found == []


def test_pase_fuera_solo_con_el_campo_calibrado(conn, settings, make):
    view = make_view(5)
    # Ana, en (30, 8) m y de 14 píxeles de alto, pasa hacia la banda lejana; el balón cruza y = 0 y se queda fuera.
    path = [(0, 30, 8), (2, 30, 8), (3, 36, -3), (4, 38, -4)]
    img = geometry.apply_h(view.h(0), np.array([[x, y] for _, x, y in path], float))
    for calibrated in (False, True):
        m = make.match(periods=False)
        aid = m.asset["id"]
        run = db.insert(conn, "analysis_runs", {"match_id": m.match["id"], "asset_id": aid, "kind": "tracking", "profile": "a mano", "config_hash": "x", "t_start": 0.0, "t_end": 4.0, "status": "done", "is_active": True})
        t = np.arange(0, 4, .04)
        xy = np.c_[np.interp(t, [p[0] for p in path], img[:, 0]), np.interp(t, [p[0] for p in path], img[:, 1])]
        for cls, boxes in (("player", np.tile([img[0, 0] - .003, img[0, 1] - .019, .006, .019], (len(t), 1))), ("ball", np.c_[xy[:, 0] - .001, xy[:, 1] - .003, np.full(len(t), .002), np.full(len(t), .003)])):
            tr = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.match["id"], "asset_id": aid, "cls": cls, "t_start": 0.0, "t_end": float(t[-1]), "n": len(t), "team_id": m.home["id"] if cls == "player" else None, "team_conf": .9})
            samples.write_track(conn, tr["id"], samples.make_samples(t, boxes))
        if calibrated:
            refs = calibration.references(geometry.FORMATS["F11"], 105.0, 68.0)
            calibration.create(conn, settings, aid, {"t_ref": 0.0, "t_start": 0.0, "t_end": 5.0, "points": view.points(0, refs, checks=3), "compensate_motion": False})
        proposals.run(conn, aid)
        found = db.rows(conn, "SELECT * FROM events WHERE match_id=?", (m.match["id"],))
        assert [(e["type"], e["outcome"]) for e in found] == ([("pass", "out")] if calibrated else [])
    assert found[0]["field_x"] == pytest.approx(30, abs=1) and found[0]["location_source"] == "calibrated"
    assert "out" in {c["state"] for c in db.rows(conn, "SELECT state FROM control_intervals WHERE match_id=?", (m.match["id"],))}


def test_medida_de_aciertos_a_mano():
    """2 de 3 pases reales encontrados, 1 duplicado y 1 inventado: precisión 2/4, cobertura 2/3."""
    e = lambda type_, t, team="a", player=None: {"type": type_, "t": t, "t_end": None, "team_id": team, "player_id": player}  # noqa: E731
    truth = [e("pass", 10, player="x"), e("pass", 20, player="y"), e("pass", 30), e("shot", 40)]
    pred = [e("pass", 10.2, player="x"), e("pass", 10.4, player="x"), e("pass", 20.4, player="z"), e("pass", 29.9, team="b")]
    got = proposals.evaluate(pred, truth, .5)
    assert (got["precision"], got["recall"], got["f1"], got["duplicados"]) == (.5, .667, .571, 1)
    assert got["autor"] == .5 and got["f1_reception"] is None and got["sin_propuesta"] == "shot"
    assert got["error_medio_s"] == pytest.approx(.3)
    # Con el emparejamiento uno a uno, 10,4 no puede quedarse además con el pase del segundo 10.
    assert proposals.evaluate(pred, truth, .1)["f1_pass"] is not None and proposals.evaluate([], [], 1)["f1"] is None


def test_intervalos_no_pisan_lo_que_dijo_la_persona(conn, make):
    view = make_view(20, seed=31)
    m = make.match(periods=False)
    seed_run(conn, m, view)
    db.insert(conn, "control_intervals", {"match_id": m.match["id"], "asset_id": m.asset["id"], "t_start": 4.0, "t_end": 9.0, "state": "team", "team_id": m.away["id"]})
    for _ in range(2):
        proposals.run(conn, m.asset["id"])
    rows = db.rows(conn, "SELECT * FROM control_intervals ORDER BY t_start")
    assert len([r for r in rows if r["source"] == "manual"]) == 1
    assert not intervals.intersect([(r["t_start"], r["t_end"]) for r in rows if r["source"] == "auto"], [(4.01, 8.99)])
    assert paths.active_run(conn, m.asset["id"])["kind"] == "tracking"


def test_pase_corto_solo_si_se_ve_a_los_dos(conn, make):
    """Dos metros y medio: con los dos a la vista es un pase. Si uno aparece al irse el otro, puede ser la misma persona."""
    line = [(0, .2, .6), (2, .2, .6), (2.4, .27, .6), (5, .27, .6)]
    both = _drawn(conn, make, {"ana": (0, [(0, .19)]), "bea": (0, [(0, .275)])}, line)
    _is(both.found, ("pass", "success", "ana", 2.1), ("reception", "success", "bea", 2.3), tol=.2)
    one = _drawn(conn, make, {"ana": (0, [(0, .19)]), "bea": (0, [(0, .275)])}, line, seen={"ana": (0, 2.2), "bea": (2.3, 5)})
    assert one.found == []


def test_un_viaje_imposible_de_largo_no_es_un_pase(conn, make):
    """Siete segundos de un pie a otro sin que nadie la toque: hubo alguien que no se vio, o no era el balón."""
    people = {"ana": (0, [(0, .1)]), "bea": (0, [(0, .9)])}
    assert _drawn(conn, make, people, [(0, .1, .6), (2, .1, .6), (9, .9, .6), (11, .9, .6)]).found == []
    _is(_drawn(conn, make, people, [(0, .1, .6), (2, .1, .6), (5, .9, .6), (7, .9, .6)]).found, ("pass", "success", "ana", 2.0), ("reception", "success", "bea", 5.0), tol=.3)
