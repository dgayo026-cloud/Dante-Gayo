"""Camisetas de un partido: verlas en una muestra, decir cuál es de cada equipo, darles la vuelta y recolocar lo ya analizado.

Los colores y las pistas son sintéticos. La muestra se prueba con un vídeo dibujado y un detector que contesta con la verdad.
"""

from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pytest
from test_vision_jobs import SECONDS, SMALL, TruthDetector, import_clip
from verdad import make_view, seed_players, seed_run

from entrelineas import db
from entrelineas.clocks import Timeline
from entrelineas.jobs import core
from entrelineas.synth.scenarios import Scenario, build
from entrelineas.vision import identity, profiles, proposals, shirts, teams
from entrelineas.vision import samples as smp

ROJO, BLANCO, VERDE, NEGRO = (205, 60, 40), (225, 225, 225), (40, 160, 90), (30, 30, 30)
GRUPOS = [{"cluster": 0, "rgb": [*ROJO], "presence": 9.6, "kind": "team"}, {"cluster": 1, "rgb": [*BLANCO], "presence": 9.4, "kind": "team"},
          {"cluster": 2, "rgb": [*VERDE], "presence": .8, "kind": "goalkeeper"}, {"cluster": 3, "rgb": [*NEGRO], "presence": 1.0, "kind": "referee"}]


def analysed(conn, m, people, groups=GRUPOS, asset=None):
    """Un análisis hecho, con una pista por persona: (clase, color, grupo, seguridad). Están en fila, separadas, de 100 a 110 s."""
    asset = asset or m.asset
    run = db.insert(conn, "analysis_runs", {"match_id": m.match["id"], "asset_id": asset["id"], "kind": "tracking", "config_hash": "x", "t_start": 100.0, "t_end": 110.0,
                                            "status": "done", "is_active": True, "stats": {"groups": groups}})
    out = []
    for i, (cls, rgb, cluster, conf) in enumerate(people):
        t = np.arange(100, 110.01, .1)
        row = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.match["id"], "asset_id": asset["id"], "cls": cls, "t_start": 100.0, "t_end": 110.0, "n": len(t),
                                         "team_conf": conf, "color": {"rgb": [*rgb], "cluster": cluster}})
        smp.write_track(conn, row["id"], smp.make_samples(t, [(.05 + .06 * i, .4, .03, .12)] * len(t)))
        out.append(row["id"])
    teams.remap(conn, run["id"])
    return SimpleNamespace(run=run, ids=out, asset=asset, point=lambda i: {"asset_id": asset["id"], "t": 105.0, "x": .065 + .06 * i, "y": .46})


def team_of(conn, ids):
    return [db.get(conn, "tracks", i)["team_id"] for i in ids]


GENTE = [("player", ROJO, 0, .9), ("player", (190, 70, 50), 0, .8), ("player", BLANCO, 1, .9), ("player", (210, 212, 214), 1, .8), ("goalkeeper", VERDE, 2, None), ("referee", NEGRO, 3, None)]


@pytest.fixture
def call(client):
    def go(method, path, expect=200, **body):
        r = client.request(method, f"/api{path}", **({"json": body} if body else {}))
        assert r.status_code == expect, r.text
        return r.json()
    return go


def colors(conn, m, home, away):
    for team, color in ((m.home, home), (m.away, away)):
        db.update(conn, "teams", team["id"], {"color_primary": color})


# ── Muestra ──────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def video(conn, settings, make, synth_dir, monkeypatch):
    clip = build(Scenario("trabajos", "Pequeño, para probar los trabajos", duration=SECONDS, seed=7, camera=SMALL, audio=False), synth_dir)
    m = import_clip(conn, settings, make, clip)
    conn.execute("DELETE FROM video_assets WHERE id<>?", (m.asset["id"],))      # el de `make`, que no tiene archivo
    monkeypatch.setattr(profiles, "build_detector", lambda config, s=None: TruthDetector(clip))
    m.clip = clip
    return m


def test_la_muestra_ve_los_dos_equipos_y_ensena_a_su_gente(conn, settings, video, call):
    path = f"/matches/{video.match['id']}/shirts"
    before = call("GET", path)
    assert (before["status"], before["groups"], before["confirmed"], before["source"]) == ("none", [], False, None)
    job = call("POST", f"{path}/sample", 201)
    assert job["kind"] == "shirts" and call("GET", path)["status"] == "running"
    assert call("POST", f"{path}/sample", 201)["id"] == job["id"]      # pulsar dos veces no mira dos veces
    (done,) = core.run_pending(conn, settings, "analysis")
    assert done["status"] == "done", done["error"]
    assert done["result"]["frames"] == shirts.FRAMES and done["metrics"]["detector"] == "Verdad"

    got = call("GET", path)
    assert (got["status"], got["reason"], got["source"], got["similar"], got["confirmed"]) == ("ready", None, "sample", False, False)
    home, away = got["groups"][:2]
    if home["side"] == "away":
        home, away = away, home
    assert (home["kind"], home["side"], away["kind"], away["side"]) == ("team", "home", "team", "away")      # propuesto por el color de cada club
    assert teams.close(home["hex"], "#cd3c28") and teams.close(away["hex"], "#e1e1e1") and 6 <= home["people"] <= 11
    for g in got["groups"][:2]:
        assert 3 <= len(g["samples"]) <= 6 and len({s["t"] for s in g["samples"]}) == len(g["samples"])
        for s in g["samples"]:      # cada recorte es de alguien que está ahí en ese fotograma
            truth = video.clip.frames[video.clip.frame_index(s["t"] + 1e-3)]
            assert s["asset_id"] == video.asset["id"] and np.abs(truth.boxes - [s["box"][k] for k in "xywh"]).max(1).min() < 1e-3
    assert not db.rows(conn, "SELECT id FROM tracks") and db.get(conn, "matches", video.match["id"])["kits"] == {}      # mirar no guarda nada


def test_se_mira_repartido_por_el_juego_y_no_en_el_descanso(conn, make):
    m = make.match()
    (times,) = shirts.instants(Timeline.load(conn, m.match["id"])).values()
    assert len(times) == 16 and times[0] == pytest.approx(60 + 5400 / 32) and times[-1] == pytest.approx(6300 - 5400 / 32)      # 5400 s de juego entre 16
    assert not [t for t in times if 2760 <= t < 3600] and sum(t < 2760 for t in times) == 8
    # Sin partes marcadas, el vídeo entero menos el principio y el final.
    solo = make.match(periods=False)
    (whole,) = shirts.instants(Timeline.load(conn, solo.match["id"])).values()
    assert whole[0] == pytest.approx(660 + 5280 / 32) and whole[-1] < 5940


def test_sin_video_se_dice_antes_de_encolar(conn, make, call):
    m = make.match()
    db.update(conn, "video_assets", m.asset["id"], {"status": "pending", "duration_s": None})
    assert call("POST", f"/matches/{m.match['id']}/shirts/sample", 409)["error"]["code"] == "video_no_listo"
    assert not db.rows(conn, "SELECT id FROM jobs")


def test_senalar_a_alguien_antes_de_analizar_lee_su_camiseta(conn, settings, video, call):
    truth = video.clip.frames[50]
    ours, theirs = [[i for i, who in enumerate(truth.ids) if who in r and truth.visible[i] > .9][:3] for r in (range(1, 11), range(12, 22))]      # 0 y 11 son los porteros
    t = video.clip.times[50]

    def point(i, side):
        x, y, w, h = truth.boxes[i]
        return {"asset_id": video.asset["id"], "t": t, "x": float(x + w / 2), "y": float(y + h / 3), "side": side}
    got = call("PUT", f"/matches/{video.match['id']}/shirts", examples=[point(i, "home") for i in ours] + [point(i, "away") for i in theirs])
    # En una figura de 40 píxeles el color se apaga, pero sigue siendo el suyo y no el del otro.
    to = lambda side, color: float(teams.distance(*(teams.rgb_to_lab(teams.from_hex(c)) for c in (got["kits"][side]["shirt"], color))))  # noqa: E731
    assert to("home", "#cd3c28") < .4 * to("home", "#e1e1e1") and to("away", "#e1e1e1") < .4 * to("away", "#cd3c28") and got["confirmed"]
    assert len(got["kits"]["home"]["examples"]) == 3
    r = call("PUT", f"/matches/{video.match['id']}/shirts", 422, examples=[{"asset_id": video.asset["id"], "t": t, "x": .5, "y": .01, "side": "home"}])
    assert r["error"]["code"] == "nadie_ahi"


# ── Decir cuál es cuál ───────────────────────────────────────────────────────────────────────


def test_al_reves_se_arregla_con_una_accion_y_repetirla_lo_deja_como_estaba(conn, make, call):
    m = make.match()
    colors(conn, m, "#e1e1e1", "#cd3c28")       # los del club están al revés de como visten ese día
    a = analysed(conn, m, GENTE)
    home, away, path = m.home["id"], m.away["id"], f"/matches/{m.match['id']}"
    wrong = [away, away, home, home, None, None]
    assert team_of(conn, a.ids) == wrong
    who = make.player(m.project_id, "Ada", team_id=home)
    db.insert(conn, "participations", {"match_id": m.match["id"], "player_id": who["id"], "team_id": home})
    match = db.get(conn, "matches", m.match["id"])

    got = call("POST", f"{path}/shirts/swap")
    right = [home, home, away, away, None, None]
    assert team_of(conn, a.ids) == right and got["confirmed"] and {g["hex"]: g["side"] for g in got["groups"]}["#cd3c28"] == "home"
    assert got["kits"] == {"home": {"shirt": "#cd3c28"}, "away": {"shirt": "#e1e1e1"}}
    now = db.get(conn, "matches", m.match["id"])
    assert (now["home_team_id"], now["away_team_id"], now["own_side"]) == (match["home_team_id"], match["away_team_id"], match["own_side"]) and now["revision"] > match["revision"]
    assert db.one(conn, "SELECT team_id FROM participations WHERE player_id=?", (who["id"],))["team_id"] == home
    assert db.get(conn, "teams", home)["color_primary"] == "#e1e1e1"        # el color del club no es el de ese día y no se toca

    call("POST", f"{path}/shirts/swap")
    assert team_of(conn, a.ids) == wrong
    call("POST", f"{path}/undo")
    assert team_of(conn, a.ids) == right
    call("POST", f"{path}/undo")
    assert team_of(conn, a.ids) == wrong and db.get(conn, "matches", m.match["id"])["kits"] == {}
    call("POST", f"{path}/redo")
    assert team_of(conn, a.ids) == right
    # Cambiarlas desde la ficha del partido hace lo mismo.
    call("PATCH", path, kits={"home": {"shirt": "#e1e1e1"}, "away": {"shirt": "#cd3c28"}})
    assert team_of(conn, a.ids) == wrong


def test_intercambiar_los_equipos_se_lleva_sus_camisetas_en_un_solo_paso(conn, make, call):
    """Local y visitante apuntados al revés: el equipo se cambia de lado con la camiseta que lleva puesta, lo pida la pantalla o no."""
    m = make.match()
    a = analysed(conn, m, GENTE)
    path, home, away = f"/matches/{m.match['id']}", m.home["id"], m.away["id"]
    kits = {"home": {"shirt": "#cd3c28", "keeper": "#1c8a43"}, "away": {"shirt": "#e1e1e1"}}
    call("PUT", f"{path}/shirts", **kits)
    before, turned = team_of(conn, a.ids), {"home": kits["away"], "away": kits["home"]}
    for extra in ({}, {"kits": turned}):
        call("PATCH", path, home_team_id=away, away_team_id=home, **extra)
        assert db.get(conn, "matches", m.match["id"])["kits"] == turned and team_of(conn, a.ids) == before
        call("POST", f"{path}/undo")
        now = db.get(conn, "matches", m.match["id"])
        assert (now["home_team_id"], now["kits"]) == (home, kits) and team_of(conn, a.ids) == before


def test_recolocar_mueve_lo_propuesto_y_no_lo_confirmado(conn, make, call):
    m = make.match(periods=False)
    players = seed_players(conn, make, m)
    seeded = seed_run(conn, m, make_view(60, seed=31))
    db.update(conn, "analysis_runs", seeded.run["id"], {"stats": {"groups": GRUPOS[:2]}})
    call("PUT", f"/matches/{m.match['id']}/shirts", home={"shirt": "#cd3c28"}, away={"shirt": "#e1e1e1"})
    proposals.run(conn, m.asset["id"])
    rows = lambda: {e["id"]: e for e in db.rows(conn, "SELECT * FROM events WHERE match_id=?", (m.match["id"],))}  # noqa: E731
    kept, named = [e for e in rows().values()][:2]
    db.update(conn, "events", kept["id"], {"review_status": "confirmed"})
    # Una pista con el jugador confirmado conserva su equipo pase lo que pase con los colores.
    k = next(k for k, tracks in seeded.tracks.items() if named["evidence"]["track_id"] in [t["id"] for t in tracks])
    identity.link(conn, m.asset["id"], {"track_id": named["evidence"]["track_id"], "player_id": players[k]})
    proposals.run(conn, m.asset["id"])
    later = next(e for e in reversed(rows().values()) if e["review_status"] == "proposed" and not e["player_id"])
    db.update(conn, "events", later["id"], {"review_status": "deferred"})       # dejarla para luego no es haberla revisado
    before, link = rows(), db.rows(conn, "SELECT * FROM identity_links WHERE status='confirmed'")
    owned = db.one(conn, "SELECT count(*) AS n FROM control_intervals WHERE team_id=? AND player_id IS NULL", (m.home["id"],))["n"]

    got = call("POST", f"/matches/{m.match['id']}/shirts/swap")
    after = rows()
    other = {m.home["id"]: m.away["id"], m.away["id"]: m.home["id"]}
    fixed = {i for i, e in before.items() if e["review_status"] == "confirmed" or e["player_id"]}
    assert kept["id"] in fixed and len(fixed) >= 2 and set(after) == set(before)
    assert all(after[i]["team_id"] == (e["team_id"] if i in fixed else other[e["team_id"]]) for i, e in before.items())
    assert got["proposals_changed"] == len(before) - len(fixed) > 5
    assert db.rows(conn, "SELECT * FROM identity_links WHERE status='confirmed'") == link
    assert db.one(conn, "SELECT count(*) AS n FROM control_intervals WHERE team_id=? AND player_id IS NULL", (m.away["id"],))["n"] == owned > 0
    # Los dos equipos solo han cambiado de lado: no hay jugadas que volver a buscar.
    assert not db.rows(conn, "SELECT id FROM jobs WHERE kind='proposals'")
    assert got["reason"] and "confirmado" in got["reason"]      # y se avisa de que ese jugador lleva la camiseta del otro


def test_si_cambia_quien_va_con_quien_se_vuelven_a_buscar_las_jugadas(conn, settings, make, call):
    m = make.match(periods=False)
    seed_players(conn, make, m)
    seeded = seed_run(conn, m, make_view(60, seed=31))
    db.update(conn, "analysis_runs", seeded.run["id"], {"stats": {"groups": GRUPOS[:2]}})
    teams.remap(conn, seeded.run["id"])                 # sin colores: nadie tiene equipo, y sin equipo no se propone nada
    assert proposals.run(conn, m.asset["id"])["found"] == 0
    call("PUT", f"/matches/{m.match['id']}/shirts", home={"shirt": "#cd3c28"}, away={"shirt": "#e1e1e1"})
    (job,) = core.run_pending(conn, settings, "analysis")
    assert (job["kind"], job["status"]) == ("proposals", "done") and job["result"]["found"] > 5


def test_el_portero_y_los_demas_no_tienen_equipo_hasta_que_se_dice(conn, make, call):
    m = make.match()
    colors(conn, m, "#cd3c28", "#e1e1e1")
    a = analysed(conn, m, [*GENTE, ("person", (230, 150, 30), 4, None)], [*GRUPOS, {"cluster": 4, "rgb": [230, 150, 30], "presence": .5, "kind": "other"}])
    path, home, away = f"/matches/{m.match['id']}/shirts", m.home["id"], m.away["id"]
    assert team_of(conn, a.ids)[4:] == [None, None, None]
    key = {g["hex"]: g["key"] for g in call("GET", path)["groups"]}
    got = call("PUT", path, home={"group": key["#cd3c28"], "keeper": "#28a05a"}, away={"group": key["#e1e1e1"], "keeper": "#e6961e"})
    assert team_of(conn, a.ids) == [home, home, away, away, home, None, away]       # el árbitro sigue sin equipo
    assert {g["hex"]: (g["kind"], g["side"]) for g in got["groups"]} == {
        "#cd3c28": ("team", "home"), "#e1e1e1": ("team", "away"), "#28a05a": ("goalkeeper", "home"), "#e6961e": ("goalkeeper", "away"), "#1e1e1e": ("referee", None)}
    # Al quitarlos vuelven a no tener equipo. Los dos porteros de un mismo color no se sabe cuál es cuál.
    call("PUT", path, home={"keeper": None}, away={"keeper": None})
    assert team_of(conn, a.ids)[4:] == [None, None, None]
    call("PUT", path, home={"keeper": "#28a05a"}, away={"keeper": "#28a05a"})
    assert team_of(conn, a.ids)[4:] == [None, None, None]


def test_un_portero_del_color_del_rival_se_avisa(conn, make, call):
    """El color no lo separa y acaba con los otros: se dice de quién es y qué hacer. Con un grupo para él, o con el color de los suyos, no hay nada que avisar."""
    m = make.match()
    home, away = m.home["name"], m.away["name"]
    a = analysed(conn, m, [("player", BLANCO, 1, .9), ("player", ROJO, 0, .9), ("player", (190, 50, 45), 0, .8)])
    path, kits = f"/matches/{m.match['id']}/shirts", {"home": {"shirt": "#e1e1e1"}, "away": {"shirt": "#cd3c28"}}
    put = lambda **keepers: call("PUT", path, **{s: {**kits[s], "keeper": keepers.get(s)} for s in kits})  # noqa: E731
    got = put(home="#c83228")
    assert team_of(conn, a.ids) == [m.home["id"], m.away["id"], m.away["id"]]
    assert (got["status"], got["confirmed"]) == ("unclear", True)
    assert got["reason"] == f"El portero de {home} va del color de {away} y por el color no se le separa. Hasta que digas en el vídeo quién es, cuenta como jugador de {away}."
    both = put(home="#c83228", away="#dcdcdc")["reason"]
    assert got["reason"] in both and f"El portero de {away} va del color de {home}" in both
    for keepers in ({"home": "#28a05a"}, {"home": "#e1e1e1"}, {"away": "#c83228"}, {}):      # su propio grupo, el color de los suyos, y sin decirlo
        assert (got := put(**keepers))["status"] == "ready" and got["reason"] is None, keepers
    # Parecido al rival, pero en el vídeo tiene su propio grupo: ya se le separa.
    groups = [*GRUPOS[:2], {"cluster": 2, "rgb": [190, 80, 50], "presence": .8, "kind": "goalkeeper"}]
    db.update(conn, "analysis_runs", a.run["id"], {"stats": {"groups": groups}})
    got = put(home="#be5032")
    assert [g["side"] for g in got["groups"] if g["kind"] == "goalkeeper"] == ["home"] and got["reason"] is None


def test_lo_que_la_persona_ha_puesto_en_una_pista_no_lo_pisa_nadie(conn, make, call):
    m = make.match()
    colors(conn, m, "#cd3c28", "#e1e1e1")
    a = analysed(conn, m, GENTE)
    call("PATCH", f"/tracks/{a.ids[4]}", team_id=m.away["id"])
    call("PATCH", f"/tracks/{a.ids[0]}", team_id=m.home["id"])
    call("POST", f"/matches/{m.match['id']}/shirts/swap")
    assert team_of(conn, a.ids) == [m.home["id"], m.away["id"], m.home["id"], m.home["id"], m.away["id"], None]


def test_otro_partido_del_mismo_equipo_con_otra_camiseta(conn, make, call):
    m = make.match()
    colors(conn, m, "#cd3c28", "#e1e1e1")
    first = analysed(conn, m, GENTE)
    other = db.insert(conn, "matches", {"project_id": m.project_id, "title": "Vuelta", "home_team_id": m.home["id"], "away_team_id": m.away["id"]})
    m2 = SimpleNamespace(match=other, asset=make.asset(other["id"]))
    second = analysed(conn, m2, GENTE)
    assert team_of(conn, first.ids) == team_of(conn, second.ids)
    revision = db.get(conn, "matches", m.match["id"])["revision"]
    # Ese día el local jugó de blanco.
    call("PUT", f"/matches/{other['id']}/shirts", home={"shirt": "#e1e1e1"}, away={"shirt": "#cd3c28"})
    assert team_of(conn, second.ids)[:4] == [m.away["id"]] * 2 + [m.home["id"]] * 2
    assert team_of(conn, first.ids)[:4] == [m.home["id"]] * 2 + [m.away["id"]] * 2
    assert db.get(conn, "matches", m.match["id"])["revision"] == revision and db.get(conn, "matches", m.match["id"])["kits"] == {}


def test_al_decir_un_equipo_el_otro_es_el_grupo_que_queda(conn, make, call):
    m = make.match()
    a = analysed(conn, m, GENTE)
    path = f"/matches/{m.match['id']}/shirts"
    seen = call("GET", path)
    assert [g["side"] for g in seen["groups"]] == [None] * 4 and team_of(conn, a.ids) == [None] * 6      # nadie ha dicho ningún color
    key = {g["hex"]: g["key"] for g in seen["groups"]}
    got = call("PUT", path, home={"group": key["#e1e1e1"]})
    assert got["kits"] == {"home": {"shirt": "#e1e1e1"}, "away": {"shirt": "#cd3c28"}} and got["confirmed"]
    assert team_of(conn, a.ids)[:4] == [m.away["id"]] * 2 + [m.home["id"]] * 2
    assert call("PUT", path, 422, home={"group": key["#e1e1e1"]}, away={"group": key["#e1e1e1"]})["error"]["code"] == "misma_camiseta"
    assert call("PUT", path, 409, home={"group": "0-ffffff"})["error"]["code"] == "camisetas_cambiadas"
    # Guardar lo mismo no es un cambio.
    steps = len(call("GET", f"/matches/{m.match['id']}/history"))
    call("PUT", path, home={"group": key["#e1e1e1"]}, away={"group": key["#cd3c28"]})
    assert len(call("GET", f"/matches/{m.match['id']}/history")) == steps


def test_camisetas_que_no_se_ven_en_el_video_se_dicen(conn, make, call):
    m = make.match()
    a = analysed(conn, m, GENTE)
    got = call("PUT", f"/matches/{m.match['id']}/shirts", home={"shirt": "#3060ff"}, away={"shirt": "#30c0ff"})
    assert got["status"] == "unclear" and "no se parecen" in got["reason"] and team_of(conn, a.ids) == [None] * 6


def test_sin_dos_equipos_claros_se_dice(conn, make, call):
    m = make.match()
    analysed(conn, m, [("player", ROJO, 0, .9)], [{"cluster": 0, "rgb": [*ROJO], "presence": 7.0, "kind": "team"}])
    got = call("GET", f"/matches/{m.match['id']}/shirts")
    assert got["status"] == "unclear" and not got["similar"] and "No se ven dos equipos" in got["reason"]
    assert call("POST", f"/matches/{m.match['id']}/shirts/swap", 409)["error"]["code"] == "sin_camisetas"


# ── Parecidas ────────────────────────────────────────────────────────────────────────────────

CELESTE, GRIS = [(150, 190, 215), (154, 192, 214), (147, 188, 218), (151, 191, 212)], [(188, 192, 196), (192, 195, 197), (186, 190, 197), (190, 193, 192)]
JUNTOS = [{"cluster": 0, "rgb": [168, 191, 206], "presence": 19.0, "kind": "team"}]


def test_parecidas_se_separan_con_ejemplos(conn, make, call):
    m = make.match()
    a = analysed(conn, m, [("player", c, 0, None) for c in CELESTE + GRIS])
    db.update(conn, "analysis_runs", a.run["id"], {"stats": {"groups": JUNTOS}})
    path, home, away = f"/matches/{m.match['id']}/shirts", m.home["id"], m.away["id"]
    seen = call("GET", path)
    assert seen["similar"] and seen["status"] == "unclear" and "Señala" in seen["reason"] and team_of(conn, a.ids) == [None] * 8
    key = seen["groups"][0]["key"]
    # Decir que el único grupo es el local no convierte en suyos a los dos equipos.
    got = call("PUT", path, home={"group": key})
    assert not got["confirmed"] and team_of(conn, a.ids) == [None] * 8

    examples = [{**a.point(i), "side": "home" if i < 4 else "away"} for i in (0, 1, 4, 5)]
    got = call("PUT", path, home={"group": key}, examples=examples)
    assert got["similar"] and got["confirmed"] and got["status"] == "ready"
    assert team_of(conn, a.ids) == [home] * 4 + [away] * 4      # también los que no se han señalado
    assert all(0 < db.get(conn, "tracks", i)["team_conf"] < 1 for i in a.ids)
    # Los ejemplos van con su camiseta al darles la vuelta, y se van si se quitan.
    call("POST", f"{path}/swap")
    assert team_of(conn, a.ids) == [away] * 4 + [home] * 4
    call("PUT", path, examples=[])
    assert team_of(conn, a.ids) == [None] * 8 and {db.get(conn, "tracks", i)["team_conf"] for i in a.ids} == {None}


def test_si_ni_con_ejemplos_se_distinguen_no_se_fuerza(conn, make, call):
    m = make.match()
    mixed = [(186, 190, 196), (190, 194, 198), (187, 192, 195), (189, 190, 197)]
    a = analysed(conn, m, [("player", c, 0, None) for c in mixed])
    db.update(conn, "analysis_runs", a.run["id"], {"stats": {"groups": [{**JUNTOS[0], "rgb": [188, 192, 196]}]}})
    path = f"/matches/{m.match['id']}/shirts"
    got = call("PUT", path, home={"group": call("GET", path)["groups"][0]["key"]}, examples=[{**a.point(i), "side": "home" if i % 2 else "away"} for i in range(4)])
    assert got["similar"] and not got["confirmed"] and got["status"] == "unclear" and "Ni con los jugadores" in got["reason"]
    assert team_of(conn, a.ids) == [None] * 4
    # Queda decir quién es cada uno: el equipo de esa pista es el de su jugador, y el de las demás sigue sin saberse.
    who = make.player(m.project_id, "Bea", team_id=m.home["id"])
    call("POST", f"/assets/{m.asset['id']}/identity", 201, track_id=a.ids[0], player_id=who["id"])
    assert team_of(conn, a.ids)[1:] == [None] * 3


def test_un_ejemplo_malo_no_se_guarda_a_medias(conn, make, call):
    m = make.match()
    a = analysed(conn, m, GENTE)
    other = make.match()
    r = call("PUT", f"/matches/{m.match['id']}/shirts", 422, home={"shirt": "#cd3c28"}, examples=[{**a.point(0), "asset_id": other.asset["id"], "side": "home"}])
    assert r["error"]["code"] == "video_de_otro_partido" and db.get(conn, "matches", m.match["id"])["kits"] == {}
