"""Vida de un informe por la API: editar, recalcular, exportar y archivo HTML resultante."""

from __future__ import annotations

import re
from html.parser import HTMLParser

import pytest
from informes_ayudas import sembrar

from entrelineas import db, journal
from entrelineas.domain import events
from entrelineas.reports import versions


@pytest.fixture
def s(conn, make):
    return sembrar(conn, make)


@pytest.fixture
def report(client, s):
    r = client.post("/api/reports", json={"project_id": s.project_id, "kind": "individual", "match_ids": [s.match["id"]]})
    assert r.status_code == 201, r.text
    return r.json()


def statements(report):
    return {x["id"]: x["text"] for sec in report["content"]["sections"] for x in sec.get("statements") or []}


def export(client, settings, report_id):
    r = client.post(f"/api/reports/{report_id}/export")
    assert r.status_code == 200, r.text
    row = r.json()
    conn = db.connect(settings.db_path)
    path = settings.data_dir / db.get(conn, "exports", row["id"])["path"]
    conn.close()
    return row, path


def test_crear_elige_al_jugador_principal_y_guarda_la_revision(client, s, report):
    assert (report["player_id"], report["version"], report["exported"], report["stale"]) == (s.me["id"], 1, False, False)
    assert report["title"] == "Pablo Soler · Prueba A – Prueba B"
    assert list(report["source_revisions"]) == [s.match["id"]] and report["source_revisions"][s.match["id"]] > 0
    listed = client.get("/api/reports", params={"project_id": s.project_id, "match_id": s.match["id"]}).json()
    assert [r["id"] for r in listed] == [report["id"]]
    assert client.get("/api/reports", params={"project_id": s.project_id, "kind": "rival"}).json() == []


@pytest.mark.parametrize(("body", "code"), [
    ({"kind": "individual", "match_ids": []}, "sin_partidos"),
    ({"kind": "rival"}, "falta_equipo"),
    ({"kind": "rival", "team_id": "ajeno"}, "equipo_ajeno"),
])
def test_crear_explica_lo_que_falta(client, make, s, body, code):
    if body.get("team_id"):
        body = {**body, "team_id": make.team(s.project_id, "Tercero")["id"]}
    r = client.post("/api/reports", json={"project_id": s.project_id, "match_ids": [s.match["id"]], **body})
    assert r.status_code == 400 and code in r.text


def test_editar_y_recalcular_conserva_los_textos_que_siguen_teniendo_frase(client, conn, s, report):
    good, kept, lost = (f"statement:{k}" for k in (f"positive:half_turn_forward:{s.e['r2']['id']}", "review:costly_loss", f"positive:regained:{s.e['l2']['id']}"))
    edits = {good: "Me gustó cómo te perfilaste.", kept: "Repasa la pérdida del 14.", lost: "Buena reacción.", "hidden": ["statement:review:own_third_pass"]}
    r = client.patch(f"/api/reports/{report['id']}", json={"edits": edits, "title": "Para el martes"})
    assert r.status_code == 200 and r.json()["edits"] == edits and r.json()["title"] == "Para el martes"

    events.delete(conn, s.e["rec2"]["id"])                                     # desaparece «vuelve a ganar el balón»
    events.create(conn, s.match["id"], {"type": "loss", "t": 2000, "asset_id": s.asset["id"], "player_id": s.me["id"], "attrs": {"danger": True}})
    assert client.get(f"/api/reports/{report['id']}").json()["stale"] is True
    new = client.post(f"/api/reports/{report['id']}/recalculate").json()
    assert (new["id"], new["version"], new["stale"], new["title"]) == (report["id"], 1, False, "Para el martes")  # sin exportar: en su sitio
    assert new["edits"] == {good: edits[good], kept: edits[kept], "hidden": edits["hidden"]}
    assert "2 pérdidas" in statements(new)["review:costly_loss"]
    assert new["params"]["review_edits"] == [kept]                             # su cifra cambió: hay que releer el texto


def test_guardar_el_texto_original_no_es_una_edicion(client, report):
    key, text = next(iter(statements(report).items()))
    r = client.patch(f"/api/reports/{report['id']}", json={"edits": {f"statement:{key}": text}})
    assert r.json()["edits"] == {}
    assert client.patch(f"/api/reports/{report['id']}", json={"edits": {"statement:inventada": "x"}}).status_code == 409
    assert client.patch(f"/api/reports/{report['id']}", json={"title": "  "}).status_code == 400


def test_recalcular_un_exportado_crea_version_y_no_toca_la_anterior(client, settings, conn, s, report):
    exported, path = export(client, settings, report["id"])
    before, file_before = client.get(f"/api/reports/{report['id']}").json(), path.read_bytes()
    assert before["exported"] is True
    assert exported["kind"] == "report_html" and exported["status"] == "done" and exported["size_bytes"] == len(file_before)
    assert exported["url"] == f"/api/exports/{exported['id']}/file" and exported["source_revisions"] == report["source_revisions"]

    events.delete(conn, s.e["l1"]["id"])
    new = client.post(f"/api/reports/{report['id']}/recalculate").json()
    assert (new["version"], new["series_id"], new["exported"], new["stale"]) == (2, report["series_id"], False, False)
    assert new["id"] != report["id"]
    old = client.get(f"/api/reports/{report['id']}").json()
    assert old["content"] == before["content"] and old["source_revisions"] == before["source_revisions"] and old["stale"] is True
    assert path.read_bytes() == file_before
    assert [v["version"] for v in new["versions"]] == [2, 1]
    listed = client.get("/api/reports", params={"project_id": s.project_id}).json()
    assert [r["id"] for r in listed] == [new["id"]]                            # la lista enseña la última de cada serie


def test_actualizar_la_aplicacion_no_caduca_un_informe(conn, s):
    """La huella de un partido con las columnas de la beta 2 vacías es la que daba la beta 1, que no las tenía. Lo que sí mueve cifras la cambia."""
    of = lambda: versions._fingerprint(conn, [s.match["id"]])  # noqa: E731
    now = of()
    db.update(conn, "matches", s.match["id"], {"matchday": 4, "group_name": "Grup 1", "competition_kind": "league", "reference_url": "https://app.veo.co/x"})
    assert of() == now
    db.update(conn, "matches", s.match["id"], {"kits": {"home": {"shirt": "#ff0000"}}})
    assert of() != now
    db.update(conn, "matches", s.match["id"], {"kits": {}})
    conn.execute("DROP INDEX ix_matches_season")
    for table, column in (("matches", "competition_kind"), ("matches", "group_name"), ("matches", "matchday"), ("matches", "reference_url"), ("matches", "kits"),
                          ("segments", "auto_start_s"), ("participations", "played"), ("participations", "implied")):
        conn.execute(f"ALTER TABLE {table} DROP COLUMN {column}")
    assert of() == now


def test_un_dibujo_o_una_nota_no_dejan_el_informe_anticuado(client, conn, s, report):
    stale = lambda: client.get(f"/api/reports/{report['id']}").json()["stale"]  # noqa: E731
    with journal.change(conn, s.match["id"], "Dibujar") as ch:
        ch.insert("annotations", {"asset_id": s.asset["id"], "t_start": 600.0, "t_end": 603.0, "kind": "arrow", "geometry": {"points": [[0.1, 0.1], [0.2, 0.2]]}})
    events.update(conn, s.e["r2"]["id"], {"notes": "Me perfilé bien."}, author="otra persona")      # queda apuntado quién la escribió
    assert db.get(conn, "matches", s.match["id"])["revision"] > report["source_revisions"][s.match["id"]] and stale() is False
    events.update(conn, s.e["r2"]["id"], {"outcome": "fail"})
    assert stale() is True
    journal.undo(conn, s.match["id"])                                          # deshecho, los datos vuelven a ser los del informe
    assert stale() is False


def test_borrar_una_version_deja_las_demas_y_el_archivo(client, settings, conn, s, report):
    _, path = export(client, settings, report["id"])
    new = client.post(f"/api/reports/{report['id']}/recalculate").json()
    assert client.delete(f"/api/reports/{new['id']}").status_code == 204
    assert client.get(f"/api/reports/{new['id']}").status_code == 404
    assert client.get(f"/api/reports/{report['id']}").status_code == 200 and path.exists()


def test_sin_partido_no_se_recalcula_pero_se_conserva(client, conn, s, report):
    db.delete(conn, "matches", s.match["id"])
    assert client.post(f"/api/reports/{report['id']}/recalculate").status_code == 409
    got = client.get(f"/api/reports/{report['id']}").json()
    assert got["stale"] is True and got["content"] == report["content"]
    assert client.post(f"/api/reports/{report['id']}/export").status_code == 200


# ── Archivo HTML ─────────────────────────────────────────────────────────────────────────────


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.tags, self.links, self.loads, self.text = [], [], [], ""
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self.tags.append(tag)
        if tag == "a":
            self.links.append(a)
        self.loads += [v for k, v in a.items() if k in ("src", "srcset", "poster", "data") or (tag == "link" and k == "href")]
        assert not [k for k in a if k.startswith("on")], "atributo con código"

    def handle_data(self, data):
        self.text += data


def test_html_autocontenido_con_minutos_cobertura_definiciones_y_procedencia(client, settings, s, report):
    s.revisar(0, 2760)
    report = client.post(f"/api/reports/{report['id']}/recalculate").json()
    _, path = export(client, settings, report["id"])
    html = path.read_text(encoding="utf-8")
    page = Page(html)
    assert page.loads == [] and "url(http" not in html and "@import" not in html and "<link" not in html
    assert "@page{size:A4" in html
    for text in ("09:00 · Recepción", "45 de 90 min", "Completados entre intentos con resultado conocido", "Pérdida en el tercio propio o marcada como peligrosa.",
                 f"revisión {report['source_revisions'][s.match['id']]}", "Criterios de cálculo: versión", "versión 1", "2 de 3"):
        assert text in page.text, text
    video = next(a["href"] for a in page.links if s.e["r2"]["id"] in a["href"])
    assert video == f"http://testserver/partido/{s.match['id']}/editor?video={s.asset['id']}&t=600.00&evento={s.e['r2']['id']}"


def test_mapa_de_pases_en_metros_y_hacia_la_derecha(client, settings, s, report):
    _, path = export(client, settings, report["id"])
    arrows = re.findall(r'<line class="(\w+)" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"', path.read_text(encoding="utf-8"))
    # El de la 2ª parte va de (80, 34) a (60, 30) atacando hacia la izquierda: girado, de (25, 34) a (45, 38).
    assert sorted(arrows) == [("bad", "25.0", "34.0", "45.0", "38.0"), ("ok", "40.0", "34.0", "40.0", "50.0"), ("ok", "45.0", "34.0", "75.0", "30.0")]


def test_todo_texto_ajeno_va_escapado(client, settings, conn, s):
    attack = '<script>alert(1)</script><img src=x onerror="alert(2)">'
    db.update(conn, "players", s.me["id"], {"name": f"P {attack}"})
    db.update(conn, "matches", s.match["id"], {"title": f"T {attack}", "competition": attack})
    db.update(conn, "teams", s.home["id"], {"name": attack})
    clip = db.insert(conn, "clips", {"match_id": s.match["id"], "asset_id": s.asset["id"], "event_id": s.e["r2"]["id"], "title": attack, "comment": attack, "t_start": 596, "t_end": 606})
    db.insert(conn, "rival_patterns", {"project_id": s.project_id, "team_id": s.home["id"], "title": attack, "description": attack, "tag": "presión alta", "clip_ids": [clip["id"]]})
    for body in ({"kind": "individual"}, {"kind": "team"}, {"kind": "rival", "team_id": s.home["id"]}):
        r = client.post("/api/reports", json={"project_id": s.project_id, "match_ids": [s.match["id"]], **body}).json()
        key = next(iter(statements(r)))
        client.patch(f"/api/reports/{r['id']}", json={"title": attack, "edits": {f"statement:{key}": attack, "section:context": attack}})
        _, path = export(client, settings, r["id"])
        page = Page(path.read_text(encoding="utf-8"))
        assert page.tags.count("script") == 1 and "img" not in page.tags
        assert page.text.count("<script>alert(1)</script>") >= 4               # se lee como texto, no se ejecuta


def test_textos_editados_ocultos_y_avisos_en_el_html(client, settings, conn, s, report):
    key = "statement:review:costly_loss"
    client.patch(f"/api/reports/{report['id']}", json={"edits": {key: "Repasa esta.\nCon calma.", "section:decisions": "Charla del martes", "hidden": ["statement:review:own_third_pass", "section:pitch"]}})
    _, path = export(client, settings, report["id"])
    html = path.read_text(encoding="utf-8")
    assert "Repasa esta.<br>Con calma." in html and "Charla del martes" in html and "Texto escrito por la persona" in html
    assert "1 pase no completado desde el tercio propio" not in html and "Mapa de pases" not in html
    assert "han cambiado desde este cálculo" not in html
    events.create(conn, s.match["id"], {"type": "loss", "t": 2000, "asset_id": s.asset["id"], "player_id": s.me["id"], "attrs": {"danger": True}})
    _, path = export(client, settings, report["id"])
    assert "han cambiado desde este cálculo" in path.read_text(encoding="utf-8")
    new = client.post(f"/api/reports/{report['id']}/recalculate").json()
    _, path = export(client, settings, new["id"])
    assert "El cálculo dice ahora: 2 pérdidas" in path.read_text(encoding="utf-8")


@pytest.mark.parametrize("params", [lambda c: {"clip_id": c}, lambda c: {"clip_ids": [c]}])
def test_enlaza_el_clip_exportado_con_ruta_relativa_y_desde_la_aplicacion(client, settings, conn, s, report, params):
    clip = db.insert(conn, "clips", {"match_id": s.match["id"], "asset_id": s.asset["id"], "event_id": s.e["r2"]["id"], "player_id": s.me["id"], "title": "Perfilado", "t_start": 596, "t_end": 606})
    db.insert(conn, "clips", {"match_id": s.match["id"], "asset_id": s.asset["id"], "event_id": s.e["l1"]["id"], "player_id": s.me["id"], "title": "Pérdida", "t_start": 899, "t_end": 910})
    done = db.insert(conn, "exports", {"project_id": s.project_id, "match_id": s.match["id"], "kind": "clip", "status": "done", "path": "exportaciones/perfilado 1.mp4", "params": params(clip["id"])})
    new = client.post(f"/api/reports/{report['id']}/recalculate").json()
    _, path = export(client, settings, new["id"])
    page = Page(path.read_text(encoding="utf-8"))
    files = [a for a in page.links if a.get("class") == "file"]
    assert files and {a["href"] for a in files} == {"perfilado%201.mp4"} and {a["data-app"] for a in files} == {f"/api/exports/{done['id']}/file"}
    assert "Pérdida 13:59 · 11 s · sin exportar" in page.text and "Perfilado 08:56 · 10 s clip" in page.text
