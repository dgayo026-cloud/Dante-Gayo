"""Partes, tramos, cobertura, deshacer, control del balón, secuencias y anotaciones."""

from __future__ import annotations

import pytest

from entrelineas import db
from entrelineas.domain import events


@pytest.fixture
def m(make):
    out = make.match()
    out.id = out.match["id"]
    return out


@pytest.fixture
def bare(make):
    out = make.match(periods=False)
    out.id = out.match["id"]
    return out


def code(r) -> tuple[int, str]:
    return r.status_code, r.json()["error"]["code"]


# ── Relojes ──────────────────────────────────────────────────────────────────────────────────


def test_corregir_el_inicio_de_una_parte_recoloca_todo_sin_tocar_filas(client, conn, m):
    """La segunda parte no empezaba en 3600 s de vídeo sino en 3630: 30 s menos de reloj para todo lo de esa parte."""
    d = client.get(f"/api/matches/{m.id}").json()
    second = d["segments"][1]
    first_ev = events.create(conn, m.id, {"type": "touch", "t": 1000.0})
    ev = events.create(conn, m.id, {"type": "touch", "t": 3600 + 1092.0})
    edge = events.create(conn, m.id, {"type": "touch", "t": 3610.0})
    player = client.post(f"/api/matches/{m.id}/participations", json={"player_name": "Ada", "team_id": m.home["id"], "stints": [{"period_id": m.h2["id"], "start_s": 0, "end_s": 900}]}).json()
    before = db.rows(conn, "SELECT * FROM events ORDER BY id"), db.get(conn, "participations", player["id"])
    assert ev["clock"]["label"] == "63:12" and edge["counts"]
    assert client.get(f"/api/matches/{m.id}/locate", params={"asset_id": m.asset["id"], "t": 4692}).json()["label"] == "63:12"

    r = client.patch(f"/api/segments/{second['id']}", json={"t_start": 3630})
    assert r.status_code == 200
    after = {e["id"]: e for e in client.get("/api/events", params={"match_id": m.id}).json()["events"]}
    assert after[ev["id"]]["clock"]["label"] == "62:42" and after[ev["id"]]["clock"]["period_s"] == 1062.0
    assert after[first_ev["id"]]["clock"] == first_ev["clock"], "la primera parte no se mueve"
    assert not after[edge["id"]]["counts"], "lo que quedó antes del saque ya no está en juego"
    assert (db.rows(conn, "SELECT * FROM events ORDER BY id"), db.get(conn, "participations", player["id"])) == before, "no se reescribe ninguna fila"

    client.patch(f"/api/periods/{m.h2['id']}", json={"clock_start_s": 1800})
    assert events.load(conn, ids=[ev["id"]])[0]["clock"]["label"] == "47:42"
    client.post(f"/api/matches/{m.id}/undo")
    client.post(f"/api/matches/{m.id}/undo")
    assert events.load(conn, ids=[ev["id"]])[0]["clock"] == ev["clock"]


def test_sentido_invertido_por_parte(client, conn, m):
    """El mismo punto del campo, (30, 20) de 105 × 68, visto desde quien ataca en cada parte."""
    a, b = (events.create(conn, m.id, {"type": "touch", "t": t, "team_id": m.home["id"], "field_x": 30.0, "field_y": 20.0}) for t in (100.0, 4000.0))
    c = events.create(conn, m.id, {"type": "touch", "t": 100.0, "team_id": m.away["id"], "field_x": 30.0, "field_y": 20.0})
    assert [(e["attack_x"], e["attack_y"]) for e in (a, b, c)] == [(30.0, 20.0), (75.0, 48.0), (75.0, 48.0)]
    client.patch(f"/api/periods/{m.h2['id']}", json={"home_attacks": "right"})
    assert events.load(conn, ids=[b["id"]])[0]["attack_x"] == 30.0
    client.patch(f"/api/periods/{m.h2['id']}", json={"home_attacks": None})
    assert events.load(conn, ids=[b["id"]])[0]["attack_x"] is None, "sin saber hacia dónde ataca no se supone"


def test_minutos_recalculados_al_corregir_el_inicio(client, conn, make, m):
    """Jugó todo el partido: 45 + 45 minutos grabados. Con el saque 30 s más tarde hay 45 + 44,5."""
    from entrelineas.metrics import engine

    p = make.player(m.project_id, "Ada", team_id=m.home["id"])
    client.post(f"/api/matches/{m.id}/participations", json={"player_id": p["id"], "stints": [{"period_id": x["id"], "start_s": 0} for x in (m.h1, m.h2)]})

    def minutes():
        x = engine.exposure(conn, m.id, p["id"])
        return x["played_min"], x["recorded_min"]

    assert minutes() == (90, 90)
    second = client.get(f"/api/matches/{m.id}").json()["segments"][1]
    client.patch(f"/api/segments/{second['id']}", json={"t_start": 3630})
    assert minutes() == (90, 89.5), "jugó lo mismo, pero hay 30 s menos grabados"


def test_borrar_una_parte_y_recuperarla_entera(client, conn, m):
    fixed = events.create(conn, m.id, {"type": "touch", "t": 3500.0, "period_id": m.h2["id"]})
    before = {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in ("periods", "segments", "events")}
    client.delete(f"/api/periods/{m.h2['id']}")
    assert events.load(conn, ids=[fixed["id"]])[0]["period_id"] is None and len(client.get(f"/api/matches/{m.id}").json()["segments"]) == 1
    client.post(f"/api/matches/{m.id}/undo")
    after = {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in before}
    assert after == before


def test_partes_nuevas_siguen_el_reloj(client, conn, m):
    p = client.post(f"/api/matches/{m.id}/periods", json={"kind": "ET1", "name": "Prórroga 1", "nominal_s": 900}).json()
    assert (p["ord"], p["clock_start_s"], p["home_attacks"]) == (3, 5400.0, None)
    who = client.post(f"/api/matches/{m.id}/participations", json={"player_name": "Ada", "stints": [{"period_id": p["id"], "start_s": 0}, {"period_id": m.h1["id"], "start_s": 0}]}).json()
    client.delete(f"/api/periods/{p['id']}")
    assert [s["period_id"] for s in db.get(conn, "participations", who["id"])["stints"]] == [m.h1["id"]]
    client.post(f"/api/matches/{m.id}/undo")
    assert len(db.get(conn, "participations", who["id"])["stints"]) == 2 and db.find(conn, "periods", p["id"])


# ── Tramos ───────────────────────────────────────────────────────────────────────────────────


def test_tramos_solapados_y_limites(client, m):
    url = f"/api/matches/{m.id}/segments"
    base = {"asset_id": m.asset["id"], "kind": "play", "period_id": m.h1["id"]}
    r = client.post(url, json={**base, "t_start": 2700, "t_end": 3000})
    assert code(r) == (409, "tramos_solapados") and r.json()["error"]["detail"]["t_end"] == 2760.0
    assert client.post(url, json={**base, "kind": "replay", "t_start": 2700, "t_end": 3000}).status_code == 201, "una repetición sí cae dentro del juego"
    assert client.post(url, json={**base, "t_start": 2760, "t_end": 2800}).json()["period_start_s"] == 2700.0, "tocar no es solapar, y el reloj continúa"
    assert code(client.post(url, json={**base, "t_start": 2900, "t_end": 2900})) == (422, "rango_no_valido")
    assert code(client.post(url, json={**base, "t_start": 6400, "t_end": 6601})) == (422, "rango_no_valido")
    assert client.post(url, json={**base, "kind": "break", "t_start": 6400, "t_end": 6600.3}).json()["t_end"] == 6600.0, "un redondeo se recorta"
    assert code(client.post(url, json={**base, "period_id": None, "t_start": 2900, "t_end": 2950})) == (422, "falta_parte")
    assert code(client.post(url, json={**base, "kind": "otro", "t_start": 2900, "t_end": 2950})) == (422, "tramo_no_valido")


def test_reloj_coherente_entre_tramos_de_la_misma_parte(client, bare, conn):
    h1 = client.post(f"/api/matches/{bare.id}/periods", json={"kind": "H1", "name": "1ª parte"}).json()
    url = f"/api/matches/{bare.id}/segments"
    base = {"asset_id": bare.asset["id"], "kind": "play", "period_id": h1["id"]}
    client.post(url, json={**base, "t_start": 0, "t_end": 600, "period_start_s": 0})
    assert code(client.post(url, json={**base, "t_start": 700, "t_end": 900, "period_start_s": 500})) == (422, "reloj_incoherente")
    gap = client.post(url, json={**base, "t_start": 700, "t_end": 900, "period_start_s": 1200}).json()
    assert gap["period_start_s"] == 1200, "la cámara se paró diez minutos: es posible"
    e = events.create(conn, bare.id, {"type": "touch", "t": 710.0})
    assert e["clock"]["label"] == "20:10"


def test_tramos_propuestos_no_cuentan_hasta_confirmarlos(client, conn, bare):
    h1 = client.post(f"/api/matches/{bare.id}/periods", json={"kind": "H1", "name": "1ª parte"}).json()
    s = db.insert(conn, "segments", {"match_id": bare.id, "asset_id": bare.asset["id"], "kind": "play", "period_id": h1["id"], "t_start": 10, "t_end": 500, "period_start_s": 0, "source": "auto", "review_status": "proposed"})
    e = events.create(conn, bare.id, {"type": "touch", "t": 70.0})
    assert e["clock"]["period_id"] is None
    assert client.patch(f"/api/segments/{s['id']}", json={"review_status": "confirmed"}).json()["review_status"] == "confirmed"
    assert events.load(conn, ids=[e["id"]])[0]["clock"]["label"] == "01:00"
    assert client.patch(f"/api/segments/{s['id']}", json={"t_start": 20}).json()["review_status"] == "corrected"


# ── Cobertura revisada ───────────────────────────────────────────────────────────────────────


def test_cobertura_une_lo_equivalente(client, conn, make, m):
    p = make.player(m.project_id, "Ada", team_id=m.home["id"])
    url = f"/api/matches/{m.id}/coverage"
    base = {"asset_id": m.asset["id"], "scope": "player", "player_id": p["id"]}

    def ranges():
        return sorted((c["t_start"], c["t_end"], c["families"]) for c in client.get(f"/api/matches/{m.id}").json()["coverage"])

    client.post(url, json={**base, "t_start": 100, "t_end": 200})
    client.post(url, json={**base, "t_start": 300, "t_end": 400})
    client.post(url, json={**base, "t_start": 150, "t_end": 250, "families": ["pass"]})
    assert ranges() == [(100, 200, ["*"]), (150, 250, ["pass"]), (300, 400, ["*"])], "revisar solo los pases no es revisarlo todo"
    joined = client.post(url, json={**base, "t_start": 200, "t_end": 310}).json()
    assert (joined["t_start"], joined["t_end"]) == (100, 400) and len(ranges()) == 2
    client.post(f"/api/matches/{m.id}/undo")
    assert ranges() == [(100, 200, ["*"]), (150, 250, ["pass"]), (300, 400, ["*"])], "unir es un solo paso"
    assert code(client.post(url, json={"asset_id": m.asset["id"], "scope": "player", "t_start": 0, "t_end": 1})) == (422, "cobertura_no_valida")
    assert code(client.post(url, json={**base, "t_start": 0, "t_end": 1, "families": ["nada"]})) == (422, "cobertura_no_valida")


# ── Control del balón ────────────────────────────────────────────────────────────────────────


def test_control_nuevo_recorta_a_los_anteriores(client, m):
    url = f"/api/matches/{m.id}/control"

    def add(a, b, state="team", team=m.home["id"]):
        r = client.post(url, json={"asset_id": m.asset["id"], "t_start": a, "t_end": b, "state": state, "team_id": team})
        assert r.status_code == 201, r.text
        return r.json()

    def now():
        return [(c["t_start"], c["t_end"], c["state"], c["team_id"]) for c in client.get(url).json()]

    home, away = m.home["id"], m.away["id"]
    add(100, 200)
    add(200, 300, team=away)
    mid = add(140, 160, state="out")
    before = [(100, 140, "team", home), (140, 160, "out", None), (160, 200, "team", home), (200, 300, "team", away)]
    assert now() == before
    add(150, 250, state="contested", team=None)
    assert now() == [(100, 140, "team", home), (140, 150, "out", None), (150, 250, "contested", None), (250, 300, "team", away)]
    client.post(f"/api/matches/{m.id}/undo")
    assert now() == before
    client.patch(f"/api/control/{mid['id']}", json={"t_start": 90})
    assert now() == [(90, 160, "out", None), (160, 200, "team", home), (200, 300, "team", away)]
    assert code(client.post(url, json={"asset_id": m.asset["id"], "t_start": 1, "t_end": 2, "state": "team"})) == (422, "control_no_valido")


def test_una_posesion_propuesta_se_confirma_se_corrige_o_se_descarta(client, conn, m):
    url = f"/api/matches/{m.id}/control"
    rows = [db.insert(conn, "control_intervals", {"match_id": m.id, "asset_id": m.asset["id"], "t_start": a, "t_end": a + 10, "state": "team", "team_id": m.home["id"],
                                                  "source": "auto", "confidence": 0.6, "review_status": "proposed"}) for a in (100.0, 200.0, 300.0)]
    ok, fixed, wrong = (r["id"] for r in rows)
    assert client.patch(f"/api/control/{ok}", json={"review_status": "confirmed"}).json()["review_status"] == "confirmed"
    assert client.patch(f"/api/control/{fixed}", json={"team_id": m.away["id"]}).json()["review_status"] == "corrected"
    assert client.patch(f"/api/control/{wrong}", json={"review_status": "rejected"}).status_code == 200
    assert [(c["id"], c["review_status"], c["source"]) for c in client.get(url).json()] == [(ok, "confirmed", "auto"), (fixed, "corrected", "auto")]
    for _ in range(3):
        client.post(f"/api/matches/{m.id}/undo")
    assert [c["review_status"] for c in client.get(url).json()] == ["proposed"] * 3


# ── Deshacer ─────────────────────────────────────────────────────────────────────────────────


def test_deshacer_rehacer_e_historial(client, m):
    url = f"/api/matches/{m.id}"
    assert client.post(f"{url}/undo").json() == {"group": None}
    e = client.post(f"{url}/events", json={"type": "touch", "t": 100.0}).json()
    client.patch(f"/api/events/{e['id']}", json={"t": 120.0})
    d = client.get(url).json()
    assert (d["can_undo"], d["can_redo"], d["undo_label"], d["redo_label"]) == (True, False, "Editar toque", None)
    group = client.post(f"{url}/undo").json()["group"]
    assert group["undone"] is True and group["changes"][0]["entity"] == "events" and group["changes"][0]["after"]["t"] == 120.0
    assert client.get(f"/api/events/{e['id']}").json()["t"] == 100.0
    assert client.get(url).json()["redo_label"] == "Editar toque"
    assert client.post(f"{url}/redo").json()["group"]["undone"] is False
    assert client.get(f"/api/events/{e['id']}").json()["t"] == 120.0
    history = client.get(f"{url}/history").json()
    assert [(g["label"], g["undone"], len(g["changes"])) for g in history] == [("Editar toque", False, 1), ("Añadir toque", False, 1)]
    assert len(client.get(f"{url}/history", params={"limit": 1}).json()) == 1
    revision = client.get(url).json()["revision"]
    client.post(f"{url}/undo")
    assert client.get(url).json()["revision"] > revision, "deshacer también invalida informes hechos con otros datos"


# ── Secuencias y anotaciones ─────────────────────────────────────────────────────────────────


def test_secuencias(client, make, m):
    url = f"/api/matches/{m.id}/sequences"
    s = client.post(url, json={"asset_id": m.asset["id"], "phase": "build_up", "t_start": 3660, "t_end": 3680, "title": "Salida", "tags": ["corta"]}).json()
    assert s["clock"]["label"] == "46:00" and s["outcome"] is None and s["event_ids"] == []
    assert client.patch(f"/api/sequences/{s['id']}", json={"phase": "attack", "outcome": "gol"}).json()["outcome"] == "gol"
    other = make.match()
    foreign = client.post(f"/api/matches/{other.match['id']}/events", json={"type": "touch", "t": 1.0}).json()["id"]
    assert client.patch(f"/api/sequences/{s['id']}", json={"event_ids": [foreign]}).status_code in (404, 422), "un evento de otro partido no entra"
    assert client.get("/api/tags", params={"project_id": m.project_id}).json() == [{"tag": "corta", "n": 0}]
    client.delete(f"/api/sequences/{s['id']}")
    assert client.get(url).json() == []


def test_anotaciones(client, m):
    url = f"/api/matches/{m.id}/annotations"
    arrow = {"asset_id": m.asset["id"], "kind": "arrow", "t_start": 100, "t_end": 103, "geometry": {"x1": 0.1, "y1": 0.2, "x2": 0.5, "y2": 0.6}}
    a = client.post(url, json=arrow).json()
    assert a["geometry"] == arrow["geometry"] and a["event_id"] is None and a["style"] == {}
    assert client.patch(f"/api/annotations/{a['id']}", json={"t_end": 104, "text": "aquí"}).json()["t_end"] == 104
    assert code(client.post(url, json={**arrow, "geometry": {"x1": 0.1}})) == (422, "dibujo_no_valido")
    assert code(client.post(url, json={**arrow, "geometry": {"x1": 640, "y1": 1, "x2": 2, "y2": 3}})) == (422, "dibujo_no_valido")
    assert client.post(url, json={**arrow, "kind": "nube"}).status_code == 422
    assert client.get(url, params={"asset_id": "vid_otro"}).json() == []
    client.delete(f"/api/annotations/{a['id']}")
    client.post(f"/api/matches/{m.id}/undo")
    assert [x["text"] for x in client.get(url).json()] == ["aquí"]


@pytest.mark.parametrize("path", ["events", "control", "sequences", "annotations", "history"])
def test_partido_que_no_existe(client, path):
    if path == "events":
        assert client.post("/api/matches/mat_no/events", json={"type": "touch", "t": 1}).status_code == 404
    else:
        assert client.get(f"/api/matches/mat_no/{path}").status_code == 404
