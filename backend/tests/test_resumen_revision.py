"""Resumen de revisión: lo que el análisis no vio o no tiene claro, con cifras hechas a mano y null donde no hay dato."""

from __future__ import annotations

import json
import time
from types import SimpleNamespace

import numpy as np
import pytest

from entrelineas import db
from entrelineas.vision import jobs, summary
from entrelineas.vision import samples as smp

HZ = 10.0


@pytest.fixture
def m(conn, make):
    """Analizados los segundos 60–160 de la 1ª parte, que empieza en el 60."""
    out = make.match()
    out.id, out.aid = out.match["id"], out.asset["id"]
    out.ada = make.player(out.project_id, "Ada", team_id=out.home["id"])
    db.insert(conn, "participations", {"match_id": out.id, "player_id": out.ada["id"], "team_id": out.home["id"], "number": 8})
    db.update(conn, "matches", out.id, {"main_player_id": out.ada["id"]})
    return out


def run_of(conn, m, a=60.0, b=160.0, kind="tracking", **kw) -> db.Row:
    return db.insert(conn, "analysis_runs", {"match_id": m.id, "asset_id": m.aid, "kind": kind, "profile": "prueba", "config_hash": "x", "t_start": a, "t_end": b, "status": "done",
                                             "is_active": True, "config": {"ball": True, "tracker": "dos_etapas"}, "model": {"name": "prueba", "provider": "CPU"}, "stats": {"ranges": [[a, b]]}, **kw})


def track(conn, m, run, a: float, b: float, cls="player", flags=0, **kw) -> db.Row:
    t = np.round(np.arange(round(a * HZ), round(b * HZ) + 1) / HZ, 3)
    row = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.id, "asset_id": m.aid, "cls": cls, "t_start": a, "t_end": b, "n": len(t), **kw})
    smp.write_track(conn, row["id"], smp.make_samples(t, [[.4, .4, .02, .08]] * len(t), .9, flags))
    return row


def link(conn, m, tr, player, status="confirmed") -> None:
    db.insert(conn, "identity_links", {"match_id": m.id, "asset_id": m.aid, "track_id": tr["id"], "player_id": player["id"], "t_start": tr["t_start"], "t_end": tr["t_end"],
                                       "status": status, "source": "user"})
    conn.execute("UPDATE matches SET revision=revision+1 WHERE id=?", (m.id,))


def ask(client, m, **params):
    r = client.get(f"/api/matches/{m.id}/review/summary", params=params)
    assert r.status_code == 200, r.text
    body = r.json()
    return body, {t["kind"]: t for t in body["totals"]}


def test_sin_analisis_no_hay_ceros(client, m):
    body, totals = ask(client, m)
    assert body["analysed_s"] == 0 and body["gaps"] == [] and set(totals) == {"no_ball", "player_lost", "shirt_change", "zoom", "cut"}
    assert all(t["seconds"] is None and t["n"] is None and t["ratio"] is None and t["reason"] for t in totals.values())


def test_balon_y_jugadora_perdidos(client, conn, m):
    run = run_of(conn, m)
    track(conn, m, run, 60, 100, "ball")
    track(conn, m, run, 100.1, 101.5, "ball", flags=smp.INTERPOLATED)      # deducido, no visto
    track(conn, m, run, 101.5, 120, "ball")
    track(conn, m, run, 130, 160, "ball")
    link(conn, m, track(conn, m, run, 60, 90, end_reason="exit"), m.ada)
    link(conn, m, track(conn, m, run, 110, 160, end_reason="end"), m.ada)
    body, totals = ask(client, m)
    # Balón: 1,5 s entre 100 y 101,5 y 10 s entre 120 y 130. Ada: 20 s entre 90 y 110. De 100 s analizados.
    assert body["analysed_s"] == 100
    assert totals["no_ball"] == {"kind": "no_ball", "seconds": 11.5, "n": 1, "ratio": .115, "reason": None}, "el rato corto suma, pero no se lista"
    assert (totals["player_lost"]["seconds"], totals["player_lost"]["n"], totals["player_lost"]["ratio"]) == (20, 1, .2)
    lost, ball = body["gaps"]
    assert (ball["kind"], ball["t_start"], ball["t_end"], ball["item_id"]) == ("no_ball", 120, 130, None) and ball["clock"]["label"] == "01:00"
    assert (lost["kind"], lost["t_start"], lost["t_end"]) == ("player_lost", 90, 110) and "sale de la imagen" in lost["detail"]
    item = next(i for i in client.get(f"/api/matches/{m.id}/review").json() if i["id"] == lost["item_id"])
    assert item["payload"]["player_id"] == m.ada["id"] and body["open_by_kind"][item["kind"]] >= 1


def test_solo_cuenta_el_juego_observado(client, conn, m):
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.aid, "kind": "replay", "t_start": 100.0, "t_end": 120.0, "review_status": "confirmed"})
    run = run_of(conn, m, 40.0, 160.0)          # veinte segundos antes del saque
    track(conn, m, run, 60, 100, "ball")
    body, totals = ask(client, m)
    assert (body["analysed_s"], totals["no_ball"]["seconds"]) == (80, 40)


def test_jugador_elegido_y_el_que_nadie_ha_senalado(client, conn, make, m):
    run = run_of(conn, m)
    bea = make.player(m.project_id, "Bea", team_id=m.home["id"])
    link(conn, m, track(conn, m, run, 60, 150, end_reason="occlusion"), bea)
    _, totals = ask(client, m)
    assert totals["player_lost"]["seconds"] is None and "Ada" in totals["player_lost"]["reason"]
    body, totals = ask(client, m, player_id=bea["id"])
    assert totals["player_lost"]["seconds"] == 10 and "le tapan" in next(g for g in body["gaps"] if g["kind"] == "player_lost")["detail"]
    assert client.get(f"/api/matches/{m.id}/review/summary", params={"player_id": "pla_no"}).status_code == 404
    db.update(conn, "matches", m.id, {"main_player_id": None})
    assert "No hay un jugador elegido" in ask(client, m)[1]["player_lost"]["reason"]


def test_camisetas(client, conn, make, m):
    run = run_of(conn, m)
    _, totals = ask(client, m)
    assert totals["shirt_change"]["n"] is None and totals["shirt_change"]["reason"]
    link(conn, m, track(conn, m, run, 60, 80, team_id=m.home["id"], color={"rgb": [200, 0, 0], "cluster": 0}), m.ada)
    _, totals = ask(client, m)
    assert (totals["shirt_change"]["n"], totals["shirt_change"]["seconds"], totals["shirt_change"]["reason"]) == (0, 0, None), "se ha mirado y no hay"
    link(conn, m, track(conn, m, run, 85, 95, team_id=m.away["id"], color={"rgb": [0, 0, 200], "cluster": 1}), m.ada)      # diez segundos con la otra camiseta
    keeper = make.player(m.project_id, "Eva", team_id=m.home["id"])
    link(conn, m, track(conn, m, run, 60, 70, color={"rgb": [0, 200, 0], "cluster": 2}), keeper)
    link(conn, m, track(conn, m, run, 74, 90, color={"rgb": [0, 0, 200], "cluster": 1}), keeper)                          # el salto, entre el 70 y el 74
    body, totals = ask(client, m)
    assert (totals["shirt_change"]["n"], totals["shirt_change"]["seconds"]) == (2, 14)
    found = [(g["t_start"], g["t_end"], g["detail"]) for g in body["gaps"] if g["kind"] == "shirt_change"]
    assert [x[:2] for x in found] == [(70, 74), (85, 95)] and "«Visitante»" in found[1][2]


def test_cortes(client, conn, m):
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.aid, "kind": "replay", "t_start": 80.0, "t_end": 92.0, "source": "auto", "review_status": "proposed", "confidence": .8})
    run_of(conn, m, 0.0, 6600.0, "cuts", stats={"cuts": [80.0, 92.0, 130.0]})
    body, totals = ask(client, m)
    assert (totals["cut"]["n"], totals["cut"]["seconds"], totals["cut"]["ratio"]) == (3, 12, None)
    shot, cut = [g for g in body["gaps"] if g["kind"] == "cut"]
    assert (shot["t_start"], shot["t_end"], cut["t_start"], cut["detail"]) == (80, 92, 130, "Cambio de plano.")
    assert shot["item_id"] == next(i["id"] for i in client.get(f"/api/matches/{m.id}/review").json() if i["kind"] == "cut") and cut["item_id"] is None


# ── Zoom ─────────────────────────────────────────────────────────────────────────────────────


def scale_about_centre(s: float) -> np.ndarray:
    return np.array([[s, 0, .5 - .5 * s], [0, s, .5 - .5 * s], [0, 0, 1]])


def save_motion(settings, m, run, a: float, b: float, step) -> None:
    """Un trozo con el paso de cámara de cada fotograma, como lo guarda el análisis."""
    t = np.arange(round(a * HZ), round(b * HZ)) / HZ
    n = len(t)
    seen = jobs.Observed(t, np.zeros(n, int), np.array([scale_about_centre(step(x)) for x in t]), np.r_[np.nan, np.full(n - 1, .9)], np.zeros(n, int),
                         smp.empty(smp.DETECTION), np.zeros((0, 3)))
    folder = jobs._seen_folder(SimpleNamespace(settings=settings), m.asset, {"name": "prueba"}, run["config"])
    folder.mkdir(parents=True, exist_ok=True)
    jobs._save_piece(folder, a, b, np.zeros(0), seen, 1.0)


def test_zoom(client, conn, settings, m):
    run = run_of(conn, m)
    _, totals = ask(client, m)
    assert totals["zoom"]["seconds"] is None and "no conserva el movimiento" in totals["zoom"]["reason"], "un análisis anterior no lo guardó"
    # Entre el 80 y el 82 la imagen crece un 2 % por fotograma: 1,02^20 = 1,49. Después, quieta.
    save_motion(settings, m, run, 60, 160, lambda t: 1.02 if 80 < t <= 82 else 1.0)
    body, totals = ask(client, m)
    zoom, = [g for g in body["gaps"] if g["kind"] == "zoom"]
    assert totals["zoom"]["n"] == 1 and zoom["t_start"] == pytest.approx(80, abs=.2) and zoom["t_end"] == pytest.approx(82, abs=.2) and "se acerca" in zoom["detail"] and "×1,5" in zoom["detail"]


def test_un_paneo_o_un_paso_sin_medir_no_son_zoom():
    t = np.arange(100) / HZ
    assert summary.find_zooms(t, np.full(100, .002)) == [], "deriva lenta: 4 % en dos segundos"
    jump = np.zeros(100)
    jump[50] = np.nan                                           # un corte: lo de antes y lo de después no se comparan
    assert summary.find_zooms(t, jump) == []
    out = np.zeros(100)
    out[40:60] = np.log(.98)
    (a, b, factor), = summary.find_zooms(t, out)
    assert a == pytest.approx(3.9, abs=.15) and b == pytest.approx(5.9, abs=.15) and factor == pytest.approx(.98 ** 20, abs=1e-6)


# ── Un partido entero ────────────────────────────────────────────────────────────────────────


@pytest.mark.lento
def test_un_partido_de_90_minutos_se_abre_enseguida(client, conn, settings, m):
    """Dos partes analizadas, con el balón y las pistas partidos cada pocos segundos."""
    spans = [(60.0, 2760.0), (3600.0, 6300.0)]
    run = run_of(conn, m, 60.0, 6300.0, stats={"ranges": [[*s] for s in spans]})
    with db.tx(conn):
        for a, b in spans:
            for x in np.arange(a, b - 12, 12.0):
                track(conn, m, run, x, x + 9, "ball")           # 3 s sin balón de cada 12: 225 ratos por parte
                tr = track(conn, m, run, x, x + 11, team_id=m.home["id"], end_reason="occlusion")
                link(conn, m, tr, m.ada)
                for _ in range(20):
                    db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.id, "asset_id": m.aid, "cls": "player", "t_start": x, "t_end": x + 11, "n": 110})
            for x in np.arange(a, b, 20.0):
                save_motion(settings, m, run, x, x + 20, lambda t: 1.0)
    spent = []
    for _ in range(2):                                          # la primera vez rehace también la bandeja, que solo cambia con el partido
        began = time.perf_counter()
        body, totals = ask(client, m)
        spent.append(time.perf_counter() - began)
    print(f"resumen de 90 min: {spent[0]:.2f} s la primera vez y {spent[1]:.2f} s después, {len(json.dumps(body)) / 1000:.0f} kB")
    assert body["analysed_s"] == 5400 and totals["no_ball"]["n"] > 400 and totals["zoom"]["n"] == 0
    assert body["gaps_left_out"] == totals["no_ball"]["n"] + totals["player_lost"]["n"] - 2 * summary.MAX_GAPS
    assert sum(g["kind"] == "no_ball" for g in body["gaps"]) == summary.MAX_GAPS
    assert [g["t_start"] for g in body["gaps"]] == sorted(g["t_start"] for g in body["gaps"])
    assert spent[1] < 3, "medido en medio segundo; el margen es para una máquina cargada"
