"""Minutos, posesión, marcador, fases y sentido de ataque con cuentas hechas a mano."""

from __future__ import annotations

import pytest
from metricas_ayudas import FULL, at, match_with_player

from entrelineas import db, journal
from entrelineas.metrics import engine


def _control(conn, m, a, b, state="team", team=None, **kw):
    return db.insert(conn, "control_intervals", {"match_id": m.id, "asset_id": kw.pop("asset", m.asset), "t_start": a, "t_end": b, "state": state, "team_id": team, **kw})


def _second_camera(conn, make, m, offset):
    """Otra cámara cuyo segundo 0 es el `offset` de la principal."""
    return make.asset(m.id, duration=6600.0 - offset, sync_ref_asset_id=m.asset, sync_offset_s=offset, ord=1)["id"]


# ── Posesión ─────────────────────────────────────────────────────────────────────────────────


def test_posesion_con_disputas_huecos_y_desconocido(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    _control(conn, m, at(1, 0), at(1, 12), team=m.home)
    _control(conn, m, at(1, 12), at(1, 16), team=m.away)
    _control(conn, m, at(1, 16), at(1, 18), "contested")
    _control(conn, m, at(1, 18), at(1, 19), "out")
    _control(conn, m, at(1, 19), at(1, 20), "unknown")
    _control(conn, m, at(1, 30), at(1, 40), team=m.away, review_status="proposed")         # una propuesta no suma
    _control(conn, m, 2700.0, 3000.0, team=m.home)                                          # del 44:00 al descanso: solo cuenta 1 min
    v = m.ask("possession_pct", team_id=m.home)
    # Propio 12 + 1, rival 4: 13 ÷ 17 = 76,47 %. Disputado, fuera y desconocido no entran.
    assert (v["value"], v["numerator"], v["denominator"], v["status"]) == (round(1300 / 17, 4), 13, 17, "partial")
    minutes = {r["key"]: r["value"] for r in v["breakdown"]}
    assert minutes == {"own": 13, "rival": 4, "contested": 2, "out": 1, "unknown": 1, "unlabelled": 69, "not_recorded": 0}
    assert v["coverage"]["observed_min"] == 20 and v["coverage"]["scope_min"] == 90          # 13 + 4 + 2 + 1
    assert m.ask("possession_pct", team_id=m.away)["value"] == round(400 / 17, 4)


def test_posesion_solapada_entre_equipos_es_disputada(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    _control(conn, m, at(1, 0), at(1, 6), team=m.home)
    _control(conn, m, at(1, 5), at(1, 10), team=m.away)
    v = m.ask("possession_pct", team_id=m.home)
    # El minuto 5–6 lo tienen los dos: disputado. Quedan 5 propios y 4 del rival.
    assert (v["numerator"], v["denominator"]) == (5, 9) and {r["key"]: r["value"] for r in v["breakdown"]}["contested"] == 1


def test_posesion_sin_nada_etiquetado_esta_pendiente(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    v = m.ask("possession_pct", team_id=m.home)
    assert (v["value"], v["status"], v["unknown"]) == (None, "pending", None) and "quién tiene el balón" in v["reason"]


# ── Dos cámaras y repeticiones ───────────────────────────────────────────────────────────────


def test_dos_camaras_no_duplican_minutos_ni_posesion(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    cam = _second_camera(conn, make, m, 30.0)
    m.tag("recovery", at(1, 5))
    m.review(at(1, 0), at(1, 20), "defence")
    m.review(at(1, 10) - 30, at(1, 30) - 30, "defence", asset=cam)                           # los mismos minutos 10–20 desde la otra cámara
    _control(conn, m, at(1, 0), at(1, 10), team=m.home)
    _control(conn, m, at(1, 5) - 30, at(1, 15) - 30, team=m.home, asset=cam)
    v = m.ask("recoveries")
    assert v["coverage"]["observed_min"] == 30 and v["rate"]["value"] == 3.0                 # 1 ÷ 30 × 90, no 1 ÷ 40
    assert m.ask("possession_pct", team_id=m.home)["numerator"] == 15
    assert engine.exposure(conn, m.id)["recorded_min"] == 90


def test_la_misma_accion_en_dos_camaras_avisa(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    cam = _second_camera(conn, make, m, 30.0)
    m.tag("recovery", at(1, 5))
    m.tag("recovery", at(1, 5) + .4 - 30, asset_id=cam)
    m.tag("recovery", at(1, 8) - 30, asset_id=cam)
    found = engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"], "metric_ids": ["recoveries"]})
    assert found["metrics"][0]["value"] == 3 and any("dos cámaras a la vez (1)" in w for w in found["warnings"])


def test_revisar_dos_veces_el_mismo_tramo_no_suma(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.review(at(1, 0), at(1, 20), "pass")
    m.review(at(1, 10), at(1, 20), "pass")
    m.review(at(1, 0), at(1, 10), "defence", scope="team", team=m.home)
    v = m.ask("passes", "recoveries", "reviewed_minutes")
    assert v["passes"]["coverage"]["observed_min"] == 20 and v["recoveries"]["coverage"]["observed_min"] == 10       # lo revisado de todo el equipo vale para el jugador
    assert v["reviewed_minutes"]["value"] == 20 and m.ask("passes", team_id=m.home)["status"] == "pending"           # lo del jugador no vale para el equipo


# ── Partes y sentido ─────────────────────────────────────────────────────────────────────────


def test_sentido_invertido_en_la_segunda_parte(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("recovery", at(1, 5), xy=(90, 10))         # 1ª: ataca a la derecha → (90, 10), último tercio, banda izquierda
    m.tag("recovery", at(2, 5), xy=(15, 58))         # 2ª: ataca a la izquierda → (90, 10), el mismo sitio
    m.tag("recovery", at(2, 6), xy=(90, 10))         # 2ª: (15, 58), campo propio
    m.review_all()
    assert m.ask("recoveries_opp_half")["value"] == 2
    assert m.ask("recoveries", zone="final_third")["value"] == 2
    points = engine.pitch(conn, {"match_ids": [m.id], "player_id": m.player["id"]})
    assert [(p["x"], p["y"]) for p in points["points"]] == [(90, 10), (90, 10), (15, 58)] and points["normalized"]
    grid = engine.heatmap(conn, {"match_ids": [m.id], "player_id": m.player["id"], "basis": "events"})
    # Celdas de 5 m: columna 90/5 = 18 y fila 10/68·14 = 2.
    assert (grid["cols"], grid["rows"], grid["values"][2][18], sum(map(sum, grid["values"])), grid["n"], grid["status"]) == (21, 14, 2, 3, 3, "ok")


def test_sin_sentido_de_ataque_no_hay_zonas(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    db.update(conn, "periods", m.s.h1["id"], {"home_attacks": None})
    m.tag("recovery", at(1, 5), xy=(90, 10))
    m.review_all()
    v = m.ask("recoveries_opp_half")
    assert v["value"] is None and v["status"] == "unavailable" and v["unknown"] == 1
    found = engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"], "metric_ids": ["recoveries"], "zone": "final_third"})
    assert found["warnings"] == ["1 evento queda fuera de los filtros por no tener marcada la zona, la presión o el rol."]
    zoned, = found["metrics"]                         # todo revisado y nada en la zona, pero hay una sin situar: no es un cero limpio
    assert (zoned["value"], zoned["status"], zoned["reason"]) == (0, "partial", "Acciones que no se sabe si cumplen el filtro: 1.")
    pitch = engine.pitch(conn, {"match_ids": [m.id], "player_id": m.player["id"]})
    assert (pitch["normalized"], pitch["n_total"], pitch["n_without_direction"], len(pitch["points"])) == (False, 1, 1, 1)
    assert engine.heatmap(conn, {"match_ids": [m.id], "player_id": m.player["id"], "basis": "events"})["status"] == "unavailable"


def test_mover_el_inicio_de_una_parte_cambia_minutos_y_eventos(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("pass", 90.0, "success")                    # segundo 30 de la 1ª parte
    m.tag("pass", 1000.0, "success")
    m.review_all()
    before = engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"]})
    assert before["exposure"]["recorded_min"] == 90 and m.ask("passes")["value"] == 2
    play = db.one(conn, "SELECT * FROM segments WHERE match_id=? ORDER BY t_start", (m.id,))
    with journal.change(conn, m.id, "Mover el inicio") as ch:
        ch.update("segments", play["id"], {"t_start": 360.0})         # la parte empieza 5 min más tarde en el vídeo
    after = engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"]})
    assert after["exposure"]["recorded_min"] == 85 and after["exposure"]["by_period"][0]["recorded_min"] == 40
    assert after["exposure"]["played_min"] == 90                      # la parte duró 45: lo que cambia es lo grabado
    assert m.ask("passes")["value"] == 1                              # el pase del segundo 90 ya no es juego
    assert after["source_revisions"][m.id] > before["source_revisions"][m.id]
    journal.undo(conn, m.id)
    assert engine.compute(conn, {"match_ids": [m.id], "player_id": m.player["id"]})["metrics"] == before["metrics"]


def test_filtro_de_periodo(conn, make):
    m = match_with_player(conn, make, stints=(("h1", 0, None), ("h2", 0, 1800)))
    m.tag("recovery", at(1, 5))
    m.tag("recovery", at(2, 5))
    m.tag("recovery", at(2, 6))
    m.review_all()
    v = m.ask("recoveries", period_ids=[m.s.h2["id"]])
    assert (v["value"], v["coverage"]["scope_min"], v["rate"]["value"]) == (2, 30, 6.0)      # 2 ÷ 30 × 90
    assert engine.exposure(conn, m.id, m.player["id"], [m.s.h2["id"]])["played_min"] == 30


def test_una_parte_a_medio_grabar(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    seg = db.rows(conn, "SELECT * FROM segments WHERE match_id=? ORDER BY t_start", (m.id,))[1]
    db.update(conn, "segments", seg["id"], {"t_end": at(2, 30)})
    m.review(at(1, 0), at(1, 45))
    m.review(at(2, 0), at(2, 45))
    v = m.ask("recoveries")
    # Todo lo grabado está revisado, pero faltan 15 min de partido: no puede ser un cero completo.
    assert (v["value"], v["status"], v["coverage"]["observed_min"], v["coverage"]["scope_min"]) == (0, "partial", 75, 90)


# ── Marcador y fases ─────────────────────────────────────────────────────────────────────────


def test_filtro_de_marcador_reconstruido_con_los_goles(conn, make):
    m = match_with_player(conn, make, stints=FULL, score_home=1, score_away=1)
    m.tag("shot", at(1, 30), "goal")                  # 1-0 del 30 al 55
    m.tag("shot", at(2, 10), "goal", team=m.away)     # 1-1 desde el 55
    for t in (at(1, 10), at(1, 40), at(2, 5), at(2, 20)):
        m.tag("recovery", t)
    m.review_all()
    v = {s: m.ask("recoveries", score_state=s) for s in ("winning", "drawing", "losing")}
    assert [v[s]["value"] for s in v] == [2, 2, None] and v["losing"]["status"] == "unavailable"           # nunca fue perdiendo: no hay cero que dar
    assert [v[s]["coverage"]["scope_min"] for s in v] == [25, 65, 0]                         # 15 + 10, 30 + 35
    assert v["winning"]["rate"]["value"] == 7.2                                              # 2 ÷ 25 × 90
    db.update(conn, "matches", m.id, {"score_home": 3})
    wrong = m.ask("recoveries", score_state="winning")
    assert wrong["status"] == "unavailable" and "1–1" in wrong["reason"] and "3–1" in wrong["reason"]


def test_filtro_de_fase_por_secuencias(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    db.insert(conn, "sequences", {"match_id": m.id, "asset_id": m.asset, "phase": "attack", "team_id": m.home, "t_start": at(1, 10), "t_end": at(1, 14)})
    m.tag("pass", at(1, 12), "success")
    m.tag("pass", at(1, 20), "success")
    m.review_all()
    v = m.ask("passes", phase="attack")
    assert (v["value"], v["coverage"]["scope_min"]) == (1, 4)
    missing = m.ask("passes", phase="transition_off")
    assert missing["status"] == "unavailable" and "Transición ofensiva" in missing["reason"]


def test_un_filtro_que_no_aplica_se_dice(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    _control(conn, m, at(1, 0), at(1, 12), team=m.home)
    v = m.ask("possession_pct", team_id=m.home, zone="final_third")
    assert v["status"] == "unavailable" and v["reason"].startswith("No se puede separar por zona")


# ── Juego colectivo ──────────────────────────────────────────────────────────────────────────


def _press_match(conn, make):
    """12 pases del rival y 4 acciones defensivas del equipo en la zona alta, y una de cada fuera de ella."""
    m = match_with_player(conn, make, stints=FULL)
    # En la 1ª el rival ataca hacia la izquierda: su propio 60 % del campo es x ≥ 42.
    for i in range(12):
        m.tag("pass", at(1, 1) + i * 20, "success", team=m.away, xy=(80, 30), to=(75, 30))
    m.tag("pass", at(1, 8), "success", team=m.away, xy=(20, 30), to=(15, 30))
    for i, type_ in enumerate(("tackle", "interception", "foul", "tackle")):
        m.tag(type_, at(1, 10 + i), "success" if type_ == "tackle" else None, team=m.home, xy=(60, 30))
    m.tag("tackle", at(1, 15), "success", team=m.home, xy=(20, 30))
    return m


def test_ppda_solo_con_los_dos_equipos_revisados(conn, make):
    m = _press_match(conn, make)
    m.review(at(1, 0), at(1, 20), "defence", scope="team", team=m.home)
    v = m.ask("ppda", team_id=m.home)
    assert v["value"] is None and v["status"] == "unavailable" and "hacen falta 15" in v["reason"]
    m.review(at(1, 0), at(1, 20), "pass", scope="team", team=m.away)
    v = m.ask("ppda", team_id=m.home)
    assert (v["value"], v["numerator"], v["denominator"], v["status"]) == (3.0, 12, 4, "partial")        # 12 ÷ 4
    assert v["coverage"]["observed_min"] == 20
    db.update(conn, "events", v["event_ids"][0], {"field_x": None, "field_y": None})
    assert m.ask("ppda", team_id=m.home)["numerator"] == 11
    for id_ in v["event_ids"][1:6]:
        db.update(conn, "events", id_, {"field_x": None, "field_y": None})
    assert "80 %" in m.ask("ppda", team_id=m.home)["reason"]                                             # 12 de 18 con ubicación


def test_secuencias_que_acaban_en_tiro_y_llegan_al_area(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    for i, phase in enumerate(("attack", "attack", "transition_off", "defence", "attack")):
        db.insert(conn, "sequences", {"match_id": m.id, "asset_id": m.asset, "phase": phase, "team_id": m.home, "t_start": at(1, 5 * i), "t_end": at(1, 5 * i) + 20 + 10 * i})
    m.tag("pass", at(1, 0) + 5, "success", xy=(60, 34), to=(95, 34))
    m.tag("shot", at(1, 0) + 10, "saved", xy=(95, 34))
    m.tag("pass", at(1, 5) + 5, "success", xy=(50, 34), to=(60, 34))
    m.tag("shot", at(1, 10) + 5, "off_target")
    m.review_all(scope="all")
    v = m.ask("sequences", "sequence_duration", "sequence_shot_pct", "attacks_into_box_pct", team_id=m.home)
    assert (v["sequences"]["value"], v["sequence_duration"]["value"]) == (5, 40)                         # 20, 30, 40, 50, 60
    assert (v["sequence_shot_pct"]["numerator"], v["sequence_shot_pct"]["denominator"], v["sequence_shot_pct"]["value"]) == (2, 4, 50.0)
    box = v["attacks_into_box_pct"]
    # 1ª llega; 2ª tiene ubicación y no llega; el tiro de la 3ª y la 5ª, vacía, no tienen ubicación: no se sabe.
    assert (box["numerator"], box["denominator"], box["unknown"], box["value"]) == (1, 2, 2, 50.0)


def _sequence(conn, m, phase, a, b, **kw):
    return db.insert(conn, "sequences", {"match_id": m.id, "asset_id": m.asset, "phase": phase, "team_id": m.home, "t_start": a, "t_end": b, **kw})


def test_el_tiro_del_rival_enlazado_no_es_del_equipo_de_la_secuencia(conn, make):
    """La jugada entera se enlaza a la secuencia, también lo que hace el rival al robar. Su tiro no es nuestro."""
    m = match_with_player(conn, make, stints=FULL)
    lost = m.tag("loss", at(1, 5) + 5, xy=(60, 34))
    theirs = m.tag("shot", at(1, 5) + 12, "saved", team=m.away, xy=(5, 34))
    _sequence(conn, m, "attack", at(1, 5), at(1, 5) + 15, event_ids=[lost["id"], theirs["id"]])
    m.review_all(scope="all")
    v = m.ask("sequence_shot_pct", "attacks_into_box_pct", "shot_sequence_origin", team_id=m.home)
    assert [(x["numerator"], x["value"]) for x in v.values()] == [(0, 0), (0, 0), (0, 0)]
    assert not any(theirs["id"] in x["event_ids"] for x in v.values())
    # Una acción propia enlazada cuenta aunque caiga fuera del tramo, y una sin equipo es de quien es la secuencia.
    late = m.tag("shot", at(1, 5) + 40, "saved", xy=(95, 34))
    loose = m.tag("shot", at(1, 8) + 40, "saved", who=None)
    _sequence(conn, m, "attack", at(1, 5) + 20, at(1, 5) + 30, event_ids=[late["id"]])
    _sequence(conn, m, "attack", at(1, 8) + 20, at(1, 8) + 30, event_ids=[loose["id"]])
    v = m.ask("sequence_shot_pct", team_id=m.home)
    assert (v["numerator"], v["denominator"]) == (2, 3) and set(v["event_ids"]) == {late["id"], loose["id"]}


def test_como_acaba_la_secuencia_cuenta_aunque_no_se_etiquete_el_tiro(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    carry = m.tag("carry", at(1, 5) + 5, "success", xy=(60, 34), to=(70, 34))
    _sequence(conn, m, "attack", at(1, 5), at(1, 5) + 15, outcome="shot")
    m.review_all(scope="all")
    v = m.ask("sequence_shot_pct", "shot_sequence_origin", team_id=m.home)
    assert (v["sequence_shot_pct"]["value"], v["sequence_shot_pct"]["numerator"], v["sequence_shot_pct"]["denominator"]) == (100, 1, 1)
    assert v["shot_sequence_origin"]["value"] == 1 and v["sequence_shot_pct"]["event_ids"] == [carry["id"]]
    _sequence(conn, m, "defence", at(1, 10), at(1, 10) + 15, outcome="goal")        # ese gol es del rival
    _sequence(conn, m, "attack", at(1, 15), at(1, 15) + 15, outcome="cleared")
    v = m.ask("sequence_shot_pct", "shot_sequence_origin", team_id=m.home)
    assert (v["sequence_shot_pct"]["numerator"], v["sequence_shot_pct"]["denominator"], v["shot_sequence_origin"]["value"]) == (1, 2, 1)


def test_una_secuencia_creada_a_mano_ensena_sus_jugadas_y_consta_como_manual(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    a, b, c = (m.tag("pass", at(1, 5) + s, "success") for s in (3, 6, 30))
    _sequence(conn, m, "attack", at(1, 5), at(1, 5) + 15)                                       # sin enlazar nada: lo que cae dentro
    _sequence(conn, m, "build_up", at(1, 5) + 20, at(1, 5) + 40, event_ids=[c["id"]])
    m.review_all(scope="all")
    v = m.ask("sequences", "sequence_duration", team_id=m.home)
    for x in v.values():
        assert x["event_ids"] == [a["id"], b["id"], c["id"]] and x["sources"] == {"manual": 2, "auto": 0, "import": 0} and x["n"] == 2
    assert {r["key"]: r["event_ids"] for r in v["sequences"]["breakdown"]} == {"build_up": [c["id"]], "attack": [a["id"], b["id"]]}


def test_una_secuencia_vacia_abre_su_tramo(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    bare = {"id": _sequence(conn, m, "attack", at(1, 5), at(1, 5) + 15, outcome="shot")["id"], "match_id": m.id}
    inside = m.tag("pass", at(1, 10) + 3, "success")
    _sequence(conn, m, "attack", at(1, 10), at(1, 10) + 15)
    m.review_all(scope="all")
    v = m.ask("sequences", "sequence_duration", "sequence_shot_pct", team_id=m.home)
    assert (v["sequences"]["event_ids"], v["sequences"]["sequences"], v["sequence_duration"]["sequences"]) == ([inside["id"]], [bare], [bare])
    assert v["sequences"]["breakdown"][0]["sequences"] == [bare]
    assert (v["sequence_shot_pct"]["event_ids"], v["sequence_shot_pct"]["sequences"]) == ([], [bare])


def test_una_secuencia_sin_equipo_pide_decir_cual_es_el_tuyo(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    db.update(conn, "matches", m.id, {"own_side": None})
    _sequence(conn, m, "attack", at(1, 5), at(1, 10), team_id=None)
    m.tag("pass", at(1, 6), "success")
    m.review_all(scope="all")
    v = m.ask("passes", phase="attack", team_id=m.home)
    assert v["status"] == "unavailable" and "Indícalo en Configurar" in v["reason"] and "no hay ninguna" not in v["reason"]
    v = m.ask("sequences", team_id=m.home)
    assert v["status"] == "partial" and "Indícalo en Configurar" in v["reason"]
    db.update(conn, "matches", m.id, {"own_side": "home"})
    assert (m.ask("passes", phase="attack", team_id=m.home)["value"], m.ask("sequences", team_id=m.home)["value"]) == (1, 1)


def test_las_fases_marcadas_en_el_editor_son_secuencias(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.review_all(scope="team", team=m.home)
    mine = [m.tag("phase", at(1, 5), team=m.home, t_end=at(1, 5) + 20, attrs={"phase": "attack"}),
            m.tag("phase", at(1, 10), who=None, t_end=at(1, 10) + 40, attrs={"phase": "attack"})]                   # sin equipo: es del tuyo
    m.tag("phase", at(1, 15), team=m.away, t_end=at(1, 15) + 30, attrs={"phase": "attack"})
    m.tag("phase", at(1, 20), team=m.home, attrs={"phase": "attack"})                                            # sin fin no hay secuencia
    v = m.ask("sequences", "sequence_duration", team_id=m.home)
    assert (v["sequences"]["value"], v["sequence_duration"]["value"]) == (2, 30.0)
    assert set(v["sequences"]["event_ids"]) == {e["id"] for e in mine}
    m.tag("pass", at(1, 5) + 5, "success")
    m.tag("pass", at(1, 7), "success")
    assert m.ask("passes", phase="attack")["value"] == 1


def test_sin_secuencias_marcadas_no_hay_cero(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.review_all(scope="all")
    v = m.ask("sequences", "sequence_duration", team_id=m.home)
    assert {(x["value"], x["status"]) for x in v.values()} == {(None, "pending")} and "«Crear secuencia»" in v["sequences"]["reason"]
    other = match_with_player(conn, make, project_id=m.s.project_id, player=m.player, stints=FULL, title="Con secuencias")
    db.insert(conn, "sequences", {"match_id": other.id, "asset_id": other.asset, "phase": "attack", "team_id": other.home, "t_start": at(1, 5), "t_end": at(1, 6)})
    other.review_all(scope="all")
    both, = engine.compute(conn, {"match_ids": [m.id, other.id], "player_id": m.player["id"], "metric_ids": ["sequences"]})["metrics"]
    assert (both["value"], both["status"]) == (1, "partial") and "Sin ninguna secuencia marcada en: " + m.s.match["title"] in both["reason"]


def test_recuperacion_tras_perdida(conn, make):
    m = match_with_player(conn, make, stints=FULL)
    m.tag("loss", at(1, 5))
    m.tag("recovery", at(1, 5) + 3, team=m.home)
    m.tag("loss", at(1, 10))
    m.tag("recovery", at(1, 10) + 30, team=m.home)                     # fuera de los 5 s
    m.tag("loss", at(1, 40))
    m.review(at(1, 0), at(1, 30), scope="team", team=m.home)
    v = m.ask("loss_recovered_pct", "loss_to_recovery")
    # 1 recuperada, 1 no; la del minuto 40 cae donde no se revisó: no se sabe.
    assert (v["loss_recovered_pct"]["value"], v["loss_recovered_pct"]["denominator"], v["loss_recovered_pct"]["unknown"]) == (50.0, 2, 1)
    assert v["loss_to_recovery"]["value"] == pytest.approx(3.0)
