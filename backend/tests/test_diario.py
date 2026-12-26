"""Deshacer cuando algo de lo que citaba el diario se ha borrado o ha cambiado por otro camino."""

import pytest

from entrelineas import db, journal
from entrelineas.errors import Conflict


def _event(client, m, t, **kw):
    r = client.post(f"/api/matches/{m.match['id']}/events", json={"asset_id": m.asset["id"], "t": t, "type": "pass", **kw})
    assert r.status_code == 201, r.text
    return r.json()


def _undo(client, m, verb="undo"):
    return client.post(f"/api/matches/{m.match['id']}/{verb}")


def _detail(client, m):
    d = client.get(f"/api/matches/{m.match['id']}").json()
    return d["can_undo"], d["undo_label"]


def test_un_paso_que_cita_a_un_jugador_borrado_se_explica_y_deja_seguir(client, conn, make):
    m = make.match()
    good, dup = make.player(m.project_id, "Dante"), make.player(m.project_id, "Dante repetido")
    first = _event(client, m, 100.0, notes="antes")
    client.patch(f"/api/events/{first['id']}", json={"notes": "después"})
    e = _event(client, m, 200.0, player_id=dup["id"])
    client.post(f"/api/matches/{m.match['id']}/events/bulk", json={"ids": [e["id"]], "action": "update", "patch": {"player_id": good["id"]}})
    assert client.delete(f"/api/players/{dup['id']}").status_code == 204

    r = _undo(client, m)
    assert r.status_code == 409 and r.json()["error"]["code"] == "no_se_puede_deshacer"
    assert "ya no se puede deshacer" in r.json()["error"]["message"] and "Vuelve a pulsar" in r.json()["error"]["message"]
    assert client.get(f"/api/events/{e['id']}").json()["player_id"] == good["id"], "nada a medias"
    assert _detail(client, m) == (True, "Añadir pase")          # la ficha ya anuncia el siguiente que sí se puede
    assert _undo(client, m).status_code == 200 and db.find(conn, "events", e["id"]) is None
    assert _undo(client, m).status_code == 200 and client.get(f"/api/events/{first['id']}").json()["notes"] == "antes"
    assert _undo(client, m).status_code == 200 and _detail(client, m) == (False, None)
    assert _undo(client, m).json() == {"group": None}
    for _ in range(3):
        assert _undo(client, m, "redo").status_code == 200
    assert _undo(client, m, "redo").json() == {"group": None}, "el paso apartado tampoco se rehace"


def test_solo_se_toca_el_paso_que_se_esperaba(client, make):
    """Dos ventanas: el botón de una enseña «Añadir pase» y en la otra ya se ha hecho otra cosa."""
    m = make.match()
    url = f"/api/matches/{m.match['id']}"

    def steps():
        return [(g["id"], g["undone"]) for g in client.get(f"{url}/history").json()]

    def step(verb, expected):
        return client.post(f"{url}/{verb}", params={"expected_group_id": expected})

    _event(client, m, 100.0)
    first = steps()[0][0]
    _event(client, m, 200.0, type="shot")
    second, before = steps()[0][0], (steps(), client.get(url).json()["revision"])
    r = step("undo", first)
    assert r.status_code == 409 and r.json()["error"]["code"] == "paso_cambiado"
    assert "no se ha tocado nada" in r.json()["error"]["message"] and "«Añadir tiro»" in r.json()["error"]["message"]
    assert r.json()["error"]["detail"]["group_id"] == second
    assert (steps(), client.get(url).json()["revision"]) == before
    assert step("undo", second).json()["group"]["id"] == second
    assert step("redo", first).status_code == 409 and step("redo", second).json()["group"]["id"] == second
    assert step("undo", second).status_code == 200 and step("undo", first).status_code == 200
    r = step("undo", first)
    assert r.status_code == 409 and "Ya no queda nada" in r.json()["error"]["message"], "ya estaba deshecho en la otra ventana"


def test_varios_pasos_imposibles_se_apartan_de_una_vez(client, conn, make):
    m = make.match()
    first = _event(client, m, 100.0)
    ghosts = [make.player(m.project_id, f"Repetido {i}") for i in range(3)]
    for g in ghosts:
        client.patch(f"/api/events/{first['id']}", json={"player_id": g["id"]})
    client.patch(f"/api/events/{first['id']}", json={"player_id": None})
    for g in ghosts:
        assert client.delete(f"/api/players/{g['id']}").status_code == 204
    r = _undo(client, m)
    assert r.status_code == 409 and len(r.json()["error"]["detail"]["steps"]) == 3
    assert _undo(client, m).status_code == 200                       # el primer cambio partía de «sin jugador»
    assert _undo(client, m).status_code == 200 and db.find(conn, "events", first["id"]) is None


def test_borrar_un_video_no_impide_deshacer(client, conn, make):
    m = make.match()
    other = make.asset(m.match["id"])
    x = _event(client, m, 4.0, notes="buena")
    client.patch(f"/api/events/{x['id']}", json={"notes": "pisada"})
    y = _event(client, m, 10.0, asset_id=other["id"])
    client.patch(f"/api/events/{y['id']}", json={"outcome": "success"})
    assert client.delete(f"/api/assets/{other['id']}").status_code == 204
    for _ in range(3):
        assert _undo(client, m).status_code == 200
    assert client.get(f"/api/events/{x['id']}").json()["notes"] == "buena"


def test_deshacer_no_devuelve_un_equipo_corregido_que_ya_no_existe(client, conn, make):
    m = make.match()
    e = _event(client, m, 100.0, team_id=m.away["id"])
    gone = _event(client, m, 200.0, team_id=m.away["id"])
    client.patch(f"/api/events/{e['id']}", json={"notes": "x"})
    client.delete(f"/api/events/{gone['id']}")
    fixed = client.patch(f"/api/matches/{m.match['id']}", json={"away_team_name": "Rival bien escrito"}).json()["away_team_id"]
    assert fixed != m.away["id"] and client.delete(f"/api/teams/{m.away['id']}").status_code == 204
    r = _undo(client, m)
    assert r.status_code == 409 and r.json()["error"]["detail"]["steps"] == ["Cambiar los equipos del partido"]
    assert _undo(client, m).status_code == 200 and client.get(f"/api/events/{gone['id']}").json()["team_id"] == fixed
    assert _undo(client, m).status_code == 200
    now = client.get(f"/api/events/{e['id']}").json()
    assert (now["notes"], now["team_id"]) == ("", fixed)


def _teams(conn, m):
    """Equipos del partido y, por jugada, el suyo: {nota: equipo}."""
    row = db.get(conn, "matches", m.match["id"])
    return (row["home_team_id"], row["away_team_id"]), {e["notes"]: e["team_id"] for e in db.rows(conn, "SELECT notes, team_id FROM events WHERE match_id=?", (row["id"],))}


def test_cambiar_los_equipos_no_mezcla_lo_de_los_dos_y_se_deshace(client, conn, make):
    m = make.match(score_home=2, score_away=1)
    url, home, away = f"/api/matches/{m.match['id']}", m.home["id"], m.away["id"]
    third = make.team(m.project_id, "Azules")["id"]
    _event(client, m, 100.0, team_id=home, notes="nuestro")
    _event(client, m, 200.0, team_id=away, notes="suyo")
    before = _teams(conn, m)

    # Al revés: cada equipo conserva lo suyo, y con él su lado del campo, cuál es el tuyo y sus goles.
    d = client.patch(url, json={"home_team_id": away, "away_team_id": home}).json()
    assert _teams(conn, m) == ((away, home), {"nuestro": home, "suyo": away})
    assert (d["own_side"], d["score_home"], d["score_away"], [p["home_attacks"] for p in d["periods"]]) == ("away", 1, 2, ["left", "right"])
    assert d["undo_label"] == "Intercambiar los equipos" and _undo(client, m).status_code == 200
    d = client.get(url).json()
    assert _teams(conn, m) == before and (d["own_side"], d["score_home"], d["score_away"], [p["home_attacks"] for p in d["periods"]]) == ("home", 2, 1, ["right", "left"])
    assert client.patch(url, json={"home_team_id": away, "away_team_id": home, "own_side": "home"}).json()["own_side"] == "home", "lo que se dice manda"
    assert _undo(client, m).status_code == 200 and client.get(url).json()["own_side"] == "home"

    # El propio era el visitante y el otro se llamaba de otra forma: lo del rival pasa al que entra, nunca al nuestro.
    assert client.patch(url, json={"home_team_id": third, "away_team_id": home}).status_code == 200
    assert _teams(conn, m) == ((third, home), {"nuestro": home, "suyo": third})
    _event(client, m, 300.0, team_id=third, notes="después")
    assert _undo(client, m).status_code == 200 and _undo(client, m).status_code == 200 and _teams(conn, m) == before
    assert _undo(client, m, "redo").status_code == 200 and _teams(conn, m) == ((third, home), {"nuestro": home, "suyo": third})
    assert _undo(client, m).status_code == 200 and _undo(client, m).status_code == 200, "los pasos anteriores siguen valiendo"


def test_no_se_deja_a_un_equipo_con_jugadas_fuera_del_partido(client, conn, make):
    m = make.match()
    url, home, away = f"/api/matches/{m.match['id']}", m.home["id"], m.away["id"]
    third = make.team(m.project_id, "Azules")["id"]
    _event(client, m, 100.0, team_id=home)
    r = client.patch(url, json={"home_team_id": None})
    assert r.status_code == 409 and r.json()["error"]["code"] == "equipo_con_datos" and "«Local»" in r.json()["error"]["message"]
    r = client.patch(url, json={"home_team_id": away})
    assert r.status_code == 422 and "«Visitante» ya es el otro equipo" in r.json()["error"]["message"]
    _event(client, m, 200.0, team_id=third)
    r = client.patch(url, json={"home_team_id": third})
    assert r.status_code == 409 and "se mezclarían" in r.json()["error"]["message"]
    assert _teams(conn, m)[0] == (home, away)
    assert client.patch(url, json={"away_team_id": None}).status_code == 200, "el rival no tiene nada: se puede quitar"


def test_un_clip_vuelve_a_su_jugada_y_a_su_secuencia(client, conn, make):
    """El clip se hace después y no es un paso: al deshacer y rehacer la jugada, el clip seguía ahí pero ya no la seguía."""
    m = make.match()
    url = f"/api/matches/{m.match['id']}"

    def links():
        return [(c["event_id"], c["sequence_id"]) for c in db.rows(conn, "SELECT event_id, sequence_id FROM clips ORDER BY t_start")]

    e = _event(client, m, 100.0)["id"]
    seq = client.post(f"{url}/sequences", json={"asset_id": m.asset["id"], "phase": "attack", "t_start": 90, "t_end": 110}).json()["id"]
    for t, own in ((95.0, {"event_id": e}), (96.0, {"sequence_id": seq})):
        db.insert(conn, "clips", {"project_id": m.project_id, "match_id": m.match["id"], "asset_id": m.asset["id"], "t_start": t, "t_end": 120.0, "title": "x", **own})
    whole = links()
    for _ in range(2):
        assert _undo(client, m).status_code == 200 and _undo(client, m).status_code == 200 and links() == [(None, None)] * 2
        assert _undo(client, m, "redo").status_code == 200 and _undo(client, m, "redo").status_code == 200 and links() == whole
    client.delete(f"/api/sequences/{seq}")
    client.delete(f"/api/events/{e}")
    assert links() == [(None, None)] * 2
    assert _undo(client, m).status_code == 200 and _undo(client, m).status_code == 200 and links() == whole


def test_deshacer_solo_toca_lo_que_cambio_el_paso(conn, make):
    """Volver a analizar pasa una pista a otro análisis sin diario: deshacer «excluir» no puede devolverla al antiguo."""
    m = make.match()
    row = {"match_id": m.match["id"], "asset_id": m.asset["id"], "kind": "tracking", "config_hash": "h", "t_start": 0, "t_end": 10}
    old, new = (db.insert(conn, "analysis_runs", row)["id"] for _ in range(2))
    track = db.insert(conn, "tracks", {"match_id": m.match["id"], "asset_id": m.asset["id"], "run_id": old, "local_id": 1, "cls": "player",
                                       "t_start": 0, "t_end": 5, "n": 10})
    with journal.change(conn, m.match["id"], "Excluir pista") as ch:
        ch.update("tracks", track["id"], {"excluded": True})
    conn.execute("UPDATE tracks SET run_id=? WHERE id=?", (new, track["id"]))
    db.delete(conn, "analysis_runs", old)
    journal.undo(conn, m.match["id"])
    now = db.get(conn, "tracks", track["id"])
    assert (now["excluded"], now["run_id"]) == (False, new)


def test_recuperar_una_jugada_no_resucita_a_un_participante_borrado(client, conn, make):
    m = make.match()
    a, b = make.player(m.project_id, "Ana"), make.player(m.project_id, "Bea")
    e = _event(client, m, 100.0, participants=[{"player_id": a["id"], "role": "receiver"}, {"player_id": b["id"], "role": "presser"}])
    client.delete(f"/api/events/{e['id']}")
    client.delete(f"/api/players/{a['id']}")
    assert _undo(client, m).status_code == 200
    assert [p["player_id"] for p in client.get(f"/api/events/{e['id']}").json()["participants"]] == [b["id"]]
    assert client.patch(f"/api/events/{e['id']}", json={"notes": "se puede editar"}).status_code == 200


def test_sin_nada_mas_que_deshacer_se_dice(conn, make):
    m = make.match()
    p = make.player(m.project_id)
    with journal.change(conn, m.match["id"], "Asignar jugador") as ch:
        ch.insert("participations", {"player_id": p["id"]})
    with journal.change(conn, m.match["id"], "Quitar jugador") as ch:
        ch.delete("participations", db.one(conn, "SELECT id FROM participations")["id"])
    db.delete(conn, "players", p["id"])
    with pytest.raises(Conflict, match="No queda nada más que deshacer"):
        journal.undo(conn, m.match["id"])
    assert journal.next_steps(conn, m.match["id"]) == (None, None)
