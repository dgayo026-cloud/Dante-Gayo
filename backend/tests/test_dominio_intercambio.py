"""Importar y exportar eventos: ida y vuelta, errores por fila, dorsales y minutos, tipos desconocidos y fórmulas."""

from __future__ import annotations

import csv
import io
import json
import re
from pathlib import Path

import pytest

from entrelineas import db
from entrelineas.domain import events
from entrelineas.domain.exchange import (
    COLUMNS,
    SCHEMA,
    VERSION,
    _Bad,
    export_events,
    import_events,
    parse_minute,
    parse_seconds,
)

STAMPS = ("updated_at",)


@pytest.fixture
def m(conn, make):
    out = make.match()
    out.id = out.match["id"]
    out.me = make.player(out.project_id, "Ada Peña", team_id=out.home["id"])
    out.mate = make.player(out.project_id, "Bea", team_id=out.home["id"])
    for p, n in ((out.me, 8), (out.mate, 6)):
        db.insert(conn, "participations", {"match_id": out.id, "player_id": p["id"], "team_id": out.home["id"], "number": n})
    return out


def table(text: str) -> list[dict[str, str]]:
    return list(csv.DictReader(io.StringIO(text.removeprefix("\ufeff"), newline=""), delimiter=";"))


def send(client, m, content, fmt="csv", **kw):
    r = client.post(f"/api/matches/{m.id}/events/import", json={"format": fmt, "content": content, "dry_run": False, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def counts(r) -> tuple[int, int, int, int]:
    return r["created"], r["updated"], r["skipped"], len(r["errors"])


# ── Ida y vuelta ─────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def rich(conn, make, m):
    """Partido con todo lo que un evento puede llevar."""
    cam2 = make.asset(m.id, 6600.0, ord=1, filename="b.mp4", sync_ref_asset_id=m.asset["id"], sync_offset_s=5.0)
    a = m.asset["id"]
    e1 = events.create(conn, m.id, {"asset_id": a, "type": "pass", "t": 3600 + 1092.04, "player_id": m.me["id"], "outcome": "success", "tags": ["salida|corta", "a\\b", "=SUMA(1)"],
                                    "field_x": 60.123, "field_y": 10.0, "field_end_x": 20.0, "field_end_y": 30.0, "attrs": {"pressure": "tight", "vertical": True},
                                    "participants": [{"player_id": m.mate["id"], "role": "receiver"}], "notes": "=HYPERLINK(\"x\";1)\nsegunda línea; con «punto y coma»"}, author="ana")
    e2 = events.create(conn, m.id, {"asset_id": a, "type": "carry", "t": 61.0, "t_end": 64.5, "clip_start": 58.0, "clip_end": 70.0, "source": "auto", "confidence": 0.625, "notes": "'-- raro"})
    e3 = events.create(conn, m.id, {"asset_id": cam2["id"], "type": "touch", "t": 500.0, "is_replay": True, "img_x": 0.25, "img_y": 0.5})
    e4 = events.create(conn, m.id, {"asset_id": a, "type": "touch", "t": 700.0, "review_status": "rejected"})
    e5 = events.create(conn, m.id, {"asset_id": a, "type": "touch", "t": 3000.0, "period_id": m.h1["id"], "external_id": "prov-9"})
    events.link(conn, m.id, e1["id"], e2["id"], "same_play")
    db.insert(conn, "event_sightings", {"event_id": e1["id"], "match_id": m.id, "asset_id": cam2["id"], "t": 4687.0})
    return [e1, e2, e3, e4, e5]


def state(conn, match_id):
    rows = db.rows(conn, "SELECT * FROM events WHERE match_id=? ORDER BY id", (match_id,))
    links = db.rows(conn, "SELECT from_id, to_id, kind FROM event_links WHERE match_id=? ORDER BY from_id, to_id", (match_id,))
    seen = db.rows(conn, "SELECT event_id, asset_id, t, clip_start, clip_end FROM event_sightings WHERE match_id=? ORDER BY event_id", (match_id,))
    return [{k: v for k, v in r.items() if k not in STAMPS} for r in rows], links, seen


@pytest.mark.parametrize("fmt", ["csv", "json"])
def test_ida_y_vuelta_sin_perdida(client, conn, m, rich, fmt):
    r = client.get(f"/api/matches/{m.id}/events/export", params={"format": fmt})
    assert r.status_code == 200 and r.headers["content-disposition"].startswith("attachment") and r.headers["content-disposition"].endswith(f"local_visitante.{fmt}")
    text = r.content.decode()
    before = state(conn, m.id)
    assert counts(send(client, m, text, fmt)) == (0, 0, 5, 0), "volver a importar lo mismo no cambia nada"
    assert state(conn, m.id) == before

    conn.execute("DELETE FROM events WHERE match_id=?", (m.id,))
    assert counts(send(client, m, text, fmt)) == (5, 0, 0, 0)
    after = state(conn, m.id)
    assert after == before
    assert export_events(conn, m.id, fmt).split('"events"')[-1] == text.split('"events"')[-1], "el archivo sale idéntico"


def test_csv_legible_y_sin_formulas(conn, m, rich):
    text = export_events(conn, m.id, "csv")
    assert text.startswith("\ufeffschema;type;")
    row = next(r for r in table(text) if r["type"] == "pass")
    assert (row["video"], row["t"], row["period"], row["minute"], row["period_time"]) == ("prueba.mp4", "4692,04", "H2", "63:12", "1092,04")
    assert (row["player"], row["player_number"], row["team"], row["secondary_player"], row["review_status"]) == ("Ada Peña", "8", "Local", "Bea", "confirmed")
    assert row["notes"].startswith("'=HYPERLINK"), "una nota no se ejecuta como fórmula"
    risky = [c for r in csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), delimiter=";") for c in r if c.startswith(("=", "+", "@", "\t"))]
    assert risky == []


def test_exportar_con_filtros(client, m, rich):
    r = client.get(f"/api/matches/{m.id}/events/export", params={"format": "csv", "type": "touch"})
    assert [x["review_status"] for x in table(r.content.decode())] == ["confirmed", "confirmed"], "con filtros, los rechazados quedan fuera"


def test_a_otro_proyecto_con_su_vocabulario(client, conn, make, m):
    client.post("/api/taxonomies", json={"project_id": m.project_id, "name": "Entreno", "definition": {
        "types": [{"label": "Rondo", "outcomes": ["cortado"], "attributes": ["toques"]}],
        "attributes": {"toques": {"label": "Toques", "type": "number"}}, "outcomes": {"cortado": "Cortado"}}})
    events.create(conn, m.id, {"type": "custom:rondo", "t": 100.0, "player_id": m.me["id"], "outcome": "cortado", "attrs": {"toques": 2}})
    text = export_events(conn, m.id, "json")
    other = make.match()
    other.id = other.match["id"]
    first = send(client, other, text, "json")
    assert counts(first) == (0, 0, 0, 1) and first["errors"][0]["field"] == "player", "no se inventa el jugador"
    assert counts(send(client, other, text, "json", create_players=True)) == (1, 0, 0, 0)
    e = events.load(conn, match_ids=[other.id])[0]
    assert (e["type_label"], e["outcome"], e["attrs"], e["player_name"]) == ("Rondo", "cortado", {"toques": 2}, "Ada Peña")
    assert db.get(conn, "players", e["player_id"])["project_id"] == other.project_id


# ── Archivos escritos a mano ─────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("separator", [";", ",", "\t"])
def test_cabeceras_en_español_y_tiempos(client, conn, m, separator):
    rows = [["Tipo", "Tiempo", "Fin", "Dorsal", "Resultado", "Presión", "Etiquetas"],
            ["Pase", "12:34", "", "8", "Logrado", "", "a|b"],
            ["carry", "1:02:03.5", "1:02:05", "6", "", "", ""],
            ["Recepción", "754.25", "", "8", "", "", ""]]
    r = send(client, m, "\ufeff" + "\n".join(separator.join(x) for x in rows))
    assert counts(r) == (3, 0, 0, 0), r
    found = events.load(conn, match_ids=[m.id])
    assert [(e["type"], e["t"], e["t_end"], e["player_name"]) for e in found] == [
        ("pass", 754.0, None, "Ada Peña"), ("reception", 754.25, None, "Ada Peña"), ("carry", 3723.5, 3725.0, "Bea")]
    assert found[0]["outcome"] == "success" and found[0]["tags"] == ["a", "b"] and found[0]["source"] == "import"


def test_parte_y_minuto_se_llevan_al_video(client, conn, m):
    """Segunda parte: empieza en 45:00 de partido y en el segundo 3600 del vídeo."""
    r = send(client, m, "type;period;minute;period_time\npass;H2;63:12;\npass;2ª parte;;18:12\npass;1;10;\npass;H1;63;\npass;H2;20;\npass;ET1;95;\n")
    assert [e["t"] for e in events.load(conn, match_ids=[m.id])] == [660.0, 4692.0, 4692.0]
    assert [(x["row"], x["field"]) for x in r["errors"]] == [(5, "minute"), (6, "minute"), (7, "period")]
    assert "no está en ningún tramo" in r["errors"][0]["message"] and "no cae dentro" in r["errors"][1]["message"]


def test_el_numero_de_la_parte_no_es_su_sitio_en_la_lista(client, conn, m):
    db.update(conn, "periods", m.h1["id"], {"ord": 3})       # borrada y vuelta a añadir
    text = "type;period;period_time\npass;1;10:00\npass;2;12:00\n"
    assert counts(send(client, m, text)) == (2, 0, 0, 0) and [e["t"] for e in events.load(conn, match_ids=[m.id])] == [660.0, 4320.0]
    r = send(client, m, "type;period;period_time\npass;3;1:00\n")
    assert [(e["row"], e["field"]) for e in r["errors"]] == [(2, "period")], "la 3 es la prórroga, que no hay"
    block = db.insert(conn, "periods", {"match_id": m.id, "kind": "BLOCK", "name": "Parte 3", "ord": 4, "clock_start_s": 5400})
    assert "no está en ningún tramo" in send(client, m, "type;period;period_time\npass;3;1:00\n")["errors"][0]["message"], "una parte libre detrás sí es la 3"
    conn.execute("DELETE FROM periods WHERE id=?", (block["id"],))
    # Con cuartos no hay tipo que lo diga: cuenta el orden en que se juegan.
    conn.execute("UPDATE periods SET kind='Q', name='Q-' || kind")
    send(client, m, "type;period;period_time\npass;1;20:00\npass;2;22:00\n")
    assert [e["t"] for e in events.load(conn, match_ids=[m.id])] == [660.0, 1260.0, 4320.0, 4920.0]


@pytest.mark.parametrize(("text", "seconds"), [("63", 3780.0), ("63:12", 3792.0), ("45+2:10", 2830.0), ("45+2", 2820.0)])
def test_minutos(text, seconds):
    assert parse_minute(text) == seconds


@pytest.mark.parametrize("text", ["12:75", "a", "1:2:3:4", "12:3x", "-1:20"])
def test_tiempos_ilegibles(text):
    with pytest.raises(_Bad) as exc:
        parse_seconds(text)
    assert exc.value.field == "t" and text in exc.value.message


def test_errores_por_fila_y_lo_valido_entra(client, conn, m):
    text = ("tipo;t;jugador;dorsal;resultado;repeticion;columna rara\n"
            "pass;100;Ada Peña;;success;;x\n"
            "pass;abc;;;;;\n"
            ";120;;;;;\n"
            "pass;99999;;;;;\n"
            "pass;130;Nadie;;;;\n"
            "pass;140;;77;;;\n"
            "pass;150;;;goal;;\n"
            "pass;160;;;;quizá;\n"
            "\n"
            "pass;170;;8;;sí;\n")
    r = send(client, m, text, dry_run=True)
    assert counts(r) == (2, 0, 0, 7) and r["total"] == 9 and r["dry_run"]
    assert [(e["row"], e["field"], e["value"]) for e in r["errors"]] == [
        (3, "t", "abc"), (4, "type", None), (5, "t", 99999.0), (6, "player", "Nadie"), (7, "player_number", "77"), (8, "outcome", "goal"), (9, "is_replay", "quizá")]
    assert all(e["message"] for e in r["errors"]) and r["warnings"][0]["field"] == "columna rara"
    assert events.load(conn, match_ids=[m.id]) == [] and not db.rows(conn, "SELECT id FROM change_groups"), "el ensayo no deja rastro"
    assert counts(send(client, m, text)) == (2, 0, 0, 7)


def test_homonimos_se_distinguen_por_dorsal(client, conn, make, m):
    twin = make.player(m.project_id, "Ada Peña", team_id=m.away["id"])
    db.insert(conn, "participations", {"match_id": m.id, "player_id": twin["id"], "team_id": m.away["id"], "number": 11})
    r = send(client, m, "type;t;player;player_number;team\ntouch;1;Ada Peña;;\ntouch;2;ada pena;11;\ntouch;3;Ada Peña;;Local\n")
    assert [(e["row"], e["field"]) for e in r["errors"]] == [(2, "player")]
    assert [e["player_id"] for e in events.load(conn, match_ids=[m.id])] == [twin["id"], m.me["id"]]


def test_quien_ya_juega_se_encuentra_por_dorsal_y_equipo(client, conn, make, m):
    """Un archivo nuestro que vuelve a otra base no trae identificadores conocidos: el dorsal y el equipo del partido dicen quién es."""
    twin = make.player(m.project_id, "Ada Peña García", team_id=m.home["id"])                # tiene ese nombre, pero no juega este partido
    before = db.one(conn, "SELECT count(*) AS n FROM players")["n"]
    text = "type;t;player;player_number;team;player_id\ntouch;1;Ada Peña García;8;Local;pla_de_otra_base\n"
    r = send(client, m, text, create_players=True)
    assert counts(r) == (1, 0, 0, 0) and events.load(conn, match_ids=[m.id])[0]["player_id"] == m.me["id"]
    assert "lleva el 8 de su equipo" in r["warnings"][0]["message"]
    # Sin dorsal, un nombre igual fuera del partido no basta, y tampoco se crea una ficha repetida.
    r = send(client, m, "type;t;player\ntouch;2;Ada Peña García\n", create_players=True)
    assert counts(r) == (0, 0, 0, 1) and "puede ser otra persona" in r["errors"][0]["message"]
    assert db.one(conn, "SELECT count(*) AS n FROM players")["n"] == before
    assert counts(send(client, m, f"type;t;player_id\ntouch;3;{twin['id']}\n")) == (1, 0, 0, 0), "por identificador sí"


def test_el_dorsal_de_cada_rato_dice_de_quien_es(client, conn, make, m):
    """Ada lleva el 8 y sale en el 55:00. Carla entra con ese 8, y Bea pasa del 6 al 20 en el 75:00."""
    sub = make.player(m.project_id, "Carla", team_id=m.home["id"])
    def stints(player, *rows, **kw):
        row = db.one(conn, "SELECT id FROM participations WHERE player_id=?", (player["id"],)) or db.insert(conn, "participations", {"match_id": m.id, "player_id": player["id"], "team_id": m.home["id"], **kw})
        db.update(conn, "participations", row["id"], {"stints": [{"period_id": p["id"], "start_s": a, "end_s": b, "number": n} for p, a, b, n in rows]})
    stints(m.me, (m.h1, 0, None, None), (m.h2, 0, 600, None))
    stints(sub, (m.h2, 600, None, 8), number=12)
    stints(m.mate, (m.h1, 0, None, None), (m.h2, 0, 1800, None), (m.h2, 1800, None, 20))
    head = "type;minute;period;team;player_number\n"
    r = send(client, m, head + "pass;50:00;H2;Local;8\npass;55:00;H2;Local;8\npass;79:00;H2;;8\npass;79:00;H2;Local;20\npass;79:30;H2;Local;6\npass;79:40;H2;Local;12\n")
    assert counts(r) == (6, 0, 0, 0), r
    assert [e["player_name"] for e in sorted(events.load(conn, match_ids=[m.id]), key=lambda e: (e["t"], e["player_name"]))] == ["Ada Peña", "Carla", "Bea", "Carla", "Bea", "Carla"]
    # También como segundo jugador, y con un nombre que no está en la lista.
    conn.execute("DELETE FROM events")
    assert counts(send(client, m, "type;minute;period;team;player;player_number;secondary_player\npass;79:00;H2;Local;C. López;8;20\n")) == (1, 0, 0, 0)
    e, = events.load(conn, match_ids=[m.id])
    assert e["player_name"] == "Carla" and [p["player_id"] for p in e["participants"]] == [m.mate["id"]]
    # Si el minuto no lo aclara, se pregunta y se dice qué falta.
    r = send(client, m, "type;t;team;player_number\npass;3000;Local;8\n")
    assert [(e["field"], e["message"]) for e in r["errors"]] == [("player_number", "Hay 2 jugadores que encajan con el dorsal 8. Añade el nombre para distinguirlos.")]
    rival = make.player(m.project_id, "Zoe", team_id=m.away["id"])
    db.insert(conn, "participations", {"match_id": m.id, "player_id": rival["id"], "team_id": m.away["id"], "number": 6})
    assert "Añade el equipo o el nombre" in send(client, m, "type;t;player_number\npass;700;6\n")["errors"][0]["message"]


def test_una_jugada_que_ya_esta_tambien_se_avisa_con_nuestro_csv(client, conn, make, m):
    mine = events.create(conn, m.id, {"type": "pass", "t": 700.0, "player_id": m.me["id"]})
    clip = make.asset(m.id, 600.0, ord=1, filename="trozo.mp4")
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": clip["id"], "period_id": m.h1["id"], "kind": "play", "t_start": 0, "t_end": 600, "period_start_s": 600.0})
    # El trozo empieza en el 10:00, que en el completo es el segundo 660: su segundo 41,5 es el 701,5.
    text = "type;t;video;player\npass;700,4;prueba.mp4;Ada Peña\npass;700,4;prueba.mp4;Bea\nshot;700,4;prueba.mp4;\npass;41,5;trozo.mp4;\npass;300;trozo.mp4;\n"
    r = send(client, m, text, dry_run=True)
    assert [(d["row"], d["event_id"]) for d in r["possible_duplicates"]] == [(2, mine["id"]), (5, mine["id"])], r
    assert "a 0,4 s." in r["possible_duplicates"][0]["message"] and "en otro vídeo" in r["possible_duplicates"][1]["message"] and "a 1,5 s." in r["possible_duplicates"][1]["message"]
    assert counts(send(client, m, text)) == (5, 0, 0, 0), "se avisa, pero entra: nada se une solo"


def test_tipo_desconocido_entra_como_propio_con_aviso(client, conn, m):
    r = send(client, m, "type;t;outcome;attrs.altura\nGegenpressing;100;ganado;alta\ngegenpressing;200;;\n")
    assert counts(r) == (2, 0, 0, 0) and len(r["warnings"]) == 1 and "Gegenpressing" in r["warnings"][0]["message"]
    a, b = events.load(conn, match_ids=[m.id])
    assert a["type"] == b["type"] == "custom:gegenpressing" and a["type_label"] == "Gegenpressing"
    assert a["outcome"] == "ganado" and a["attrs"] == {"altura": "alta"}
    names = [x["name"] for x in client.get("/api/taxonomies", params={"project_id": m.project_id}).json()]
    assert names == ["Fútbol", "Tipos importados"]


def test_external_id_actualiza_sin_pisar_correcciones(client, conn, m):
    head = "external_id;type;t;outcome\n"
    assert counts(send(client, m, head + "p1;pass;100;success\np2;pass;200;\n")) == (2, 0, 0, 0)
    first, second = events.load(conn, match_ids=[m.id])
    events.update(conn, first["id"], {"t": 101.5})
    assert counts(send(client, m, head + "p1;pass;100;success\np2;pass;200;out\n")) == (0, 1, 1, 0)
    assert events.load(conn, ids=[first["id"]])[0]["t"] == 101.5, "la fila no cambió en el archivo: manda lo corregido aquí"
    assert events.load(conn, ids=[second["id"]])[0]["outcome"] == "out"
    r = send(client, m, head + "p3;pass;1;\np3;pass;2;\n")
    assert counts(r) == (1, 0, 0, 1) and "repetido" in r["errors"][0]["message"]


def test_importar_es_un_solo_paso_de_deshacer(client, conn, m):
    send(client, m, "type;t\n" + "".join(f"pass;{t}\n" for t in range(100, 150)))
    detail = client.get(f"/api/matches/{m.id}").json()
    assert detail["n_events"] == 50 and detail["undo_label"] == "Importar eventos"
    client.post(f"/api/matches/{m.id}/undo")
    assert client.get(f"/api/matches/{m.id}").json()["n_events"] == 0
    client.post(f"/api/matches/{m.id}/redo")
    assert client.get(f"/api/matches/{m.id}").json()["n_events"] == 50


@pytest.mark.parametrize(("fmt", "content", "words"), [
    ("csv", "", "vacío"), ("csv", "t;notes\n1;x\n", "Falta la columna «type»"), ("csv", "type;notes\npass;x\n", "Falta el tiempo"),
    ("csv", "type;t;tipo\npass;1;pass\n", "repetida"), ("csv", 'type;t\n"pass;1\n', "comillas"), ("csv", "schema;type;t\nentrelineas-eventos/9;pass;1\n", "versión 9"),
    ("json", "{", "línea 1"), ("json", '{"schema":"otra"}', "no es de eventos"), ("json", '{"version":9,"events":[]}', "versión 9"),
    ("json", '{"events":{}}', "Falta la lista"), ("json", "[3]", "El evento 1"),
])
def test_archivos_ilegibles(client, m, fmt, content, words):
    r = client.post(f"/api/matches/{m.id}/events/import", json={"format": fmt, "content": content, "dry_run": True})
    assert r.status_code == 422 and words in r.json()["error"]["message"], r.text


def test_json_con_formas_raras_da_error_en_su_fila(client, m):
    items = [{"type": "pass", "t": 1, "attrs": [1]}, {"type": "pass", "t": 1, "participants": [3]}, {"type": "pass", "t": 1, "evidence": [1]},
             {"type": "pass", "t": 1, "tags": 4}, {"type": "pass", "t": 1, "links": "x"}, {"type": "pass", "t": 1, "secondary_player": 6}]
    r = send(client, m, json.dumps(items), "json")
    assert [(e["row"], e["field"]) for e in r["errors"]] == [(1, "attrs"), (2, "participants"), (3, "evidence"), (4, "tags"), (5, "links")]
    assert r["created"] == 1


def test_video_que_no_esta(client, conn, make, m):
    make.asset(m.id, 6600.0, ord=1, filename="b.mp4")
    text = "type;t;video\npass;100;otro.mp4\npass;100;b.mp4\npass;100;\n"
    r = send(client, m, text, dry_run=True)
    assert [(e["row"], e["field"]) for e in r["errors"]] == [(2, "video"), (4, "asset_id")]
    assert counts(send(client, m, text, asset_id=m.asset["id"])) == (3, 0, 0, 0)
    assert send(client, m, "type;t\n", asset_id=m.asset["id"])["total"] == 0


def test_lo_fusionado_no_vuelve_al_reimportar(client, conn, m):
    text = "external_id;type;t\na;pass;100\nb;pass;100.3\n"
    send(client, m, text)
    keep, dup = events.load(conn, match_ids=[m.id])
    events.merge(conn, m.id, keep["id"], [dup["id"]])
    assert counts(send(client, m, text)) == (0, 0, 2, 0)
    assert len(events.load(conn, match_ids=[m.id])) == 1


def test_import_directo_usa_autor(conn, m):
    import_events(conn, m.id, fmt="csv", content="type;t\npass;1\n", author="ana")
    assert db.one(conn, "SELECT created_by FROM events")["created_by"] == "ana"


def test_documentacion_al_dia(client, conn, m):
    doc = (Path(__file__).parents[2] / "docs" / "ESQUEMA_EVENTOS.md").read_text(encoding="utf-8")
    assert [c for c in COLUMNS if f"`{c}`" not in doc and c != "attrs"] == [] and "`attrs.<id>`" in doc
    assert f"Versión **{VERSION}** de `{SCHEMA}`" in doc
    minimal, spanish = re.findall(r"```csv\n(.*?)```", doc, re.S)
    assert counts(send(client, m, minimal)) == counts(send(client, m, spanish)) == (2, 0, 0, 0)
    sample = json.loads(re.search(r"```json\n(.*?)```", doc, re.S)[1])
    exported = json.loads(export_events(conn, m.id, "json"))
    assert set(sample) == set(exported) and all(set(sample[k][0]) <= set(exported[k][0]) for k in ("videos", "periods", "segments", "events"))
    assert set(sample["match"]) <= set(exported["match"])
    assert counts(send(client, m, json.dumps(sample), "json")) == (1, 0, 0, 0)


# ── Datos que no se podrían guardar o volver a enviar ────────────────────────────────────────


def test_infinitos_y_formas_raras_se_quedan_en_su_fila(client, conn, m):
    r = send(client, m, "tipo;t;confianza\nPase;2;0,5\nPase;3;inf\nPase;nan;\n")
    assert counts(r) == (1, 0, 0, 2) and [(e["row"], e["field"], e["value"]) for e in r["errors"]] == [(3, "confidence", "inf"), (4, "t", "nan")]
    bad = ['"evidence": {"cosa": NaN}', '"evidence": {"merged_external_ids": 5}', '"evidence": [1]', '"confidence": Infinity', '"notes": "media cara \\ud83d"',
           '"period_id": ["x"]', '"player_id": {"a": 1}', '"team_id": ["x"]', '"video_id": ["x"]', '"type_label": {"a": 1}', '"links": [{"kind": "same_play", "to": ["x"]}]',
           '"participants": [{"player_id": ["x"]}]', '"sightings": [{"video": "b.mp4", "t": "nunca"}]', '"taxonomy_id": "futbol-base", "taxonomy_version": "nan"',
           '"player_number": 1e400', '"player_number": 8.5', f'"player_number": {"9" * 400}', '"attrs": {"pressure": {"a": 1}}', '"external_id": ["x"]']
    for extra in bad:
        r = send(client, m, f'[{{"type": "touch", "t": 5, {extra}}}, {{"type": "touch", "t": 6}}]', "json", create_players=True)
        assert counts(r) == (1, 0, 0, 1) and r["errors"][0]["row"] == 1 and r["errors"][0]["message"], extra
    found = client.get("/api/events", params={"match_id": m.id})
    assert found.status_code == 200 and found.json()["total"] == 1 + len(bad)


@pytest.mark.parametrize("dry_run", [True, False])
def test_una_fila_que_falla_no_deja_a_su_jugador(client, conn, m, dry_run):
    """El jugador se crea antes de comprobar el resto de la fila: si algo falla, se va con ella."""
    before = {t: [r["id"] for r in db.rows(conn, f"SELECT id FROM {t} ORDER BY id")] for t in ("players", "participations", "change_groups")}
    r = send(client, m, "tipo;t;jugador\nPase;999999;Zutano\n", create_players=True, dry_run=dry_run)
    assert counts(r) == (0, 0, 0, 1) and r["warnings"] == []
    assert before == {t: [r["id"] for r in db.rows(conn, f"SELECT id FROM {t} ORDER BY id")] for t in before}, "tampoco un paso de deshacer vacío"
    r = send(client, m, "tipo;t;jugador\nPase;999999;Zutano\nPase;5;Zutano\nPase;6;Zutano\n", create_players=True, dry_run=dry_run)
    assert counts(r) == (2, 0, 0, 1) and [(w["row"], w["message"]) for w in r["warnings"]] == [(3, "Se crea el jugador «Zutano».")]
    assert db.one(conn, "SELECT count(*) AS n FROM players WHERE name='Zutano'")["n"] == (0 if dry_run else 1)


def test_una_celda_mala_no_tumba_la_importacion(client, conn, m):
    r = send(client, m, "tipo;t;dorsal\nPase;2;8\nPase;3;nan\nPase;4;inf\nPase;5;6\n", create_players=True)
    assert counts(r) == (2, 0, 0, 2) and [(e["row"], e["field"]) for e in r["errors"]] == [(3, "player_number"), (4, "player_number")]
    # Un CSV con enlaces importado dos veces: la segunda no cambia nada y tampoco falla.
    text = 'tipo;t;external_id;links\nPase;20;a;"[{""kind"": ""same_play"", ""to"": ""b""}]"\nPase;21;b;\n'
    assert counts(send(client, m, text))[0] == 2 and counts(send(client, m, text)) == (0, 0, 2, 0)


@pytest.mark.parametrize("vocabulary", ['{"types": [{"id": "zz", "outcomes": 3}]}', "[1]", '{"types": "abc"}', '{"attributes": {"x": 1}}', '{"outcomes": {"x": NaN}}', "7"])
def test_vocabulario_mal_formado(client, conn, m, vocabulary):
    r = client.post(f"/api/matches/{m.id}/events/import", json={"format": "json", "content": f'{{"vocabulary": {vocabulary}, "events": [{{"type": "zz", "t": 1}}]}}'})
    assert r.status_code == 422 and r.json()["error"]["code"] == "taxonomia_no_valida" and "vocabulario" in r.json()["error"]["message"]


def test_vocabulario_incompleto_se_completa(client, conn, m):
    r = send(client, m, '{"vocabulary": {"types": [{"id": "zz"}, {"label": "sin id"}]}, "events": [{"type": "zz", "t": 1}]}', "json")
    assert counts(r) == (1, 0, 0, 0) and events.load(conn, match_ids=[m.id])[0]["type_label"] == "Zz"


def test_por_la_api_tampoco_entran_y_uno_antiguo_no_bloquea_la_lista(client, conn, m):
    url, head = f"/api/matches/{m.id}/events", {"content-type": "application/json"}
    for extra in ('"evidence": {"a": NaN}', '"confidence": Infinity', '"notes": "\\ud83d"', '"attrs": {"pressure": "\\ud83d"}', '"evidence": {"merged_external_ids": [1]}'):
        r = client.post(url, content=f'{{"type": "touch", "t": 5, "asset_id": "{m.asset["id"]}", {extra}}}', headers=head)
        assert r.status_code == 422 and r.json()["error"]["message"], (extra, r.text)
    assert client.post("/api/players", content=f'{{"project_id": "{m.project_id}", "name": "Ada \\ud83d"}}', headers=head).status_code == 422
    e = events.create(conn, m.id, {"asset_id": m.asset["id"], "type": "touch", "t": 5.0})
    conn.execute("UPDATE events SET evidence='{\"a\":Infinity,\"b\":[1,NaN]}' WHERE id=?", (e["id"],))      # como lo dejaba una versión anterior
    assert client.get("/api/events", params={"match_id": m.id}).json()["events"][0]["evidence"] == {"a": None, "b": [1, None]}
    assert client.get(f"/api/events/{e['id']}").status_code == 200
