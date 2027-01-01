"""El calendario por la API, con la muestra que trae la aplicación y las formas que espera `types.ts`."""

from __future__ import annotations

import csv
import io
import json

import pytest
from catalogo_ayudas import SAMPLE, file, match


@pytest.fixture
def pid(client) -> str:
    return client.post("/api/projects", json={"name": "Prueba"}).json()["id"]


@pytest.fixture
def sample(client) -> dict:
    return client.post("/api/catalog/import", json=client.get("/api/catalog/sample/content").json()).json()


def test_la_muestra_se_descarga_y_se_importa(client, sample, pid):
    assert sample["source"]["is_synthetic"] is True
    assert "sintético" in sample["source"]["name"]
    for ext, kind in (("csv", "text/csv"), ("json", "application/json")):
        r = client.get("/api/catalog/sample", params={"format": ext})
        assert (r.status_code, r.content) == (200, (SAMPLE / f"calendario-sintetico.{ext}").read_bytes())
        assert r.headers["content-type"].startswith(kind)
        assert f'filename="calendario-sintetico.{ext}"' in r.headers["content-disposition"]
    seen = client.post("/api/catalog/preview", json=client.get("/api/catalog/sample/content").json()).json()
    assert (seen["already_imported"], seen["errors"], seen["warnings"]) == (True, [], [])


def test_la_plantilla_para_rellenar_no_es_el_ejemplo_inventado(client, pid):
    r = client.get("/api/catalog/sample", params={"format": "blank"})
    assert 'filename="calendario-para-rellenar.csv"' in r.headers["content-disposition"]
    text = r.content.decode("utf-8")
    body = {"filename": "mio.csv", "content": text}
    assert client.post("/api/catalog/preview", json=body).json()["error"]["message"] == "El archivo no trae ningún encuentro."
    body["content"] = text.replace("1;;;;;;;", "1;26/9/26;16:30;ALFA, C.E. A;BETA, C.F. A;;2;1", 1).replace("2;;;;;;;", "2;;;GAMMA, C.E. A;ALFA, C.E. A;;;", 1)
    assert client.post("/api/catalog/preview", json=body).json()["needs"] == ["provider", "consulted_at", "season", "competition", "group"]
    given = {"provider": "a-mano", "provider_name": "A mano", "consulted_at": "2027-01-01", "season": "2026/27", "competition": "Juvenil", "group": "Grup 1"}
    done = client.post("/api/catalog/import", json=body | {"defaults": given}).json()
    assert (done["source"]["is_synthetic"], done["stats"]["new"], done["stats"]["skipped"]) == (False, 2, 0)
    seen = client.get("/api/catalog/fixtures", params={"project_id": pid}).json()["fixtures"]
    assert sorted((f["matchday"], f["date"], f["status"], f["home"]["name"]) for f in seen) == [
        (1, "2026-09-26", "played", "ALFA, C.E. A"),
        (2, None, "scheduled", "GAMMA, C.E. A"),
    ]


def test_la_muestra_tiene_los_casos_que_hay_que_ensenar(client, sample, pid):
    fixtures = client.get("/api/catalog/fixtures", params={"project_id": pid}).json()["fixtures"]
    assert {f["status"] for f in fixtures} == {"played", "scheduled", "postponed", "canceled"}
    assert any(f["date"] is None and f["status"] == "scheduled" for f in fixtures)
    assert all(f["is_synthetic"] for f in fixtures)
    ours = client.get("/api/catalog/entries", params={"project_id": pid, "q": "juvenil cabrils"}).json()["entries"]
    assert [(e["club_name"], e["letter"]) for e in ours] == [("C.E. Cabrils", "A"), ("C.E. Cabrils", "B")]
    levels = client.get("/api/catalog/filters").json()["levels"]
    assert {o["value"] for x in levels if x["key"] in ("branch", "discipline") for o in x["options"]} == {"mixt", "femeni", "F11", "F7"}


def test_la_clasificacion_de_la_muestra_cuadra_con_sus_resultados(client, sample, pid):
    for option in next(x for x in client.get("/api/catalog/filters").json()["levels"] if x["key"] == "group_id")["options"]:
        g = client.get(f"/api/catalog/groups/{option['value']}", params={"project_id": pid}).json()
        assert len(g["standings"]) == len(g["entries"]) == option["n"]
        for line in g["standings"]:
            own = [
                (f["score_home"], f["score_away"]) if f["home"]["entry_id"] == line["entry_id"] else (f["score_away"], f["score_home"])
                for f in g["fixtures"]
                if f["status"] == "played" and line["entry_id"] in (f["home"]["entry_id"], f["away"]["entry_id"])
            ]
            assert (line["played"], line["goals_for"], line["goals_against"]) == (len(own), sum(a for a, _ in own), sum(b for _, b in own))
            assert line["points"] == sum(3 * (a > b) + (a == b) for a, b in own)


def test_la_muestra_dice_lo_que_es_y_no_lleva_personas():
    data = json.loads((SAMPLE / "calendario-sintetico.json").read_text(encoding="utf-8"))
    assert data["sintetico"] is True
    assert "inventados" in data["permiso"]
    rows = list(csv.DictReader(io.StringIO((SAMPLE / "calendario-sintetico.csv").read_text(encoding="utf-8-sig")), delimiter=";"))
    assert len(rows) == len(data["encuentros"])
    assert all("sintètica" in r["competicion_original"] and r["sintetico"] == "sí" for r in rows)


def test_recorrido_completo(client, pid):
    body = {"filename": "calendario.json", "content": file(match(goles_local=2, goles_visitante=1, arbitro="Persona Uno"))}
    seen = client.post("/api/catalog/preview", json=body).json()
    assert (seen["stats"]["new"], seen["dropped_columns"], client.get("/api/catalog/sources").json()) == (1, ["arbitro"], [])
    done = client.post("/api/catalog/import", json=body).json()
    assert done["already_imported"] is False
    entry = client.get("/api/catalog/entries", params={"project_id": pid, "q": "cabrils"}).json()["entries"][0]
    team = client.post(f"/api/catalog/entries/{entry['id']}/team", json={"project_id": pid, "team_id": None, "is_own": True}).json()
    f = client.get(
        "/api/catalog/fixtures", params={"project_id": pid, "team_id": team["team_id"], "from": "2026-10-01", "to": "2026-10-31", "unlinked": True}
    ).json()["fixtures"][0]
    m = client.post(f"/api/catalog/fixtures/{f['id']}/match", json={"project_id": pid}).json()
    assert (m["own_side"], m["fixture"]["fixture"]["id"], m["fixture"]["results"]["official"]["home"]) == ("home", f["id"], 2)
    assert client.get(f"/api/matches/{m['id']}").json()["fixture"] == m["fixture"]
    assert client.get("/api/catalog/fixtures", params={"project_id": pid, "unlinked": True}).json()["total"] == 0
    client.patch(f"/api/matches/{m['id']}", json={"venue": "Otro campo"})
    assert client.post(f"/api/matches/{m['id']}/fixture/apply", json={"fields": ["venue"]}).json()["venue"] == "Camp Municipal"
    assert client.delete(f"/api/matches/{m['id']}/fixture").json()["fixture"] is None
    assert client.delete(f"/api/catalog/entries/{entry['id']}/team", params={"project_id": pid}).status_code == 204
    source = done["source"]["id"]
    assert client.post(f"/api/catalog/sources/{source}/refresh").status_code == 409
    assert client.delete(f"/api/catalog/sources/{source}").status_code == 409  # el rival sigue vinculado
    assert client.delete(f"/api/catalog/sources/{source}", params={"force": True}).status_code == 204


@pytest.mark.parametrize(
    ("method", "path", "body", "status"),
    [
        ("get", "/api/catalog/entries?project_id={pid}&categoría=Juvenil", None, 422),
        ("get", "/api/catalog/fixtures?project_id={pid}&from=ayer", None, 422),
        ("get", "/api/catalog/fixtures?project_id=prj_no", None, 404),
        ("get", "/api/catalog/groups/grp_no?project_id={pid}", None, 404),
        ("post", "/api/catalog/fixtures/fix_no/match", {"project_id": "{pid}"}, 404),
        ("post", "/api/catalog/fixtures/fix_no/match", {"project_id": "{pid}", "reference_url": "javascript:alert(1)"}, 422),
        ("post", "/api/catalog/preview", {"filename": "a.csv", "content": "hola"}, 422),
        ("post", "/api/catalog/preview", {"filename": "a.json", "content": "{}", "defaults": {"reference_url": "ftp://x"}}, 422),
        ("get", "/api/catalog/sample?format=xls", None, 422),
    ],
)
def test_peticiones_que_no_valen(client, pid, method, path, body, status):
    text = json.dumps(body).replace("{pid}", pid) if body else None
    r = client.request(method, path.replace("{pid}", pid), content=text, headers={"Content-Type": "application/json"})
    assert r.status_code == status
    assert r.json()["error"]["message"]


def test_los_registros_no_llevan_nombres(client, caplog):
    with caplog.at_level("INFO"):
        client.post("/api/catalog/import", json={"filename": "Nombre privado.json", "content": file(match())})
    lines = [r.getMessage() for r in caplog.records if r.name.startswith("entrelineas")]
    assert any("new=1" in x for x in lines)
    assert not [x for x in lines if "privado" in x or "Cabrils" in x or "sintetico" in x]
