"""Totales de varios partidos: qué entra, sobre qué minutos y qué se dice de lo que falta. Las cuentas están hechas a mano."""

from __future__ import annotations

import pytest
from metricas_ayudas import FULL, at, match_with_player

from entrelineas import db
from entrelineas.metrics import engine


@pytest.fixture
def first(conn, make):
    """Primer partido del jugador: los 90 minutos, sin nada etiquetado."""
    return match_with_player(conn, make, stints=FULL, title="Jornada 1", date="2026-09-20")


def another(conn, make, first, **kw):
    return match_with_player(conn, make, project_id=first.s.project_id, player=first.player, **kw)


def ask(conn, *who, **query):
    return engine.compute(conn, {"match_ids": [m.id for m in who], "player_id": who[0].player["id"], **query})


def one(conn, id_: str, *who, **query) -> db.Row:
    return ask(conn, *who, metric_ids=[id_], **query)["metrics"][0]


def drop_video(conn, m) -> None:
    db.delete(conn, "video_assets", m.asset)


def recoveries(m, n: int, half: int = 1, start: float = 5) -> None:
    for i in range(n):
        m.tag("recovery", at(half, start + i))


def test_un_partido_sin_video_se_cuenta_aparte(conn, make, first):
    """90 min revisados y 90 jugados sin vídeo: la cifra es la de lo visto, y lo que no se vio queda como no observado."""
    recoveries(first, 6)
    first.review_all()
    alone = one(conn, "recoveries", first)
    assert (alone["value"], alone["status"], alone["rate"]["value"]) == (6, "ok", 6.0)
    blind = another(conn, make, first, minutes=90, title="Jornada 2")
    drop_video(conn, blind)
    result = ask(conn, first, blind, metric_ids=["recoveries"])
    both = result["metrics"][0]
    assert (both["value"], both["rate"]["value"], both["status"]) == (6, 6.0, "partial")
    assert (both["coverage"]["observed_min"], both["coverage"]["scope_min"], both["coverage"]["ratio"]) == (90, 180, 0.5)
    assert result["exposure"]["played_min"] == 180 and result["exposure"]["recorded_min"] == 90
    assert result["warnings"] == ["Un partido no tiene vídeo: no entra en las cifras. Sus 90 min que constan como jugados cuentan como no observados."]


def test_sin_video_ni_minutos_no_ensucia_nada(conn, make, first):
    recoveries(first, 6)
    first.review_all()
    blind = another(conn, make, first, title="Jornada 2")
    drop_video(conn, blind)
    v = one(conn, "recoveries", first, blind)
    assert (v["value"], v["status"], v["coverage"]["scope_min"], v["coverage"]["ratio"]) == (6, "ok", 90, 1)
    lonely = one(conn, "recoveries", blind)
    assert (lonely["value"], lonely["status"], lonely["reason"]) == (None, "pending", "No hay vídeo: no se ha podido observar nada.")


def test_lo_que_tiene_su_parte_apuntada_cuenta_aunque_ya_no_haya_video(conn, make, first):
    first.tag("recovery", at(1, 5), period_id=first.s.h1["id"])
    drop_video(conn, first)
    v = one(conn, "recoveries", first)
    assert (v["value"], v["status"]) == (1, "partial")


def test_lo_visto_de_mas_en_un_partido_no_tapa_lo_que_falta_en_otro(conn, make, first):
    """Jugó 90 y constan 45 declarados; en el otro no se ha revisado nada de sus 45. Son 45 de 90, no 90 de 90."""
    recoveries(first, 3)
    first.review_all()
    part = db.one(conn, "SELECT id FROM participations WHERE match_id=?", (first.id,))
    db.update(conn, "participations", part["id"], {"minutes_declared": 45})
    second = another(conn, make, first, stints=(("h1", 0, None),), title="Jornada 2")
    second.tag("recovery", at(1, 5))
    v = one(conn, "recoveries", first, second)
    assert (v["coverage"]["observed_min"], v["coverage"]["scope_min"], v["coverage"]["ratio"]) == (45, 90, 0.5)
    assert v["status"] == "partial"
    # La tasa sí sale de los 90 min que se vieron: 3 recuperaciones en 90.
    assert v["rate"]["value"] == 3.0


def test_con_dos_roles_en_un_partido_cada_accion_es_del_rato_en_que_ocurrio(conn, make, first):
    """Una parte de centrocampista (3 en 45 min = 6 por 90) y otra de central (9 en 45 = 18 por 90)."""
    part = db.one(conn, "SELECT id FROM participations WHERE match_id=?", (first.id,))
    db.update(conn, "participations", part["id"], {"stints": [{"period_id": first.s.h1["id"], "start_s": 0, "end_s": None, "role": "midfielder"},
                                                             {"period_id": first.s.h2["id"], "start_s": 0, "end_s": None, "role": "centre_back"}]})
    recoveries(first, 3)
    recoveries(first, 9, half=2)
    first.review_all()
    mid, back, both = one(conn, "recoveries", first, role="midfielder"), one(conn, "recoveries", first, role="centre_back"), one(conn, "recoveries", first)
    assert (mid["value"], mid["coverage"]["scope_min"], mid["rate"]["value"]) == (3, 45, 6.0)
    assert (back["value"], back["coverage"]["scope_min"], back["rate"]["value"]) == (9, 45, 18.0)
    assert (both["value"], both["rate"]["value"]) == (12, 12.0)
    assert ask(conn, first, role="forward")["metrics"][0]["reason"] == "Ningún partido cumple los filtros elegidos."


def test_un_partido_sin_minutos_que_casar_no_anula_la_tasa_de_los_demas(conn, make, first):
    """6 en 90 min. En otro partido solo consta que jugó 60, no cuándo: suma sus acciones, pero la tasa sale del primero y se dice."""
    recoveries(first, 6)
    first.review_all()
    second = another(conn, make, first, minutes=60, title="Jornada 2")
    recoveries(second, 4)
    second.review(at(1, 0), at(1, 45))
    second.review(at(2, 0), at(2, 15))
    v = one(conn, "recoveries", first, second)
    assert (v["value"], v["rate"]["value"]) == (10, 6.0) and "1 de 2 partidos" in v["rate"]["label"]
    # Solo el segundo: no hay de dónde sacarla, y no es un cero.
    lonely = one(conn, "recoveries", second)
    assert lonely["value"] == 4 and lonely["rate"]["value"] is None and lonely["rate"]["label"].startswith("Sin tasa")


def test_revisado_que_no_se_puede_casar_con_sus_minutos_se_explica(conn, make):
    m = match_with_player(conn, make, minutes=60)
    m.review(at(1, 0), at(1, 10))
    v = m.ask("recoveries")
    assert (v["value"], v["status"], v["coverage"]["observed_min"]) == (None, "pending", 0)
    assert v["reason"].startswith("Hay 10 min revisados, pero solo consta que jugó 60 min, no en cuáles estuvo en el campo.")
    m.tag("recovery", at(1, 5))
    assert "Hay 10 min revisados" in m.ask("recoveries")["reason"]


def test_los_porcentajes_suman_numeradores_y_denominadores(conn, make, first):
    """4 de 4 y 0 de 3: 4/7 = 57,14 %, no el 50 % de la media. Y las tasas, 7 pases en 90 + 45 min: 4,6667 por 90."""
    for i in range(4):
        first.tag("pass", at(1, 5 + i), "success")
    first.review_all()
    second = another(conn, make, first, stints=(("h1", 0, None),), title="Jornada 2")
    for i in range(3):
        second.tag("pass", at(1, 5 + i), "incomplete")
    second.review(at(1, 0), at(1, 45))
    pct, passes = one(conn, "pass_pct", first, second), one(conn, "passes", first, second)
    assert (pct["numerator"], pct["denominator"], pct["value"]) == (4, 7, 57.1429)
    assert (passes["value"], passes["rate"]["value"]) == (7, 4.6667)


def test_quien_no_llego_a_jugar_no_entra_en_las_cuentas(conn, make, first):
    recoveries(first, 6)
    first.review_all()
    bench = another(conn, make, first, title="Jornada 2")
    part = db.one(conn, "SELECT id FROM participations WHERE match_id=?", (bench.id,))
    db.update(conn, "participations", part["id"], {"played": False})
    bench.review_all(scope="all")
    result = ask(conn, first, bench, metric_ids=["recoveries"])
    assert result["metrics"][0]["status"] == "ok" and result["metrics"][0]["coverage"]["scope_min"] == 90
    assert result["warnings"] == ["Jornada 2: consta que no llegó a jugar, así que no entra en el cálculo."]
    bench.tag("recovery", at(1, 5))          # si tiene una acción confirmada, jugó
    assert one(conn, "recoveries", first, bench)["value"] == 7


def test_repeticiones_y_dos_camaras_no_cuentan_dos_veces(conn, make, first):
    """La misma recuperación vista en directo y en la repetición, y los mismos minutos revisados en dos cámaras: 1 acción y 90 min."""
    db.insert(conn, "segments", {"match_id": first.id, "asset_id": first.asset, "kind": "replay", "t_start": at(1, 6), "t_end": at(1, 7)})
    first.tag("recovery", at(1, 5))
    first.tag("recovery", at(1, 6.5))
    other = make.asset(first.id, duration=6600.0, ord=2, sync_ref_asset_id=first.asset, sync_offset_s=0.0)
    first.review_all()
    first.review(at(1, 0), at(1, 45), asset=other["id"])
    v = one(conn, "recoveries", first)
    assert v["value"] == 1
    assert v["coverage"]["scope_min"] == 90 and v["coverage"]["observed_min"] <= 90
    assert ask(conn, first)["exposure"]["recorded_min"] <= 90


@pytest.mark.parametrize("marked", [True, False])
def test_un_montaje_cuenta_acciones_pero_no_minutos(conn, make, marked):
    """Mismas 4 recuperaciones y misma revisión: de un vídeo entero salen minutos; de uno con cortes, no."""
    m = match_with_player(conn, make, title="Jornada 1", periods=marked)
    recoveries(m, 4)
    m.review(0, 6600)
    whole = one(conn, "recoveries", m)
    assert whole["value"] == 4 and whole["coverage"]["observed_min"] == pytest.approx(90 if marked else 110)
    db.update(conn, "video_assets", m.asset, {"material": "speedrun"})
    conn.execute("UPDATE segments SET period_start_s=NULL WHERE match_id=?", (m.id,))
    result = ask(conn, m, metric_ids=["recoveries"])
    cut = result["metrics"][0]
    assert cut["value"] == 4 and cut["coverage"]["observed_min"] == 0 and cut["rate"] is None and cut["status"] == "partial"
    assert any("montaje con cortes" in w for w in result["warnings"])


REVIEWED_CUT = "Hay tramos revisados, pero el vídeo es un montaje sin minuto de partido: no se puede medir. Escribe con qué minuto empieza cada tramo."


@pytest.mark.parametrize("marked", [True, False])
def test_un_montaje_revisado_no_pide_revisarlo_otra_vez(conn, make, marked):
    m = match_with_player(conn, make, title="Jornada 1", periods=marked)
    db.update(conn, "video_assets", m.asset, {"material": "speedrun"})
    conn.execute("UPDATE segments SET period_start_s=NULL WHERE match_id=?", (m.id,))
    assert one(conn, "recoveries", m)["reason"].startswith("Sin etiquetar ni revisar")
    m.review(0, 6600, "pass", scope="all")
    assert one(conn, "recoveries", m)["reason"].startswith("Sin etiquetar ni revisar")      # lo revisado son los pases
    m.review(0, 6600, scope="all")
    v = one(conn, "recoveries", m)
    assert (v["value"], v["status"], v["reason"]) == (None, "pending", REVIEWED_CUT)
    recoveries(m, 1)
    v = one(conn, "recoveries", m)
    assert (v["value"], v["status"], v["reason"]) == (1, "partial", f"Solo cuenta lo etiquetado. {REVIEWED_CUT}")
    m.tag("pass", at(1, 9), "incomplete")
    m.tag("pass", at(1, 10))
    assert one(conn, "passes_completed", m)["reason"] == f"Hay 1 sin resultado conocido: no se sabe si es cero. {REVIEWED_CUT}"


def test_la_revision_de_un_montaje_solo_vale_para_la_parte_elegida(conn, make):
    m = match_with_player(conn, make, title="Jornada 1")
    db.update(conn, "video_assets", m.asset, {"material": "clips"})
    conn.execute("UPDATE segments SET period_start_s=NULL WHERE match_id=?", (m.id,))
    m.review(at(1, 0), at(1, 45))
    assert one(conn, "recoveries", m, period_ids=["H1"])["reason"] == REVIEWED_CUT
    assert one(conn, "recoveries", m, period_ids=["H2"])["reason"].startswith("Sin etiquetar ni revisar")


def test_los_minutos_jugados_no_necesitan_video(conn, make, first):
    """Los declara la persona: 90 con o sin vídeo. Lo demás sigue sin dato, y si no constan se dice eso."""
    blind = another(conn, make, first, minutes=90, title="Jornada 2")
    drop_video(conn, blind)
    result = ask(conn, blind, metric_ids=["played_minutes", "recorded_minutes", "recoveries"])
    played, recorded, tagged = result["metrics"]
    assert (played["value"], played["status"], played["reason"], result["exposure"]["played_min"]) == (90, "ok", None, 90)
    assert {(v["value"], v["status"], v["reason"]) for v in (recorded, tagged)} == {(None, "pending", "No hay vídeo: no se ha podido observar nada.")}
    unsaid = another(conn, make, first, title="Jornada 3")
    drop_video(conn, unsaid)
    v = one(conn, "played_minutes", unsaid)
    assert (v["value"], v["status"]) == (None, "unavailable") and v["reason"].startswith("No constan sus minutos.")
    assert one(conn, "played_minutes", first, blind)["value"] == 180


def test_un_partido_revisado_sin_acciones_no_pone_a_cero_la_tasa_de_otro_sin_revisar(conn, make, first):
    """Jornada 1 revisada entera y sin recuperaciones; las 3 son de la 2, que nadie ha revisado."""
    first.review_all()
    second = another(conn, make, first, stints=FULL, title="Jornada 2")
    recoveries(second, 3)
    v = one(conn, "recoveries", first, second)
    assert (v["value"], v["rate"]["value"], v["rate"]["label"]) == (3, None, "Sin tasa: ninguna de sus 3 acciones cae en los 90 min revisados")
    recoveries(first, 1)
    assert one(conn, "recoveries", first, second)["rate"]["label"] == "por 90 min del tramo observado (90 de 180 min; 1 de 2 partidos; 1 de sus 4 acciones)"
