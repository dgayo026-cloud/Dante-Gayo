"""Alineación: la lista entera de un golpe, los cambios, el dorsal que cambia a mitad y a quién no se puede quitar. Nombres inventados."""

from __future__ import annotations

import pytest

from entrelineas import db
from entrelineas.metrics import engine


@pytest.fixture
def sheet(client, conn, make):
    """Un partido con seis fichas del local (Ada 1 … Fe 6) y una del visitante (Gil 9)."""
    m = make.match()
    m.ids = {n: make.player(m.project_id, n, team_id=m.home["id"], default_number=i, role="midfielder")["id"] for i, n in enumerate(("Ada", "Bea", "Cai", "Dan", "Eli", "Fe"), 1)}
    m.ids["Gil"] = make.player(m.project_id, "Gil", team_id=m.away["id"], default_number=9)["id"]
    m.path = f"/api/matches/{m.match['id']}"

    def call(method, path, expect=200, **body):
        r = client.request(method, m.path + path, **({"json": body} if body else {}))
        assert r.status_code == expect, r.text
        return r.json()

    def put(*entries, expect=200, team=None):
        return call("PUT", "/lineup", expect, team_id=(team or m.home)["id"], entries=[{"player_id": m.ids[e]} if isinstance(e, str) else e for e in entries])

    def sub(period, at_s, out=None, into=None, expect=200, **kw):
        return call("POST", "/substitutions", expect, period_id=period["id"], at_s=at_s, out_player_id=m.ids.get(out), in_player_id=m.ids.get(into), **kw)

    def rows():
        return {r["name"]: {k: v for k, v in r.items() if k != "updated_at"} for r in db.rows(conn, "SELECT pa.*, p.name FROM participations pa JOIN players p ON p.id=pa.player_id WHERE pa.match_id=?", (m.match["id"],))}

    def times(name):
        kinds = {m.h1["id"]: "1", m.h2["id"]: "2"}
        return [(kinds.get(s["period_id"], "?"), s["start_s"], s["end_s"]) for s in rows()[name]["stints"]]
    m.call, m.put, m.sub, m.rows, m.times = call, put, sub, rows, times
    return m


def entry(m, name, **kw):
    return {"player_id": m.ids[name], **kw}


# ── La lista entera ──────────────────────────────────────────────────────────────────────────


def test_la_alineacion_entera_es_un_solo_paso(sheet):
    got = sheet.put(entry(sheet, "Ada", number=1, role="goalkeeper", starter=True), entry(sheet, "Bea", number=20, position_label="interior", starter=True),
                    entry(sheet, "Cai", starter=False), entry(sheet, "Dan", starter=False, played=False), {"player_name": "Hugo", "number": 30})
    assert {p["player_name"]: (p["number"], p["role"], p["starter"], p["played"]) for p in got["participations"]} == {
        "Ada": (1, "goalkeeper", True, None), "Bea": (20, "midfielder", True, None), "Cai": (3, "midfielder", False, None),      # sin dorsal dicho, el de su ficha
        "Dan": (4, "midfielder", False, False), "Hugo": (30, None, None, None)}
    assert {p["team_id"] for p in got["participations"]} == {sheet.home["id"]} and got["undo_label"] == "Guardar la alineación"
    sheet.call("POST", "/undo")
    assert sheet.rows() == {}
    sheet.call("POST", "/redo")
    assert len(sheet.rows()) == 5


def test_un_nombre_igual_no_es_la_misma_persona(sheet, conn):
    sheet.put("Ada", {"player_name": "Ada", "number": 77})
    same = db.rows(conn, "SELECT id FROM players WHERE name='Ada'")
    assert len(same) == 2 and len(db.rows(conn, "SELECT id FROM participations")) == 2


def test_de_quien_sigue_se_conserva_lo_que_no_se_dice(sheet, conn):
    sheet.put(entry(sheet, "Ada", number=8, position_label="pivote", starter=True), "Bea", "Cai")
    sheet.sub(sheet.h2, 900, "Ada", "Bea")
    before = sheet.rows()
    got = sheet.put(entry(sheet, "Ada", role="forward"), "Bea")      # Cai no tenía nada: se quita sin más
    after = sheet.rows()
    assert set(after) == {"Ada", "Bea"} and got["can_undo"]
    assert {k: after["Ada"][k] for k in ("id", "number", "position_label", "starter", "stints", "role")} == {**{k: before["Ada"][k] for k in ("id", "number", "position_label", "starter", "stints")}, "role": "forward"}
    # Mandar lo mismo no es un paso.
    revision = db.get(conn, "matches", sheet.match["id"])["revision"]
    sheet.put(entry(sheet, "Ada", role="forward"), "Bea")
    assert db.get(conn, "matches", sheet.match["id"])["revision"] == revision


def test_no_se_quita_a_quien_ya_tiene_algo_en_el_partido(sheet, conn, make):
    sheet.put("Ada", "Bea", "Cai", "Dan", "Eli", "Fe")
    base = {"match_id": sheet.match["id"], "asset_id": sheet.asset["id"]}
    for t in (100, 200):
        db.insert(conn, "events", {**base, "family": "pass", "type": "pass", "t": t, "player_id": sheet.ids["Ada"]})
    db.insert(conn, "events", {**base, "family": "pass", "type": "pass", "t": 300, "participants": [{"player_id": sheet.ids["Bea"], "role": "receiver"}]})
    db.insert(conn, "events", {**base, "family": "pass", "type": "pass", "t": 400, "player_id": sheet.ids["Fe"], "review_status": "rejected"})
    run = db.insert(conn, "analysis_runs", {**base, "kind": "tracking", "config_hash": "x", "t_start": 0, "t_end": 9, "status": "done"})
    track = db.insert(conn, "tracks", {**base, "run_id": run["id"], "cls": "player", "t_start": 0, "t_end": 9, "n": 2})
    db.insert(conn, "identity_links", {**base, "track_id": track["id"], "player_id": sheet.ids["Cai"], "t_start": 0, "t_end": 9, "status": "confirmed"})
    sheet.sub(sheet.h2, 0, None, "Dan")
    before = sheet.rows()
    error = sheet.put("Eli", expect=409)["error"]
    assert error["code"] == "jugador_con_datos" and error["detail"]["players"] == [
        {"player_id": sheet.ids["Ada"], "name": "Ada", "events": 2, "identity": False, "minutes": False}, {"player_id": sheet.ids["Bea"], "name": "Bea", "events": 1, "identity": False, "minutes": False},
        {"player_id": sheet.ids["Cai"], "name": "Cai", "events": 0, "identity": True, "minutes": False}, {"player_id": sheet.ids["Dan"], "name": "Dan", "events": 0, "identity": False, "minutes": True}]
    assert "«Ada» tiene 2 jugadas, «Bea» tiene 1 jugada, «Cai» tiene su recorrido en el vídeo y «Dan» tiene minutos apuntados" in error["message"]
    assert sheet.rows() == before       # todo o nada: a Fe, que solo tiene una jugada descartada, tampoco se la ha quitado
    sheet.put("Ada", "Bea", "Cai", "Dan")
    assert set(sheet.rows()) == {"Ada", "Bea", "Cai", "Dan"}
    sheet.call("POST", "/undo")
    assert sheet.rows() == before


@pytest.mark.parametrize("entries, code, words", [
    ([("Ada", {"number": 7}), ("Bea", {"number": 7})], "dorsal_repetido", "El 7 lo llevan «Ada» y «Bea»"),
    ([("Ada", {}), ("Ada", {})], "jugador_repetido", "dos veces"),
    ([("Ada", {"starter": True, "played": False})], "no_jugo_con_minutos", "es titular"),
])
def test_lo_que_no_puede_ser_se_dice_y_no_se_guarda(sheet, entries, code, words):
    error = sheet.put(*(entry(sheet, n, **kw) for n, kw in entries), expect=422)["error"]
    assert error["code"] == code and words in error["message"] and sheet.rows() == {}


def test_nadie_esta_en_los_dos_equipos(sheet):
    sheet.put("Gil", team=sheet.away)
    assert sheet.put("Gil", expect=409)["error"]["code"] == "en_el_otro_equipo"
    # Los dorsales son de cada equipo: el 9 puede estar en los dos.
    got = sheet.put(entry(sheet, "Ada", number=9))
    assert sorted((p["player_name"], p["number"]) for p in got["participations"]) == [("Ada", 9), ("Gil", 9)]
    assert sheet.put("Ada", expect=422, team={"id": "tea_otro"})["error"]["code"] == "equipo_de_otro_partido"


def test_quien_estaba_sin_equipo_entra_con_sus_jugadas(sheet, conn, make):
    sheet.ids["Gil"] = make.player(sheet.project_id, "Gil sin equipo")["id"]
    db.insert(conn, "participations", {"match_id": sheet.match["id"], "player_id": sheet.ids["Gil"], "number": 9})
    e = db.insert(conn, "events", {"match_id": sheet.match["id"], "asset_id": sheet.asset["id"], "family": "pass", "type": "pass", "t": 100, "player_id": sheet.ids["Gil"]})
    sheet.put("Gil", team=sheet.away)
    assert sheet.rows()["Gil sin equipo"]["team_id"] == sheet.away["id"] and db.get(conn, "events", e["id"])["team_id"] == sheet.away["id"]


# ── Propuesta ────────────────────────────────────────────────────────────────────────────────


def test_se_propone_la_del_ultimo_partido_o_la_plantilla_sin_guardar_nada(sheet, conn):
    path = f"/lineup/suggestion?team_id={sheet.home['id']}"
    got = sheet.call("GET", path)
    assert (got["source"], got["title"]) == ("roster", None) and [(e["player_name"], e["number"], e["starter"]) for e in got["entries"]] == [(n, i, None) for i, n in enumerate(("Ada", "Bea", "Cai", "Dan", "Eli", "Fe"), 1)]
    db.update(conn, "matches", sheet.match["id"], {"date": "2026-10-10"})

    def other(title, date, *who):
        row = db.insert(conn, "matches", {"project_id": sheet.project_id, "title": title, "date": date, "home_team_id": sheet.home["id"]})
        for name, number, starter in who:
            db.insert(conn, "participations", {"match_id": row["id"], "player_id": sheet.ids[name], "team_id": sheet.home["id"], "number": number, "starter": starter, "played": True, "minutes_declared": 90})
    other("Sin fecha", None, ("Fe", 6, True))
    other("Después", "2026-11-01", ("Eli", 5, True))
    assert sheet.call("GET", path)["title"] == "Después"        # no hay ninguno anterior
    other("Antiguo", "2026-09-01", ("Dan", 4, True))
    other("Anterior", "2026-10-03", ("Bea", 22, False), ("Ada", 13, True), ("Cai", 13, None))
    other("Vacío", "2026-10-09")
    got = sheet.call("GET", path)
    assert (got["source"], got["title"]) == ("last_match", "Anterior")
    assert [(e["player_name"], e["number"], e["starter"]) for e in got["entries"]] == [("Ada", 13, True), ("Bea", 22, False), ("Cai", None, None)]      # el 13 no puede ser de dos
    assert all("minutes_declared" not in e and "played" not in e for e in got["entries"]) and sheet.rows() == {}      # lo que jugaron aquel día no es de este
    sheet.call("PUT", "/lineup", team_id=sheet.home["id"], entries=got["entries"])
    assert len(sheet.rows()) == 3


# ── Cambios ──────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def playing(sheet):
    sheet.put(*(entry(sheet, n, starter=True) for n in ("Ada", "Bea")), entry(sheet, "Cai", starter=False), "Dan")
    return sheet


def test_un_cambio_cierra_un_rato_y_abre_el_otro(playing):
    got = playing.sub(playing.h2, 900, "Ada", "Cai")        # minuto 60
    assert playing.times("Ada") == [("1", 0, None), ("2", 0, 900)] and playing.times("Cai") == [("2", 900, None)] and playing.times("Bea") == []
    assert playing.rows()["Cai"]["played"] is True and got["undo_label"] == "Apuntar un cambio"
    # En fútbol 7 y en categorías base se vuelve a entrar.
    playing.sub(playing.h2, 1500, "Cai", "Ada")
    assert playing.times("Ada") == [("1", 0, None), ("2", 0, 900), ("2", 1500, None)] and playing.times("Cai") == [("2", 900, 1500)]
    playing.call("POST", "/undo")
    playing.call("POST", "/undo")
    assert playing.times("Ada") == playing.times("Cai") == [] and playing.rows()["Cai"]["played"] is None


def test_un_cambio_en_la_primera_parte_vale_para_la_segunda(playing):
    playing.sub(playing.h1, 1200, "Ada", "Dan")
    assert playing.times("Ada") == [("1", 0, 1200)] and playing.times("Dan") == [("1", 1200, None), ("2", 0, None)]
    assert playing.rows()["Dan"]["starter"] is False        # no se sabía, y quien entra en el 20 no salió de inicio
    playing.sub(playing.h2, 0, "Dan", "Cai")                # en el descanso
    assert playing.times("Dan") == [("1", 1200, None)] and playing.times("Cai") == [("2", 0, None)]


def test_quien_se_cae_antes_de_empezar_no_fue_titular(playing):
    playing.sub(playing.h1, 0, "Ada", "Cai")
    rows = playing.rows()
    assert (rows["Ada"]["starter"], rows["Ada"]["played"], rows["Ada"]["stints"]) == (False, False, [])
    assert (rows["Cai"]["starter"], rows["Cai"]["played"]) == (True, True) and playing.times("Cai") == [("1", 0, None), ("2", 0, None)]


def test_solo_entra_o_solo_sale(playing):
    playing.sub(playing.h2, 600, "Bea")                     # expulsión
    playing.sub(playing.h1, 300, None, "Dan")               # llega tarde
    assert playing.times("Bea") == [("1", 0, None), ("2", 0, 600)] and playing.times("Dan") == [("1", 300, None), ("2", 0, None)]


def test_los_cambios_dan_los_minutos(playing, conn):
    playing.sub(playing.h2, 900, "Ada", "Cai")

    def played(name):
        return engine.exposure(conn, playing.match["id"], playing.ids[name])["played_min"]
    assert played("Ada") == pytest.approx(60) and played("Cai") == pytest.approx(30) and played("Bea") is None      # de Bea no consta: no es cero


@pytest.mark.parametrize("half, at_s, out, into, code", [
    ("h2", 900, None, "Ada", "ya_esta_en_el_campo"), ("h2", 900, "Cai", None, "no_esta_en_el_campo"), ("h2", 900, "Dan", None, "no_esta_en_el_campo"),
    ("h1", 3600, "Ada", "Cai", "minuto_fuera"), ("h1", 2700, "Ada", "Cai", "minuto_fuera"), ("h1", -1, "Ada", "Cai", "minuto_fuera"),
    ("h1", 60, "Ada", "Ada", "mismo_jugador"), ("h1", 60, None, None, "falta_jugador"), ("h1", 60, "Ada", "Eli", "no_esta_en_la_lista"), ("h1", 60, "Ada", "Gil", "equipos_distintos"),
])
def test_un_cambio_imposible_no_se_apunta(playing, half, at_s, out, into, code):
    if into == "Gil":
        playing.put("Gil", team=playing.away)
    before = playing.rows()
    assert playing.sub(getattr(playing, half), at_s, out, into, expect=422)["error"]["code"] == code
    assert playing.rows() == before


def test_en_el_anadido_vale_lo_que_duro_la_parte(playing, conn):
    db.update(conn, "periods", playing.h2["id"], {"duration_s": 2940.0})
    playing.sub(playing.h2, 2820, "Ada", "Cai")
    assert playing.times("Cai") == [("2", 2820, None)]


def test_quien_ya_salio_no_puede_salir_ni_entrar_antes_de_lo_apuntado(playing):
    playing.sub(playing.h2, 900, "Ada", "Cai")
    assert playing.sub(playing.h2, 1200, "Ada", expect=422)["error"]["code"] == "no_esta_en_el_campo"
    error = playing.sub(playing.h2, 300, None, "Cai", expect=422)["error"]
    assert error["code"] == "ya_entra_despues" and "Cai" in error["message"]


def test_el_dorsal_puede_cambiar_a_mitad(playing, client, conn):
    playing.sub(playing.h2, 900, "Ada", "Cai", number=33)       # Cai tenía el 3: con el 33 solo está en ese rato
    cai = playing.rows()["Cai"]
    assert cai["number"] == 3 and cai["stints"] == [{"period_id": playing.h2["id"], "start_s": 900, "end_s": None, "number": 33}]
    # Bea se cambia al 14 en la segunda parte. El dorsal del partido no cambia y se puede volver a guardar la lista.
    bea = playing.rows()["Bea"]
    halves = [{"period_id": playing.h1["id"], "start_s": 0, "end_s": None}, {"period_id": playing.h2["id"], "start_s": 0, "end_s": None, "number": 14}]
    r = client.patch(f"/api/participations/{bea['id']}", json={"stints": halves})
    assert r.status_code == 200 and [s.get("number") for s in r.json()["stints"]] == [None, 14]
    playing.put("Ada", "Bea", "Cai", "Dan")
    assert playing.rows()["Bea"]["number"] == 2 and playing.rows()["Bea"]["stints"][1]["number"] == 14
    # El 14 está en el campo: nadie más entra con él. Y un dorsal imposible no pasa.
    assert playing.sub(playing.h2, 1200, None, "Dan", expect=422, number=14)["error"]["code"] == "dorsal_repetido"
    assert client.patch(f"/api/participations/{bea['id']}", json={"stints": [{**halves[0], "number": -1}]}).status_code == 422
    # A quien no tenía dorsal se le queda el que lleva al entrar.
    db.update(conn, "participations", playing.rows()["Dan"]["id"], {"number": None})
    playing.sub(playing.h2, 1200, None, "Dan", number=40)
    assert playing.rows()["Dan"]["number"] == 40 and "number" not in playing.rows()["Dan"]["stints"][0]


def test_soy_yo_se_dice_una_vez(sheet, client, conn):
    """En el partido siguiente, al guardar la alineación ya eres tú: lo que etiquetes sale a tu nombre."""
    client.patch(f"/api/players/{sheet.ids['Bea']}", json={"is_me": True})
    assert sheet.put("Ada")["main_player_id"] is None, "no estás en la lista"
    assert sheet.put("Ada", "Bea")["main_player_id"] == sheet.ids["Bea"]
    sheet.call("PATCH", "", main_player_id=sheet.ids["Ada"])
    assert sheet.put("Ada", "Bea", "Cai")["main_player_id"] == sheet.ids["Ada"], "si sigues a otro en este partido, se respeta"
