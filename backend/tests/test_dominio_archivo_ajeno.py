"""Eventos de un archivo de otro programa: qué se propone, qué decide la persona, los relojes, los errores y los duplicados."""

from __future__ import annotations

import json
from typing import Any

import pytest

from entrelineas import db
from entrelineas.domain import events
from entrelineas.vision import review

HEAD = "Id;Mitad;Reloj;Acción;Resultado;Club;Jugador;Dorsal;Comentario\n"
FILE = HEAD + ("a1;1;12:30;Ball Receipt;;Local;Ada P.;8;de cara\n"
               "a2;2;63:12;Pase;Completado;Local;Bea;6;\n"
               "a3;1;20:00;Duelo aéreo;;Rival;Zoe;4;\n")


@pytest.fixture
def m(conn, make):
    out = make.match()
    out.id = out.match["id"]
    out.me = make.player(out.project_id, "Ada Peña", team_id=out.home["id"])
    out.mate = make.player(out.project_id, "Bea", team_id=out.home["id"])
    for p, n in ((out.me, 8), (out.mate, 6)):
        db.insert(conn, "participations", {"match_id": out.id, "player_id": p["id"], "team_id": out.home["id"], "number": n})
    return out


def inspect(client, m, content: str, fmt: str = "csv", **kw) -> dict[str, Any]:
    r = client.post(f"/api/matches/{m.id}/events/import/inspect", json={"format": fmt, "content": content, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def send(client, m, content: str, mapping: dict[str, Any], fmt: str = "csv", status: int = 200, **kw) -> dict[str, Any]:
    r = client.post(f"/api/matches/{m.id}/events/import", json={"format": fmt, "content": content, "mapping": mapping, **kw})
    assert r.status_code == status, r.text
    return r.json()


def simple(columns: str = "t type", **kw) -> dict[str, Any]:
    """Un mapeo con las columnas llamadas como nuestros campos."""
    return {"provider": "Otro", "columns": {c: c for c in columns.split()}, "clock": "video", "types": {"pass": {"type": "pass"}}, **kw}


def counts(r) -> tuple[int, int, int, int]:
    return r["created"], r["updated"], r["skipped"], len(r["errors"])


def stored(conn, m) -> list[db.Row]:
    return db.rows(conn, "SELECT * FROM events WHERE match_id=? ORDER BY t, id", (m.id,))


# ── Mirar el archivo ─────────────────────────────────────────────────────────────────────────


def test_inspeccion_propone_sin_guardar_nada(client, conn, m):
    got = inspect(client, m, FILE)
    assert (got["ours"], got["total"]) == (False, 3)
    assert {c["name"]: c["suggestion"] for c in got["columns"]} == {
        "Id": "external_id", "Mitad": "period", "Reloj": "minute", "Acción": "type", "Resultado": "outcome", "Club": "team", "Jugador": "player",
        "Dorsal": "player_number", "Comentario": "notes"}
    assert got["columns"][2]["samples"] == ["12:30", "63:12", "20:00"]
    assert got["values"] == {"teams": ["Local", "Rival"], "players": ["Ada P.", "Bea", "Zoe"], "types": ["Ball Receipt", "Pase", "Duelo aéreo"]}
    idea = got["suggestion"]
    assert idea["clock"] == "match" and idea["teams"] == {"Local": m.home["id"], "Rival": None}
    assert idea["types"] == {"Ball Receipt": {"type": "reception", "outcome": None}, "Pase": {"type": "pass", "outcome": None}, "Duelo aéreo": None}
    assert idea["players"] == {"Ada P.": m.me["id"], "Bea": m.mate["id"], "Zoe": None}, "por dorsal y equipo del partido, no por parecerse"
    assert stored(conn, m) == [] and db.rows(conn, "SELECT id FROM change_groups") == []


def test_un_archivo_nuestro_se_reconoce_y_entra_como_siempre(client, conn, m):
    text = "schema;type;t;player\nentrelineas-eventos/1;pass;100;Bea\n"
    assert inspect(client, m, text)["ours"] is True
    assert inspect(client, m, '{"schema": "entrelineas-eventos", "version": 1, "events": [{"type": "pass", "t": 1}]}', "json")["ours"] is True
    assert counts(send(client, m, text, simple())) == (1, 0, 0, 0)
    e = stored(conn, m)[0]
    assert (e["review_status"], e["player_id"], e["external_id"]) == ("confirmed", m.mate["id"], None)


def test_cambiar_una_columna_vuelve_a_sacar_sus_valores(client, m):
    text = "t;Tipo;Subtipo\n1;Ataque;Pase\n2;Ataque;Tiro\n"
    assert inspect(client, m, text)["values"]["types"] == ["Ataque"]
    got = inspect(client, m, text, columns={"t": "t", "Subtipo": "type"})
    assert got["values"]["types"] == ["Pase", "Tiro"] and got["suggestion"]["types"]["Tiro"] == {"type": "shot", "outcome": None}


# ── Importar con el mapeo ────────────────────────────────────────────────────────────────────


def test_entran_como_propuestas_con_su_procedencia(client, conn, m):
    mapping = inspect(client, m, FILE)["suggestion"] | {"provider": "Otro Programa", "provider_version": "3.1", "players": {"Ada P.": m.me["id"], "Bea": None}}
    preview = send(client, m, FILE, mapping, dry_run=True)
    assert counts(preview) == (2, 0, 1, 0) and preview["total"] == 3 and stored(conn, m) == []
    assert any("1 fila con el tipo «Duelo aéreo» no se importa" in w["message"] for w in preview["warnings"])
    assert counts(send(client, m, FILE, mapping)) == (2, 0, 1, 0)
    a, b = stored(conn, m)
    # 12:30 de la 1ª parte, que empieza en el 60: 60 + 750. El 63:12 es el 18:12 de la 2ª, que empieza en el 3600: 3600 + 1092.
    assert (a["type"], a["t"], b["type"], b["t"], b["outcome"]) == ("reception", 810.0, "pass", 4692.0, "success")
    assert (a["player_id"], a["team_id"], a["notes"]) == (m.me["id"], m.home["id"], "de cara")
    assert (b["player_id"], b["team_id"]) == (None, m.home["id"]), "Bea está en el partido, pero la persona ha dicho que no se asigne"
    assert (a["source"], a["review_status"], a["external_id"]) == ("import", "proposed", "otro_programa:a1")
    origin = a["evidence"]["import"]
    assert (origin["provider"], origin["version"], origin["id"], origin["says"]) == ("Otro Programa", "3.1", "a1", {"type": "Ball Receipt", "player": "Ada P.", "team": "Local"})
    assert client.get("/api/events", params={"match_id": m.id}).json()["events"][0]["counts"] is False


def test_un_nombre_igual_no_asigna_a_nadie(client, conn, m):
    text = "t;type;player;team\n10;pass;Ada Peña;Local\n20;pass;Ada Peña;Local\n"
    r = send(client, m, text, simple("t type player team"))
    assert counts(r) == (2, 0, 0, 0) and all(e["player_id"] is None and e["team_id"] is None for e in stored(conn, m))
    assert {w["message"] for w in r["warnings"]} == {"2 filas de «Ada Peña» sin jugador asignado: no se ha dicho quién es.",
                                                     "2 filas con el equipo «Local» sin equipo asignado: no se ha dicho cuál es."}


def test_dos_con_el_mismo_nombre_en_el_archivo_se_eligen_aparte(client, conn, m):
    text = "t;type;player;team\n10;pass;García;Local\n20;pass;García;Visitante\n"
    keys = inspect(client, m, text)["values"]["players"]
    assert keys == ["García · Local", "García · Visitante"]
    send(client, m, text, simple("t type player team", players={keys[0]: m.me["id"], keys[1]: None}))
    assert [e["player_id"] for e in stored(conn, m)] == [m.me["id"], None]


def test_reimportar_no_duplica_y_respeta_lo_revisado(client, conn, m):
    text = "t;type\n10;pass\n10;pass\n30;pass\n"                         # sin identificador propio; las dos primeras son iguales
    assert counts(send(client, m, text, simple())) == (3, 0, 0, 0)
    assert counts(send(client, m, text, simple())) == (0, 0, 3, 0)
    first, _, last = stored(conn, m)
    events.update(conn, first["id"], {"review_status": "confirmed"})
    events.update(conn, last["id"], {"review_status": "rejected"})
    # Con otro desfase, la que sigue pendiente se mueve; la confirmada y la descartada ya son cosa de la persona.
    assert counts(send(client, m, text, simple(clock_offset_s=5))) == (0, 1, 2, 0)
    assert sorted((e["t"], e["review_status"]) for e in stored(conn, m)) == [(10.0, "confirmed"), (15.0, "proposed"), (30.0, "rejected")]


def test_un_solo_paso_de_deshacer(client, conn, m):
    send(client, m, "t;type\n10;pass\n30;pass\n", simple())
    client.post(f"/api/matches/{m.id}/undo")
    assert stored(conn, m) == []


# ── Relojes ──────────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(("clock", "text", "offset", "expected"), [
    ("video", "t;type\n1:00;pass\n75,5;pass\n", 2.5, [62.5, 78.0]),
    ("match", "t;type\n10:00;pass\n47:10;pass\n45+1:30;pass\n63;pass\n", 0, [660.0, 2850.0, 3730.0, 4680.0]),
    ("match", "t;type\n600;pass\n2830;pass\n", 0, [660.0, 3730.0]),                       # segundos de partido: alguno pasa de 130
    ("match", "minute;second;type\n10;30;pass\n", 0, [690.0]),
    ("period", "period;t;type\n1;10:00;pass\nsegunda parte;1:00;pass\n", 0, [660.0, 3660.0]),
    ("match", "t;type\n10:00;pass\n", -4, [656.0]),
])
def test_relojes(client, conn, m, clock, text, offset, expected):
    conn.execute("UPDATE segments SET t_end=t_end+180 WHERE period_id=?", (m.h1["id"],))       # la 1ª parte se alarga tres minutos
    send(client, m, text, simple(text.splitlines()[0].replace(";", " "), clock=clock, clock_offset_s=offset))
    assert [e["t"] for e in stored(conn, m)] == expected


def test_fin_de_la_jugada(client, conn, m):
    text = "t;t_end;type\n10:00;10:08;pass\n12:00;11:00;pass\n"
    r = send(client, m, text, simple("t t_end type", clock="match"))
    assert [(e["row"], e["field"]) for e in r["errors"]] == [(3, "t_end")]
    assert [(e["t"], e["t_end"]) for e in stored(conn, m)] == [(660.0, 668.0)]


# ── Lo que no se puede leer ──────────────────────────────────────────────────────────────────


def test_errores_por_fila_y_nada_a_medias(client, conn, m):
    text = ("period;t;type\n1;99999;pass\n1;;pass\n1;1:75;pass\n2;100;pass\n1;100;\n3;100;pass\n1;100;pass;de más\n1;100;pass\n")
    r = send(client, m, text, simple("period t type"))
    assert counts(r) == (1, 0, 0, 7) and r["total"] == 8 and [e["row"] for e in r["errors"]] == list(range(2, 9))
    said = [e["message"] for e in r["errors"]]
    for words, message in zip(("fuera del vídeo", "Falta el tiempo", "no es un tiempo", "no cae en «2ª parte»", "Falta el tipo", "no tiene la parte «3»", "más celdas"), said, strict=True):
        assert words in message, message
    r = send(client, m, "t;type\n80:00;pass\n99:00;pass\n", simple(clock="match"))
    assert counts(r) == (1, 0, 0, 1) and "no está en ningún tramo de vídeo marcado" in r["errors"][0]["message"]


@pytest.mark.parametrize(("change", "words"), [
    ({"columns": {"t": "t"}}, "columna tiene el tipo"), ({"columns": {"type": "type"}}, "columna tiene el tiempo"),
    ({"columns": {"t": "t", "type": "type", "otra": "notes"}}, "no tiene la columna «otra»"), ({"columns": {"t": "type", "type": "type"}}, "mismo dato"),
    ({"columns": {"t": "t", "type": "color"}}, "No existe el campo «color»"), ({"teams": {"X": "tea_no"}}, "no es de este proyecto"),
    ({"players": {"X": "pla_no"}}, "no es de este proyecto"), ({"types": {"pass": {"type": "nada"}}}, "no existe: nada"),
    ({"types": {"pass": {"type": "pass", "outcome": "goal"}}}, "no sirve"),
])
def test_un_mapeo_imposible_no_importa_nada(client, conn, m, change, words):
    r = send(client, m, "t;type\n10;pass\n", simple() | change, status=422)
    assert r["error"]["code"] == "mapeo_no_valido" and words in r["error"]["message"] and stored(conn, m) == []


@pytest.mark.parametrize(("fmt", "content"), [("csv", ""), ("csv", "t;type\n"), ("csv", 't;type\n"1;pass\n'), ("json", "{"), ("json", "[]"), ("json", '{"a": 3}'), ("json", "[1, 2]")])
def test_archivo_danado(client, m, fmt, content):
    r = client.post(f"/api/matches/{m.id}/events/import/inspect", json={"format": fmt, "content": content})
    assert r.status_code == 422 and r.json()["error"]["code"] == "archivo_no_valido"


def test_json_con_campos_anidados(client, conn, m):
    text = json.dumps({"meta": {"v": 1}, "plays": [{"id": 7, "type": {"name": "Shot"}, "minute": 10, "second": 5, "period": 1, "team": {"name": "Local"}, "tags": ["x"]}]})
    got = inspect(client, m, text, "json")
    assert {c["name"]: c["suggestion"] for c in got["columns"]} == {"id": "external_id", "type.name": "type", "minute": "minute", "second": "second", "period": "period", "team.name": "team"}
    assert got["suggestion"]["types"] == {"Shot": {"type": "shot", "outcome": None}}, "«Shot» es nuestro tipo `shot` con mayúscula"
    mapping = got["suggestion"] | {"provider": "Otro", "types": {"Shot": {"type": "shot", "outcome": "goal"}}}
    assert counts(send(client, m, text, mapping, "json")) == (1, 0, 0, 0)
    e = stored(conn, m)[0]
    assert (e["type"], e["outcome"], e["t"], e["team_id"], e["external_id"]) == ("shot", "goal", 665.0, m.home["id"], "otro:7")


def test_un_valor_raro_no_cierra_el_paso_a_los_demas(client, m):
    got = inspect(client, m, f"tiempo;tipo;dorsal;equipo\n5;Pase;²;Local\n6;Pase;8;Local\n7;Pase;{'9' * 23};Local\n")
    assert list(got["suggestion"]["players"].values()) == [None, m.me["id"], None]
    got = inspect(client, m, '[{"time": 5, "type": "pass", "player": "Ana \\ud83d"}]', fmt="json")
    assert "Ana ?" in json.dumps(got, ensure_ascii=False)


def test_borrar_a_alguien_borra_tambien_como_se_llamaba_en_el_archivo(client, conn, m):
    mapping = simple("t type player", players={"Ada la Importada": m.me["id"], "Bea B.": m.mate["id"]})
    send(client, m, "t;type;player\n5;pass;Ada la Importada\n6;pass;Bea B.\n7;pass;Ada la Importada\n", mapping)
    last = stored(conn, m)[2]["id"]
    assert client.patch(f"/api/events/{last}", json={"player_id": m.mate["id"]}).status_code == 200      # corregida: ya no es suya, pero el archivo la nombraba
    assert client.delete(f"/api/players/{m.me['id']}?force=true").status_code == 204
    assert "Ada la Importada" not in "\n".join(conn.iterdump())
    assert [e["evidence"]["import"]["says"] for e in stored(conn, m)] == [{"type": "pass"}, {"type": "pass", "player": "Bea B."}, {"type": "pass"}]


def test_resultado_que_no_existe_se_deja_vacio_y_se_dice(client, conn, m):
    r = send(client, m, "t;type;outcome\n10;pass;tremendo\n", simple("t type outcome"))
    assert counts(r) == (1, 0, 0, 0) and stored(conn, m)[0]["outcome"] is None and any("«tremendo»" in w["message"] for w in r["warnings"])


@pytest.mark.parametrize(("first", "second"), [("First half", "Second half"), ("Primera parte", "Segunda parte"), ("1H", "2H"), ("1", "2")])
def test_la_primera_parte_es_la_primera_aunque_no_lo_sea_en_la_lista(client, conn, m, first, second):
    text = f"period;minute;type\n{first};10:00;pass\n{second};12:00;pass\n"
    mapping = simple("period minute type", clock="period")
    db.update(conn, "periods", m.h1["id"], {"ord": 3})       # borrada y vuelta a añadir: va detrás de la segunda
    r = send(client, m, text, mapping)
    assert counts(r) == (2, 0, 0, 0) and [(e["t"], e["notes"]) for e in stored(conn, m)] == [(660.0, ""), (4320.0, "")]
    conn.execute("DELETE FROM events")
    # El vídeo solo trae la segunda: la de la primera no se coloca en ella.
    conn.execute("DELETE FROM segments WHERE period_id=?", (m.h1["id"],))
    conn.execute("DELETE FROM periods WHERE id=?", (m.h1["id"],))
    conn.execute("UPDATE segments SET t_start=60, t_end=2760 WHERE period_id=?", (m.h2["id"],))
    r = send(client, m, text, mapping)
    assert [(e["row"], e["field"]) for e in r["errors"]] == [(2, "period")] and f"no tiene la parte «{first}»" in r["errors"][0]["message"]
    assert [e["t"] for e in stored(conn, m)] == [780.0]


def test_el_reloj_de_partido_no_depende_del_orden_de_la_lista(client, conn, m):
    db.update(conn, "periods", m.h1["id"], {"ord": 3})
    assert counts(send(client, m, "minute;type\n10:00;pass\n50:00;pass\n", simple("minute type", clock="match"))) == (2, 0, 0, 0)
    assert [e["t"] for e in stored(conn, m)] == [660.0, 3900.0]


def test_un_dorsal_que_cambia_de_dueño_es_de_quien_lo_llevaba_entonces(client, conn, make, m):
    sub = make.player(m.project_id, "Carla", team_id=m.home["id"])
    db.insert(conn, "participations", {"match_id": m.id, "player_id": sub["id"], "team_id": m.home["id"], "number": 12,
                                       "stints": [{"period_id": m.h2["id"], "start_s": 600, "end_s": None, "number": 8}]})
    conn.execute("UPDATE participations SET stints=? WHERE player_id=?", (json.dumps([{"period_id": m.h1["id"], "start_s": 0, "end_s": None}, {"period_id": m.h2["id"], "start_s": 0, "end_s": 600}]), m.me["id"]))
    text = "minute;type;player_number;team\n50:00;pass;8;Local\n79:00;pass;8;Local\n80:00;pass;12;Local\n"
    got = inspect(client, m, text)
    key, other = got["suggestion"]["players"]
    assert got["suggestion"]["players"] == {key: None, other: sub["id"]}, "el 8 lo llevaron dos: elige la persona"
    mapping = simple("minute type player_number team", clock="match", teams={"Local": m.home["id"]}, players={key: m.me["id"], other: sub["id"]})
    r = send(client, m, text, mapping)
    assert counts(r) == (3, 0, 0, 0) and [e["player_id"] for e in stored(conn, m)] == [m.me["id"], sub["id"], sub["id"]]
    assert [w["message"] for w in r["warnings"] if "dorsal" in w["message"]] == [f"1 fila de «{key}» para «Carla»: en ese rato llevaba ese dorsal."]
    # Igual con quien la recibe. Sin elegir a nadie, sigue sin jugador; y si el archivo da el nombre, manda el nombre.
    conn.execute("DELETE FROM events")
    send(client, m, "minute;type;secondary_player\n50:00;pass;8\n79:00;pass;8\n", simple("minute type secondary_player", clock="match", players={"8": m.me["id"]}))
    assert [p["player_id"] for e in events.load(conn, match_ids=[m.id]) for p in e["participants"]] == [m.me["id"], sub["id"]]
    conn.execute("DELETE FROM events")
    send(client, m, text, mapping | {"players": {}})
    assert [e["player_id"] for e in stored(conn, m)] == [None] * 3
    conn.execute("DELETE FROM events")
    send(client, m, "minute;type;player_number;team;player\n79:00;pass;8;Local;Ada\n", simple("minute type player_number team player", clock="match", teams={"Local": m.home["id"]}, players={"Ada": m.me["id"]}))
    assert stored(conn, m)[0]["player_id"] == m.me["id"]


# ── Lo que ya estaba ─────────────────────────────────────────────────────────────────────────


def test_lo_que_ya_esta_se_avisa_y_va_a_la_bandeja(client, conn, m):
    mine = events.create(conn, m.id, {"type": "reception", "t": 811.2, "player_id": m.me["id"]})
    events.create(conn, m.id, {"type": "reception", "t": 811.0, "player_id": m.mate["id"]})         # otra jugadora: no es la misma
    text = "id;t;type;player\nx1;810;Control;Ada\nx2;900;Control;Ada\n"
    mapping = simple("t type player", types={"Control": {"type": "control"}}, players={"Ada": m.me["id"]})
    mapping["columns"]["id"] = "external_id"
    preview = send(client, m, text, mapping, dry_run=True)
    assert [(d["row"], d["event_id"]) for d in preview["possible_duplicates"]] == [(2, mine["id"])]
    assert "«Recepción» de Ada Peña (ya en el partido), en 12:31, a 1,2 s." in preview["possible_duplicates"][0]["message"]
    send(client, m, text, mapping)
    new = next(e for e in stored(conn, m) if e["external_id"] == "otro:x1")
    twin, = [i for i in review.items(conn, m.id, "open") if i["kind"] == "duplicate"]
    assert twin["payload"]["event_ids"] == [mine["id"], new["id"]], "se queda la que ya estaba"
    # Fusionada, no vuelve a aparecer al importar otra vez.
    review.resolve(conn, twin["id"], {"action": "merge"})
    again = send(client, m, text, mapping)
    assert counts(again) == (0, 0, 2, 0) and again["possible_duplicates"] == []


def test_jugadas_seguidas_del_mismo_archivo_no_son_duplicados(client, conn, m):
    text = "t;type\n10;pass\n10,8;pass\n11,5;pass\n"
    assert send(client, m, text, simple())["possible_duplicates"] == []
    assert {i["kind"] for i in review.items(conn, m.id, "open")} == {"event_proposal"}
    # Otro archivo sin identificadores que las vuelve a traer un poco movidas sí se avisa.
    moved = send(client, m, "t;type\n10,3;pass\n", simple())
    assert moved["created"] == 1 and len(moved["possible_duplicates"]) == 1
    assert "duplicate" in {i["kind"] for i in review.items(conn, m.id, "open")}


def test_la_misma_jugada_en_un_trozo_sin_sincronizar_se_avisa(client, conn, make, m):
    """El trozo y el completo no se conocen: lo que los une es el minuto de la parte que tienen los dos."""
    clip = make.asset(m.id, 600.0, ord=1, label="Trozo")
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": clip["id"], "period_id": m.h2["id"], "kind": "play", "t_start": 0, "t_end": 600, "period_start_s": 600.0})
    mine = events.create(conn, m.id, {"type": "pass", "t": 100.0, "asset_id": clip["id"]})          # 11:40 de la segunda
    r = send(client, m, "t;type\n4301;pass\n4320;pass\n760;pass\n", simple(), asset_id=m.asset["id"])       # 11:41 y 12:00 de la segunda, y 11:40 de la primera
    assert r["created"] == 3 and [(d["row"], d["event_id"]) for d in r["possible_duplicates"]] == [(2, mine["id"])]
    assert "(ya en el partido, en otro vídeo)" in r["possible_duplicates"][0]["message"] and "a 1,0 s." in r["possible_duplicates"][0]["message"]
    twin, = [i for i in review.items(conn, m.id, "open") if i["kind"] == "duplicate"]
    assert mine["id"] in twin["payload"]["event_ids"] and len(stored(conn, m)) == 4, "se pregunta, no se une solo"


def test_la_propuesta_importada_se_revisa_en_la_bandeja(client, conn, m):
    send(client, m, "t;type;player\n700;pass;Ada\n", simple("t type player", provider_version="2"))
    item, = review.items(conn, m.id, "open")
    assert item["kind"] == "event_proposal" and "«Otro» (versión 2)" in item["description"] and "«Ada»" in item["description"]
    review.resolve(conn, item["id"], {"action": "correct", "patch": {"player_id": m.me["id"]}})
    e = stored(conn, m)[0]
    assert (e["review_status"], e["player_id"], e["team_id"]) == ("corrected", m.me["id"], m.home["id"])
    assert review.items(conn, m.id, "open") == []
