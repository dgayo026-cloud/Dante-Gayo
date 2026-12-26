"""Propuestas de identidad: continúan lo claro, preguntan lo dudoso y no confirman nada."""

from __future__ import annotations

from dataclasses import replace

import numpy as np
import pytest
from verdad import make_view, seed_players, seed_run

from entrelineas import db, journal
from entrelineas.vision import identity, paths, samples


@pytest.fixture(scope="module")
def view():
    return make_view(40)


def _tracks(conn, m, rows):
    """Pistas en línea recta: (nombre, t0, t1, x0, x1, equipo, rgb). Cajas de 0,03 × 0,12 a media altura."""
    run = db.insert(conn, "analysis_runs", {"match_id": m.match["id"], "asset_id": m.asset["id"], "kind": "tracking", "profile": "prueba", "config_hash": "x",
                                            "t_start": 0.0, "t_end": 60.0, "status": "done", "is_active": True})
    out = {}
    for name, t0, t1, x0, x1, team, rgb in rows:
        t = np.arange(t0, t1 + 1e-6, .1)
        x = np.interp(t, [t0, t1], [x0, x1])
        out[name] = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.match["id"], "asset_id": m.asset["id"], "cls": "player", "t_start": float(t[0]), "t_end": float(t[-1]), "n": len(t),
                                               "mean_conf": .9, "team_id": team and team["id"], "team_conf": .95 if team else None, "color": {"rgb": rgb}, "start_reason": "enter", "end_reason": "lost"})
        samples.write_track(conn, out[name]["id"], samples.make_samples(t, np.c_[x, np.full(len(t), .5), np.full(len(t), .03), np.full(len(t), .12)], .9))
    db.update(conn, "video_assets", m.asset["id"], {"duration_s": 60.0})
    return out


RED, WHITE = [200, 40, 40], [230, 230, 230]


def _state(conn, player_id):
    return {s: [(r["track_id"], round(r["t_start"], 1), round(r["t_end"], 1)) for r in db.rows(conn, "SELECT * FROM identity_links WHERE player_id=? AND status=? ORDER BY t_start", (player_id, s))]
            for s in ("confirmed", "proposed")}


def test_continuacion_clara_se_propone_con_sus_motivos(conn, make):
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    # Se pierde en x = 0,40 a los 10 s yendo a la derecha; a los 11 s reaparece uno de su equipo en 0,41 y un rival en 0,43.
    tr = _tracks(conn, m, [("yo", 0, 10, .30, .40, m.home, RED), ("sigue", 11, 20, .41, .50, m.home, RED), ("rival", 11, 20, .43, .50, m.away, WHITE)])
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    identity.refresh(conn, m.asset["id"])
    assert _state(conn, me) == {"confirmed": [(tr["yo"]["id"], 0.0, 10.0)], "proposed": [(tr["sigue"]["id"], 11.0, 20.0)]}
    ln = db.one(conn, "SELECT * FROM identity_links WHERE status='proposed'")
    assert .55 <= ln["score"] < 1 and "Mismo equipo" in ln["reason"]["clues"] and any("Reaparece 1,0 s después" in r for r in ln["reason"]["clues"])
    # La propuesta no suma en ningún tiempo.
    path, = paths.player_paths(conn, m.match["id"], me)
    assert path["visible_s"] == pytest.approx(10.0) and [s["status"] for s in path["spans"]] == ["confirmed", "proposed"]


def test_dos_jugadores_parecidos_producen_una_tarea_y_no_una_identidad(conn, make):
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    tr = _tracks(conn, m, [("yo", 0, 10, .30, .40, m.home, RED), ("a", 11, 20, .405, .50, m.home, RED), ("b", 11, 20, .415, .35, m.home, RED)])
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    issue, = identity.refresh(conn, m.asset["id"])
    assert _state(conn, me)["proposed"] == []
    assert issue["kind"] == "identity_ambiguous" and {c["track_id"] for c in issue["candidates"]} == {tr["a"]["id"], tr["b"]["id"]}
    assert all(c["reasons"] and 0 < c["score"] <= 1 for c in issue["candidates"]) and issue["t_start"] == pytest.approx(10.0)


def test_cruce_de_dos_companeros_dentro_de_una_pista(conn, make):
    """Dos compañeros se cruzan: el seguimiento pudo intercambiarlos. No se inventa quién es quién: se pregunta."""
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    tr = _tracks(conn, m, [("yo", 0, 5, .30, .40, m.home, RED), ("sigue", 5.6, 20, .41, .60, m.home, RED), ("otro", 0, 20, .62, .42, m.home, RED)])
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    issue, = identity.refresh(conn, m.asset["id"])
    # sigue: .41 + .0132·(t − 5,6); otro: .62 − .01·t → se tocan entre 11 y 13 s aprox.; la propuesta acaba al empezar el cruce.
    (track, a, b), = _state(conn, me)["proposed"]
    assert track == tr["sigue"]["id"] and a == 5.6 and 10 < b < 12.5
    assert issue["kind"] == "identity_ambiguous" and issue["reason"] == "crossing" and {c["track_id"] for c in issue["candidates"]} == {tr["sigue"]["id"], tr["otro"]["id"]}
    # Con un rival de otra camiseta el mismo cruce no es dudoso.
    db.update(conn, "tracks", tr["otro"]["id"], {"team_id": m.away["id"]})
    identity.refresh(conn, m.asset["id"])
    assert _state(conn, me)["proposed"] == [(tr["sigue"]["id"], 5.6, 20.0)]


def test_nadie_corre_a_50_metros_por_segundo(conn, make):
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    tr = _tracks(conn, m, [("yo", 0, 10, .10, .11, m.home, RED), ("lejos", 10.5, 20, .85, .84, m.home, RED)])
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    issue, = identity.refresh(conn, m.asset["id"])
    assert _state(conn, me)["proposed"] == [] and issue["kind"] == "identity_lost" and issue["candidates"] == []


def test_un_cambio_de_plano_rompe_la_continuidad(conn, make):
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    tr = _tracks(conn, m, [("yo", 0, 10, .30, .40, m.home, RED), ("mismo_sitio", 14, 20, .41, .50, m.home, RED)])
    db.insert(conn, "segments", {"match_id": m.match["id"], "asset_id": m.asset["id"], "kind": "replay", "t_start": 10.0, "t_end": 14.0})
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    issue, = identity.refresh(conn, m.asset["id"])
    assert _state(conn, me)["proposed"] == [] and "cambio de plano" in issue["candidates"][0]["reasons"][0]


def test_no_se_propaga_sin_limite(conn, make, monkeypatch):
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    tr = _tracks(conn, m, [("yo", 0, 10, .30, .40, m.home, RED), ("larga", 10.5, 59, .405, .60, m.home, RED)])
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    identity.refresh(conn, m.asset["id"])
    (_, _, end), = _state(conn, me)["proposed"]
    assert end == 59.0  # 60 s por defecto: cabe entera
    before = paths.CRITERIA["identity_max_ahead_s"]
    monkeypatch.setitem(paths.CRITERIA, "identity_max_ahead_s", replace(before, default=20.0))
    identity.refresh(conn, m.asset["id"])
    (_, _, end), = _state(conn, me)["proposed"]
    assert end == pytest.approx(30.0, abs=.1)


def test_acierto_de_las_propuestas_con_los_22_y_huecos(conn, make, view):
    """Con la verdad de la simulación y cuatro huecos por jugador: casi todo lo que propone es correcto y, cuando duda,
    la pista buena está entre los candidatos que enseña."""
    good = total = asked = offered = 0
    for seed in (3, 4, 5):
        m = make.match(periods=False)
        players = seed_players(conn, make, m)
        rng = np.random.default_rng(seed)
        holes = {k: [(a, a + rng.uniform(.8, 2.5)) for a in np.arange(6, 36, 8) + rng.uniform(0, 4)] for k in range(22)}
        seeded = seed_run(conn, m, view, holes=holes, ball=False)
        db.update(conn, "video_assets", m.asset["id"], {"duration_s": 39.9})
        owner = {t["id"]: players[k] for k, ts in seeded.tracks.items() for t in ts}
        for k, ts in seeded.tracks.items():
            identity.link(conn, m.asset["id"], {"track_id": ts[0]["id"], "player_id": players[k]})
        issues = [i for i in identity.refresh(conn, m.asset["id"]) if i["reason"] == "occlusion"]
        proposed = db.rows(conn, "SELECT * FROM identity_links WHERE status='proposed' AND match_id=?", (m.match["id"],))
        good += sum(owner[p["track_id"]] == p["player_id"] for p in proposed)
        total += len(proposed)
        asked += len(issues)
        offered += sum(any(owner[c["track_id"]] == i["player_id"] for c in i["candidates"]) for i in issues)
    assert not db.rows(conn, "SELECT id FROM identity_links WHERE status='confirmed' AND source='auto'")
    print(f"{good}/{total} propuestas correctas; en {offered}/{asked} dudas está la buena")
    assert total >= 50 and good / total >= .9 and offered / asked >= .9


def test_un_corte_dentro_del_juego_quita_valor_a_la_posicion(conn, make):
    m = make.match(periods=False)
    me = seed_players(conn, make, m, 2)[0]
    tr = _tracks(conn, m, [("yo", 0, 10, .30, .40, m.home, RED), ("sigue", 11, 20, .41, .50, m.home, RED)])
    identity.link(conn, m.asset["id"], {"track_id": tr["yo"]["id"], "player_id": me})
    db.insert(conn, "analysis_runs", {"match_id": m.match["id"], "asset_id": m.asset["id"], "kind": "cuts", "profile": "planos", "config_hash": "y",
                                      "t_start": 0.0, "t_end": 60.0, "status": "done", "is_active": True, "stats": {"cuts": [10.4]}})
    issue, = identity.refresh(conn, m.asset["id"])
    assert _state(conn, me)["proposed"] == [], "tras un cambio de plano, estar cerca no basta para proponerlo"
    assert "cambio de plano" in issue["candidates"][0]["reasons"][0]


def test_recalcular_solo_lo_afectado_da_lo_mismo_que_recalcularlo_todo(conn, make, view):
    """Cada clic rehace solo los extremos que cambian. El resultado tiene que ser idéntico al de empezar de cero."""
    m = make.match(periods=False)
    players = seed_players(conn, make, m)
    aid, mid = m.asset["id"], m.match["id"]
    rng = np.random.default_rng(3)
    holes = {k: [(float(a), float(a + rng.uniform(.5, 2.5))) for a in rng.uniform(3, 36, 3)] for k in range(22)}
    tracks = seed_run(conn, m, view, holes=holes, ball=False).tracks

    def proposed():
        return db.rows(conn, "SELECT track_id, player_id, t_start, t_end, score, reason FROM identity_links WHERE asset_id=? AND status='proposed' ORDER BY track_id, player_id", (aid,))

    def same_as_cold():
        warm = (identity.refresh(conn, aid), proposed())
        identity._CACHE.clear()
        kept = identity.refresh(conn, aid), proposed()
        assert warm == kept
        return len(warm[1]), len(warm[0])

    steps = [lambda k=k: identity.link(conn, aid, {"track_id": tracks[k][0]["id"], "player_id": players[k]}) for k in (2, 5, 6, 13)]
    steps += [lambda: identity.link(conn, aid, {"track_id": tracks[5][1]["id"], "player_id": players[6]}),          # se la quita a quien se le proponía
              lambda: identity.link(conn, aid, {"track_id": tracks[2][1]["id"], "player_id": players[2], "status": "rejected"}),
              lambda: journal.undo(conn, mid), lambda: journal.undo(conn, mid),
              lambda: identity.update_track(conn, tracks[6][1]["id"], {"excluded": True})]
    counts = []
    for step in steps:
        step()
        identity.refresh(conn, aid)         # deja memoria caliente para el paso siguiente
        counts.append(same_as_cold())
    assert max(n for n, _ in counts) >= 2 and max(n for _, n in counts) >= 4, "sin propuestas ni dudas la comparación no probaría nada"
