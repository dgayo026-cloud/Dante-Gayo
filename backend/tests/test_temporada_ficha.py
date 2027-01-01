"""Ficha de temporada, equipo, calendario, comparación y archivo, con partidos sembrados y cuentas hechas a mano."""

from __future__ import annotations

import csv
import io
import re
from pathlib import Path

import pytest
from metricas_ayudas import FULL, Match, at, match_with_player
from test_metricas_api import fields

from entrelineas import db
from entrelineas.domain import season
from entrelineas.metrics import engine

LEAGUE = {"season": "2026-27", "competition": "Juvenil Primera", "group_name": "Grup 7", "competition_kind": "league"}


def call(client, method: str, path: str, body=None, status: int = 200):
    r = client.request(method, f"/api{path}", json=body)
    assert r.status_code == status, r.text
    return r.json() if r.content else None


def get(client, path: str):
    return call(client, "GET", path)


def metric(where: dict | list, id_: str) -> dict:
    return next(m for m in (where if isinstance(where, list) else where["metrics"]) if m["id"] == id_)


def value(where: dict | list, id_: str):
    return metric(where, id_)["value"]


def numbered(conn, m: Match, **patch) -> None:
    db.update(conn, "participations", db.one(conn, "SELECT id FROM participations WHERE match_id=? AND player_id=?", (m.id, m.player["id"]))["id"], patch)


@pytest.fixture
def three(conn, make):
    """Tres jornadas del mismo jugador: entera con el 8, media parte a medio revisar con el 14, y otra sin vídeo.

    J1: 4 pases (3 bien), 3 recepciones (miró en una, no en otra, y una no se ve), 90 min jugados y revisados.
    J2: 2 pases (1 bien) y 1 recepción sin contestar, 45 min jugados y 30 revisados.
    J3: constan 90 min y no hay vídeo."""
    first = match_with_player(conn, make, stints=FULL, title="Jornada 1", date="2026-09-20", matchday=1, **LEAGUE)
    for i, outcome in enumerate(("success", "success", "success", "incomplete")):
        first.tag("pass", at(1, 5 + i), outcome)
    for i, scan in enumerate(("yes", "no", "unknown")):
        first.tag("reception", at(2, 5 + i), "success", attrs={"scan": scan})
    first.review_all()
    numbered(conn, first, number=8, starter=True, position_label="Mediocentro")
    kw = {"project_id": first.s.project_id, "player": first.player}
    second = match_with_player(conn, make, stints=(("h1", 0, None),), title="Jornada 2", date="2026-09-27", matchday=2, **kw, **LEAGUE)
    second.tag("pass", at(1, 5), "success")
    second.tag("pass", at(1, 6), "incomplete")
    second.tag("reception", at(1, 7), "success")
    second.review(at(1, 0), at(1, 30))
    numbered(conn, second, number=14, starter=False, position_label="Interior")
    third = match_with_player(conn, make, minutes=90, title="Jornada 3", date="2026-10-04", matchday=3, **kw, **LEAGUE)
    db.delete(conn, "video_assets", third.asset)
    return first, second, third


# ── Ficha ────────────────────────────────────────────────────────────────────────────────────


def test_la_temporada_de_un_jugador(conn, client, three):
    first, second, third = three
    s = get(client, f"/players/{first.player['id']}/season?season=2026-27")
    assert set(s) == fields("PlayerSeason") and set(s["counts"]) == {"matches", "called", "played", "starts", "reviewed", "partial", "without_video",
                                                                     "played_min", "played_known_in", "visible_min",
                                                                    "reviewed_min", "positions"}
    for r in s["matches"]:
        assert (set(r), set(r["coverage"]), set(r["exposure"])) == (fields("SeasonMatchRow"), fields("Coverage"), fields("Exposure"))
    assert s["filters"] == {"season": "2026-27"}
    c = s["counts"]
    assert (c["matches"], c["played"], c["called"], c["starts"], c["without_video"]) == (3, 3, 3, 1, 1)
    assert (c["played_min"], c["played_known_in"], c["reviewed_min"], c["visible_min"]) == (225, 3, 120, None)
    assert (c["reviewed"], c["partial"]) == (0, 2)          # revisado lo marca la persona
    assert sorted((p["label"], p["n"]) for p in c["positions"]) == [("Centrocampista", 1), ("Interior", 1), ("Mediocentro", 1)]
    # Lo de aquel día sale del partido.
    assert [(r["matchday"], r["number"], r["starter"], r["played"], r["venue"], r["rival_name"], r["state"]) for r in s["matches"]] == [
        (1, 8, True, True, "home", "Visitante", "to_review"), (2, 14, False, True, "home", "Visitante", "to_review"),
                                                                                                                                        (3, None, None, True,
                                                                                                                                         "home", "Visitante",
                                                                                                                                         "none")]
    assert [r["coverage"]["reviewed_min"] for r in s["matches"]] == [90, 30, 0] and [r["coverage"]["scope_min"] for r in s["matches"]] == [90, 45, 90]
    blind = s["matches"][2]["coverage"]
    assert blind["ratio"] is None and blind["explanation"] == "No hay vídeo de este partido. Constan 90 min jugados que no se han podido observar."
    # 4 de 6 pases, y 6 pases en los 120 minutos vistos de 225.
    t = s["totals"]
    assert (value(t, "passes"), value(t, "passes_completed"), value(t, "pass_pct")) == (6, 4, 66.6667)
    passes = metric(t, "passes")
    assert (passes["rate"]["value"], passes["coverage"]["observed_min"], passes["coverage"]["scope_min"]) == (4.5, 120, 225)
    assert (metric(t, "scan_pct")["numerator"], metric(t, "scan_pct")["denominator"], value(t, "scan_pct")) == (1, 2, 50)
    # Cero observado en la primera, y falta de dato en la que no tiene vídeo.
    assert [(value(r, "recoveries"), metric(r, "recoveries")["status"]) for r in s["matches"]] == [(0, "zero"), (0, "partial"), (None, "pending")]
    assert [r["before_receiving"] for r in s["matches"]] == [{"reviewed": 3, "total": 3}, {"reviewed": 0, "total": 1}, None]
    assert [len(metric(r, "passes")["event_ids"]) for r in s["matches"]] == [4, 2, 0]
    assert {e for r in s["matches"] for e in metric(r, "passes")["event_ids"]} == set(metric(t, "passes")["event_ids"])


def test_corregir_una_accion_cambia_el_total_a_la_siguiente(conn, client, three):
    first, second, _ = three
    path = f"/players/{first.player['id']}/season"
    assert value(get(client, path)["totals"], "pass_pct") == 66.6667
    wrong = db.one(conn, "SELECT id FROM events WHERE match_id=? AND outcome='incomplete'", (second.id,))["id"]
    call(client, "PATCH", f"/events/{wrong}", {"outcome": "success"})
    after = get(client, path)
    assert (value(after["totals"], "passes_completed"), value(after["totals"], "pass_pct")) == (5, 83.3333)
    assert [value(r, "passes_completed") for r in after["matches"]] == [3, 2, None]
    # Y lo mismo con sus minutos: si jugó los 90, los 30 revisados son de 90.
    part = db.one(conn, "SELECT id FROM participations WHERE match_id=?", (second.id,))["id"]
    call(client, "PATCH", f"/participations/{part}", {"stints": [{"period_id": second.s.h1["id"], "start_s": 0},
                                                                 {"period_id": second.s.h2["id"], "start_s": 0}]})
    again = get(client, path)
    assert again["counts"]["played_min"] == 270 and again["matches"][1]["coverage"]["scope_min"] == 90


def test_abrir_cinco_veces_no_recalcula(conn, client, monkeypatch, three):
    first, *_ = three
    calls = []
    real = engine.load
    monkeypatch.setattr(engine, "load", lambda *a, **kw: calls.append(1) or real(*a, **kw))
    for _ in range(5):
        get(client, f"/players/{first.player['id']}/season?season=2026-27")
        get(client, f"/teams/{first.home}/season")
    opened = len(calls)
    for _ in range(3):
        get(client, f"/players/{first.player['id']}/season?season=2026-27")
        get(client, f"/teams/{first.home}/season")
    assert len(calls) == opened
    call(client, "PATCH", f"/players/{first.player['id']}", {"name": "Otro nombre"})
    get(client, f"/players/{first.player['id']}/season?season=2026-27")
    assert len(calls) > opened


def test_lo_desconocido_no_se_convierte_en_cero(conn, client, make):
    m = match_with_player(conn, make, title="Sin nada apuntado")
    c = get(client, f"/players/{m.player['id']}/season")["counts"]
    assert (c["matches"], c["played"], c["called"], c["starts"], c["played_min"], c["played_known_in"]) == (1, 0, None, None, None, 0)
    numbered(conn, m, played=False)
    season = get(client, f"/players/{m.player['id']}/season")
    row = season["matches"][0]
    assert (season["counts"]["called"], season["counts"]["played"], row["played"], row["exposure"]["played_min"]) == (1, 0, False, 0)
    assert value(row, "passes") is None
    assert metric(row, "passes")["reason"] == row["coverage"]["explanation"] == "Consta que no llegó a jugar, así que no entra en el cálculo."


def test_un_jugador_sin_partidos_tiene_ficha(client, make):
    p = make.player(make.project()["id"], "Nuevo")
    s = get(client, f"/players/{p['id']}/season")
    assert s["matches"] == [] and s["counts"]["matches"] == 0 and value(s["totals"], "passes") is None


# ── Estado y cobertura ───────────────────────────────────────────────────────────────────────


def test_estado_de_cada_partido(conn, client, make, three):
    first, second, third = three
    fresh = match_with_player(conn, make, project_id=first.s.project_id, player=first.player, title="Recién importado", date="2026-10-11")
    path = f"/players/{first.player['id']}/season"

    def states() -> list[str]:
        return [r["state"] for r in get(client, path)["matches"]]

    assert states() == ["to_review", "to_review", "none", "imported"]
    job = db.insert(conn, "jobs", {"match_id": fresh.id, "asset_id": fresh.asset, "kind": "tracking", "status": "queued", "payload": {}})
    assert states()[3] == "analysing"
    db.update(conn, "jobs", job["id"], {"kind": "ingest"})          # preparar el vídeo no es analizarlo: eso hay que pedirlo
    assert states()[3] == "preparing"
    db.update(conn, "jobs", job["id"], {"status": "done"})
    db.insert(conn, "jobs", {"match_id": fresh.id, "asset_id": fresh.asset, "kind": "export_clip", "status": "running", "payload": {}})
    assert states()[3] == "imported"
    db.update(conn, "matches", fresh.id, {"review_state": "ready"})
    db.update(conn, "matches", third.id, {"review_state": "ready"})
    s = get(client, path)
    assert states() == ["to_review", "to_review", "none", "reviewed"] and s["counts"]["reviewed"] == 1
    # Marcado como revisado no quiere decir que haya minutos revisados.
    assert s["matches"][3]["coverage"]["reviewed_min"] == 0
    assert s["matches"][3]["coverage"]["explanation"] == "Marcado como revisado, pero sin ningún minuto revisado. " \
        "No consta cuánto jugó: se compara con la duración de las partes."


def test_la_cobertura_es_de_todas_las_familias_principales_a_la_vez(conn, client, make):
    """Pases los 90, y todo lo demás solo 20: el partido está revisado 20 min, no 90."""
    m = match_with_player(conn, make, stints=FULL)
    m.review_all("pass")
    m.review(at(1, 0), at(1, 20), "participation", "attack", "defence")
    c = get(client, f"/players/{m.player['id']}/season")["matches"][0]["coverage"]
    assert (c["reviewed_min"], c["scope_min"], c["recorded_min"]) == (20, 90, 90) and c["explanation"] == "Por separado: pase 90 min."


def test_un_montaje_revisado_lo_dice_en_su_fila(conn, client, make):
    m = match_with_player(conn, make, stints=FULL)
    db.update(conn, "video_assets", m.asset, {"material": "speedrun"})
    conn.execute("UPDATE segments SET period_start_s=NULL WHERE match_id=?", (m.id,))

    def says() -> str:
        return get(client, f"/players/{m.player['id']}/season")["matches"][0]["coverage"]["explanation"]

    assert says() == "Sin ningún minuto con todo lo principal revisado."
    call(client, "POST", f"/matches/{m.id}/coverage", {"asset_id": m.asset, "scope": "all", "player_id": None, "team_id": None, "families": ["*"],
                                                       "t_start": 0, "t_end": 6600}, status=201)
    assert says() == "Hay tramos revisados, pero el vídeo es un montaje sin minuto de partido: no se puede medir. Escribe con qué minuto empieza cada tramo."


# ── Filtros ──────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def moved(conn, make, three):
    """Además de las tres jornadas, un partido de copa que jugó con el otro equipo, fuera de casa y de lateral, y un entrenamiento."""
    first, *_ = three
    rival = make.team(first.s.project_id, "Norte B")
    cup = match_with_player(conn, make, project_id=first.s.project_id, player=first.player, stints=FULL, title="Copa", date="2027-02-01", role="full_back",
                            season="2026-27", competition="Copa",
                            competition_kind="cup")
    numbered(conn, cup, team_id=cup.away)
    db.update(conn, "matches", cup.id, {"home_team_id": rival["id"]})
    training = match_with_player(conn, make, project_id=first.s.project_id, player=first.player, title="Entreno", kind="training", season="2026-27")
    return cup, rival, training


def test_cada_filtro_mira_como_estuvo_en_ese_partido(client, three, moved):
    first, second, third = three
    cup, rival, _ = moved
    league = [first.id, second.id, third.id]

    def ids(query: str) -> list[str]:
        return [r["match"]["id"] for r in get(client, f"/players/{first.player['id']}/season?{query}")["matches"]]

    assert ids("") == [*league, cup.id]
    for query in ("competition=Copa", "kind=cup", f"rival_id={rival['id']}", "venue=away", f"team_id={cup.away}", "role=full_back", "from=2027-01-01"):
        assert ids(query) == [cup.id], query
    assert ids("group=Grup%207") == ids("venue=home") == ids("to=2026-12-31") == league
    assert ids("season=2025-26") == [] and ids("format=F7") == []
    assert ids(f"match_id={first.id}&match_id={cup.id}") == [first.id, cup.id]


def test_la_misma_temporada_escrita_de_otra_forma(conn, client, three):
    first, *_ = three
    db.update(conn, "matches", first.id, {"season": "2026/2027"})
    for season_ in ("2026-27", "2026/27"):
        assert get(client, f"/players/{first.player['id']}/season?season={season_}")["counts"]["matches"] == 3
    found = get(client, f"/season/options?project_id={first.s.project_id}&player_id={first.player['id']}")["seasons"]
    assert [(x["value"], x["n"]) for x in found] == [("2026-27", 3)]


def test_el_buscador_de_partidos_entiende_la_temporada_como_la_ficha(conn, client, make, three, league):
    """De ahí salen los partidos de «Elegir partidos»: escrita de otra forma, o tomada del encuentro si el partido no la dice."""
    first, second, third = three
    db.update(conn, "matches", first.id, {"season": "2026/2027"})
    db.update(conn, "matches", second.id, {"season": ""})
    db.insert(conn, "catalog_match_links", {"project_id": first.s.project_id, "fixture_id": league[1](2, "Tercero", "Local", "2026-09-27"), "match_id": second.id})
    other = match_with_player(conn, make, project_id=first.s.project_id, player=first.player, title="Otra temporada", season="2025-26")
    blank = match_with_player(conn, make, project_id=first.s.project_id, player=first.player, title="Sin temporada")
    for text in ("2026-27", "2026/27", "2026/2027"):
        who = f"player_id={first.player['id']}"
        offered = [m["id"] for m in get(client, f"/matches?project_id={first.s.project_id}&{who}&kind=match&season={text}")]
        counted = [r["match"]["id"] for r in get(client, f"/players/{first.player['id']}/season?season={text}")["matches"]]
        assert sorted(offered) == sorted(counted) == sorted([first.id, second.id, third.id]), text
    assert [m["id"] for m in get(client, "/matches?season=2025/2026")] == [other.id]
    assert blank.id in [m["id"] for m in get(client, "/matches")] and get(client, "/matches?season=2030-31") == []


def unmark(conn, match_id: str) -> None:
    """Como queda un partido recién importado. La aplicación sube la revisión en cada cambio; sin eso se vería lo guardado."""
    conn.execute("DELETE FROM segments WHERE match_id=?", (match_id,))
    conn.execute("UPDATE matches SET revision=revision+1 WHERE id=?", (match_id,))


NO_PARTS = "No están marcadas las partes en el vídeo: no se sabe qué minutos son los de la elegida."


@pytest.mark.parametrize("part", ["H1", "H2"])
def test_elegir_una_parte_no_tumba_la_temporada_si_un_partido_no_las_tiene_marcadas(conn, client, three, part):
    """Importar no marca las partes: ese partido sale sin dato y con su motivo, y los demás cuentan igual."""
    first, second, _ = three
    unmark(conn, second.id)
    s = get(client, f"/players/{first.player['id']}/season?part={part}")
    row = next(r for r in s["matches"] if r["match"]["id"] == second.id)
    assert value(s["totals"], "receptions") == (0 if part == "H1" else 3) and value(s["totals"], "passes") == (4 if part == "H1" else 0)
    assert value(row, "passes") is None and metric(row, "passes")["reason"] == row["coverage"]["explanation"] == NO_PARTS
    assert f"Jornada 2: {NO_PARTS[0].lower()}{NO_PARTS[1:]}" in s["totals"]["warnings"]
    team = get(client, f"/teams/{first.home}/season?part={part}")
    assert [r["match"]["id"] for r in team["matches"]] == [first.id]        # los demás sembrados son de otros equipos
    unmark(conn, first.id)
    team = get(client, f"/teams/{first.home}/season?part={part}")
    assert metric(team["matches"][0], "passes")["reason"] == NO_PARTS and value(team["totals"], "passes") is None
    for who in (f"player_id={first.player['id']}", f"team={first.home}"):
        r = client.get(f"/api/season/export.csv?{who}&part={part}")
        assert r.status_code == 200 and NO_PARTS in r.text
    # Sin elegir parte, el vídeo entero sigue contando.
    assert value(get(client, f"/players/{first.player['id']}/season")["totals"], "passes") == 6


def test_lo_propuesto_se_dice_y_no_cuenta(conn, client, three):
    first, *_ = three
    e = db.one(conn, "SELECT id FROM events WHERE match_id=? AND outcome='success' AND type='pass' LIMIT 1", (first.id,))["id"]
    db.update(conn, "events", e, {"review_status": "proposed"})
    s = get(client, f"/players/{first.player['id']}/season")
    passes = metric(s["matches"][0], "passes")
    assert (passes["value"], passes["proposed"]) == (3, 1) and value(s["totals"], "passes") == 5 and e not in passes["event_ids"]
    attack = next(a for a in get(client, f"/teams/{first.home}/season?match_id={first.id}")["attribution"] if a["family"] == "pass")
    assert attack["total"] == 3


def test_la_parte_y_el_rol_acotan_tambien_minutos_y_acciones(client, three):
    first, *_ = three
    s = get(client, f"/players/{first.player['id']}/season?part=H2&match_id={first.id}")
    assert value(s["totals"], "receptions") == 3 and value(s["totals"], "passes") == 0 and s["counts"]["played_min"] == 45


def test_un_filtro_desconocido_o_imposible_falla(client, three):
    pid = three[0].player["id"]
    for query in ("temporada=2026-27", "venue=neutral", "from=ayer", "role=10", "part=tercera", "date_from=2026-01-01"):
        r = client.get(f"/api/players/{pid}/season?{query}")
        assert r.status_code == 422 and r.json()["error"]["code"] == "datos_no_validos", query


def test_lo_que_queda_fuera_dice_por_que(conn, make, three, moved):
    first, second, _ = three
    cup, _, training = moved
    db.update(conn, "matches", second.id, {"season": ""})
    stranger = make.match(first.s.project_id, title="De otros").match["id"]
    who = {"project_id": first.s.project_id, "player_id": first.player["id"]}
    out = {o.match_id: (o.reason, o.asked) for o in season.select(conn, **who, filters={"season": "2026-27", "competition": "Juvenil Primera"}).excluded}
    assert out == {second.id: ("no tiene temporada apuntada", False), cup.id: ("es de otra competición", True),
                   training.id: ("no es un partido: es un entrenamiento o un vídeo suelto", True)}
    chosen = season.select(conn, **who, filters={"match_id": [first.id, stranger, "mat_borrado"]})
    assert chosen.ids == [first.id]
    assert {o.match_id: o.reason for o in chosen.excluded if not o.asked} == {stranger: "no consta que participara",
                                                                              "mat_borrado": "ya no está en la biblioteca"}


def test_las_opciones_salen_de_sus_partidos_y_dependen_de_lo_elegido(conn, client, make, three, moved):
    first, *_ = three
    cup, rival, _ = moved
    make.match(first.s.project_id, title="De otros", season="2020-21")
    base = f"/season/options?project_id={first.s.project_id}&player_id={first.player['id']}"
    o = get(client, base)
    assert set(o) == fields("SeasonOptions")
    assert o["seasons"] == [{"value": "2026-27", "label": "2026-27", "n": 4}]
    assert [(x["value"], x["n"]) for x in o["competitions"]] == [("Copa", 1), ("Juvenil Primera", 3)]
    assert [(x["label"], x["n"]) for x in o["kinds"]] == [("Liga", 3), ("Copa", 1)] and [x["label"] for x in o["roles"]] == ["Lateral", "Centrocampista"]
    assert {x["value"] for x in o["teams"]} == {first.home, cup.away} | {db.get(conn, "matches", m.id)["home_team_id"] for m in three[1:]} - {None}
    assert [x["label"] for x in o["parts"]] == ["1ª parte", "2ª parte"]
    only = get(client, f"{base}&season=2026-27&competition=Copa")
    assert only["groups"] == [] and [x["value"] for x in only["rivals"]] == [rival["id"]] and len(only["competitions"]) == 2
    assert get(client, f"{base}&season=2019-20")["competitions"] == []
    assert {x["value"] for x in get(client, f"/season/options?project_id={first.s.project_id}")["seasons"]} == {"2020-21", "2026-27"}


# ── Equipo ───────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def squad(conn, make):
    """Un equipo con dos jugadores: 3 pases de uno, 2 del otro y 1 que nadie sabe de quién es."""
    m = match_with_player(conn, make, stints=FULL, title="Jornada 1", date="2026-09-20", **LEAGUE)
    m.mate = make.player(m.s.project_id, "Nico Vega", role="winger", team_id=m.home)
    db.insert(conn, "participations", {"match_id": m.id, "player_id": m.mate["id"], "team_id": m.home, "number": 7, "role": "winger",
                                       "stints": [{"period_id": m.s.h1["id"], "start_s": 0, "end_s": None, "role": None}]})
    for i in range(3):
        m.tag("pass", at(1, 5 + i), "success")
    for i in range(2):
        m.tag("pass", at(1, 15 + i), "success", who=m.mate["id"])
    m.loose = m.tag("pass", at(1, 25), "incomplete", team=m.home)["id"]
    m.tag("pass", at(1, 30), "success", team=m.away)
    m.review_all(scope="all")
    return m


def test_el_total_del_equipo_no_es_la_suma_de_sus_jugadores(conn, client, squad):
    m = squad
    s = get(client, f"/teams/{m.home}/season")
    assert set(s) == fields("TeamSeason") and set(s["players"][0]) == {"player_id", "name", "number", "matches", "reviewed_min", "metrics"}
    assert (value(s["totals"], "passes"), value(s["totals"], "pass_pct")) == (6, 83.3333)
    assert [r for r in s["attribution"] if r["total"]] == [{"family": "pass", "label": "Pase", "total": 6, "attributed": 5, "unattributed": 1,
                                                            "event_ids": [m.loose]}]
    assert [(p["name"], p["number"], p["matches"], p["reviewed_min"], value(p, "passes")) for p in s["players"]] == [("Nico Vega", 7, 1, 45, 2),
                                                                                                                     ("Pablo Soler", None, 1, 90, 3)]
    assert (s["matches"][0]["number"], s["matches"][0]["role"], s["matches"][0]["played"], s["matches"][0]["venue"]) == (None, None, None, "home")
    for p in s["players"]:          # la fila de cada uno dice lo mismo que su ficha
        his = get(client, f"/players/{p['player_id']}/season?team_id={m.home}")
        assert his["counts"]["matches"] == p["matches"] and his["counts"]["reviewed_min"] == p["reviewed_min"]
        assert [value(his["totals"], i) for i in season.SEASON] == [value(p, i) for i in season.SEASON]


def test_pasar_una_accion_de_uno_a_otro_no_cambia_al_equipo(conn, client, squad):
    m = squad
    first = db.one(conn, "SELECT id FROM events WHERE match_id=? AND player_id=? ORDER BY t LIMIT 1", (m.id, m.player["id"]))["id"]
    call(client, "PATCH", f"/events/{first}", {"player_id": m.mate["id"]})
    s = get(client, f"/teams/{m.home}/season")
    assert value(s["totals"], "passes") == 6 and [value(p, "passes") for p in s["players"]] == [3, 2]


# ── Calendario ───────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def league(conn):
    """Un grupo del calendario con tres equipos, escrito a mano."""
    source = db.insert(conn, "catalog_sources", {"provider": "sintetico", "name": "Calendario sintético", "is_synthetic": True})["id"]
    photo = db.insert(conn, "catalog_snapshots", {"source_id": source, "version": "1", "consulted_at": "2026-09-01", "format": "csv", "sha256": "0" * 64})["id"]
    common = {"source_id": source, "snapshot_id": photo}
    group = db.insert(conn, "catalog_groups", {**common, "external_id": "g7", "season": "2026-27", "discipline": "F11", "competition": "Juvenil Primera",
                                               "competition_kind": "league", "name": "Grup 7"})["id"]
    entry = {}
    for name in ("Local", "Visitante", "Tercero"):
        club = db.insert(conn, "catalog_clubs", {**common, "external_id": name, "name": f"Club {name}"})["id"]
        entry[name] = db.insert(conn, "catalog_entries", {**common, "external_id": name, "group_id": group, "club_id": club, "name": name})["id"]
    db.update(conn, "catalog_groups", group, {"standings_on": "2026-09-28",
                                              "standings": [{"entry_id": entry["Local"], "position": 1, "played": 2, "won": 2, "drawn": 0, "lost": 0,
                                                             "goals_for": 5, "goals_against": 1,
                                                                                         "points": 6}]})

    def fixture(matchday: int, home: str, away: str, date: str | None, **kw) -> str:
        return db.insert(conn, "catalog_fixtures", {**common, "external_id": f"{matchday}-{home}-{away}", "group_id": group, "matchday": matchday, "date": date,
                                                    "time": "10:30",
                                                    "home_entry_id": entry[home], "away_entry_id": entry[away], **kw})["id"]

    return entry, fixture


def test_el_calendario_junta_encuentros_y_partidos(conn, client, make, league, three):
    first, second, _ = three
    entry, fixture = league
    project = first.s.project_id
    db.insert(conn, "catalog_team_links", {"project_id": project, "team_id": first.home, "entry_id": entry["Local"]})
    played = fixture(1, "Local", "Visitante", "2026-09-20", status="played", score_home=2, score_away=1)
    pending = fixture(2, "Tercero", "Local", "2026-09-27")
    undated = fixture(3, "Local", "Tercero", None, status="postponed")
    fixture(1, "Tercero", "Visitante", "2026-09-20")            # no es suyo
    db.insert(conn, "catalog_match_links", {"project_id": project, "fixture_id": played, "match_id": first.id})
    apart = make.match(project, title="Amistoso", date="2026-08-30").match["id"]
    db.update(conn, "matches", apart, {"home_team_id": None, "away_team_id": first.home, "own_side": "away"})

    c = get(client, f"/teams/{first.home}/calendar")
    assert set(c) == fields("TeamCalendar") and all(set(r) == fields("TeamCalendarRow") for r in c["rows"])
    assert [e["id"] for e in c["entries"]] == [entry["Local"]]
    assert [(r["matchday"], r["date"], r["venue"], r["rival_name"], r["state"], r["fixture"] and r["fixture"]["id"],
             r["match"] and r["match"]["id"]) for r in c["rows"]] == [
        (None, "2026-08-30", "away", "", "imported", None, apart),
        (1, "2026-09-20", "home", "Visitante", "to_review", played, first.id),
        (2, "2026-09-27", "away", "Tercero", "none", pending, None),
        (3, None, "home", "Tercero", "none", undated, None)]
    assert [r["coverage"] and r["coverage"]["reviewed_min"] for r in c["rows"]] == [0, 0, None, None]      # se revisó a un jugador, no al equipo
    assert c["group"]["name"] == "Grup 7" and c["standings"][0]["points"] == 6 and c["standings_on"] == "2026-09-28"
    # Un encuentro sin importar no es un partido: no aparece en la temporada del equipo ni en los recuentos.
    s = get(client, f"/teams/{first.home}/season")
    assert {r["match"]["id"] for r in s["matches"]} == {first.id, apart}
    assert [r["matchday"] for r in get(client, f"/teams/{first.home}/calendar?competition=Juvenil%20Primera&from=2026-09-21")["rows"]] == [2]
    assert [r["match"]["id"] for r in get(client, f"/teams/{first.home}/calendar?match_id={first.id}")["rows"]] == [first.id]
    assert [(x["value"], x["n"]) for x in get(client, f"/season/options?project_id={project}&team_id={first.home}")["seasons"]] == [("2026-27", 3)]


def test_el_partido_hereda_del_encuentro_lo_que_no_dice(conn, client, make, league):
    entry, fixture = league
    m = match_with_player(conn, make, stints=FULL, title="Sin rellenar")
    db.insert(conn, "catalog_match_links", {"project_id": m.s.project_id, "fixture_id": fixture(4, "Local", "Visitante", "2026-10-18"), "match_id": m.id})
    s = get(client, f"/players/{m.player['id']}/season?season=2026-27&group=Grup%207&kind=league&from=2026-10-01")
    assert [(r["match"]["id"], r["matchday"]) for r in s["matches"]] == [(m.id, 4)]


# ── Comparar ─────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def pair(conn, make):
    """Dos compañeros. Juntos: Pablo 4/8 en 90 min y Nico 5/6 en 45. Pablo tiene además otro partido: 7/7 en 45 min."""
    m = match_with_player(conn, make, stints=FULL, title="Juntos", date="2026-09-20", **LEAGUE)
    mate = make.player(m.s.project_id, "Nico Vega", role="midfielder", team_id=m.home)
    db.insert(conn, "participations", {"match_id": m.id, "player_id": mate["id"], "team_id": m.home,
                                       "stints": [{"period_id": m.s.h1["id"], "start_s": 0, "end_s": None, "role": None}]})
    for who, good, bad in ((m.player["id"], 4, 4), (mate["id"], 5, 1)):
        for i in range(good + bad):
            m.tag("pass", at(1, 1 + i), "success" if i < good else "incomplete", who=who)
    m.review_all(scope="all")
    alone = match_with_player(conn, make, project_id=m.s.project_id, player=m.player, stints=(("h1", 0, None),), title="Solo Pablo", date="2026-09-27",
                              **LEAGUE)
    for i in range(7):
        alone.tag("pass", at(1, 1 + i), "success")
    alone.review(at(1, 0), at(1, 45))
    return m, mate, alone


def compared(client, pair, **body) -> dict:
    m, mate, _ = pair
    return call(client, "POST", "/season/compare", {"player_ids": [m.player["id"], mate["id"]], "filters": {}, "mode": "common", **body})


def cells(data: dict, id_: str) -> list[dict]:
    return next(r for r in data["rows"] if r["metric_id"] == id_)["cells"]


def test_comparar_en_los_mismos_partidos(client, pair):
    m, mate, alone = pair
    c = compared(client, pair)
    assert set(c) == fields("SeasonCompare") | fields("CompareResult")
    assert [(u["player_id"], u["match_ids"], u["minutes"]) for u in c["used"]] == [(m.player["id"], [m.id], 90), (mate["id"], [m.id], 45)]
    assert [x["value"] for x in cells(c, "pass_pct")] == [50, 83.3333]
    assert [x["value"] for x in cells(c, "passes")] == [8, 6] and [x["rate"]["value"] for x in cells(c, "passes")] == [8, 12]
    assert c["excluded"] == [{"match_id": alone.id, "title": "Solo Pablo", "reason": "Nico Vega: no consta que jugara."}]
    row = next(r for r in c["rows"] if r["metric_id"] == "passes")
    assert not row["comparable"] or "tasa" in row["note"]           # con el doble de minutos, el total no se compara


def test_comparar_todos_sus_partidos(client, pair):
    m, mate, alone = pair
    c = compared(client, pair, mode="all")
    assert [(u["match_ids"], u["minutes"]) for u in c["used"]] == [([m.id, alone.id], 135), ([m.id], 45)]
    assert [x["value"] for x in cells(c, "pass_pct")] == [73.3333, 83.3333] and [x["rate"]["value"] for x in cells(c, "passes")] == [10, 12]
    assert c["excluded"] == []


def test_comparar_explica_lo_que_falta(conn, client, make, pair):
    m, mate, alone = pair
    part = db.one(conn, "SELECT id FROM participations WHERE match_id=? AND player_id=?", (m.id, mate["id"]))["id"]
    db.update(conn, "participations", part, {"played": False, "stints": []})
    conn.execute("UPDATE events SET review_status='rejected' WHERE player_id=?", (mate["id"],))
    c = compared(client, pair)
    assert all(u["match_ids"] == [] and u["minutes"] is None for u in c["used"]) and c["rows"] == []
    assert {x["title"]: x["reason"] for x in c["excluded"]} == {"Juntos": "Nico Vega: consta que no llegó a jugar.",
                                                                "Solo Pablo": "Nico Vega: no consta que jugara."}
    db.update(conn, "matches", alone.id, {"season": ""})
    c = compared(client, pair, mode="all", filters={"season": "2026-27"})
    assert [u["match_ids"] for u in c["used"]] == [[m.id], []]
    assert {x["title"]: x["reason"] for x in c["excluded"]} == {"Juntos": "Nico Vega: consta que no llegó a jugar.",
                                                                "Solo Pablo": "Pablo Soler: no tiene temporada apuntada."}


def test_comparar_una_parte_aparta_el_partido_que_no_las_tiene_marcadas(conn, client, pair):
    m, mate, alone = pair
    unmark(conn, m.id)
    c = compared(client, pair, filters={"part": "H1"})
    assert [u["match_ids"] for u in c["used"]] == [[], []] and c["rows"] == []
    assert {x["title"]: x["reason"] for x in c["excluded"]} == {"Juntos": NO_PARTS, "Solo Pablo": "Nico Vega: no consta que jugara."}
    c = compared(client, pair, mode="all", filters={"part": "H1"})
    assert [u["match_ids"] for u in c["used"]] == [[alone.id], []]
    assert c["excluded"] == [{"match_id": m.id, "title": "Juntos", "reason": NO_PARTS}]
    assert [u["match_ids"] for u in compared(client, pair)["used"]] == [[m.id], [m.id]]


def test_el_motivo_no_depende_del_orden(conn, client, make, pair):
    """Tres jugadores: el partido que solo es de uno, y sin temporada, se explica igual los pongas como los pongas."""
    m, mate, alone = pair
    third = make.player(m.s.project_id, "Tercero")
    db.update(conn, "matches", alone.id, {"season": ""})
    ids = [m.player["id"], mate["id"], third["id"]]
    a, b = (call(client, "POST", "/season/compare", {"player_ids": order, "mode": "common", "filters": {"season": "2026-27"}})["excluded"]
            for order in (ids, ids[::-1]))
    assert a == b == [{"match_id": m.id, "title": "Juntos", "reason": "Tercero: no consta que jugara."},
                      {"match_id": alone.id, "title": "Solo Pablo", "reason": "Pablo Soler: no tiene temporada apuntada."}]


def test_comparar_mezclando_roles_se_avisa_en_cada_fila(conn, client, pair):
    m, mate, alone = pair
    part = db.one(conn, "SELECT id FROM participations WHERE match_id=?", (alone.id,))["id"]
    db.update(conn, "participations", part, {"role": "winger"})
    row = next(r for r in compared(client, pair, mode="all")["rows"] if r["metric_id"] == "pass_pct")
    assert not row["comparable"] and row["note"].startswith("Pablo Soler: mezcla partidos en roles distintos.")
    assert next(r for r in compared(client, pair, mode="all",
                                    filters={"role": "midfielder"})["rows"] if r["metric_id"] == "pass_pct")["cells"][0]["value"] == 50


def test_comparar_pide_de_dos_a_ocho_jugadores_distintos(client, make, pair):
    m, *_ = pair
    a, far = m.player["id"], make.player(make.project()["id"], "Lejos")["id"]
    for ids, code in (([a], "datos_no_validos"), ([a, a], "jugador_repetido"), ([a, far], "proyectos_distintos"), ([a] * 9, "datos_no_validos")):
        r = client.post("/api/season/compare", json={"player_ids": ids, "mode": "all", "filters": {}})
        assert r.status_code == 422 and r.json()["error"]["code"] == code
    assert client.post("/api/season/compare", json={"player_ids": [a, a], "mode": "all", "filters": {"temporada": "x"}}).status_code == 422


# ── Archivo ──────────────────────────────────────────────────────────────────────────────────


def table(text: str) -> tuple[list[list[str]], list[dict[str, str]]]:
    assert text.startswith("\ufeff")
    lines = list(csv.reader(io.StringIO(text[1:]), delimiter=";"))
    cut = lines.index([])
    return lines[:cut], [dict(zip(lines[cut + 1], row, strict=True)) for row in lines[cut + 2:]]


def test_exportar_con_filtros_y_procedencia(conn, client, three, moved):
    first, second, third = three
    db.update(conn, "matches", first.id, {"title": "=Jornada 1"})
    pid = first.player["id"]
    r = client.get(f"/api/season/export.csv?player_id={pid}&season=2026-27&competition=Juvenil%20Primera")
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store" and "Soler" not in r.headers["content-disposition"]
    head, rows = table(r.text)
    said = {x[0]: x[1] for x in head}
    assert said["Filtros"] == "Temporada: 2026-27; Competición: Juvenil Primera" and said["Jugador"] == "Pablo Soler"
    assert [x[1] for x in head if x[0] == "Entra"] == ["'=Jornada 1", "Jornada 2", "Jornada 3"]
    assert {x[1]: x[4] for x in head if x[0] == "No entra"} == {"Copa": "es de otra competición",
                                                                "Entreno": "no es un partido: es un entrenamiento o un vídeo suelto"}
    pct = [x for x in rows if x["id"] == "pass_pct"]
    assert [(x["fila"], x["dorsal"], x["numerador"], x["denominador"], x["valor"], x["estado"]) for x in pct] == [
        ("partido", "8", "3", "4", "75,0", "ok"), ("partido", "14", "1", "2", "50,0", "partial"), ("partido", "", "", "", "", "pending"),
                                                                                                                  ("total", "", "4", "6", "66,6667", "partial")]
    total = next(x for x in rows if x["fila"] == "total" and x["id"] == "passes")
    assert (total["minutos_observados"], total["minutos_del_ambito"], total["tasa"], total["partido"]) == ("120,0", "225,0", "4,5", "3 partidos")
    assert {x["revision_origen"] for x in rows if x["partido"] == "Jornada 2"} == {str(db.get(conn, "matches", second.id)["revision"])}


def test_exportar_varios_jugadores_o_un_equipo(client, make, pair):
    m, mate, _ = pair
    _, rows = table(client.get(f"/api/season/export.csv?player_id={m.player['id']}&player_id={mate['id']}").text)
    assert {(x["sujeto"], x["valor"]) for x in rows if x["fila"] == "total" and x["id"] == "passes"} == {("Pablo Soler", "15"), ("Nico Vega", "6")}
    _, rows = table(client.get(f"/api/season/export.csv?team={m.home}").text)
    assert [x["valor"] for x in rows if x["fila"] == "total" and x["id"] == "passes"] == ["14"]
    for query in ("", f"?team={m.home}&player_id={mate['id']}"):
        assert client.get(f"/api/season/export.csv{query}").json()["error"]["code"] == "sin_sujeto"


# ── Contrato con la página ───────────────────────────────────────────────────────────────────


def test_los_totales_traen_lo_que_la_pagina_destaca():
    """La página elige por posición qué cifras enseña arriba. Si allí se añade una y aquí no, saldría vacía."""
    source = (Path(__file__).resolve().parents[2] / "frontend/src/features/stats/value.ts").read_text(encoding="utf-8")
    block = re.search(r"HIGHLIGHTS[^=]*= \{(.*?)\n\}", source, re.S)[1]
    shown = {role: tuple(re.findall(r"'(\w+)'", ids)) for role, ids in re.findall(r"(\w+): \[(.*?)\]", block, re.S)}
    assert {k: v for k, v in shown.items() if k in season.HIGHLIGHTS} == season.HIGHLIGHTS
