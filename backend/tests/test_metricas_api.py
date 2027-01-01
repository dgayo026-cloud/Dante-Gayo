"""La API de métricas devuelve lo que declara types.ts, y comparar, la ficha y el CSV dicen con qué se calcularon."""

from __future__ import annotations

import csv
import io
import re
from pathlib import Path

import numpy as np
import pytest
from metricas_ayudas import FULL, Match, at, calibrate, match_with_player, track

from entrelineas import db
from entrelineas.metrics import engine

TYPES = (Path(__file__).resolve().parents[2] / "frontend" / "src" / "api" / "types.ts").read_text(encoding="utf-8")


def fields(name: str) -> set[str]:
    """Campos obligatorios de primer nivel de una interfaz de types.ts."""
    body = re.search(rf"export interface {name}(?: extends \w+)? (\{{.*?\}})\n(?=export|//|/\*|\Z|\n)", TYPES, re.S)[1][1:-1]
    body = re.sub(r"/\*.*?\*/|//[^\n]*", "", body, flags=re.S)
    while re.search(r"\{[^{}]*\}", body):
        body = re.sub(r"\{[^{}]*\}", "", body)
    return set(re.findall(r"(?:^|[;\n])\s*(\w+):", body))


@pytest.fixture
def m(conn, make) -> Match:
    m = match_with_player(conn, make, stints=FULL, title="=Local – Visitante", date="2026-03-01")
    m.mate = make.player(m.s.project_id, "Nico Vega", team_id=m.home)
    m.tag("pass", at(1, 5), "success", xy=(40, 34), to=(70, 34), receiver=m.mate["id"])
    m.tag("pass", at(1, 6), "success", receiver=m.mate["id"])
    m.tag("pass", at(1, 7), "incomplete", xy=(40, 34), to=(60, 10), receiver=m.mate["id"])
    m.tag("recovery", at(2, 5), xy=(15, 58))
    m.review_all()
    return m


def post(client, path: str, body: dict) -> dict:
    r = client.post(f"/api{path}", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_formas_de_la_api(client, m):
    q = {"match_ids": [m.id], "player_id": m.player["id"]}
    cards = client.get("/api/meta/metrics").json()
    assert set(cards) == {"metrics", "criteria", "areas", "zones"}
    assert all(set(c) == fields("MetricCard") for c in cards["metrics"]) and all(set(c) == fields("CriteriaCard") for c in cards["criteria"])
    result = post(client, "/metrics/query", q)
    assert set(result) == fields("MetricsResult") and set(result["exposure"]) == fields("Exposure") and result["query"] == q
    for v in result["metrics"]:
        assert set(v) == fields("MetricValue") | {"small_sample"}, v["id"]
        assert v["status"] in ("ok", "zero", "partial", "pending", "unavailable") and (v["value"] is None) == (v["status"] in ("pending", "unavailable")), v["id"]
        assert v["reason"] or v["status"] in ("ok", "zero"), v["id"]
        assert set(v["coverage"]) == {"observed_min", "scope_min", "ratio", "basis"} and set(v["sources"]) == {"manual", "auto", "import"}
        assert all({"key", "label", "value", "n"} <= set(b) for b in v["breakdown"])
    assert set(post(client, "/metrics/heatmap", {**q, "basis": "events"})) == fields("HeatmapResult")
    pitch = post(client, "/metrics/pitch", q)
    assert set(pitch) == fields("PitchData") and all(set(p) == fields("PitchPoint") for p in pitch["points"])
    compared = post(client, "/metrics/compare", {"columns": [{"label": "A", "query": q}]})
    assert set(compared) == fields("CompareResult")


def test_errores_claros(client, m):
    for body, code in (({"match_ids": []}, "sin_partidos"), ({"match_ids": [m.id], "metric_ids": ["nada"]}, "metrica_desconocida"), ({"match_ids": [m.id], "zone": "luna"}, "filtro_no_valido")):
        r = client.post("/api/metrics/query", json=body)
        assert r.status_code == 422 and r.json()["error"]["code"] == code
    assert client.post("/api/metrics/query", json={"match_ids": ["no"]}).status_code == 404


def test_mapa_de_pases_con_conexiones(client, m):
    data = post(client, "/metrics/pitch", {"match_ids": [m.id], "player_id": m.player["id"], "event_types": ["pass"]})
    # Tres pases, uno sin ubicación. La conexión solo cuenta los dos completados.
    assert (data["n_total"], data["n_without_location"], len(data["points"]), data["normalized"]) == (3, 1, 2, True)
    first = data["points"][0]
    assert (first["x"], first["end_x"], first["receiver_id"]) == (40, 70, m.mate["id"]) and {"progressive", "final_third"} <= set(first["flags"])
    (c,) = data["connections"]
    assert (c["from"], c["to"], c["n"], len(c["event_ids"])) == (m.player["id"], m.mate["id"], 2, 2)
    assert m.ask("pass_connections", team_id=m.home)["value"] == 1


def test_comparar_no_ordena_y_avisa_de_lo_que_no_es_comparable(client, conn, make, m):
    other = match_with_player(conn, make, project_id=m.s.project_id, player=m.mate, stints=FULL, role="forward", title="Otro")
    for i in range(12):
        other.tag("pass", at(1, 5 + i), "success")
    other.review_all()
    ids = ["shots", "pass_pct", "passes"]
    body = {"columns": [{"label": "Pablo", "query": {"match_ids": [m.id], "player_id": m.player["id"]}}, {"label": "Nico", "query": {"match_ids": [other.id], "player_id": m.mate["id"]}}], "metric_ids": ids}
    data = post(client, "/metrics/compare", body)
    assert [r["metric_id"] for r in data["rows"]] == ids
    assert [c["role"] for c in data["columns"]] == ["midfielder", "forward"]
    row = data["rows"][1]
    assert not row["comparable"] and "roles" in row["note"] and row["small_sample"] and [c["value"] for c in row["cells"]] == [round(200 / 3, 4), 100.0]
    db.update(conn, "participations", db.one(conn, "SELECT id FROM participations WHERE match_id=?", (other.id,))["id"], {"role": "midfielder"})
    data = post(client, "/metrics/compare", body)
    assert data["rows"][1]["comparable"] and data["rows"][1]["small_sample"]
    db.update(conn, "matches", other.id, {"format": "F7"})
    data = post(client, "/metrics/compare", body)
    assert not data["rows"][1]["comparable"] and "formatos" in data["rows"][1]["note"]
    free = post(client, "/metrics/compare", {"columns": body["columns"]})
    order = [c["id"] for c in client.get("/api/meta/metrics").json()["metrics"]]
    got = [r["metric_id"] for r in free["rows"]]
    assert got == sorted(got, key=order.index) and "xg" not in got


def test_comparar_con_cobertura_distinta(client, conn, make, m):
    half = match_with_player(conn, make, project_id=m.s.project_id, player=m.player, stints=FULL, title="Medio visto")
    half.tag("pass", at(1, 5), "success")
    half.review(at(1, 0), at(1, 30))
    data = post(client, "/metrics/compare", {"columns": [{"label": x.id, "query": {"match_ids": [x.id], "player_id": m.player["id"]}} for x in (m, half)], "metric_ids": ["passes", "pass_pct", "typical_position"]})
    by_id = {r["metric_id"]: r for r in data["rows"]}
    assert by_id["passes"]["note"] == "Minutos distintos: compara la tasa, no el total."
    assert [c["rate"]["value"] for c in by_id["passes"]["cells"]] == [3.0, 3.0]           # 3 ÷ 90 × 90 y 1 ÷ 30 × 90
    assert "cobertura" in by_id["pass_pct"]["note"]
    assert not by_id["typical_position"]["comparable"] and by_id["typical_position"]["note"].startswith("Falta el dato")


def test_un_total_no_se_compara_con_otro_de_mas_minutos(client, conn, make):
    m = match_with_player(conn, make, stints=FULL)
    calibrate(m)
    for start, seconds in ((100, 120), (3700, 60)):              # el doble de tiempo rastreado en la 1ª parte
        t = np.arange(start, start + seconds, 1 / 15)
        track(m, t, 20 + 2 * (t - start) * 30 / seconds, np.full(len(t), 34.0))
    m.tag("pass", at(1, 5), "success", receiver=make.player(m.s.project_id, "Nico Vega", team_id=m.home)["id"])
    m.review(at(1, 0), at(1, 45))
    m.review(at(2, 0), at(2, 40))
    columns = [{"label": h, "query": {"match_ids": [m.id], "player_id": m.player["id"], "period_ids": [getattr(m.s, h)["id"]]}} for h in ("h1", "h2")]
    rows = {r["metric_id"]: r for r in post(client, "/metrics/compare", {"columns": columns, "metric_ids": ["distance", "peak_speed", "pass_receivers", "pass_destinations"]})["rows"]}
    # La distancia tiene tasa por minuto rastreado; la velocidad punta no crece con los minutos; el reparto de receptores no tiene tasa.
    assert rows["distance"]["note"] == "Minutos distintos: compara la tasa, no el total." and {c["rate"]["per_min"] for c in rows["distance"]["cells"]} == {1}
    assert rows["peak_speed"]["comparable"] and all(c["rate"] is None for c in rows["peak_speed"]["cells"])
    assert not rows["pass_receivers"]["comparable"] and "con más tiempo salen más" in rows["pass_receivers"]["note"]


def test_una_fila_con_tasa_en_una_sola_columna_no_se_compara(client, conn, make):
    """Los mismos 45 min revisados: las 3 de Pablo caen fuera y la de Nico, dentro. Ni 3 contra 1, ni una tasa contra nada. Y si las de los dos
    caen fuera, tampoco se comparan los totales."""
    m = match_with_player(conn, make, stints=FULL)
    mate = make.player(m.s.project_id, "Nico Vega", role="midfielder", team_id=m.home)
    db.insert(conn, "participations", {"match_id": m.id, "player_id": mate["id"], "team_id": m.home, "role": "midfielder",
                                       "stints": [{"period_id": p["id"], "start_s": 0, "end_s": None, "role": None} for p in (m.s.h1, m.s.h2)]})
    for minute in (5, 6, 7):
        m.tag("recovery", at(1, minute))
    m.tag("recovery", at(1, 8), who=mate["id"])
    m.review(at(2, 0), at(2, 45), scope="all")
    body = {"columns": [{"label": n, "query": {"match_ids": [m.id], "player_id": p}} for n, p in (("Pablo", m.player["id"]), ("Nico", mate["id"]))], "metric_ids": ["recoveries"]}
    row = post(client, "/metrics/compare", body)["rows"][0]
    assert [(c["value"], c["rate"]["value"]) for c in row["cells"]] == [(3, None), (1, None)]
    assert not row["comparable"] and row["note"] == "No hay tasa de Pablo, Nico, y los totales solos no se pueden comparar."
    m.tag("recovery", at(2, 5), who=mate["id"])
    row = post(client, "/metrics/compare", body)["rows"][0]
    assert [(c["value"], c["rate"]["value"]) for c in row["cells"]] == [(3, None), (2, 2.0)]
    assert not row["comparable"] and row["note"] == "No hay tasa de Pablo, y los totales solos no se pueden comparar."
    m.tag("recovery", at(2, 6))
    row = post(client, "/metrics/compare", body)["rows"][0]
    assert row["comparable"] and [c["rate"]["value"] for c in row["cells"]] == [2.0, 2.0] and "1 de sus 4 acciones" in row["cells"][0]["rate"]["label"]


def test_comparar_partes_de_quien_jugo_todo_dice_sus_minutos(client, conn, make):
    m = match_with_player(conn, make, minutes=90)                # solo consta el total, y es el partido entero
    m.review_all()
    columns = [{"label": h, "query": {"match_ids": [m.id], "player_id": m.player["id"], "period_ids": [getattr(m.s, h)["id"]]}} for h in ("h1", "h2")]
    row = post(client, "/metrics/compare", {"columns": columns, "metric_ids": ["losses"]})["rows"][0]
    assert row["comparable"] and [c["coverage"]["basis"] for c in row["cells"]] == ["minutos jugados declarados"] * 2
    assert [c["coverage"]["scope_min"] for c in row["cells"]] == [45.0, 45.0]
    # Con 60 de 90 no se sabe en qué parte los jugó: se dice eso, no que no consten.
    db.update(conn, "participations", db.one(conn, "SELECT id FROM participations WHERE match_id=?", (m.id,))["id"], {"minutes_declared": 60})
    cell = post(client, "/metrics/compare", {"columns": columns, "metric_ids": ["losses"]})["rows"][0]["cells"][0]
    assert cell["coverage"]["basis"] == "duración de las partes: solo constan los minutos del partido entero"


def test_el_mapa_de_pases_cuenta_los_mismos_pases_que_la_metrica(client, m):
    m.tag("pass", at(1, 8), "success", xy=(50, 0), attrs={"restart": "throw_in"})
    q = {"match_ids": [m.id], "player_id": m.player["id"]}
    assert m.ask("passes")["value"] == 3 and post(client, "/metrics/pitch", {**q, "event_types": ["pass"]})["n_total"] == 3
    assert post(client, "/metrics/pitch", q)["n_total"] == 5     # sin pedir un tipo, el saque de banda sigue siendo una acción suya


def test_ficha_de_jugador(client, conn, make, m):
    later = match_with_player(conn, make, project_id=m.s.project_id, player=m.player, stints=(("h1", 0, None),), title="Segundo", date="2026-04-01")
    later.tag("pass", at(1, 5), "incomplete")
    later.review(at(1, 0), at(1, 45))
    db.insert(conn, "objectives", {"project_id": m.s.project_id, "player_id": m.player["id"], "title": "Mirar antes de recibir"})
    data = client.get(f"/api/players/{m.player['id']}/profile").json()
    assert set(data) == fields("PlayerProfile")
    assert [x["match"]["id"] for x in data["matches"]] == [m.id, later.id] and set(data["matches"][0]["match"]) >= fields("Match")
    assert set(data["player"]) >= fields("Player") and data["objectives"][0]["title"] == "Mirar antes de recibir"
    # 2 de 3 y 0 de 1: en total 2 ÷ 4 = 50 %, y 90 + 45 min.
    total = {x["id"]: x for x in data["totals"]["metrics"]}
    assert total["pass_pct"]["value"] == 50.0 and data["totals"]["exposure"]["played_min"] == 135
    assert set(data["evolution_metrics"]) <= set(total)
    only = client.get(f"/api/players/{m.player['id']}/profile", params={"match_id": later.id}).json()
    assert [x["match"]["id"] for x in only["matches"]] == [later.id] and {x["id"]: x["value"] for x in only["totals"]["metrics"]}["pass_pct"] == 0


def test_volver_a_un_filtro_no_repite_el_calculo(client, conn, make, m, monkeypatch):
    done, compute = [], engine.compute
    monkeypatch.setattr(engine, "compute", lambda c, q: done.append(q) or compute(c, q))
    q = {"match_ids": [m.id], "team_id": m.home}

    def passes() -> float:
        return next(v for v in post(client, "/metrics/query", q)["metrics"] if v["id"] == "passes")["value"]

    assert passes() == passes() == 3 and len(done) == 1
    post(client, "/metrics/query", {**q, "zone": "own_half"})
    assert passes() == 3 and len(done) == 2
    # Lo que cambia el partido sube su revisión; los criterios, los equipos y los jugadores, no. Todo tiene que notarse.
    m.tag("pass", at(1, 9), "success")
    assert passes() == 4 and len(done) == 3
    for path, body in ((f"/teams/{m.away}", {"name": "Otro nombre"}), (f"/players/{m.mate['id']}", {"team_id": m.away}), (f"/projects/{m.s.project_id}", {"settings": {"criteria": {"small_sample_n": 2}}})):
        assert client.patch(f"/api{path}", json=body).status_code == 200
        n = len(done)
        assert passes() == 4 and len(done) == n + 1, path


def test_la_ficha_se_puede_pedir_dos_veces(client, m):
    first, second = (client.get(f"/api/players/{m.player['id']}/profile").json() for _ in range(2))
    assert first == second and first["matches"][0]["match"]["id"] == m.id


def test_ficha_de_quien_no_ha_jugado(client, conn, make, m):
    new = make.player(m.s.project_id, "Recién Llegado")
    data = client.get(f"/api/players/{new['id']}/profile").json()
    assert set(data) == fields("PlayerProfile") and data["matches"] == [] and data["totals"]["metrics"] == [] and data["totals"]["exposure"]["played_min"] is None


def test_csv_de_estadisticas(client, m):
    r = client.get(f"/api/matches/{m.id}/stats.csv", params={"player_id": m.player["id"]})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv") and "Pablo" not in r.headers["content-disposition"]
    text = r.content.decode("utf-8-sig")
    rows = {x["id"]: x for x in csv.DictReader(io.StringIO(text), delimiter=";")}
    row = rows["pass_pct"]
    assert (row["numerador"], row["denominador"], row["sin_resultado_conocido"], row["estado"], row["minutos_observados"], row["minutos_del_ambito"]) == ("2", "3", "0", "ok", "90,0", "90,0")
    assert row["definicion"] and row["version_metrica"] == "1" and row["version_criterios"] == "1" and int(row["revision_origen"]) > 0
    assert row["partido"] == "'=Local – Visitante"                    # no se ejecuta como fórmula al abrirlo
    assert rows["xg"]["valor"] == "" and rows["xg"]["estado"] == "unavailable" and rows["passes"]["tasa"] == "3,0"
    # Lo que se ve en pantalla y lo exportado son el mismo cálculo.
    shown = {v["id"]: v["value"] for v in post(client, "/metrics/query", {"match_ids": [m.id], "player_id": m.player["id"]})["metrics"]}
    assert {k: x["valor"] for k, x in rows.items()} == {k: "" if v is None else str(v).replace(".", ",") for k, v in shown.items()}


def test_el_csv_lleva_los_filtros_de_la_pantalla(client, m):
    def rows_of(**filters):
        r = client.get(f"/api/matches/{m.id}/stats.csv", params={"player_id": m.player["id"], **filters})
        return {x["id"]: x for x in csv.DictReader(io.StringIO(r.content.decode("utf-8-sig")), delimiter=";")}

    rows = rows_of(zone="own_half")
    shown = m.ask("passes", "recoveries", zone="own_half")
    assert {k: rows[k]["valor"] for k in shown} == {k: str(v["value"]) for k, v in shown.items()} == {"passes": "2", "recoveries": "0"}
    assert {x["filtros"] for x in rows.values()} == {"Zona: Campo propio"}
    every = rows_of(zone="own_half", phase="attack", score_state="winning", pressure="none")
    assert {x["filtros"] for x in every.values()} == {"Zona: Campo propio; Fase: Ataque organizado; Marcador: Ganando; Presión: Sin presión"}
    r = client.get(f"/api/matches/{m.id}/stats.csv", params={"zone": "banda"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "filtro_no_valido", "un filtro mal escrito no da una cifra sin filtrar"


def test_equipo_y_partido_completo(client, m):
    team = {x["id"]: x for x in post(client, "/metrics/query", {"match_ids": [m.id], "team_id": m.home})["metrics"]}
    assert team["passes"]["value"] == 3 and "played_minutes" not in team and "ppda" in team
    everyone = {x["id"]: x for x in post(client, "/metrics/query", {"match_ids": [m.id]})["metrics"]}
    assert everyone["passes"]["value"] == 3 and "ppda" not in everyone
    asked = post(client, "/metrics/query", {"match_ids": [m.id], "metric_ids": ["ppda"]})["metrics"][0]
    assert asked["status"] == "unavailable" and "un equipo" in asked["reason"]
