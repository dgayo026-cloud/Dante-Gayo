"""Recuentos, porcentajes, estados y tasas con cuentas hechas a mano."""

from __future__ import annotations

import pytest
from metricas_ayudas import FULL, at, match_with_player

from entrelineas import db, journal
from entrelineas.domain import events
from entrelineas.metrics import engine
from entrelineas.synth import demo


def test_porcentaje_de_pase_deja_fuera_los_desconocidos(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    for i, outcome in enumerate(["success"] * 3 + ["incomplete"] + ["unknown"] * 2):
        m.tag("pass", at(1, 5 + i), outcome)
    m.review_all()
    v = m.ask("pass_pct", "passes", "passes_completed")
    # 3 completados ÷ (3 + 1) con resultado conocido = 75 %. Los 2 que no se ven, aparte.
    assert (v["pass_pct"]["value"], v["pass_pct"]["numerator"], v["pass_pct"]["denominator"], v["pass_pct"]["unknown"], v["pass_pct"]["n"]) == (75.0, 3, 4, 2, 4)
    assert (v["passes"]["value"], v["passes_completed"]["value"], v["passes_completed"]["unknown"]) == (6, 3, 2)
    assert {r["key"]: r["value"] for r in v["pass_pct"]["breakdown"]} == {"success": 3, "incomplete": 1, "unknown": 2}


def test_denominador_cero_no_tiene_valor(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("pass", at(1, 5), "unknown")
    m.review_all()
    v = m.ask("pass_pct", "duel_pct")
    assert (v["pass_pct"]["value"], v["pass_pct"]["denominator"], v["pass_pct"]["unknown"], v["pass_pct"]["status"]) == (None, 0, 1, "unavailable")
    assert "denominador es cero" in v["pass_pct"]["reason"]
    assert (v["duel_pct"]["value"], v["duel_pct"]["status"]) == (None, "unavailable")


def test_cero_observado_no_es_lo_mismo_que_pendiente(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    v = m.ask("losses")
    assert (v["value"], v["status"], v["rate"]) == (None, "pending", None) and "no es un cero" in v["reason"] and "participación" in v["reason"]
    m.review(at(1, 0), at(1, 45), "participation")
    v = m.ask("losses")                                   # 45 de 90 min: cero solo en lo observado
    assert (v["value"], v["status"], v["reason"]) == (0, "partial", "Cero en lo observado: 45 de 90 min.")
    m.review(at(2, 0), at(2, 45), "participation")
    v = m.ask("losses", "shots")
    assert (v["losses"]["value"], v["losses"]["status"], v["losses"]["reason"]) == (0, "zero", None)
    assert v["shots"]["status"] == "pending"              # revisar participación no dice nada de los tiros


def test_por_90_con_cobertura_completa_y_parcial(conn, make):
    m = match_with_player(conn, make, stints=(("h1", 0, None), ("h2", 0, 900)))      # 45 + 15 = 60 min jugados
    for minute in (5, 10, 15, 40):
        m.tag("recovery", at(1, minute))
    m.tag("recovery", at(2, 10))
    m.review(at(1, 0), at(1, 30), "defence")
    v = m.ask("recoveries")
    # Revisados 30 de 60 min y dentro hay 3 (minutos 5, 10 y 15): 3 ÷ 30 × 90 = 9. El 40 y el de la 2ª parte no entran en la tasa.
    assert (v["value"], v["status"]) == (5, "partial")
    assert v["rate"] == {"value": 9.0, "per_min": 90, "label": "por 90 min del tramo observado (30 de 60 min; 3 de sus 5 acciones)"}
    assert v["coverage"] == {"observed_min": 30, "scope_min": 60, "ratio": 0.5, "basis": "minutos jugados"}
    m.review(at(1, 30), at(1, 45), "defence")
    m.review(at(2, 0), at(2, 45), "*")                    # revisado de más: solo cuentan sus 15 min
    v = m.ask("recoveries")
    # 5 en 60 min jugados y revisados: 5 ÷ 60 × 90 = 7,5.
    assert (v["value"], v["status"], v["reason"], v["rate"]) == (5, "ok", None, {"value": 7.5, "per_min": 90, "label": "por 90 min"})


def test_acciones_fuera_de_lo_revisado_no_dan_una_tasa_cero(conn, make):
    """3 recuperaciones en la 1ª parte y revisada solo la 2ª: no son 0 por 90. Con 2 más dentro, la tasa sale de esas 2 y lo dice."""
    m = match_with_player(conn, make, stints=FULL)
    for minute in (5, 10, 15):
        m.tag("recovery", at(1, minute))
    m.review(at(2, 0), at(2, 45), "defence")
    v = m.ask("recoveries")
    assert (v["value"], v["rate"]) == (3, {"value": None, "per_min": 90, "label": "Sin tasa: ninguna de sus 3 acciones cae en los 45 min revisados"})
    for minute in (5, 10):
        m.tag("recovery", at(2, minute))
    v = m.ask("recoveries")
    assert (v["value"], v["rate"]) == (5, {"value": 4.0, "per_min": 90, "label": "por 90 min del tramo observado (45 de 90 min; 2 de sus 5 acciones)"})   # 2 ÷ 45 × 90
    # Sin ninguna acción confirmada y con minutos revisados, el cero sí se ha observado.
    m.review(at(2, 0), at(2, 45), "participation")
    assert m.ask("losses")["rate"]["value"] == 0


def test_casi_todo_revisado_no_esconde_lo_que_queda_fuera(conn, make):
    """88 de 90 min llegan para dar el partido por revisado, pero su única recuperación está en los 2 que faltan."""
    m = match_with_player(conn, make, stints=FULL)
    m.tag("recovery", at(1, 1))
    m.review(at(1, 2), at(1, 45), "defence")
    m.review(at(2, 0), at(2, 45), "defence")
    v = m.ask("recoveries")
    assert (v["value"], v["status"], v["rate"]["value"], v["rate"]["label"]) == (1, "ok", None, "Sin tasa: su única acción no cae en los 88 min revisados")
    m.tag("recovery", at(2, 10))
    assert m.ask("recoveries")["rate"] == {"value": round(1 / 88 * 90, 4), "per_min": 90, "label": "por 90 min (1 de sus 2 acciones)"}


@pytest.mark.parametrize("until", [44, 45])
def test_la_tasa_no_cambia_de_regla_al_revisar_el_ultimo_minuto(conn, make, until):
    """Entra en el 60 y hay 3 recuperaciones suyas en el 5, 6 y 7. Con 29 o con 30 de sus 30 min revisados, ninguna es de esos minutos."""
    m = match_with_player(conn, make, stints=(("h2", 900, None),))
    for minute in (5, 6, 7):
        m.tag("recovery", at(1, minute))
    m.review(at(2, 15), at(2, until))
    rate = m.ask("recoveries")["rate"]
    assert (rate["value"], rate["label"]) == (None, f"Sin tasa: ninguna de sus 3 acciones cae en los {until - 15} min revisados")


@pytest.mark.parametrize("reviewed", [False, True])
def test_sin_ningun_resultado_apuntado_no_hay_cero(conn, make, reviewed):
    """4 pases y un tiro sin resultado: no se sabe si alguno llegó, fue a puerta o entró, se haya revisado o no."""
    m = match_with_player(conn, make, stints=FULL)
    passes = [m.tag("pass", at(1, 5 + i), xy=(40, 34), to=(70, 34))["id"] for i in range(4)]
    m.tag("shot", at(1, 20))
    m.tag("shot", at(1, 30), team=m.away)
    if reviewed:
        m.review_all(scope="all")
    v = m.ask("passes", "passes_completed", "passes_progressive", "goals", "shots_on_target", "shots_blocked", "shots_faced")
    assert v["passes"]["value"] == 4
    for id_, n in (("passes_completed", 4), ("passes_progressive", 4), ("goals", 1), ("shots_on_target", 1), ("shots_blocked", 1), ("shots_faced", 1)):
        x = v[id_]
        assert (x["value"], x["status"], x["rate"], x["unknown"]) == (None, "unavailable", None, n), id_
        assert x["reason"] == f"Sin resultado apuntado: {n} de {n}. Ponlo en cada jugada.", id_
    assert v["passes_completed"]["event_ids"] == passes         # lo que se abre son las que faltan por completar
    # Con que uno lo tenga ya hay algo que contar, y lo que falta se sigue diciendo.
    m.tag("pass", at(1, 15), "success")
    assert (m.ask("passes_completed")["value"], m.ask("passes_completed")["unknown"]) == (1, 4)


def test_lo_que_depende_de_completar_el_pase_tampoco_es_cero_sin_resultados(conn, make):
    """Las que salen de otra pregunta o de otro pase: sin saber si los suyos llegaron, tampoco se sabe si hubo alguno."""
    m = match_with_player(conn, make, stints=FULL)
    mate = make.player(m.s.project_id, "Mate Prova", team_id=m.home)["id"]
    for i in range(3):
        m.tag("pass", at(1, 5 + i), xy=(40, 34), to=(70, 60), receiver=mate)
    m.tag("pass", at(1, 7) + 4, "success", who=mate, attrs={"assist": True})
    m.review_all(scope="all")
    ids = ("passes_key", "passes_vertical", "passes_line_break", "pass_receivers", "lane_changes", "second_assists")
    v = m.ask(*ids)
    for id_ in ids:
        assert (v[id_]["value"], v[id_]["status"]) == (None, "unavailable"), id_
    assert "Sin resultado apuntado: 3 de 3" in v["passes_key"]["reason"] and "1 de 1" in v["second_assists"]["reason"]


def test_un_cero_con_resultados_sin_apuntar_exige_haber_revisado(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("pass", at(1, 5), "incomplete")
    m.tag("pass", at(1, 6))
    v = m.ask("passes_completed")
    assert (v["value"], v["status"], v["reason"]) == (None, "pending", "Hay 1 sin resultado conocido y nada revisado: no se sabe si es cero.")
    m.review_all()
    v = m.ask("passes_completed")
    assert (v["value"], v["status"], v["reason"]) == (0, "partial", "Hay 1 sin resultado conocido: puede que no sea cero.")
    m.tag("pass", at(1, 7), "unknown")                          # «No se ve» no se puede completar: no se pide
    events.delete(conn, db.one(conn, "SELECT id FROM events WHERE outcome='incomplete'")["id"])
    events.delete(conn, db.one(conn, "SELECT id FROM events WHERE outcome IS NULL")["id"])
    assert m.ask("passes_completed")["reason"] == "No se ve el resultado: 1 de 1."


def test_sin_minutos_jugados_la_tasa_lo_dice(conn, make):
    m = match_with_player(conn, make)
    m.tag("recovery", at(1, 5))
    m.review(at(1, 0), at(1, 30), "defence")
    v = m.ask("recoveries")
    assert v["rate"]["value"] == 3.0 and "no constan los minutos jugados" in v["rate"]["label"]        # 1 ÷ 30 × 90
    exposure = engine.exposure(conn, m.id, m.player["id"])
    assert (exposure["played_min"], exposure["played_source"], exposure["recorded_min"], exposure["reviewed_min"], exposure["visible_min"]) == (None, "none", 90, 30, None)


def test_minutos_declarados_sin_tramos_no_dan_una_tasa_inventada(conn, make):
    m = match_with_player(conn, make, minutes=60)
    m.tag("recovery", at(1, 5))
    m.review(at(1, 0), at(1, 45), "defence")
    v = m.ask("recoveries")
    # Jugó 60 de 90 y se revisaron 45 sin saber cuándo estuvo: lo seguro son 45 − (90 − 60) = 15.
    assert (v["coverage"]["observed_min"], v["coverage"]["scope_min"], v["status"], v["rate"]["value"]) == (15, 60, "partial", None)
    assert "Marca sus tramos" in v["rate"]["label"]


def test_la_tasa_usa_la_duracion_del_formato(conn, make):
    m = match_with_player(conn, make, format="F7", field_length_m=60.0, field_width_m=40.0, stints=(("h1", 0, None),))
    m.tag("recovery", at(1, 5))
    m.tag("recovery", at(1, 6))
    m.review_all("defence")
    assert m.ask("recoveries")["rate"] == {"value": round(2 / 45 * 60, 4), "per_min": 60, "label": "por 60 min"}


def test_un_pase_progresivo_sigue_siendo_un_pase(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    # 40 → 70 m: a portería (105, 34) quedan 65,0 y 35,0 m. Gana 30 m, más del 15 % de 105 = 15,75: progresivo.
    m.tag("pass", at(1, 5), "success", xy=(40, 34), to=(70, 34), attrs={"key": True})
    m.review_all()
    v = m.ask("passes", "passes_completed", "passes_progressive", "passes_key", "passes_final_third", "touches", "events_by_type")
    assert [v[k]["value"] for k in ("passes", "passes_completed", "passes_progressive", "passes_key", "touches", "events_by_type")] == [1] * 6
    assert v["passes_final_third"]["value"] == 1 and v["passes_final_third"]["event_ids"] == v["passes"]["event_ids"]     # 70 m = justo el inicio del último tercio


def test_centros_y_saques_siguen_la_regla_del_proyecto(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("pass", at(1, 5), "success")
    m.tag("pass", at(1, 6), "incomplete", attrs={"cross": True})
    m.tag("pass", at(1, 7), "success", attrs={"restart": "goal_kick"})
    m.tag("pass", at(1, 8), "success", attrs={"restart": "throw_in"})
    m.review_all()
    v = m.ask("passes", "pass_pct", "cross_pct")
    assert (v["passes"]["value"], v["pass_pct"]["numerator"], v["pass_pct"]["denominator"], v["cross_pct"]["denominator"]) == (3, 2, 3, 1)      # el de banda no cuenta
    db.update(conn, "projects", m.s.project_id, {"settings": {"criteria": {"pass_count_crosses": False, "pass_count_throw_ins": True}}})
    w = m.ask("passes", "pass_pct")
    assert (w["passes"]["value"], w["pass_pct"]["value"]) == (3, 100.0)                                                 # sale el centro y entra el de banda
    assert w["passes"]["criteria_version"] != v["passes"]["criteria_version"] == 1


def test_repeticiones_descansos_y_propuestas_no_suman(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    db.insert(conn, "segments", {"match_id": m.id, "asset_id": m.asset, "kind": "replay", "t_start": at(1, 10), "t_end": at(1, 11)})
    m.tag("shot", at(1, 9), "goal")
    m.tag("shot", at(1, 10.5), "goal")                                                       # el mismo gol visto en la repetición
    m.tag("shot", 3000.0, "goal")                                                            # descanso
    proposed = m.tag("shot", at(1, 20), "saved", source="auto", review_status="proposed", confidence=.6)
    rejected = m.tag("shot", at(1, 30), "saved")
    events.update(conn, rejected["id"], {"review_status": "rejected"})
    v = m.ask("shots", include_proposed=True)
    assert (v["value"], v["proposed"], v["sources"]) == (1, 1, {"manual": 1, "auto": 0, "import": 0})
    assert m.ask("shots")["proposed"] is None and m.ask("goals")["value"] == 1
    events.update(conn, proposed["id"], {"review_status": "confirmed"})
    v = m.ask("shots", include_proposed=True)
    assert (v["value"], v["proposed"], v["sources"]["auto"]) == (2, 0, 1)
    # La tabla de eventos y las métricas cuentan lo mismo.
    assert sum(e["counts"] for e in events.load(conn, match_ids=[m.id])) == m.ask("events_by_type")["value"]


def test_reclasificar_cambia_el_resultado_y_deshacer_lo_devuelve(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    good = m.tag("pass", at(1, 5), "success")
    m.tag("pass", at(1, 6), "incomplete")
    m.review_all()
    before = m.ask("passes", "pass_pct", "losses")
    revision = engine.compute(conn, {"match_ids": [m.id]})["source_revisions"][m.id]
    assert (before["passes"]["value"], before["pass_pct"]["value"], before["losses"]["value"]) == (2, 50.0, 0)
    events.update(conn, good["id"], {"type": "loss", "outcome": None})
    after = m.ask("passes", "pass_pct", "losses")
    assert (after["passes"]["value"], after["pass_pct"]["value"], after["losses"]["value"]) == (1, 0.0, 1)
    assert engine.compute(conn, {"match_ids": [m.id]})["source_revisions"][m.id] > revision
    journal.undo(conn, m.id)
    assert m.ask("passes", "pass_pct", "losses") == before


def test_una_perdida_y_su_pase_fallado_son_una_intervencion(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    t = at(1, 10)
    for type_, dt, outcome in (("reception", 0, "success"), ("carry", 1, None), ("pass", 2.5, "intercepted"), ("loss", 2.6, None)):
        m.tag(type_, t + dt, outcome)
    m.tag("reception", t + 30, "success")
    v = m.ask("interventions", "touches", "losses", "passes")
    # Recepción-conducción-pase-pérdida seguidas: una intervención. La recepción de 30 s después, otra.
    assert v["interventions"]["value"] == 2 and v["losses"]["value"] == v["passes"]["value"] == 1
    # El pase y la pérdida etiquetados con 0,1 s de diferencia son un solo toque: recepción, conducción, pase, recepción.
    assert v["touches"]["value"] == len(v["touches"]["event_ids"]) == 4 and len(v["interventions"]["event_ids"]) == 2


def test_nadie_ha_contestado_no_es_un_cero(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    done = [m.tag("pass", at(1, 5 + i), "success") for i in range(3)]
    m.tag("reception", at(1, 20), "success")
    m.review_all()
    v = m.ask("passes_key", "receptions_under_pressure", "receptions_between_lines", "receptions")
    # Tres pases y una recepción sin contestar «Clave», «Presión» ni «Entre líneas»: no hay dato, y se abren para contestarlos.
    for metric, unanswered in (("passes_key", 3), ("receptions_under_pressure", 1), ("receptions_between_lines", 1)):
        assert (v[metric]["value"], v[metric]["status"], v[metric]["unknown"], len(v[metric]["event_ids"])) == (None, "unavailable", unanswered, unanswered), metric
        assert "sin contestar" in v[metric]["reason"] or "sin " in v[metric]["reason"]
    assert v["receptions"]["value"] == 1
    # Con uno contestado hay un valor parcial, y con todos es un cero de verdad.
    events.update(conn, done[0]["id"], {"attrs": {"key": True}})
    v = m.ask("passes_key")
    assert (v["value"], v["status"], v["unknown"], v["event_ids"]) == (1, "partial", 2, [done[0]["id"]])
    for e in done:
        events.update(conn, e["id"], {"attrs": {"key": False}})
    assert (m.ask("passes_key")["value"], m.ask("passes_key")["status"]) == (0, "zero")


def test_no_se_ve_no_cuenta_ni_como_si_ni_como_no(conn, make):
    """«No se ve» rebaja cuánto se sabe, no el porcentaje: 1 giro de 2 recepciones en que se ve es un 50 %, no un 33 %."""
    m = match_with_player(conn, make, stints=FULL)
    said = [{"turned": True, "between_lines": True, "behind_defence": False}, {"turned": False, "between_lines": False, "behind_defence": True},
            {"turned": "unknown", "between_lines": "unknown", "behind_defence": "unknown"}, {}]
    e = [m.tag("reception", at(1, 5 + i), "success", attrs=attrs)["id"] for i, attrs in enumerate(said)]
    supports = [m.tag("support", at(1, 20 + i), attrs=attrs)["id"] for i, attrs in enumerate(({"between_lines": True}, {"between_lines": False}, {"between_lines": "unknown"}, {}))]
    m.review_all()
    v = m.ask("turn_pct", "receptions_between_lines", "receptions_behind_defence", "supports")

    turn = v["turn_pct"]
    assert (turn["value"], turn["numerator"], turn["denominator"], turn["unknown"]) == (50.0, 1, 2, 2)
    assert {r["label"]: r["event_ids"] for r in turn["breakdown"]} == {"Giró": e[:1], "No giró": e[1:2], "Sin resultado conocido": e[2:]}
    for metric, yes in (("receptions_between_lines", e[0]), ("receptions_behind_defence", e[1])):
        assert (v[metric]["value"], v[metric]["event_ids"], v[metric]["unknown"], v[metric]["status"]) == (1, [yes], 2, "partial"), metric
        assert "1 de 4. No se ve: 1 de 4." in v[metric]["reason"], metric
    assert {r["label"]: r["event_ids"] for r in v["supports"]["breakdown"]} == {"Entre líneas": supports[:1], "Otros": supports[1:2], "Sin determinar": supports[2:]}

    # Si no se ve en ninguna, no hay dato: ni un cero ni un 0 %. Y ya no queda nada que contestar.
    for i in e:
        events.update(conn, i, {"attrs": {"turned": "unknown", "behind_defence": "unknown"}})
    v = m.ask("turn_pct", "receptions_behind_defence")
    assert [(x["value"], x["status"], x["unknown"]) for x in v.values()] == [(None, "unavailable", 4)] * 2
    assert "No se ve: 4 de 4." in v["receptions_behind_defence"]["reason"] and "Contéstalo" not in v["receptions_behind_defence"]["reason"]


def test_hay_un_solo_total_de_toques_y_cada_toque_abre_una_jugada(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    for type_, dt, outcome in (("reception", 0, "success"), ("carry", .1, None), ("pass", .3, "intercepted"), ("loss", .3, None), ("pass", 60, "success")):
        m.tag(type_, at(1, 10) + dt, outcome)
    m.review_all()
    v = m.ask("touches", "final_third_share", "by_period", "by_zone", "by_role", "by_rival")
    assert v["touches"]["value"] == len(v["touches"]["event_ids"]) == 2
    assert {r["label"]: r["value"] for r in v["touches"]["breakdown"]} == {"Recepción, conducción, pase y pérdida": 1, "Pase": 1}
    for metric in ("by_period", "by_role", "by_rival"):
        assert v[metric]["value"] == len(v[metric]["event_ids"]) == 2, metric


def test_un_porcentaje_con_pocas_acciones_avisa_aunque_se_haya_visto_todo(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    for i in range(4):
        m.tag("pass", at(1, 5 + i), "success")
    m.review_all()
    v = m.ask("pass_pct", "passes")
    assert (v["pass_pct"]["value"], v["pass_pct"]["status"], v["pass_pct"]["small_sample"]) == (100.0, "ok", True)
    assert v["pass_pct"]["reason"] == "Muestra pequeña (4 casos): una sola acción más o menos cambia mucho el resultado."
    assert v["passes"]["small_sample"] is False and v["passes"]["reason"] is None
    for i in range(8):
        m.tag("pass", at(1, 20 + i), "incomplete")
    assert m.ask("pass_pct")["small_sample"] is False and m.ask("pass_pct")["reason"] is None


def test_faltan_goles_si_el_resultado_guardado_no_cuadra(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.review_all()
    m.review_all(scope="team", team=m.home)
    m.review_all(scope="team", team=m.away)
    ids = ("goals", "assists", "passes")
    assert m.ask("goals")["status"] == "zero"                    # sin resultado guardado, un cero revisado es un cero
    db.update(conn, "matches", m.id, {"score_home": 2, "score_away": 1})
    v = m.ask(*ids)
    assert (v["goals"]["value"], v["goals"]["status"], v["assists"]["status"], v["passes"]["status"]) == (0, "partial", "partial", "zero")
    assert "el resultado guardado es 2–1 y los goles etiquetados dan 0–0: faltan goles por etiquetar" in v["goals"]["reason"]
    warnings = engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"]})["warnings"]
    assert any("faltan goles por etiquetar" in w for w in warnings)
    # Los dos nuestros etiquetados: a goles ya no les falta nada, pero al portero le sigue faltando el que encajó.
    for i in range(2):
        m.tag("shot", at(1, 10 + i), "goal")
    assert m.ask("goals")["status"] == "ok" and m.ask("shots_faced", team_id=m.home)["status"] == "partial"
    m.tag("shot", at(2, 10), "goal", team=m.away)
    assert m.ask("shots_faced", team_id=m.home)["status"] == "ok" and not engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"]})["warnings"]


def test_ninguna_metrica_observa_mas_minutos_de_los_que_hay(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("pass", at(1, 5), "success")
    m.review_all()
    m.review_all(scope="team", team=m.home)
    for query in ({"player_id": m.player["id"]}, {"team_id": m.home}, {"team_id": m.away}, {}):
        for v in engine.compute(conn, {"match_ids": [m.id], **query})["metrics"]:
            c = v["coverage"]
            assert c["observed_min"] is None or c["observed_min"] <= c["scope_min"] + 1e-6, (query, v["id"], c)
            assert (c["observed_min"] is None) == (c["ratio"] is None), v["id"]
    xg = m.ask("xg")
    assert xg["status"] == "unavailable" and xg["coverage"]["observed_min"] is None and xg["coverage"]["ratio"] is None


def test_agregar_dos_partidos_suma_numeradores_y_denominadores(conn, make):
    a = match_with_player(conn, make, stints=FULL)
    b = match_with_player(conn, make, project_id=a.s.project_id, player=a.player, stints=FULL, title="Segundo")
    a.tag("pass", at(1, 5), "success")
    for i in range(9):
        b.tag("pass", at(1, 5 + i), "success" if i < 3 else "incomplete")
    a.review_all()
    b.review(at(1, 0), at(1, 45))
    v = {m["id"]: m for m in engine.compute(conn, {"match_ids": [a.id, b.id], "player_id": a.player["id"], "metric_ids": ["pass_pct", "passes"]})["metrics"]}
    # 1/1 y 3/9: juntos 4 ÷ 10 = 40 %. La media de 100 % y 33,3 % (66,7 %) sería falsa.
    assert (v["pass_pct"]["value"], v["pass_pct"]["numerator"], v["pass_pct"]["denominator"]) == (40.0, 4, 10)
    # 10 pases en 90 + 45 min revisados de 180: 10 ÷ 135 × 90.
    assert v["passes"]["rate"]["value"] == round(10 / 135 * 90, 4) and v["passes"]["coverage"]["ratio"] == .75
    exposure = engine.compute(conn, {"match_ids": [a.id, b.id], "player_id": a.player["id"], "metric_ids": ["passes"]})["exposure"]
    assert (exposure["played_min"], exposure["reviewed_min"], len(exposure["by_period"])) == (180, 135, 4)


def test_mezclar_formatos_avisa(conn, make):
    a = match_with_player(conn, make, stints=FULL)
    b = match_with_player(conn, make, project_id=a.s.project_id, player=a.player, stints=FULL, format="F7", field_length_m=60.0, field_width_m=40.0, title="Siete")
    for m in (a, b):
        m.tag("recovery", at(1, 5))
        m.review_all()
    found = engine.compute(conn, {"match_ids": [a.id, b.id], "player_id": a.player["id"], "metric_ids": ["recoveries"]})
    assert any("formatos distintos" in w for w in found["warnings"])
    assert found["metrics"][0]["rate"]["per_min"] == 10           # sin estándar común: por 10 min


def test_goles_asistencias_y_penaltis_no_se_duplican(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    mate = make.player(m.s.project_id, "Nico Vega", team_id=m.home)
    # Penalti etiquetado dos veces, como Tiro y como Penalti, en el mismo instante: un gol.
    m.tag("shot", at(1, 5), "goal", attrs={"restart": "penalty"})
    m.tag("penalty", at(1, 5) + .2, "goal")
    m.tag("shot", at(1, 20), "saved")
    # Pase con la marca «asistencia» y gol del compañero 3 s después: una asistencia, no dos.
    m.tag("pass", at(2, 5), "success", receiver=mate["id"], attrs={"assist": True})
    m.tag("shot", at(2, 5) + 3, "goal", who=mate["id"], participants=[{"player_id": m.player["id"], "role": "assist"}])
    m.review_all()
    v = m.ask("goals", "assists", "shots", "penalties", "shot_accuracy")
    assert (v["goals"]["value"], v["assists"]["value"], v["shots"]["value"], v["penalties"]["value"]) == (1, 1, 1, 1)
    assert (v["shot_accuracy"]["numerator"], v["shot_accuracy"]["denominator"]) == (1, 1)     # el penalti no cuenta en la puntería
    assert m.ask("goals", team_id=m.home)["value"] == 2


@pytest.mark.parametrize("metric", ["xg", "xa", "xt"])
def test_los_modelos_ausentes_no_inventan_numeros(conn, make, metric):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("shot", at(1, 5), "goal", xy=(94, 34))
    m.review_all()
    v = m.ask(metric)
    assert (v["value"], v["status"], v["rate"], v["n"]) == (None, "unavailable", None, 0) and "modelo entrenado" in v["reason"]


def test_lo_etiquetado_sin_partes_marcadas_ya_cuenta_pero_nunca_es_completo(conn, make):
    m = match_with_player(conn, make, periods=False)
    m.tag("pass", 100.0, "success")
    m.review(0.0, 6600.0)
    found = engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"], "metric_ids": ["passes", "shots"]})
    v = {x["id"]: x for x in found["metrics"]}
    assert (v["passes"]["value"], v["passes"]["status"]) == (1, "partial") and v["shots"]["status"] == "partial"
    assert any("no hay partes marcadas" in w for w in found["warnings"])


def test_la_demo_da_lo_mismo_que_contar_a_mano_la_simulacion(conn, make):
    """Recuento independiente: directo de la verdad de la simulación, sin pasar por eventos, relojes ni cobertura."""
    tr, until = demo.truth(), (demo.HALF_S, 45.0)
    s = make.match(periods=False)
    for half, start in enumerate(tr.starts):
        p = db.insert(conn, "periods", {"match_id": s.match["id"], "kind": f"H{half + 1}", "name": f"{half + 1}ª parte", "ord": half + 1, "nominal_s": demo.HALF_S, "home_attacks": ("right", "left")[half]})
        db.insert(conn, "segments", {"match_id": s.match["id"], "asset_id": s.asset["id"], "period_id": p["id"], "kind": "play", "t_start": start, "t_end": start + demo.HALF_S, "period_start_s": 0.0})
    players = [make.player(s.project_id, f"Jugador {i}", team_id=(s.home if i < 11 else s.away)["id"])["id"] for i in range(22)]
    demo.seed_events(conn, s.match["id"], s.asset["id"], tr, [s.home["id"], s.away["id"]], players, list(until))
    truth = [(e, world.home_attacks_right) for world, end in zip(tr.halves, until, strict=True) for e in world.events if e.t < end]
    mine = [(e, right) for e, right in truth if e.player == demo.ME]
    passes = [(e, right) for e, right in mine if e.type == "pass"]
    forward = [e for e, right in passes if (gain := (e.end_x - e.x) * (1 if right else -1)) > 0 and abs(e.end_y - e.y) <= gain]      # a 45° o menos del ataque
    control = [sum(b - a for world, end in zip(tr.halves, until, strict=True) for a, b, state, team, _ in world.control if state == "team" and team == t and b <= end and b - a > .05) for t in (0, 1)]

    def ask(ids: list[str], **who: str) -> dict:
        return {v["id"]: v for v in engine.compute(conn, {"match_ids": [s.match["id"]], "metric_ids": ids, **who})["metrics"]}
    me = ask(["passes", "passes_completed", "receptions", "carries", "pass_forward_pct"], player_id=players[demo.ME])
    assert me["passes"]["value"] == len(passes) > 10 and me["passes_completed"]["value"] == sum(e.outcome == "success" for e, _ in passes)
    assert [me[k]["value"] for k in ("receptions", "carries")] == [sum(e.type == t for e, _ in mine) for t in ("reception", "carry")]
    assert me["pass_forward_pct"]["numerator"] == len(forward) > 0
    team = ask(["possession_pct", "pass_pct"], team_id=s.home["id"])
    assert team["possession_pct"]["value"] == pytest.approx(100 * control[0] / sum(control), abs=1e-3)
    assert (team["pass_pct"]["numerator"], team["pass_pct"]["denominator"]) == (sum(e.type == "pass" and e.team == 0 and e.outcome == "success" for e, _ in truth), sum(e.type == "pass" and e.team == 0 for e, _ in truth))
