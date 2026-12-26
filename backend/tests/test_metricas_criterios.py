"""Criterios, atributos que salen de las coordenadas y fichas de métricas."""

from __future__ import annotations

from math import atan2, degrees
from pathlib import Path

import pytest

from entrelineas import db
from entrelineas.clocks import Timeline
from entrelineas.errors import AppError
from entrelineas.metrics import criteria, derived, registry

ROOT = Path(__file__).resolve().parents[2]


# ── Criterios ────────────────────────────────────────────────────────────────────────────────


def test_la_version_cambia_con_los_valores_y_vuelve_con_ellos(conn, make):
    p = make.project()["id"]
    first = criteria.for_project(conn, p)
    assert first["version"] == 1 and first["clip_before_s"] == 5
    db.update(conn, "projects", p, {"settings": {"criteria": {"long_pass_length": .35}}})
    changed = criteria.for_project(conn, p)
    assert changed["long_pass_length"] == .35 and changed["version"] != 1
    db.update(conn, "projects", p, {"settings": {"criteria": {"long_pass_length": criteria.DEFAULTS["long_pass_length"].default}}})
    assert criteria.for_project(conn, p) == first


@pytest.mark.parametrize(("bad", "message"), [
    ({"no_existe": 1}, "No existe"), ({"clip_before_s": "mucho"}, "número"), ({"band_fast_ms": 9.0}, "menor que"), ({"pass_count_crosses": 3}, "sí o no")])
def test_un_criterio_absurdo_se_rechaza(bad, message):
    with pytest.raises(AppError) as e:
        criteria.validate(bad)
    assert message in str(e.value.message)


def test_cada_criterio_se_explica():
    for key, d in criteria.DEFAULTS.items():
        assert d.label and d.group and len(d.description) > 15, key


# ── Coordenadas ──────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def pitch(conn, make):
    m = make.match()
    crit = criteria.for_project(conn, m.project_id)
    timeline = Timeline.load(conn, m.match["id"])

    def derive(period, start, end=None, **attrs):
        return derived.derive({"type": "pass", "asset_id": m.asset["id"], "t": 100.0 if period == "h1" else 4000.0, "period_id": getattr(m, period)["id"], "team_id": m.home["id"], "attrs": attrs,
                               "field_x": start and start[0], "field_y": start and start[1], "field_end_x": end and end[0], "field_end_y": end and end[1]}, m.match, timeline, crit)
    return derive


def test_el_mismo_pase_en_cada_parte_da_lo_mismo(pitch):
    # De 30 a 75 m por el centro: quedaban 75 m y quedan 30. Gana 45 ≥ 24 % de 105 (25,2).
    first = pitch("h1", (30, 34), (75, 34))
    assert (first["progressive"], first["final_third"], first["direction"], first["zone"], first["end_lane"], first["length"]) == (True, True, "forward", "own_third", "center", "long")
    assert pitch("h2", (75, 34), (30, 34)) == first            # la 2ª ataca a la izquierda
    back = pitch("h2", (30, 34), (75, 34))
    assert (back["progressive"], back["final_third"], back["direction"]) == (False, False, "back")


def test_cambio_de_orientacion_area_y_direccion(pitch):
    # 40 m a lo ancho de 68 es más de la mitad (34).
    wide = pitch("h1", (50, 10), (52, 50))
    assert (wide["switch"], wide["direction"], wide["progressive"]) == (True, "side", False)
    # El área mide 16,5 m: empieza en x = 88,5 y va de y = 13,84 a 54,16.
    assert pitch("h1", (80, 34), (90, 34))["into_box"] is True
    assert pitch("h1", (80, 5), (90, 5))["into_box"] is False
    assert pitch("h1", (90, 34), (95, 34))["into_box"] is False      # ya estaba dentro


def test_lo_marcado_a_mano_manda_y_sin_datos_es_desconocido(pitch):
    assert pitch("h1", (50, 34), (52, 34), progressive=True)["progressive"] is True
    assert pitch("h1", (30, 34), (75, 34), progressive=False)["progressive"] is False
    assert set(pitch("h1", None).values()) == {None}
    assert pitch("h1", None, zone="own_third")["zone"] == "own_third"


def test_geometria_de_tiro(make):
    m = make.match().match
    distance, angle = derived.shot_geometry(94.0, 34.0, m, (105.0, 68.0))      # punto de penalti: 11 m
    assert distance == 11 and angle == pytest.approx(2 * degrees(atan2(3.66, 11)))      # 36,8°
    assert derived.shot_geometry(94.0, 50.0, m, (105.0, 68.0))[1] < angle


# ── Fichas ───────────────────────────────────────────────────────────────────────────────────

SECTION_7 = {
    "exposure": ["played_minutes", "recorded_minutes", "visible_minutes", "reliable_minutes", "calibrated_minutes", "reviewed_minutes"],
    "participation": ["touches", "interventions", "receptions", "carries", "turns", "supports", "runs", "losses"],
    "pass": ["passes", "passes_completed", "pass_pct", "pass_pressure_pct", "passes_progressive", "passes_switch", "passes_final_third", "passes_into_box", "passes_key", "pass_receivers"],
    "attack": ["shots", "goals", "assists", "dribbles", "box_entries", "chances", "second_balls"],
    "defence": ["recoveries", "recoveries_opp_half", "interceptions", "tackles", "duels", "pressures", "forced_losses", "clearances", "covers", "fouls"],
    "goalkeeping": ["shots_faced", "saves", "claims", "sweeps", "gk_distribution"],
    "space": ["typical_position", "occupancy_thirds", "occupancy_lanes", "reception_zones", "position_by_possession"],
    "load": ["distance", "average_speed", "peak_speed", "speed_bands", "sprints", "accelerations", "decelerations"],
    "team": ["possession_pct", "sequences", "sequence_duration", "attacks_into_box_pct", "ppda", "team_width", "team_depth", "team_compactness", "line_height", "line_distance", "loss_to_recovery", "pass_connections"],
    "context": ["by_period", "by_score", "by_phase", "by_zone", "by_venue", "by_role", "by_rival"],
    "advanced": ["xg", "xa", "xt"],
}


def test_estan_las_metricas_del_encargo_en_su_area():
    for area, ids in SECTION_7.items():
        assert {registry.REGISTRY[i].area for i in ids} == {area}


def test_cada_ficha_esta_completa():
    for c in registry.cards()["metrics"]:
        assert c["definition"].endswith(".") and c["name"] and c["unit"] and c["inputs"] and c["source"], c["id"]
        assert (c["denominator"] is None) == (c["numerator"] is None), c["id"]
        assert c["unit"] != "%" or c["denominator"] or c["area"] in ("space",), c["id"]


def test_la_documentacion_coincide_con_el_registro():
    assert (ROOT / "docs" / "METRICAS.md").read_text(encoding="utf-8") == registry.markdown(), (
        "docs/METRICAS.md no está al día. Desde backend/: uv run python -m entrelineas.metrics.registry > ../docs/METRICAS.md")
