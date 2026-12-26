"""Patrones de rival y objetivos entre partidos, por la API."""

from __future__ import annotations

import pytest
from informes_ayudas import sembrar

from entrelineas import db
from entrelineas.domain import events


@pytest.fixture
def s(conn, make):
    return sembrar(conn, make)


@pytest.fixture
def other(conn, make, s):
    """Segundo partido contra el mismo rival. Solo tiene grabada la 1ª parte (45 min)."""
    m = make.match(s.project_id, title="Vuelta", date="2026-05-02")
    db.update(conn, "matches", m.match["id"], {"away_team_id": s.away["id"]})
    second = db.one(conn, "SELECT id FROM segments WHERE match_id=? AND period_id=?", (m.match["id"], m.h2["id"]))
    db.delete(conn, "segments", second["id"])
    return m


def clip(conn, m, title="Clip", t=1000.0):
    return db.insert(conn, "clips", {"match_id": m.match["id"], "asset_id": m.asset["id"], "title": title, "t_start": t, "t_end": t + 8})


def rival_event(conn, s, m, t, **kw):
    return events.create(conn, m.match["id"], {"type": "pressing", "t": t, "asset_id": m.asset["id"], "team_id": s.away["id"], "tags": ["Presión tras saque"], **kw})


# ── Patrones ─────────────────────────────────────────────────────────────────────────────────


def test_la_frecuencia_sale_de_la_etiqueta(client, conn, s, other):
    rival_event(conn, s, s, 700)
    rival_event(conn, s, s, 1700)
    rival_event(conn, s, other, 900)
    rival_event(conn, s, other, 950, source="auto", review_status="proposed", confidence=0.5)      # propuesta: no cuenta
    # Una secuencia con la misma etiqueta que contiene uno de los eventos es la misma aparición.
    db.insert(conn, "sequences", {"match_id": other.match["id"], "asset_id": other.asset["id"], "phase": "defence", "t_start": 895, "t_end": 915, "tags": ["presion tras saque"]})
    r = client.post(f"/api/teams/{s.away['id']}/patterns", json={"title": "Aprieta tras el saque", "phase": "defence", "tag": " presión tras saque ", "frequency": 99})
    assert r.status_code == 201, r.text
    p = r.json()
    assert (p["frequency"], p["n_matches"], p["matches_observed"], p["observed_min"]) == (3, 2, 2, 135)
    assert p["tag"] == "presión tras saque" and p["team_id"] == s.away["id"] and p["project_id"] == s.project_id
    assert client.get(f"/api/teams/{s.away['id']}/patterns").json() == [p]


def test_sin_etiqueta_cuenta_los_clips_de_ejemplo_y_sin_nada_es_cero(client, conn, s, other):
    a, b = clip(conn, s), clip(conn, other)
    body = {"title": "Centra desde lejos", "clip_ids": [a["id"], b["id"], a["id"]], "counter_clip_ids": [a["id"]]}
    p = client.post(f"/api/teams/{s.away['id']}/patterns", json=body).json()
    assert (p["frequency"], p["n_matches"], p["clip_ids"]) == (2, 2, [a["id"], b["id"]])
    db.delete(conn, "clips", a["id"])
    p = client.get(f"/api/teams/{s.away['id']}/patterns").json()[0]
    assert (p["frequency"], p["clip_ids"], p["counter_clip_ids"]) == (1, [b["id"]], [])
    p = client.patch(f"/api/patterns/{p['id']}", json={"tag": "no usada"}).json()
    assert (p["frequency"], p["n_matches"], p["observed_min"]) == (0, 0, 135)


def test_editar_y_borrar_un_patron(client, s):
    p = client.post(f"/api/teams/{s.away['id']}/patterns", json={"title": "Uno", "phase": "attack", "tag": "x"}).json()
    p = client.patch(f"/api/patterns/{p['id']}", json={"title": "Dos", "phase": None, "description": "Con el lateral"}).json()
    assert (p["title"], p["phase"], p["description"], p["tag"]) == ("Dos", None, "Con el lateral", "x")
    assert client.patch(f"/api/patterns/{p['id']}", json={"title": " "}).status_code == 400
    assert client.patch(f"/api/patterns/{p['id']}", json={"phase": "siesta"}).status_code == 400
    assert client.delete(f"/api/patterns/{p['id']}").status_code == 204
    assert client.delete(f"/api/patterns/{p['id']}").status_code == 404
    assert client.post("/api/teams/no-existe/patterns", json={"title": "x"}).status_code == 404


def test_un_patron_nuevo_deja_antiguo_el_informe_del_rival(client, s):
    r = client.post("/api/reports", json={"project_id": s.project_id, "kind": "rival", "match_ids": [s.match["id"]], "team_id": s.away["id"]}).json()
    assert r["stale"] is False
    client.post(f"/api/teams/{s.away['id']}/patterns", json={"title": "Nuevo"})
    assert client.get(f"/api/reports/{r['id']}").json()["stale"] is True


# ── Objetivos ────────────────────────────────────────────────────────────────────────────────


def test_objetivo_de_un_partido_que_se_revisa_en_otro(client, conn, s, other):
    a, b = clip(conn, s), clip(conn, other)
    r = client.post("/api/objectives", json={"player_id": s.me["id"], "title": " Mirar antes de recibir ", "origin_match_id": s.match["id"], "clip_ids": [a["id"]]})
    assert r.status_code == 201, r.text
    o = r.json()
    assert (o["title"], o["status"], o["project_id"], o["review_match_id"], o["review_notes"]) == ("Mirar antes de recibir", "open", s.project_id, None, "")
    o = client.patch(f"/api/objectives/{o['id']}", json={"status": "improving", "review_match_id": other.match["id"], "clip_ids": [a["id"], b["id"]], "review_notes": "Mejor en la vuelta"}).json()
    assert (o["status"], o["review_match_id"], o["clip_ids"]) == ("improving", other.match["id"], [a["id"], b["id"]])
    assert o["origin_match_id"] == s.match["id"]
    assert client.get("/api/objectives", params={"player_id": s.me["id"]}).json() == [o]
    assert client.get("/api/objectives", params={"player_id": s.mate["id"]}).json() == []
    assert client.patch(f"/api/objectives/{o['id']}", json={"review_match_id": None}).json()["review_match_id"] is None
    assert client.delete(f"/api/objectives/{o['id']}").status_code == 204
    assert client.get("/api/objectives", params={"project_id": s.project_id}).json() == []


def test_objetivo_no_admite_datos_de_otro_proyecto_ni_estados_inventados(client, conn, make, s):
    foreign = make.match()
    base = {"player_id": s.me["id"], "title": "Algo"}
    assert client.post("/api/objectives", json={**base, "origin_match_id": foreign.match["id"]}).status_code == 400
    assert client.post("/api/objectives", json={**base, "clip_ids": [clip(conn, foreign)["id"]]}).status_code == 400
    assert client.post("/api/objectives", json={**base, "status": "hecho"}).status_code == 422
    assert client.post("/api/objectives", json={**base, "title": ""}).status_code == 400
    assert client.get("/api/objectives").status_code == 400
