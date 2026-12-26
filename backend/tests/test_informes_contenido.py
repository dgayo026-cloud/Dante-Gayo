"""Contenido de los informes con un partido de resultados conocidos (ver informes_ayudas)."""

from __future__ import annotations

import json
import re

import pytest
from informes_ayudas import refs_rotas, sembrar

from entrelineas import db
from entrelineas.domain import events
from entrelineas.metrics import engine
from entrelineas.metrics.registry import REGISTRY
from entrelineas.reports import build


def section(content, id_):
    return next((s for s in content["sections"] if s["id"] == id_), None)


def everything(content):
    return [x for s in content["sections"] for x in s.get("statements") or []]


def by_tone(content, id_, tone):
    return [x for x in section(content, id_)["statements"] if x["tone"] == tone]


def ref_ids(statement):
    return [r["id"] for r in statement["refs"]]


@pytest.fixture
def s(conn, make):
    return sembrar(conn, make)


@pytest.fixture
def individual(conn, s):
    return build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"])


def test_individual_tiene_contexto_y_metricas_de_su_rol(s, individual):
    rows = {r["label"]: r["value"] for r in section(individual, "context")["rows"]}
    assert rows["Jugador"] == "Pablo Soler" and rows["Dorsal"] == "8" and rows["Posición"] == "Centrocampista"
    assert "07/03/2026" in rows["Partido"]
    values = {m["id"]: m["value"] for m in section(individual, "metrics")["metrics"]}
    assert values["receptions"] == 5 and values["passes"] == 3 and values["losses"] == 3
    assert values["pass_pct"] == pytest.approx(200 / 3, abs=0.01)
    assert values["receptions_half_turn"] == 1
    assert values["pressures"] is None  # nadie ha revisado el partido: no es un cero


def test_mediocentro_dos_positivos_hasta_dos_a_revisar_y_una_accion(s, individual):
    good, review = by_tone(individual, "decisions", "positive"), by_tone(individual, "decisions", "review")
    assert [ref_ids(x) for x in good] == [[s.e["r2"]["id"], s.e["p2"]["id"]], [s.e["l2"]["id"], s.e["rec2"]["id"]]]
    assert "09:00" in good[0]["text"] and "3 s" in good[0]["text"]
    assert [ref_ids(x) for x in review] == [[s.e["l1"]["id"]], [s.e["p3"]["id"]]]
    actions = [x for x in section(individual, "decisions")["statements"] if x["id"].startswith("action:")]
    assert len(actions) == 1
    assert "antes de girar" in actions[0]["text"]  # la pérdida peligrosa fue al girar
    assert ref_ids(actions[0]) == [s.e["l1"]["id"]]


@pytest.mark.parametrize("kind", ["individual", "team", "rival"])
def test_toda_frase_con_cifra_tiene_una_prueba_que_existe(conn, s, kind):
    db.insert(conn, "rival_patterns", {"project_id": s.project_id, "team_id": s.away["id"], "title": "Sale por dentro", "tag": "presión alta"})
    subject = {"individual": {"player_id": s.me["id"]}, "team": {"team_id": s.home["id"]}, "rival": {"team_id": s.away["id"]}}[kind]
    content = build.build(conn, kind, [s.match["id"]], **subject)
    assert len(everything(content)) >= 4
    assert refs_rotas(conn, everything(content)) == []


@pytest.mark.parametrize("kind", ["individual", "team", "rival"])
def test_sin_eventos_no_hay_conclusiones(conn, make, kind):
    m = make.match()
    p = make.player(m.project_id, "Pablo Soler", role="midfielder", team_id=m.home["id"])
    content = build.build(conn, kind, [m.match["id"]], player_id=p["id"] if kind == "individual" else None, team_id=None if kind == "individual" else m.home["id"])
    ids = {x["id"].split(":")[0] for x in everything(content) if not x["id"].endswith(":missing")}
    assert not ids & {"positive", "review", "action", "tag"}
    assert all(x["tone"] == "missing" for x in everything(content) if not x["id"].startswith("sample:"))
    assert all(m["value"] is None for m in section(content, "metrics")["metrics"])
    assert content["pitch"] is None
    if kind == "individual":
        missing = " ".join(x["text"] for x in by_tone(content, "decisions", "missing"))
        assert "Etiqueta" in missing and "orientación corporal" in missing


def test_las_propuestas_sin_confirmar_no_cuentan(s, individual):
    receptions = next(m for m in section(individual, "metrics")["metrics"] if m["id"] == "receptions")
    assert receptions["value"] == 5 and receptions["proposed"] == 1
    assert s.e["prop"]["id"] not in json.dumps(individual)


def test_mismo_partido_mismo_contenido(conn, s, individual):
    again = build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"])
    assert {**again, "generated_at": ""} == {**individual, "generated_at": ""}


def test_sin_rol_pide_la_posicion_y_un_delantero_no_lleva_bloque_de_decisiones(conn, s):
    db.update(conn, "players", s.me["id"], {"role": None})
    part = db.one(conn, "SELECT id FROM participations WHERE player_id=?", (s.me["id"],))
    db.update(conn, "participations", part["id"], {"role": None})
    content = build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"])
    assert [x["tone"] for x in section(content, "decisions")["statements"]] == ["missing"]
    assert section(build.build(conn, "individual", [s.match["id"]], player_id=s.mate["id"]), "decisions") is None


def test_no_hay_adjetivos_sobre_la_persona_ni_notas(conn, s, individual):
    team = build.build(conn, "team", [s.match["id"]], team_id=s.home["id"])
    text = json.dumps([x["text"] for c in (individual, team) for x in everything(c)], ensure_ascii=False).lower()
    for word in ("excelente", "brillante", "malo", "mala", "flojo", "talento", "nota", "puntuación", "nivel", "fatal", "increíble"):
        assert f" {word} " not in text


def test_jugadas_representativas_primero_las_secuencias_marcadas(conn, s):
    seq = db.insert(conn, "sequences", {"match_id": s.match["id"], "asset_id": s.asset["id"], "phase": "build_up", "team_id": s.home["id"],
                                        "t_start": 598.0, "t_end": 606.0, "title": "Salida por la derecha"})
    content = build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"])
    found = section(content, "sequences")["statements"]
    assert found[0]["text"].startswith("04:00")  # en orden de partido
    marked = next(x for x in found if x["id"] == f"sequence:{seq['id']}")
    assert ref_ids(marked) == [seq["id"], s.e["r2"]["id"], s.e["p2"]["id"]]
    assert "Salida por la derecha" in marked["text"] and "Recepción y pase" in marked["text"]
    assert len(found) == 3


def test_equipo_fases_patrones_y_puntos_de_trabajo(conn, s):
    for a, b, outcome in ((600, 620, "shot"), (900, 910, "loss"), (4000, 4030, "shot")):
        db.insert(conn, "sequences", {"match_id": s.match["id"], "asset_id": s.asset["id"], "phase": "attack", "team_id": s.home["id"], "t_start": a, "t_end": b, "outcome": outcome})
    db.update(conn, "events", s.e["l1"]["id"], {"attrs": {**s.e["l1"]["attrs"], "team_response": "conceded_shot"}})
    content = build.build(conn, "team", [s.match["id"]], team_id=s.home["id"])
    phase = section(content, "phases")["statements"]
    assert [x["id"] for x in phase] == ["phase:attack"]
    assert "3 secuencias, 60 s" in phase[0]["text"] and len(phase[0]["refs"]) == 3
    tags = section(content, "patterns")["statements"]
    assert len(tags) == 1 and "«presión alta» aparece 3 veces" in tags[0]["text"]
    work = section(content, "work")["statements"]
    # La pérdida que ya sale como peligrosa no se repite como progresión concedida.
    assert [x["id"] for x in work] == ["review:costly_loss", "action:costly_loss", "review:own_third_pass", "action:own_third_pass"]


def test_una_fase_marcada_en_el_editor_es_una_secuencia_del_informe(conn, s):
    phase = lambda a, b, **who: events.create(conn, s.match["id"], {"type": "phase", "t": a, "t_end": b, "asset_id": s.asset["id"], "attrs": {"phase": "attack"}, **who})  # noqa: E731
    mine, loose, theirs = phase(598, 610, team_id=s.home["id"]), phase(4000, 4020), phase(5000, 5030, team_id=s.away["id"])
    ours = section(build.build(conn, "team", [s.match["id"]], team_id=s.home["id"]), "phases")["statements"]
    # La que no tiene equipo es del tuyo, igual que en la métrica: no se le cuenta también al rival.
    assert "2 secuencias, 32 s" in ours[0]["text"] and ref_ids(ours[0]) == [mine["id"], loose["id"]]
    rival = section(build.build(conn, "rival", [s.match["id"]], team_id=s.away["id"]), "phases")["statements"]
    assert "1 secuencia, 30 s" in rival[0]["text"] and ref_ids(rival[0]) == [theirs["id"]]
    counted = engine.compute(conn, {"match_ids": [s.match["id"]], "team_id": s.home["id"], "metric_ids": ["sequences"]})["metrics"][0]
    assert counted["value"] == 2 and set(counted["event_ids"]) == {mine["id"], loose["id"]}
    played = section(build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"]), "sequences")["statements"]
    assert any(ref_ids(x) == [mine["id"], s.e["r2"]["id"], s.e["p2"]["id"]] and "Ataque organizado. Recepción y pase" in x["text"] for x in played)


def test_las_metricas_de_cada_informe_existen():
    for wanted in (build.TEAM_METRICS, build.OTHER_ROLE, *build.ROLE_METRICS.values()):
        assert [i for i in wanted if i not in REGISTRY] == []


def test_con_varios_partidos_cada_minuto_dice_el_suyo_aunque_todos_sean_del_mismo(conn, make, s):
    other = make.match(s.project_id, title="Segundo partido", date="2026-04-01")
    content = build.build(conn, "individual", [s.match["id"], other.match["id"]], player_id=s.me["id"])
    told = [x["text"] for name in ("decisions", "sequences") for x in section(content, name)["statements"] if re.search(r"\d\d:\d\d", x["text"])]
    assert len(told) >= 5 and [text for text in told if "(Prueba A – Prueba B)" not in text] == []


def test_rival_frecuencia_partidos_ejemplos_y_contraejemplos(conn, make, s):
    other = make.match(s.project_id, title="Segundo partido", date="2026-04-01")
    db.update(conn, "matches", other.match["id"], {"away_team_id": s.away["id"]})
    pressings = [events.create(conn, s.match["id"], {"type": "pressing", "t": t, "asset_id": s.asset["id"], "team_id": s.away["id"], "tags": ["Salto del extremo"]}) for t in (700, 1700)]
    clips = [db.insert(conn, "clips", {"match_id": s.match["id"], "asset_id": s.asset["id"], "title": title, "t_start": t, "t_end": t + 8}) for title, t in (("Salta el extremo", 696), ("No salta", 2000))]
    p = db.insert(conn, "rival_patterns", {"project_id": s.project_id, "team_id": s.away["id"], "title": "El extremo salta al central", "phase": "defence", "tag": "salto del extremo",
                                           "clip_ids": [clips[0]["id"]], "counter_clip_ids": [clips[1]["id"]]})
    content = build.build(conn, "rival", [s.match["id"], other.match["id"]], team_id=s.away["id"])
    found = {x["id"]: x for x in section(content, "patterns")["statements"]}
    main = found[f"pattern:{p['id']}"]
    assert "aparece 2 veces en 1 de 2 partidos" in main["text"] and "un solo partido" in main["text"]
    assert ref_ids(main) == [e["id"] for e in pressings]
    assert ref_ids(found[f"pattern:{p['id']}:examples"]) == [clips[0]["id"]] and "Contraejemplos: No salta" in found[f"pattern:{p['id']}:counter"]["text"]
    sample = section(content, "sample")["statements"]
    assert "2 partidos, 180 min grabados" in sample[0]["text"]
    assert "Muestra pequeña" in sample[1]["text"]


def test_cobertura_dice_lo_revisado(conn, s, individual):
    before = {r["label"]: r["value"] for r in section(individual, "coverage")["rows"]}
    assert before["Grabados"].startswith("90 min") and before["Revisados"].startswith("0 min") and before["En imagen"] == "No disponible"
    s.revisar(0, 2760)
    after = build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"])
    assert "45 de 90 min" in next(x["text"] for x in section(after, "coverage")["statements"] if x["id"] == "coverage:reviewed")
    s.revisar(2760, 6600)
    whole = build.build(conn, "individual", [s.match["id"]], player_id=s.me["id"])
    assert "coverage:reviewed" not in [x["id"] for x in section(whole, "coverage")["statements"]]
    pressures = next(m for m in section(whole, "metrics")["metrics"] if m["id"] == "pressures")
    assert pressures["value"] == 0 and pressures["status"] == "zero"  # ahora sí es un cero observado
