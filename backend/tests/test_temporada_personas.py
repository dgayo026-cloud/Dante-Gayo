"""Personas a lo largo de la temporada: qué partidos son de cada una, qué se conserva al cambiar su ficha y cómo se unen dos fichas de la misma."""

from __future__ import annotations

import json

import pytest
from metricas_ayudas import FULL, at, match_with_player
from test_metricas_api import fields

from entrelineas import db, journal
from entrelineas.domain import people


def call(client, method: str, path: str, body=None, status: int = 200):
    r = client.request(method, f"/api{path}", json=body)
    assert r.status_code == status, r.text
    return r.json() if r.content else None


def get(client, path: str):
    return call(client, "GET", path)


def error(client, method: str, path: str, body=None) -> tuple[int, str]:
    r = client.request(method, f"/api{path}", json=body)
    return r.status_code, r.json()["error"]["code"]


def value(season: dict, id_: str):
    return next(m["value"] for m in season["totals"]["metrics"] if m["id"] == id_)


@pytest.fixture
def m(conn, make):
    """Un partido con 3 recuperaciones de su jugador, los 90 minutos jugados y revisados."""
    m = match_with_player(conn, make, stints=FULL, title="Jornada 1", date="2026-09-20", season="2026-27")
    for i in range(3):
        m.tag("recovery", at(1, 5 + i))
    m.review_all()
    return m


# ── Sus partidos ─────────────────────────────────────────────────────────────────────────────


def test_sus_partidos_son_los_mismos_en_la_lista_la_ficha_y_la_biblioteca(conn, client, make, m):
    pid, project = m.player["id"], m.s.project_id
    acted = make.match(project, title="Con acciones y sin alineación").match
    main = make.match(project, title="Principal", main_player_id=pid).match
    proposed = make.match(project, title="Solo propuesto").match
    training = make.match(project, title="Entrenamiento", kind="training", main_player_id=pid).match
    for match, status in ((acted, "confirmed"), (proposed, "proposed")):
        db.insert(conn, "events", {"match_id": match["id"], "family": "pass", "type": "pass", "t": 100.0, "player_id": pid, "review_status": status,
                                   "source": "auto"})
    his = {m.id, acted["id"], main["id"]}
    season = get(client, f"/players/{pid}/season")
    assert {r["match"]["id"] for r in season["matches"]} == his and season["counts"]["matches"] == 3
    assert {x["id"] for x in get(client, f"/matches?player_id={pid}&kind=match")} == his
    assert {x["id"] for x in get(client, f"/matches?player_id={pid}")} == his | {training["id"]}      # la biblioteca también enseña los entrenamientos
    assert get(client, f"/players?project_id={project}")[0]["n_matches"] == 3 == season["player"]["n_matches"]
    assert {r["match"]["id"] for r in get(client, f"/players/{pid}/profile")["matches"]} == his


# ── Historial ────────────────────────────────────────────────────────────────────────────────


def test_cambiar_la_ficha_no_cambia_los_partidos_de_antes(conn, client, make):
    """Lo que en un partido estaba en blanco venía de la ficha: al cambiarla se queda como estaba. Lo apuntado en el partido no se toca."""
    m = match_with_player(conn, make, stints=FULL, title="Jornada 1", date="2026-09-20")
    pid = m.player["id"]
    db.update(conn, "players", pid, {"default_number": 8, "position_label": "Mediocentro"})
    part = db.one(conn, "SELECT * FROM participations WHERE match_id=?", (m.id,))
    db.update(conn, "participations", part["id"], {"team_id": None, "role": None, "number": 15, "position_label": ""})
    m.tag("recovery", at(1, 5))
    m.review_all()
    before, revision, step = get(client, f"/players/{pid}/season"), db.get(conn, "matches", m.id)["revision"], journal.next_steps(conn, m.id)
    # En otro partido tiene una acción y nadie lo puso en la lista.
    loose = make.match(m.s.project_id, title="Jornada 2", date="2026-09-27")
    db.update(conn, "matches", loose.match["id"], {"home_team_id": m.home})
    db.insert(conn, "events", {"match_id": loose.match["id"], "family": "defence", "type": "recovery", "t": at(1, 5), "asset_id": loose.asset["id"],
                               "player_id": pid})
    new_team = make.team(m.s.project_id, "Otro club")
    call(client, "PATCH", f"/players/{pid}", {"team_id": new_team["id"], "role": "forward", "default_number": 9, "position_label": "Punta"})
    after = db.one(conn, "SELECT * FROM participations WHERE match_id=?", (m.id,))
    assert (after["team_id"], after["role"], after["number"], after["position_label"]) == (m.home, "midfielder", 15, "Mediocentro")
    created = db.one(conn, "SELECT * FROM participations WHERE match_id=?", (loose.match["id"],))
    assert (created["team_id"], created["role"], created["number"], created["position_label"], created["played"]) == (m.home, "midfielder", 8, "Mediocentro",
                                                                                                                      None)
    season = get(client, f"/players/{pid}/season?match_id={m.id}")
    row, old = season["matches"][0], before["matches"][0]
    assert {k: row[k] for k in ("team_id", "role", "number", "venue", "exposure", "metrics")} == {k: old[k] for k in ("team_id", "role", "number", "venue",
                                                                                                                      "exposure", "metrics")}
    assert value(get(client, f"/teams/{m.home}/season?match_id={m.id}"), "recoveries") == 1
    # Las cifras son las mismas, así que ni sube la revisión ni gasta un paso de deshacer.
    assert db.get(conn, "matches", m.id)["revision"] == revision and journal.next_steps(conn, m.id) == step
    assert season["player"]["role"] == "forward"


@pytest.mark.parametrize("main", [False, True])
def test_se_conserva_aunque_no_este_en_la_lista(conn, client, make, main):
    """Con acciones y sin alineación, sea o no el jugador principal, aquel partido sigue siendo con su equipo y su rol de entonces."""
    s = make.match(title="Sin lista")
    p = make.player(s.project_id, "Pablo Soler", role="midfielder", team_id=s.home["id"])
    db.insert(conn, "events", {"match_id": s.match["id"], "family": "defence", "type": "recovery", "t": at(1, 5), "asset_id": s.asset["id"],
                               "player_id": p["id"]})
    if main:
        db.update(conn, "matches", s.match["id"], {"main_player_id": p["id"]})
    call(client, "PATCH", f"/players/{p['id']}", {"team_id": make.team(s.project_id, "Otro club")["id"], "role": "forward"})
    season = get(client, f"/players/{p['id']}/season")
    row = season["matches"][0]
    assert (row["team_id"], row["role"], row["venue"], value(season, "recoveries")) == (s.home["id"], "midfielder", "home", 1)


def test_lo_que_no_cambia_en_la_ficha_no_se_apunta_en_los_partidos(conn, client, m):
    part = db.one(conn, "SELECT * FROM participations WHERE match_id=?", (m.id,))
    db.update(conn, "participations", part["id"], {"role": None})
    call(client, "PATCH", f"/players/{m.player['id']}", {"name": "Pablo S.", "role": "midfielder"})
    assert db.get(conn, "participations", part["id"])["role"] is None


def test_corregir_el_equipo_de_un_partido_lleva_sus_acciones_en_el_mismo_paso(conn, client, m):
    part = db.one(conn, "SELECT * FROM participations WHERE match_id=?", (m.id,))
    e = db.one(conn, "SELECT id FROM events WHERE match_id=? LIMIT 1", (m.id,))
    db.update(conn, "events", e["id"], {"team_id": None})
    team = {side: f"/teams/{t}/season" for side, t in (("home", m.home), ("away", m.away))}
    assert [value(get(client, team[s]), "recoveries") for s in team] == [3, None]
    call(client, "PATCH", f"/participations/{part['id']}", {"team_id": m.away})
    assert [r["team_id"] for r in db.rows(conn, "SELECT team_id FROM events WHERE match_id=?", (m.id,))] == [m.away] * 3
    assert [value(get(client, team[s]), "recoveries") for s in team] == [None, 3]
    season = get(client, f"/players/{m.player['id']}/season")
    assert value(season, "recoveries") == 3 and season["matches"][0]["venue"] == "away"
    call(client, "POST", f"/matches/{m.id}/undo")
    assert db.get(conn, "participations", part["id"])["team_id"] == m.home
    assert [r["team_id"] for r in db.rows(conn, "SELECT team_id FROM events WHERE match_id=? ORDER BY team_id", (m.id,))] == [None, m.home, m.home]


def test_lo_apuntado_a_otro_equipo_a_mano_no_se_mueve(conn, client, make, m):
    third = make.team(m.s.project_id, "Cedido a")
    part = db.one(conn, "SELECT * FROM participations WHERE match_id=?", (m.id,))
    e = db.one(conn, "SELECT id FROM events WHERE match_id=? LIMIT 1", (m.id,))
    db.update(conn, "events", e["id"], {"team_id": third["id"]})
    call(client, "PATCH", f"/participations/{part['id']}", {"team_id": m.away})
    assert db.get(conn, "events", e["id"])["team_id"] == third["id"]


def test_escribir_un_nombre_que_ya_existe_crea_otra_ficha(conn, client, make):
    s = make.match()
    old = make.player(s.project_id, "Pablo Soler", team_id=s.home["id"])
    new = call(client, "POST", f"/matches/{s.match['id']}/participations", {"player_name": "pablo soler", "team_id": s.home["id"]}, status=201)
    assert new["player_id"] != old["id"]
    chosen = call(client, "POST", f"/matches/{s.match['id']}/participations", {"player_id": old["id"]}, status=201)
    assert chosen["player_id"] == old["id"] and chosen["team_id"] == s.home["id"]


# ── Filtros de la biblioteca ─────────────────────────────────────────────────────────────────


def test_la_biblioteca_filtra_por_competicion_y_rechaza_lo_que_no_conoce(conn, client, make):
    project = make.project()["id"]
    league = make.match(project, title="Liga", date="2026-09-20", competition="Juvenil Primera", group_name="Grup 7", competition_kind="league").match["id"]
    cup = make.match(project, title="Copa", date="2026-11-01", competition="Copa", competition_kind="cup", format="F7").match["id"]
    training = make.match(project, title="Entreno", date="2026-10-01", kind="training").match["id"]

    def found(query: str) -> set[str]:
        return {x["id"] for x in get(client, f"/matches?project_id={project}&{query}")}

    assert found("competition=Juvenil%20Primera") == {league} and found("group=Grup%207") == {league}
    assert found("competition_kind=cup") == {cup} == found("format=F7") and found("kind=training") == {training}
    assert found("from=2026-10-01") == {cup, training} and found("from=2026-09-01&to=2026-10-31") == {league, training}
    assert error(client, "GET", f"/matches?project_id={project}&competicion=Copa") == (422, "datos_no_validos")
    assert error(client, "GET", f"/matches?project_id={project}&from=ayer") == (422, "datos_no_validos")


# ── Unir fichas ──────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def twin(conn, make, m):
    """La misma persona con otra ficha: un partido suyo, con 2 recuperaciones, un clip, un objetivo y un pase en que recibe."""
    other = make.player(m.s.project_id, "P. Soler", role="winger", team_id=m.home, default_number=10, is_me=True)
    n = match_with_player(conn, make, project_id=m.s.project_id, player=other, stints=FULL, title="Jornada 2", date="2026-09-27", season="2026-27", role=None)
    for i in range(2):
        n.tag("recovery", at(1, 5 + i))
    n.tag("pass", at(1, 9), "success", who=None, team=n.home, receiver=other["id"])
    n.review_all()
    db.insert(conn, "objectives", {"project_id": m.s.project_id, "player_id": other["id"], "title": "Girarse antes"})
    return n


def dump(conn) -> dict[str, list]:
    """Toda la base menos lo que cambia siempre."""
    names = [r["name"] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
    tables = [t for t in names if t not in ("player_merges", "schema_migrations")]
    return {t: sorted(json.dumps({k: v for k, v in r.items() if k not in ("updated_at", "revision") and not isinstance(v, bytes)}, sort_keys=True,
                                 default=str) for r in db.rows(conn, f"SELECT * FROM {t}"))
            for t in tables}


def test_unir_dos_fichas_y_separarlas(conn, client, m, twin):
    kept, other = m.player["id"], twin.player["id"]
    seen = get(client, f"/players/{kept}/merge?other_id={other}")
    assert seen["can_merge"] and seen["blocked_reason"] is None and [(x["title"], x["events"], x["in_both"]) for x in seen["matches"]] == [("Jornada 2", 2,
                                                                                                                                            False)]
    assert seen["counts"] == {"participations": 1, "events": 2, "identity_links": 0, "clips": 0, "reports": 0, "objectives": 1, "coverage": 2}
    assert set(seen) == fields("MergePreview") and set(seen["matches"][0]) == {"match_id", "title", "date", "events", "in_both"}
    people.keep_history(conn, twin.player)          # lo que la unión deja apuntado en sus partidos no se deshace: es lo que ya se usaba
    before, revision = dump(conn), db.get(conn, "matches", twin.id)["revision"]

    merged = call(client, "POST", f"/players/{kept}/merge", {"other_id": other})
    assert set(merged) == fields("PlayerMerge") and merged["moved"]["events"] == 3 and merged["merged_player"]["name"] == "P. Soler"
    season = get(client, f"/players/{kept}/season")
    assert value(season, "recoveries") == 5 and season["counts"]["matches"] == 2 and season["player"]["is_me"]
    assert [r["role"] for r in season["matches"]] == ["midfielder", "winger"]           # el del otro partido es el de su ficha de entonces
    assert [o["title"] for o in season["objectives"]] == ["Girarse antes"]
    assert db.get(conn, "matches", twin.id)["revision"] > revision
    assert all(other not in line for t, lines in dump(conn).items() for line in lines)
    assert [x["id"] for x in get(client, f"/players/{kept}/merges")] == [merged["id"]]
    assert client.get(f"/api/players/{other}/season").status_code == 404

    back = call(client, "POST", f"/player-merges/{merged['id']}/undo")
    assert back["id"] == other and back["is_me"] and back["n_matches"] == 1
    assert dump(conn) == before
    assert value(get(client, f"/players/{kept}/season"), "recoveries") == 3 and value(get(client, f"/players/{other}/season"), "recoveries") == 2
    assert error(client, "POST", f"/player-merges/{merged['id']}/undo") == (409, "ya_separadas")


def _listed(conn, player_id: str, match_id: str) -> dict | None:
    row = db.one(conn, "SELECT number, role, position_label, team_id, implied FROM participations WHERE player_id=? AND match_id=?", (player_id, match_id))
    return dict(row) if row else None


@pytest.mark.parametrize("edited", [False, True])
def test_separar_no_deja_los_datos_de_la_otra_persona(conn, client, make, m, edited):
    """Una ficha creada solo con el nombre no dice dorsal, rol ni equipo. Tras unirla y separarla sigue sin decirlos, aunque entretanto se cambiara la otra."""
    kept = m.player["id"]
    db.update(conn, "players", kept, {"default_number": 9, "role": "forward", "position_label": "Punta"})
    bare = make.player(m.s.project_id, "Uno")
    n = match_with_player(conn, make, project_id=m.s.project_id, player=bare, stints=FULL, title="Jornada 2", role=None)
    db.update(conn, "participations", db.one(conn, "SELECT id FROM participations WHERE player_id=?", (bare["id"],))["id"], {"team_id": None, "number": None})
    far = match_with_player(conn, make, project_id=m.s.project_id, player=bare, title="Jornada 3")
    conn.execute("DELETE FROM participations WHERE match_id=?", (far.id,))              # ahí solo consta por una acción
    far.tag("recovery", at(1, 5))
    before = [_listed(conn, bare["id"], x.id) for x in (n, far)]
    merged = call(client, "POST", f"/players/{kept}/merge", {"other_id": bare["id"]})
    if edited:
        call(client, "PATCH", f"/players/{kept}", {"default_number": 10, "role": "midfielder"})
        assert _listed(conn, kept, n.id)["number"] == 9 and _listed(conn, kept, far.id)["implied"]
        call(client, "PATCH", f"/participations/{db.one(conn, 'SELECT id FROM participations WHERE match_id=?', (n.id,))['id']}", {"position_label": "Lateral"})
    call(client, "POST", f"/player-merges/{merged['id']}/undo")
    if edited:
        before[0]["position_label"] = "Lateral"                                          # esto lo escribió una persona
    assert [_listed(conn, bare["id"], x.id) for x in (n, far)] == before and before[0]["number"] is None


def test_una_accion_puesta_por_error_no_deja_un_partido_de_mas(conn, client, make, m, twin):
    """Al cambiar su ficha, el partido de esa acción guarda los datos de entonces. Corregida la acción, el partido ya no es suyo; si vuelve, sí."""
    pid = m.player["id"]
    e = twin.tag("shot", at(1, 30), "goal", who=pid)["id"]
    call(client, "PATCH", f"/players/{pid}", {"default_number": 33, "role": "forward"})
    assert _listed(conn, pid, twin.id)["implied"] and get(client, f"/players/{pid}/season")["counts"]["matches"] == 2
    call(client, "PATCH", f"/events/{e}", {"player_id": twin.player["id"]})
    season = get(client, f"/players/{pid}/season")
    assert _listed(conn, pid, twin.id) is None and season["counts"]["matches"] == 1 and [r["match"]["id"] for r in season["matches"]] == [m.id]
    call(client, "POST", f"/matches/{twin.id}/undo")
    assert get(client, f"/players/{pid}/season")["counts"]["matches"] == 2


def test_apuntado_solo_pasa_a_ser_de_la_persona_si_lo_cambia(conn, client, m, twin):
    pid = m.player["id"]
    e = twin.tag("shot", at(1, 30), "goal", who=pid)["id"]
    call(client, "PATCH", f"/players/{pid}", {"default_number": 33, "role": "forward"})
    row = db.one(conn, "SELECT id FROM participations WHERE player_id=? AND match_id=?", (pid, twin.id))["id"]
    call(client, "PATCH", f"/participations/{row}", {"number": 5})
    call(client, "PATCH", f"/events/{e}", {"player_id": twin.player["id"]})
    assert _listed(conn, pid, twin.id) | {} == {**_listed(conn, pid, twin.id), "number": 5, "implied": False}


def everything(conn) -> str:
    return "\n".join(conn.iterdump())


def test_separada_y_borrada_no_deja_ni_el_nombre(conn, client, m, twin):
    """La unión guarda la ficha entera para poder separarlas; una vez separadas, ya no tiene por qué saber quién era."""
    other = twin.player["id"]
    db.update(conn, "players", other, {"name": "Nombre Que Se Va", "notes": "NOTA-QUE-SE-VA"})
    merged = call(client, "POST", f"/players/{m.player['id']}/merge", {"other_id": other})
    call(client, "POST", f"/player-merges/{merged['id']}/undo")
    left = get(client, f"/players/{m.player['id']}/merges")[0]
    assert left["undone_at"] and left["merged_player"] == {"id": other} and set(left) == fields("PlayerMerge")
    assert "NOTA-QUE-SE-VA" in everything(conn)
    call(client, "DELETE", f"/players/{other}?force=true", status=204)
    assert "Nombre Que Se Va" not in everything(conn) and "NOTA-QUE-SE-VA" not in everything(conn)


def test_borrar_un_partido_borra_lo_que_la_union_guardaba_de_el(conn, client, m, twin):
    e = twin.tag("shot", at(1, 30), "goal", who=m.player["id"])["id"]
    call(client, "PATCH", f"/events/{e}", {"notes": "NOTA-DE-LA-JUGADA"})
    call(client, "PATCH", f"/events/{e}", {"player_id": twin.player["id"]})         # el historial cita a las dos fichas
    merged = call(client, "POST", f"/players/{m.player['id']}/merge", {"other_id": twin.player["id"]})
    assert "NOTA-DE-LA-JUGADA" in json.dumps(db.get(conn, "player_merges", merged["id"])["moved"])
    call(client, "DELETE", f"/matches/{twin.id}", status=204)
    assert "NOTA-DE-LA-JUGADA" not in everything(conn)
    back = call(client, "POST", f"/player-merges/{merged['id']}/undo")
    assert back["id"] == twin.player["id"] and back["n_matches"] == 0 and get(client, f"/players/{m.player['id']}/season")["counts"]["matches"] == 1


def test_deshacer_un_paso_anterior_a_la_union_no_devuelve_la_ficha_borrada(conn, client, m, twin):
    e = db.one(conn, "SELECT id FROM events WHERE match_id=? AND type='recovery' ORDER BY t LIMIT 1", (twin.id,))["id"]
    call(client, "DELETE", f"/events/{e}", status=204)
    call(client, "POST", f"/players/{m.player['id']}/merge", {"other_id": twin.player["id"]})
    call(client, "POST", f"/matches/{twin.id}/undo")
    assert db.get(conn, "events", e)["player_id"] == m.player["id"]


def test_lo_añadido_despues_de_unir_se_queda_con_quien_toca(conn, client, make, m, twin):
    """En el partido que trajo la otra ficha, lo nuevo es suyo; en un partido nuevo, de la que se mantuvo."""
    merged = call(client, "POST", f"/players/{m.player['id']}/merge", {"other_id": twin.player["id"]})
    twin.player = m.player
    there = twin.tag("shot", at(1, 20), "goal")
    third = match_with_player(conn, make, project_id=m.s.project_id, player=db.get(conn, "players", m.player["id"]), title="Jornada 3")
    here = third.tag("shot", at(1, 20), "goal")
    call(client, "POST", f"/player-merges/{merged['id']}/undo")
    assert db.get(conn, "events", there["id"])["player_id"] == merged["merged_player"]["id"]
    assert db.get(conn, "events", here["id"])["player_id"] == m.player["id"]


def test_dos_fichas_en_el_mismo_partido_no_se_unen(conn, client, make, m):
    """Pueden ser dos personas: se explica dónde coinciden y no se toca nada."""
    other = make.player(m.s.project_id, "Pablo Soler", team_id=m.home)
    db.insert(conn, "participations", {"match_id": m.id, "player_id": other["id"], "team_id": m.home})
    seen = get(client, f"/players/{m.player['id']}/merge?other_id={other['id']}")
    assert not seen["can_merge"] and "«Jornada 1»" in seen["blocked_reason"] and seen["matches"][0]["in_both"]
    assert error(client, "POST", f"/players/{m.player['id']}/merge", {"other_id": other["id"]}) == (409, "fichas_en_el_mismo_partido")
    assert db.find(conn, "players", other["id"]) and not db.rows(conn, "SELECT * FROM player_merges")


def test_no_se_unen_consigo_misma_ni_con_otro_proyecto(client, make, m):
    far = make.player(make.project()["id"], "Lejos")
    pid = m.player["id"]
    assert error(client, "POST", f"/players/{pid}/merge", {"other_id": pid}) == (422, "misma_ficha")
    assert error(client, "GET", f"/players/{pid}/merge?other_id={far['id']}") == (422, "otro_proyecto")


def test_unir_en_cadena_se_separa_en_cualquier_orden(conn, client, make, m, twin):
    """A absorbe a B, y C absorbe a A: separar A devuelve también la unión con B, que se puede separar después."""
    third = make.player(m.s.project_id, "Tercera ficha")
    a, b, c = m.player["id"], twin.player["id"], third["id"]
    first = call(client, "POST", f"/players/{a}/merge", {"other_id": b})
    second = call(client, "POST", f"/players/{c}/merge", {"other_id": a})
    assert {x["id"] for x in get(client, f"/players/{c}/merges")} == {first["id"], second["id"]}
    assert value(get(client, f"/players/{c}/season"), "recoveries") == 5
    call(client, "POST", f"/player-merges/{second['id']}/undo")
    assert value(get(client, f"/players/{a}/season"), "recoveries") == 5 and get(client, f"/players/{c}/season")["counts"]["matches"] == 0
    call(client, "POST", f"/player-merges/{first['id']}/undo")
    assert [value(get(client, f"/players/{p}/season"), "recoveries") for p in (a, b)] == [3, 2]
