"""Vocabularios propios: versiones, identificadores y eventos antiguos que siguen siendo legibles."""

from __future__ import annotations

import pytest

from entrelineas import db
from entrelineas.domain import events, taxonomy

RONDO = {"types": [{"label": "Rondo", "kind": "episode", "family": "drill", "outcomes": ["success", "cortado"], "attributes": ["toques", "pressure"], "key": "o"},
                   {"id": "pass", "key": "k"}],
         "families": [{"id": "drill", "label": "Ejercicios"}],
         "attributes": {"toques": {"label": "Toques máximos", "type": "number"}},
         "outcomes": {"cortado": "Cortado"},
         "presets": [{"label": "Rondo bueno", "type": "custom:rondo", "outcome": "success"}]}


@pytest.fixture
def m(make):
    return make.match()


def test_la_base_va_primera_y_no_se_edita(client, m):
    found = client.get("/api/taxonomies", params={"project_id": m.project_id}).json()
    assert [(x["id"], x["builtin"], x["project_id"]) for x in found] == [("futbol-base", True, None)]
    assert client.patch("/api/taxonomies/futbol-base", json={"name": "Otra"}).status_code == 409


def test_editar_crea_version_y_lo_antiguo_sigue_legible(client, conn, m):
    created = client.post("/api/taxonomies", json={"project_id": m.project_id, "name": "Entreno", "definition": RONDO}).json()
    d = created["definition"]
    assert created["version"] == 1 and [t["id"] for t in d["types"]] == ["custom:rondo", "pass"]
    assert d["types"][1]["label"] == "Pase" and d["types"][1]["key"] == "k", "un tipo de la base conserva su significado"
    assert d["outcomes"]["cortado"] == "Cortado" and d["attributes"]["pressure"]["label"] == "Presión"

    mid = m.match["id"]
    old = events.create(conn, mid, {"type": "custom:rondo", "t": 100.0, "t_end": 130.0, "outcome": "cortado", "attrs": {"toques": 2}})
    assert (old["type_label"], old["taxonomy_id"], old["taxonomy_version"]) == ("Rondo", created["id"], 1)

    # La versión 2 cambia el nombre y quita el resultado; la 3 elimina el tipo.
    v2 = client.patch(f"/api/taxonomies/{created['id']}", json={"definition": {**d, "types": [{**d["types"][0], "label": "Rondo 4x2", "outcomes": ["success"]}]}}).json()
    assert (v2["id"], v2["version"]) == (created["id"], 2)
    new = events.create(conn, mid, {"type": "custom:rondo", "t": 200.0})
    v3 = client.patch(f"/api/taxonomies/{created['id']}", json={"definition": {"types": [{"label": "Juego de posición"}]}}).json()
    assert v3["version"] == 3

    by_id = {e["id"]: e for e in events.load(conn, match_ids=[mid])}
    assert by_id[old["id"]]["type_label"] == "Rondo" and by_id[new["id"]]["type_label"] == "Rondo 4x2"
    edited = events.update(conn, old["id"], {"notes": "sigue editable", "attrs": {"toques": 3}})
    assert edited["outcome"] == "cortado" and edited["attrs"] == {"toques": 3}, "se valida con el vocabulario con el que se etiquetó"
    assert client.post(f"/api/matches/{mid}/events", json={"type": "custom:rondo", "t": 300.0}).status_code == 422, "un tipo retirado no se usa en eventos nuevos"

    listed = client.get("/api/taxonomies", params={"project_id": m.project_id}).json()
    assert [(x["name"], x["version"]) for x in listed] == [("Fútbol", 2), ("Entreno", 3)], "las versiones anteriores no ensucian la lista"


def test_lo_que_no_se_ve_no_es_lo_mismo_que_sin_contestar(client, conn, m):
    url = f"/api/matches/{m.match['id']}/events"
    seen = {"turned": "unknown", "between_lines": False, "behind_defence": True}
    e = client.post(url, json={"type": "reception", "t": 100.0, "attrs": seen}).json()
    assert e["attrs"] == seen and client.post(url, json={"type": "pass", "t": 101.0, "attrs": {"behind_defence": True}}).status_code == 201
    r = client.post(url, json={"type": "pass", "t": 102.0, "attrs": {"vertical": "unknown"}})
    assert r.status_code == 422 and "solo admite sí o no" in r.json()["error"]["message"], "los demás siguen siendo de sí o no"
    text = "tipo;t;attrs.turned;attrs.behind_defence\nRecepción;200;No se ve;sí\nRecepción;210;;no\n"
    client.post(f"{url}/import", json={"format": "csv", "content": text})
    assert [x["attrs"] for x in events.load(conn, match_ids=[m.match["id"]], filters={"source": ["import"]})] == [{"turned": "unknown", "behind_defence": True}, {"behind_defence": False}]


def test_lo_etiquetado_con_la_version_anterior_de_la_base_sigue_valiendo(conn, m):
    e = events.create(conn, m.match["id"], {"type": "reception", "t": 100.0, "attrs": {"turned": True}})
    db.update(conn, "events", e["id"], {"taxonomy_version": 1})
    edited = events.update(conn, e["id"], {"attrs": {"behind_defence": True}, "notes": "x"})
    assert edited["type_label"] == "Recepción" and edited["attrs"] == {"turned": True, "behind_defence": True}


def test_renombrar_o_archivar_no_crea_version(client, conn, m):
    t = client.post("/api/taxonomies", json={"project_id": m.project_id, "name": "Entreno", "definition": RONDO}).json()
    renamed = client.patch(f"/api/taxonomies/{t['id']}", json={"name": "Martes"}).json()
    assert (renamed["name"], renamed["version"], renamed["definition"]["name"]) == ("Martes", 1, "Martes")
    archived = client.patch(f"/api/taxonomies/{t['id']}", json={"archived": True}).json()
    assert archived["archived"] and archived["version"] == 1
    assert taxonomy.find_type(taxonomy.for_project(conn, m.project_id), "custom:rondo") is None
    assert db.one(conn, "SELECT count(*) AS n FROM taxonomies")["n"] == 1


@pytest.mark.parametrize(("definition", "words"), [
    ({"types": []}, "al menos un tipo"),
    ({"types": [{"label": ""}]}, "necesita un nombre"),
    ({"types": [{"label": "A"}, {"label": "a"}]}, "repetido"),
    ({"types": [{"label": "A", "attributes": ["nada"]}]}, "No está definido el atributo"),
    ({"types": [{"label": "A", "family": "nada"}]}, "No existe la familia"),
    ({"types": [{"label": "A"}], "presets": [{"label": "P", "type": "nada"}]}, "tipo que no existe"),
])
def test_definiciones_con_errores(client, m, definition, words):
    r = client.post("/api/taxonomies", json={"project_id": m.project_id, "name": "X", "definition": definition})
    assert r.status_code == 422 and words in r.json()["error"]["message"]
