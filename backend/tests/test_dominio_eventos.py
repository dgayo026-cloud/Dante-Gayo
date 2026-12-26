"""Eventos: validación, lectura con relojes y sentido de ataque, revisión, acciones en bloque y fusión."""

from __future__ import annotations

import time

import pytest

from entrelineas import db, journal
from entrelineas.domain import events
from entrelineas.errors import AppError


@pytest.fixture
def m(conn, make):
    out = make.match()
    out.id = out.match["id"]
    out.me = make.player(out.project_id, "Ada", team_id=out.home["id"], default_number=8)
    out.mate = make.player(out.project_id, "Bea", team_id=out.home["id"], default_number=6)
    out.foe = make.player(out.project_id, "Cleo", team_id=out.away["id"], default_number=8)
    for p, team in ((out.me, out.home), (out.mate, out.home), (out.foe, out.away)):
        db.insert(conn, "participations", {"match_id": out.id, "player_id": p["id"], "team_id": team["id"], "number": p["default_number"]})
    return out


def problems(exc) -> dict[str, str]:
    assert exc.value.code == "evento_no_valido" and exc.value.status == 422
    return {p["campo"]: p["motivo"] for p in exc.value.detail}


def test_crear_y_leer_con_todo_calculado(conn, m):
    e = events.create(conn, m.id, {"type": "pass", "t": 3600 + 1092.0, "player_id": m.me["id"], "outcome": "success",
                                   "field_x": 60.0, "field_y": 10.0, "field_end_x": 20.0, "field_end_y": 30.0,
                                   "participants": [{"player_id": m.mate["id"], "role": "receiver"}], "attrs": {"pressure": "tight"}, "tags": ["salida", "salida "]})
    assert (e["type_label"], e["family"], e["kind"], e["player_name"], e["team_name"]) == ("Pase", "pass", "point", "Ada", "Local")
    assert e["asset_id"] == m.asset["id"] and e["team_id"] == m.home["id"], "vídeo único y equipo del jugador se completan solos"
    assert e["clock"]["label"] == "63:12" and e["clock"]["period_id"] == m.h2["id"] and e["period_id"] is None
    # En la segunda parte el local ataca hacia la izquierda: (60, 10) en un campo de 105 × 68 es (45, 58).
    assert (e["attack_x"], e["attack_y"], e["attack_end_x"], e["attack_end_y"]) == (45.0, 58.0, 85.0, 38.0)
    assert e["derived"]["direction"] == "forward" and e["derived"]["final_third"] is True
    assert e["participants"] == [{"player_id": m.mate["id"], "role": "receiver", "player_name": "Bea"}]
    assert e["location_source"] == "manual" and e["tags"] == ["salida"] and e["counts"] is True
    assert e["clip"] == {"t_start": 4687.0, "t_end": 4697.0}
    assert (e["review_status"], e["source"], e["taxonomy_id"], e["taxonomy_version"]) == ("confirmed", "manual", "futbol-base", 1)


def test_clip_no_se_sale_del_video(conn, m):
    first = events.create(conn, m.id, {"type": "touch", "t": 2.0})
    last = events.create(conn, m.id, {"type": "touch", "t": 6598.0})
    assert first["clip"] == {"t_start": 0.0, "t_end": 7.0} and last["clip"] == {"t_start": 6593.0, "t_end": 6600.0}
    own = events.update(conn, first["id"], {"clip_start": 1.0, "clip_end": 3.0})
    assert own["clip"] == {"t_start": 1.0, "t_end": 3.0}


@pytest.mark.parametrize(("data", "field", "words"), [
    ({"type": "passs", "t": 100.0}, "type", "No existe el tipo"),
    ({"type": "pass", "t": 100.0, "outcome": "goal"}, "outcome", "no es un resultado"),
    ({"type": "touch", "t": 100.0, "outcome": "success"}, "outcome", "no lleva resultado"),
    ({"type": "pass", "t": 100.0, "attrs": {"body": "back"}}, "attrs.body", "no tiene el atributo"),
    ({"type": "reception", "t": 100.0, "attrs": {"body": "sideways"}}, "attrs.body", "Opciones: facing"),
    ({"type": "reception", "t": 100.0, "attrs": {"turned": "sí"}}, "attrs.turned", "solo admite sí o no"),
    ({"type": "touch", "t": 7000.0}, "t", "dura 6600.00 s"),
    ({"type": "carry", "t": 100.0, "t_end": 90.0}, "t_end", "anterior al inicio"),
    ({"type": "touch", "t": 100.0, "field_x": 300.0, "field_y": 1.0}, "field_x", "fuera del campo"),
    ({"type": "touch", "t": 100.0, "img_x": 0.5}, "img_y", "las dos coordenadas"),
    ({"type": "touch", "t": 100.0, "player_id": "pla_otro"}, "player_id", "no es de este proyecto"),
])
def test_validacion_por_campo(conn, m, data, field, words):
    with pytest.raises(AppError) as exc:
        events.create(conn, m.id, data)
    assert words in problems(exc)[field]
    assert not db.rows(conn, "SELECT id FROM events")


def test_qué_cuenta(conn, m):
    """Regla 4: revisado, en juego y fuera de repetición."""
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.asset["id"], "kind": "replay", "t_start": 500, "t_end": 520})
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.asset["id"], "kind": "closeup", "t_start": 600, "t_end": 620})

    def counts(**kw):
        return events.create(conn, m.id, {"type": "touch", **kw})["counts"]

    assert counts(t=100.0)
    assert not counts(t=510.0), "tramo de repetición"
    assert not counts(t=100.0, is_replay=True)
    assert not counts(t=3000.0), "descanso: entre las dos partes"
    assert counts(t=610.0), "etiquetado en un primer plano: ocurrió"
    assert not counts(t=100.0, source="auto"), "una propuesta no cuenta hasta revisarla"
    assert not counts(t=100.0, review_status="rejected")


def test_sin_partes_marcadas_los_eventos_cuentan(conn, make):
    m = make.match(periods=False)
    e = events.create(conn, m.match["id"], {"type": "touch", "t": 754.0})
    assert e["counts"] and e["clock"]["label"] == "vídeo 12:34" and e["clock"]["period_id"] is None


def test_propuesta_confirmada_o_corregida(conn, m):
    def proposal():
        return events.create(conn, m.id, {"type": "pass", "t": 100.0, "source": "auto", "confidence": 0.6, "player_id": m.me["id"]})["id"]

    a, b, c, d = proposal(), proposal(), proposal(), proposal()
    assert events.update(conn, a, {"review_status": "confirmed"})["review_status"] == "confirmed"
    assert events.update(conn, b, {"review_status": "confirmed", "outcome": "success"})["review_status"] == "corrected"
    assert events.update(conn, c, {"notes": "mirar"})["review_status"] == "proposed", "una nota no es una revisión"
    corrected = events.update(conn, d, {"t": 101.0})
    assert corrected["review_status"] == "corrected" and corrected["confidence"] == 0.6, "la confianza del cálculo no se toca"
    assert events.update(conn, d, {"review_status": "confirmed"})["review_status"] == "corrected", "confirmar no olvida que se corrigió"
    manual = events.create(conn, m.id, {"type": "pass", "t": 5.0})
    assert events.update(conn, manual["id"], {"t": 6.0})["review_status"] == "confirmed"


def test_atributos_se_fusionan_y_null_borra(conn, m):
    e = events.create(conn, m.id, {"type": "reception", "t": 100.0, "attrs": {"body": "back", "turned": False}})
    e = events.update(conn, e["id"], {"attrs": {"pressure": "near", "turned": None}})
    assert e["attrs"] == {"body": "back", "pressure": "near"}


def test_reclasificar_conserva_solo_lo_que_encaja(conn, m):
    e = events.create(conn, m.id, {"type": "pass", "t": 100.0, "outcome": "intercepted", "attrs": {"pressure": "near", "vertical": True}})
    e = events.update(conn, e["id"], {"type": "dribble"})
    assert (e["family"], e["outcome"], e["attrs"], e["type_label"]) == ("attack", None, {"pressure": "near"}, "Regate")


def test_cambiar_jugador_cambia_su_equipo(conn, m):
    e = events.create(conn, m.id, {"type": "touch", "t": 100.0, "player_id": m.me["id"]})
    assert events.update(conn, e["id"], {"player_id": m.foe["id"]})["team_id"] == m.away["id"]


def test_ubicacion_desde_la_calibracion(conn, m, monkeypatch):
    """Con pista confirmada y calibración válida se completa la posición; si cambia el instante, se recalcula."""
    from entrelineas.vision import paths

    a = m.asset["id"]
    cal = db.insert(conn, "calibrations", {"match_id": m.id, "asset_id": a, "t_start": 0, "t_end": 1000, "t_ref": 0, "points": [], "field_length_m": 105, "field_width_m": 68, "status": "valid"})
    run = db.insert(conn, "analysis_runs", {"match_id": m.id, "asset_id": a, "kind": "tracking", "config_hash": "x", "t_start": 0, "t_end": 1000})
    good, other = (db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.id, "asset_id": a, "cls": "player", "t_start": 0, "t_end": 1000, "n": 10})["id"] for _ in range(2))
    db.insert(conn, "identity_links", {"match_id": m.id, "asset_id": a, "track_id": good, "player_id": m.me["id"], "t_start": 0, "t_end": 1000, "status": "confirmed"})

    def positions(conn, match_id, asset_id, t_from, t_to, player_id=None, hz=None):
        t = (t_from + t_to) / 2
        return [{"t": t, "x": 99.0, "y": 1.0, "track_id": other}, {"t": t - 0.2, "x": 1.0, "y": 1.0, "track_id": good}, {"t": t + 0.04, "x": t / 10, "y": 20.0, "track_id": good}]

    monkeypatch.setattr(paths, "positions", positions)
    e = events.create(conn, m.id, {"type": "touch", "t": 100.0, "player_id": m.me["id"]})
    assert (e["field_x"], e["field_y"], e["location_source"], e["calibration_id"]) == (10.0, 20.0, "calibrated", cal["id"])
    e = events.update(conn, e["id"], {"t": 200.0})
    assert (e["field_x"], e["location_source"]) == (20.0, "calibrated")
    e = events.update(conn, e["id"], {"field_x": 50.0, "field_y": 30.0})
    assert (e["field_x"], e["location_source"], e["calibration_id"]) == (50.0, "manual", None)
    assert events.update(conn, e["id"], {"t": 300.0})["field_x"] == 50.0, "lo puesto a mano se queda"
    assert events.create(conn, m.id, {"type": "touch", "t": 100.0, "player_id": m.mate["id"]})["field_x"] is None, "sin pista confirmada no se inventa"


def test_filtros(client, conn, m):
    def add(**kw):
        return client.post(f"/api/matches/{m.id}/events", json=kw).json()["id"]

    back = add(type="reception", t=100.0, player_id=m.me["id"], attrs={"body": "back", "turned": True}, tags=["patrón"])
    half = add(type="reception", t=200.0, player_id=m.me["id"], attrs={"body": "half_turn"}, notes="Recibió con PRESIÓN alta")
    late = add(type="reception", t=3700.0, player_id=m.mate["id"], attrs={"body": "back"})
    carry = add(type="carry", t=300.0, t_end=310.0, player_id=m.me["id"])
    gone = add(type="touch", t=400.0, review_status="rejected")

    def ids(**q):
        r = client.get("/api/events", params={"match_id": m.id, **q}).json()
        assert r["total"] == len(r["events"])
        return [e["id"] for e in r["events"]]

    assert ids() == [back, half, carry, late], "por tiempo y sin rechazados"
    assert ids(include_rejected=True) == [back, half, carry, gone, late]
    assert ids(review_status="rejected") == [gone]
    assert ids(period_id=m.h1["id"], attr="body:back") == [back]
    assert ids(attr=["body:back", "body:half_turn"]) == [back, half, late]
    assert ids(attr=["body:back", "turned:true"]) == [back]
    assert ids(t_from=305, t_to=306) == [carry], "un episodio cuenta mientras dura"
    assert ids(tag="patrón") == [back] and ids(q="presion alta") == [half] and ids(q="espaldas") == [back, late]
    assert ids(type=["carry", "pass"]) == [carry] and ids(player_id=m.mate["id"]) == [late]
    page = client.get("/api/events", params={"match_id": m.id, "limit": 2, "offset": 1}).json()
    assert page["total"] == 4 and [e["id"] for e in page["events"]] == [half, carry]
    assert client.get("/api/tags", params={"project_id": m.project_id}).json() == [{"tag": "patrón", "n": 1}]


def test_en_bloque_es_un_solo_paso(client, conn, m):
    ids = [events.create(conn, m.id, {"type": "touch", "t": float(t), "source": "auto"})["id"] for t in range(100, 105)]
    before = db.one(conn, "SELECT count(*) AS n FROM change_groups")["n"]
    url = f"/api/matches/{m.id}/events/bulk"
    assert client.post(url, json={"ids": ids, "action": "confirm"}).json() == {"n": 5}
    assert client.post(url, json={"ids": ids[:2], "action": "update", "patch": {"player_id": m.me["id"], "tags": ["x"]}}).json() == {"n": 2}
    assert [e["review_status"] for e in events.load(conn, match_ids=[m.id])] == ["corrected"] * 2 + ["confirmed"] * 3
    assert client.post(url, json={"ids": ids[3:], "action": "delete"}).json() == {"n": 2}
    assert db.one(conn, "SELECT count(*) AS n FROM change_groups")["n"] == before + 3
    for _ in range(3):
        client.post(f"/api/matches/{m.id}/undo")
    restored = events.load(conn, match_ids=[m.id])
    assert [e["id"] for e in restored] == ids and {e["review_status"] for e in restored} == {"proposed"}
    r = client.post(url, json={"ids": [ids[0], "evt_no"], "action": "delete"})
    assert r.status_code == 404 and len(events.load(conn, match_ids=[m.id])) == 5, "si uno falla no se borra ninguno"


def test_fusionar_y_deshacer(client, conn, make, m):
    cam2 = make.asset(m.id, 6600.0, ord=1, filename="b.mp4", sync_ref_asset_id=m.asset["id"], sync_offset_s=5.0)
    keep = events.create(conn, m.id, {"type": "pass", "t": 100.0, "player_id": m.me["id"], "attrs": {"pressure": "near"}, "tags": ["a"], "notes": "uno", "source": "auto",
                                      "asset_id": m.asset["id"]})
    dup = events.create(conn, m.id, {"type": "pass", "t": 100.4, "outcome": "success", "attrs": {"pressure": "tight", "vertical": True}, "tags": ["b"], "notes": "dos",
                                     "asset_id": m.asset["id"], "external_id": "x-1", "participants": [{"player_id": m.mate["id"], "role": "receiver"}]})
    seen = events.create(conn, m.id, {"type": "pass", "t": 95.0, "asset_id": cam2["id"], "external_id": "x-2"})
    recv = events.create(conn, m.id, {"type": "reception", "t": 101.0, "asset_id": m.asset["id"]})
    events.link(conn, m.id, recv["id"], dup["id"], "reception_of_pass")
    seq = client.post(f"/api/matches/{m.id}/sequences", json={"asset_id": m.asset["id"], "phase": "attack", "t_start": 90, "t_end": 110, "event_ids": [dup["id"], recv["id"]]}).json()
    clip = db.insert(conn, "clips", {"match_id": m.id, "asset_id": m.asset["id"], "event_id": dup["id"], "title": "c", "t_start": 95, "t_end": 105})
    snapshot = {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in ("events", "event_links", "event_sightings")}

    r = client.post(f"/api/matches/{m.id}/events/merge", json={"keep_id": keep["id"], "merge_ids": [dup["id"], seen["id"]]}).json()
    assert r["id"] == keep["id"] and r["outcome"] == "success" and r["attrs"] == {"pressure": "near", "vertical": True}, "lo suyo manda y lo vacío se completa"
    assert r["tags"] == ["a", "b"] and r["notes"] == "uno\ndos" and r["participants"][0]["player_name"] == "Bea"
    assert r["review_status"] == "corrected" and r["links"] == [{"id": r["links"][0]["id"], "kind": "reception_of_pass", "other_id": recv["id"], "direction": "to"}]
    assert [(s["asset_id"], s["t"]) for s in db.rows(conn, "SELECT * FROM event_sightings")] == [(cam2["id"], 95.0)], "la otra cámara no se pierde"
    assert db.get(conn, "sequences", seq["id"])["event_ids"] == [keep["id"], recv["id"]]
    assert db.get(conn, "clips", clip["id"])["event_id"] == keep["id"]
    assert len(events.load(conn, match_ids=[m.id])) == 2

    client.post(f"/api/matches/{m.id}/undo")
    assert {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in snapshot} == snapshot
    assert db.get(conn, "sequences", seq["id"])["event_ids"] == [dup["id"], recv["id"]]


def test_enlaces(client, conn, m):
    a, b = (events.create(conn, m.id, {"type": "pass", "t": t})["id"] for t in (100.0, 101.0))
    url = f"/api/matches/{m.id}/links"
    body = {"from_id": a, "to_id": b, "kind": "same_play"}
    link = client.post(url, json=body).json()["id"]
    assert client.post(url, json=body).json()["id"] == link, "repetirlo no duplica"
    assert client.post(url, json={**body, "to_id": a}).status_code == 422
    assert client.post(url, json={**body, "kind": "otra"}).status_code == 422
    assert client.delete(f"/api/links/{link}").status_code == 204
    assert client.get(f"/api/events/{a}").json()["links"] == []


def test_borrar_quita_de_secuencias_y_se_deshace(client, conn, m):
    a, b = (events.create(conn, m.id, {"type": "pass", "t": t})["id"] for t in (100.0, 101.0))
    s = client.post(f"/api/matches/{m.id}/sequences", json={"asset_id": m.asset["id"], "phase": "attack", "t_start": 90, "t_end": 110, "event_ids": [a, b]}).json()
    assert s["clock"]["label"] == "00:30"
    client.delete(f"/api/events/{a}")
    assert client.get(f"/api/matches/{m.id}/sequences").json()[0]["event_ids"] == [b]
    client.post(f"/api/matches/{m.id}/undo")
    assert client.get(f"/api/matches/{m.id}/sequences").json()[0]["event_ids"] == [a, b]
    assert client.get(f"/api/events/{a}").status_code == 200


def test_borrar_recupera_enlaces_segunda_camara_y_dibujos(client, conn, make, m):
    cam2 = make.asset(m.id, 6600.0, ord=1, filename="b.mp4")
    a, b = (events.create(conn, m.id, {"type": "pass", "t": t, "asset_id": m.asset["id"]})["id"] for t in (100.0, 101.0))
    events.link(conn, m.id, b, a, "same_play")
    db.insert(conn, "event_sightings", {"event_id": a, "match_id": m.id, "asset_id": cam2["id"], "t": 95.0})
    client.post(f"/api/matches/{m.id}/annotations", json={"asset_id": m.asset["id"], "event_id": a, "kind": "spot", "t_start": 100, "t_end": 101, "geometry": {"x": 0.5, "y": 0.5, "r": 0.1}})
    tables = ("events", "event_links", "event_sightings", "annotations")
    before = {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in tables}
    assert all(before.values())
    client.post(f"/api/matches/{m.id}/events/bulk", json={"ids": [a, b], "action": "delete"})
    assert not any(db.rows(conn, f"SELECT * FROM {t}") for t in tables)
    client.post(f"/api/matches/{m.id}/undo")
    assert {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in tables} == before


def test_quien_cambio_que(conn, m):
    e = events.create(conn, m.id, {"type": "touch", "t": 100.0}, author="ana")
    events.update(conn, e["id"], {"t": 101.0}, author="luis")
    row = db.get(conn, "events", e["id"])
    assert (row["created_by"], row["updated_by"]) == ("ana", "luis")
    last = journal.history(conn, m.id)[0]
    assert last["author"] == "luis" and last["label"] == "Editar toque"
    assert last["changes"][0]["before"]["t"] == 100.0 and last["changes"][0]["after"]["t"] == 101.0
    events.update(conn, e["id"], {"t": 101.0})
    assert len(journal.history(conn, m.id)) == 2, "guardar sin cambios no crea un paso de deshacer"


def test_tres_mil_eventos_en_menos_de_medio_segundo(conn, m):
    with db.tx(conn):
        for i in range(3000):
            db.insert(conn, "events", {"match_id": m.id, "asset_id": m.asset["id"], "type": "pass", "family": "pass", "t": 60 + i * 0.9, "player_id": m.me["id"],
                                       "team_id": m.home["id"], "field_x": 40.0, "field_y": 30.0, "field_end_x": 60.0, "field_end_y": 20.0, "attrs": {"pressure": "near"}})
    queries: list[str] = []
    conn.set_trace_callback(queries.append)
    start = time.perf_counter()
    found = events.load(conn, match_ids=[m.id])
    elapsed = time.perf_counter() - start
    conn.set_trace_callback(None)
    assert len(found) == 3000 and len(queries) < 20
    assert elapsed < 0.5
