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


def test_deshacer_no_devuelve_el_equipo_corregido(client, conn, make):
    m = make.match()
    e = _event(client, m, 100.0, team_id=m.away["id"])
    gone = _event(client, m, 200.0, team_id=m.away["id"])
    client.patch(f"/api/events/{e['id']}", json={"notes": "x"})
    client.delete(f"/api/events/{gone['id']}")
    fixed = client.patch(f"/api/matches/{m.match['id']}", json={"away_team_name": "Rival bien escrito"}).json()["away_team_id"]
    assert fixed != m.away["id"] and client.delete(f"/api/teams/{m.away['id']}").status_code == 204
    assert _undo(client, m).status_code == 200 and client.get(f"/api/events/{gone['id']}").json()["team_id"] == fixed
    assert _undo(client, m).status_code == 200
    now = client.get(f"/api/events/{e['id']}").json()
    assert (now["notes"], now["team_id"]) == ("", fixed)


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
