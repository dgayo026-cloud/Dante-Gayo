"""Buscar en el calendario y vincularlo con equipos y partidos, sin adivinar quién es quién ni pisar lo escrito a mano."""

from __future__ import annotations

import threading

import pytest
from catalogo_ayudas import dump, entry, fixture, load, match
from metricas_ayudas import Match, at

from entrelineas import db
from entrelineas.domain import catalog, matches
from entrelineas.errors import AppError, Conflict
from entrelineas.metrics import engine


@pytest.fixture
def pid(make) -> str:
    return make.project()["id"]


@pytest.fixture
def season(conn, pid) -> str:
    """Cabrils con Juvenil A y B en dos grupos, Vallserena con su Juvenil A, y un femenino y un F7."""
    b = {"equipo_local": "Juvenil B", "equipo_visitante": "Juvenil", "grupo": "Grup 2"}
    load(
        conn,
        match(),
        match("C.F. Pinedar", "C.E. Cabrils", day=2, date="2026-10-10"),
        match("C.E. Cabrils", "C.F. Turonera", **b),
        match("U.E. Montcalent", "C.F. Turonera", competicion_original="Lliga Femenina (sintètica)", rama="Femení", categoria="Cadet", division=""),
        match(
            "C.E. Cabrils",
            "C.F. Pinedar",
            competicion_original="Lliga F7 (sintètica)",
            disciplina="F7",
            categoria="Benjamí",
            division="Segona",
            grupo="Grup 10",
            equipo_local="Benjamí A",
            equipo_visitante="Benjamí A",
        ),
    )
    return pid


# ── Filtros y búsqueda ───────────────────────────────────────────────────────────────────────


def names(conn, pid: str, q: str | None = None, **chosen) -> list[str]:
    return [f"{e['club_name']} {e['name']}" for e in catalog.entries(conn, pid, chosen, q=q)["entries"]]


def test_cada_filtro_solo_ofrece_lo_que_hay_con_lo_elegido_antes(conn, season):
    def levels(**chosen) -> dict:
        return {x["key"]: [(o["label"], o["n"]) for o in x["options"]] for x in catalog.filters(conn, chosen)["levels"]}

    everything = levels()
    assert list(everything) == ["season", "branch", "discipline", "competition", "category", "division", "group_id"]
    assert everything["branch"] == [("Femení", 2), ("Mixt", 7)]
    assert everything["discipline"] == [("Fútbol 7", 2), ("Fútbol 11", 7)]
    chosen = levels(season="2026-27", branch="mixt", discipline="F11")
    assert chosen["competition"] == [("Lliga Juvenil (sintètica)", 5)]
    assert chosen["branch"] == [("Femení", 2), ("Mixt", 7)]  # se puede cambiar lo ya elegido
    assert chosen["group_id"] == [("Grup 1", 3), ("Grup 2", 2)]
    assert "division" not in levels(branch="femeni")  # el archivo no la trae: no se enseña un nivel vacío
    assert levels(season="2020-21").keys() == {"season"}


def test_grupos_con_el_mismo_nombre_se_distinguen(conn, season):
    [groups] = [x for x in catalog.filters(conn, {"season": "2026-27"})["levels"] if x["key"] == "group_id"]
    assert [o["label"] for o in groups["options"]] == ["Grup 2", "Grup 10", "Lliga Femenina (sintètica) · Grup 1", "Lliga Juvenil (sintètica) · Grup 1"]
    ids = [o["value"] for o in groups["options"]]
    assert names(conn, season, group_id=ids[0]) == ["C.E. Cabrils Juvenil B", "C.F. Turonera Juvenil"]


def test_buscar_sin_tildes_ni_puntuacion(conn, season):
    ours = ["C.E. Cabrils Benjamí A", "C.E. Cabrils Juvenil A", "C.E. Cabrils Juvenil B"]
    for q in ("cabrils", "c.e. cabrils", "CE CABRILS", "  c. e.   Cabrils "):
        assert sorted(names(conn, season, q)) == ours, q
    assert names(conn, season, "benjami cabrils") == ["C.E. Cabrils Benjamí A"]
    assert names(conn, season, "no existe") == []


def test_dos_juvenil_a_de_clubes_distintos_salen_los_dos(conn, season):
    assert names(conn, season, "Juvenil A Cabrils") == ["C.E. Cabrils Juvenil A"]
    assert names(conn, season, "juvenil b") == ["C.E. Cabrils Juvenil B"]
    assert names(conn, season, "juvenil a", competition="Lliga Juvenil (sintètica)") == [
        "C.E. Cabrils Juvenil A",
        "C.F. Pinedar Juvenil A",
        "C.F. Vallserena Juvenil A",
    ]


def test_encuentros_por_equipo_fecha_y_busqueda(conn, season):
    e = entry(conn, season, "juvenil a cabrils")
    assert e["n_fixtures"] == 2
    assert [f["matchday"] for f in catalog.fixtures(conn, season, entry_id=e["id"])["fixtures"]] == [1, 2]
    assert fixture(conn, season, q="cabrils vallserena")["away"]["name"] == "C.F. Vallserena Juvenil A"
    assert fixture(conn, season, date_from="2026-10-04", date_to="2026-10-10")["home"]["name"] == "C.F. Pinedar Juvenil A"
    cut = catalog.fixtures(conn, season, limit=2)
    assert (cut["total"], len(cut["fixtures"])) == (5, 2)


def test_ver_muchos_encuentros_cuesta_las_mismas_consultas(conn, season):
    def queries(limit: int) -> int:
        seen: list[str] = []
        conn.set_trace_callback(seen.append)
        catalog.fixtures(conn, season, limit=limit)
        conn.set_trace_callback(None)
        return len(seen)

    assert queries(1) == queries(5)


# ── Equipos ──────────────────────────────────────────────────────────────────────────────────


def test_vincular_no_junta_por_nombre(conn, make, season):
    same = make.team(season, "C.E. Cabrils Juvenil A")
    e = entry(conn, season, "juvenil a cabrils")
    linked = catalog.link_entry(conn, e["id"], season, None)
    assert linked["team_name"] == "C.E. Cabrils Juvenil A"
    assert linked["team_id"] != same["id"]
    assert db.get(conn, "teams", linked["team_id"])["is_own"] is True
    assert catalog.link_entry(conn, e["id"], season, None)["team_id"] == linked["team_id"]  # repetirlo no crea otro


def test_un_equipo_puede_tener_varias_inscripciones_pero_no_en_el_mismo_grupo(conn, make, season):
    ours = make.team(season, "Nuestro Juvenil")
    load(conn, match(temporada="2025-26", date="2025-10-04"), consultado_el="2025-12-01")
    found = catalog.entries(conn, season, {}, q="juvenil a cabrils")["entries"]
    assert len(found) == 2
    for e in found:
        assert catalog.link_entry(conn, e["id"], season, ours["id"], is_own=True)["team_name"] == "Nuestro Juvenil"
    assert [f["season"] for f in catalog.fixtures_of_team(conn, ours["id"])] == ["2025-26", "2026-27", "2026-27"]
    assert len(catalog.fixtures_of_team(conn, ours["id"], season="2026-27", group="Grup 1", kind="league")) == 2
    assert catalog.fixtures_of_team(conn, ours["id"], group="Grup 2") == []
    rival = catalog.entries(conn, season, {"season": "2026-27"}, q="vallserena")["entries"][0]
    with pytest.raises(Conflict) as err:
        catalog.link_entry(conn, rival["id"], season, ours["id"])
    assert err.value.code == "equipo_en_el_grupo"


def test_una_inscripcion_es_de_un_solo_equipo(conn, make, season):
    e = entry(conn, season, "juvenil a cabrils")
    first, second = make.team(season, "Uno"), make.team(season, "Dos")
    make.player(season, "Jugador de prueba", team_id=first["id"])
    catalog.link_entry(conn, e["id"], season, first["id"])
    with pytest.raises(Conflict) as err:
        catalog.link_entry(conn, e["id"], season, second["id"])
    assert (err.value.code, err.value.detail) == ("equipo_ya_vinculado", {"team_id": first["id"]})
    catalog.unlink_entry(conn, e["id"], season)
    assert catalog.link_entry(conn, e["id"], season, second["id"])["team_id"] == second["id"]


def test_los_vinculos_son_de_cada_proyecto(conn, make, season):
    other = make.project()["id"]
    e = entry(conn, season, "juvenil a cabrils")
    catalog.link_entry(conn, e["id"], season, None)
    assert catalog.entry(conn, other, e["id"])["team_id"] is None
    with pytest.raises(AppError) as err:
        catalog.link_entry(conn, e["id"], other, make.team(season, "Ajeno")["id"])
    assert err.value.code == "otro_proyecto"


def test_elegir_tu_equipo_despues_de_abrir_partidos_no_deja_dos(conn, make, season):
    """El partido creó «C.E. Cabrils Juvenil A» solo. Al decir que es tu equipo de siempre, ocupa su lugar."""
    ours = make.team(season, "Nuestro Juvenil", is_own=True)
    m = catalog.match_from_fixture(conn, fixture(conn, season, q="cabrils vallserena")["id"], season)
    auto = matches.detail(conn, m)["home_team_id"]
    assert matches.detail(conn, m)["own_side"] is None
    catalog.link_entry(conn, entry(conn, season, "juvenil a cabrils")["id"], season, ours["id"])
    detail = matches.detail(conn, m)
    assert (detail["home_team_id"], detail["own_side"], detail["fixture"]["differences"]) == (ours["id"], "home", [])
    assert db.find(conn, "teams", auto) is None


def test_un_equipo_creado_solo_con_algo_suyo_no_se_borra(conn, make, season):
    """Un patrón de rival apuntado se iría con el equipo."""
    m = catalog.match_from_fixture(conn, fixture(conn, season, q="cabrils vallserena")["id"], season)
    auto = matches.detail(conn, m)["away_team_id"]
    pattern = db.insert(conn, "rival_patterns", {"project_id": season, "team_id": auto, "title": "Presionan arriba"})
    rival = catalog.entries(conn, season, {}, q="vallserena")["entries"][0]
    catalog.link_entry(conn, rival["id"], season, make.team(season, "Rival de siempre")["id"])
    assert db.find(conn, "rival_patterns", pattern["id"]) is not None


def test_un_equipo_escrito_a_mano_no_se_borra_al_cambiar_el_vinculo(conn, make, season):
    e = entry(conn, season, "juvenil a cabrils")
    first, second = make.team(season, "Uno"), make.team(season, "Dos")
    catalog.link_entry(conn, e["id"], season, first["id"])
    assert catalog.link_entry(conn, e["id"], season, second["id"])["team_id"] == second["id"]
    assert db.find(conn, "teams", first["id"]) is not None


# ── Partido desde un encuentro ───────────────────────────────────────────────────────────────


def test_partido_nuevo_relleno_desde_el_calendario(conn, season):
    e = catalog.link_entry(conn, entry(conn, season, "juvenil a cabrils")["id"], season, None)
    f = fixture(conn, season, q="cabrils vallserena")
    id_ = catalog.match_from_fixture(conn, f["id"], season, reference_url="https://example.org/partido")
    m = matches.detail(conn, id_)
    assert (m["title"], m["season"], m["competition"], m["competition_kind"], m["group_name"], m["matchday"], m["date"], m["venue"], m["format"]) == (
        "C.E. Cabrils Juvenil A – C.F. Vallserena Juvenil A",
        "2026-27",
        "Lliga Juvenil (sintètica)",
        "league",
        "Grup 1",
        1,
        "2026-10-03",
        "Camp Municipal",
        "F11",
    )
    assert (m["home_team_id"], m["own_side"], m["reference_url"]) == (e["team_id"], "home", "https://example.org/partido")
    assert (m["participations"], m["score_home"], m["score_away"]) == ([], None, None)
    assert m["fixture"]["fixture"]["match_id"] == id_
    assert catalog.match_from_fixture(conn, f["id"], season) == id_
    rival = db.get(conn, "teams", m["away_team_id"])
    assert (rival["name"], rival["is_own"]) == ("C.F. Vallserena Juvenil A", False)


def test_el_rival_de_ida_y_de_vuelta_es_el_mismo_equipo(conn, pid):
    load(conn, match(), match("C.F. Vallserena", "C.E. Cabrils", day=8, date="2026-12-05"))
    first, second = (matches.detail(conn, catalog.match_from_fixture(conn, f["id"], pid)) for f in catalog.fixtures(conn, pid)["fixtures"])
    assert (first["home_team_id"], first["away_team_id"]) == (second["away_team_id"], second["home_team_id"])
    assert len(db.rows(conn, "SELECT id FROM teams")) == 2


@pytest.mark.parametrize(("discipline", "fmt"), [("F7", "F7"), ("sala", "sala"), ("F5", "custom"), ("", "F11")])
def test_formato_segun_la_disciplina(conn, pid, discipline, fmt):
    load(conn, match(disciplina=discipline))
    assert matches.detail(conn, catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid))["format"] == fmt


def test_el_resultado_oficial_no_se_copia_al_anotado(conn, pid):
    load(conn, match(goles_local=2, goles_visitante=1))
    m = matches.detail(conn, catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid))
    assert (m["score_home"], m["score_away"]) == (None, None)
    assert m["fixture"]["results"]["official"] == {"home": 2, "away": 1, "note": None}


def test_dos_peticiones_a_la_vez_crean_un_solo_partido(settings, conn, pid):
    load(conn, match())
    f = fixture(conn, pid)["id"]
    barrier, made = threading.Barrier(5), []

    def work() -> None:
        own = db.connect(settings.db_path)
        barrier.wait()
        made.append(catalog.match_from_fixture(own, f, pid))
        own.close()

    threads = [threading.Thread(target=work) for _ in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert (len(made), len(set(made))) == (5, 1)
    assert (len(db.rows(conn, "SELECT id FROM matches")), len(db.rows(conn, "SELECT id FROM teams"))) == (1, 2)


# ── Vincular un partido que ya existe ────────────────────────────────────────────────────────


def test_vincular_uno_existente_rellena_huecos_y_no_pisa_nada(conn, make, pid):
    load(conn, match())
    s = make.match(pid, date="2026-10-04", season="2026/2027", venue="", competition="")
    before = {t: dump(conn, t)[t] for t in ("video_assets", "periods", "segments", "teams")}
    id_ = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid, match_id=s.match["id"])
    m = matches.detail(conn, id_)
    assert id_ == s.match["id"]
    assert (m["title"], m["date"], m["season"], m["home_team_id"]) == ("Local – Visitante", "2026-10-04", "2026/2027", s.home["id"])
    assert (m["venue"], m["competition"], m["matchday"], m["group_name"]) == ("Camp Municipal", "Lliga Juvenil (sintètica)", 1, "Grup 1")
    assert {d["field"]: (d["calendar"], d["match"]) for d in m["fixture"]["differences"]} == {
        "date": ("2026-10-03", "2026-10-04"),
        "home_team_id": ("C.E. Cabrils Juvenil A", "Local"),
        "away_team_id": ("C.F. Vallserena Juvenil A", "Visitante"),
    }
    assert {t: dump(conn, t)[t] for t in before} == before


def test_aplicar_solo_lo_pedido(conn, make, pid):
    load(conn, match())
    s = make.match(pid, date="2026-10-04", venue="Mi campo")
    id_ = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid, match_id=s.match["id"])
    catalog.apply(conn, id_, ["date"])
    m = matches.detail(conn, id_)
    assert (m["date"], m["venue"], m["home_team_id"]) == ("2026-10-03", "Mi campo", s.home["id"])
    catalog.apply(conn, id_, ["home_team_id"])
    m = matches.detail(conn, id_)
    assert (db.get(conn, "teams", m["home_team_id"])["name"], m["away_team_id"], m["own_side"]) == ("C.E. Cabrils Juvenil A", s.away["id"], "home")
    with pytest.raises(AppError) as err:
        catalog.apply(conn, id_, ["score_home"])
    assert err.value.code == "campo_no_valido"


def test_aplicar_un_hueco_del_calendario_no_borra(conn, make, pid):
    load(conn, match(campo="", date=None))
    s = make.match(pid, date="2026-10-04", venue="Mi campo")
    id_ = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid, match_id=s.match["id"])
    catalog.apply(conn, id_, ["venue", "date"])
    assert (matches.detail(conn, id_)["venue"], matches.detail(conn, id_)["date"]) == ("Mi campo", "2026-10-04")


def test_un_partido_y_un_encuentro_solo_se_vinculan_una_vez(conn, make, pid):
    load(conn, match(), match("C.F. Pinedar", "C.F. Turonera"))
    one, two = (f["id"] for f in catalog.fixtures(conn, pid)["fixtures"])
    a, b = make.match(pid).match["id"], make.match(pid).match["id"]
    catalog.match_from_fixture(conn, one, pid, match_id=a)
    for f, m, code in ((one, b, "encuentro_ya_vinculado"), (two, a, "partido_ya_vinculado")):
        with pytest.raises(Conflict) as err:
            catalog.match_from_fixture(conn, f, pid, match_id=m)
        assert err.value.code == code
    catalog.unlink_match(conn, a)
    assert matches.detail(conn, a)["fixture"] is None
    assert matches.detail(conn, a)["matchday"] == 1  # desvincular no deshace lo copiado
    assert catalog.match_from_fixture(conn, two, pid, match_id=a) == a


def test_borrar_el_partido_libera_el_encuentro_y_borrar_la_fuente_deja_el_partido(conn, pid):
    source = load(conn, match())["source"]
    f = fixture(conn, pid)["id"]
    db.delete(conn, "matches", catalog.match_from_fixture(conn, f, pid))
    assert fixture(conn, pid)["match_id"] is None
    id_ = catalog.match_from_fixture(conn, f, pid)
    with pytest.raises(Conflict) as err:
        catalog.delete_source(conn, source["id"])
    assert (err.value.code, err.value.detail) == ("fuente_en_uso", {"teams": 2, "matches": 1})
    catalog.delete_source(conn, source["id"], force=True)
    m = matches.detail(conn, id_)
    assert (m["fixture"], m["matchday"], m["date"]) == (None, 1, "2026-10-03")
    assert catalog.sources(conn) == []


# ── Jornada aplazada con el partido ya trabajado ─────────────────────────────────────────────


def test_un_aplazamiento_conserva_video_eventos_y_totales(conn, make, pid):
    load(conn, match())
    s = make.match(pid, date=None)
    m = Match(conn, s, make.player(pid, "Jugador de prueba", team_id=s.home["id"]))
    m.tag("shot", at(1, 10), "goal")
    m.tag("pass", at(1, 12), "success")
    m.review_all()
    id_ = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid, match_id=m.id)
    kept = ("video_assets", "events", "participations", "periods", "segments", "review_coverage", "catalog_team_links", "players", "teams")

    def totals() -> dict:
        return {x["id"]: (x["value"], x["status"]) for x in engine.compute(conn, {"match_ids": [id_], "player_id": m.player["id"]})["metrics"]}

    before, sums = dump(conn, *kept), totals()
    assert sums["goals"] == (1, "ok")
    load(conn, match(date="2027-02-06", estado="aplazado", hora=None), consultado_el="2026-12-10")
    assert dump(conn, *kept) == before
    assert totals() == sums
    detail = matches.detail(conn, id_)
    assert detail["date"] == "2026-10-03"  # hay vídeo de ese día: la fecha del partido no la cambia el calendario
    assert (detail["fixture"]["fixture"]["date"], detail["fixture"]["fixture"]["status"]) == ("2027-02-06", "postponed")
    assert [d["field"] for d in detail["fixture"]["differences"]][:1] == ["date"]
    assert detail["fixture"]["fixture"]["history"][0]["changes"]["date"] == ["2026-10-03", "2027-02-06"]


# ── Los tres marcadores ──────────────────────────────────────────────────────────────────────


@pytest.fixture
def scored(conn, make, pid):
    """2–1 en el calendario, y un partido con vídeo vinculado."""
    load(conn, match(goles_local=2, goles_visitante=1))
    s = make.match(pid)
    m = Match(conn, s, make.player(pid, "Jugador de prueba", team_id=s.home["id"]))
    catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid, match_id=m.id)
    return m


def results(conn, m: Match) -> dict:
    return matches.detail(conn, m.id)["fixture"]["results"]


def test_sin_revisar_no_hay_cero_observado(conn, scored):
    r = results(conn, scored)
    assert (r["official"]["home"], r["annotated"]["home"], r["observed"]["home"], r["observed"]["away"]) == (2, None, None, None)
    assert (r["differ"], r["explanation"]) == (False, None)


def test_un_gol_visto_en_un_video_a_medias_es_normal(conn, scored):
    scored.tag("shot", at(1, 10), "goal")
    scored.review(at(1, 0), at(1, 45), scope="team", team=scored.home)
    r = results(conn, scored)
    assert (r["observed"]["home"], r["observed"]["away"]) == (1, None)  # del visitante no se ha revisado nada
    assert "45 de 90 min" in r["observed"]["note"]
    assert r["differ"] is True
    assert "2–1" in r["explanation"]
    assert "Es normal" in r["explanation"]


def test_con_todo_revisado_faltar_un_gol_ya_no_es_normal(conn, scored):
    scored.tag("shot", at(1, 10), "goal")
    scored.tag("shot", at(1, 20), "goal", team=scored.away)
    scored.review_all(scope="team", team=scored.home)
    scored.review_all(scope="team", team=scored.away)
    r = results(conn, scored)
    assert (r["observed"]["home"], r["observed"]["away"]) == (1, 1)
    assert "partido entero revisado" in r["explanation"]
    assert "Es normal" not in r["explanation"]


def test_marcador_anotado_distinto_del_oficial(conn, scored):
    matches.update(conn, scored.id, {"score_home": 1, "score_away": 1})
    r = results(conn, scored)
    assert (r["official"], r["annotated"]) == ({"home": 2, "away": 1, "note": None}, {"home": 1, "away": 1, "note": None})
    assert "2–1" in r["explanation"] and "1–1" in r["explanation"]
    matches.update(conn, scored.id, {"score_home": 2, "score_away": 1})
    assert results(conn, scored)["differ"] is False


def test_mas_goles_en_el_video_que_en_el_resultado(conn, scored):
    for minute in (5, 10, 15):
        scored.tag("shot", at(1, minute), "goal")
    assert "más goles" in results(conn, scored)["explanation"]


def test_un_gol_propuesto_o_rechazado_no_cuenta(conn, scored):
    event = scored.tag("shot", at(1, 10), "goal")
    for status in ("proposed", "rejected"):
        db.update(conn, "events", event["id"], {"review_status": status})
        assert results(conn, scored)["observed"]["home"] is None


def test_con_los_equipos_al_reves_se_compara_por_equipos(conn, pid):
    load(conn, match(goles_local=2, goles_visitante=1))
    f = fixture(conn, pid)
    id_ = catalog.match_from_fixture(conn, f["id"], pid)
    m = matches.detail(conn, id_)
    matches.update(conn, id_, {"home_team_id": m["away_team_id"], "away_team_id": m["home_team_id"], "score_home": 1, "score_away": 2})
    r = matches.detail(conn, id_)["fixture"]
    assert (r["results"]["annotated"]["home"], r["results"]["differ"]) == (2, False)
    assert [d["field"] for d in r["differences"]] == ["home_team_id", "away_team_id"]


# ── Sugerir por el nombre del archivo ────────────────────────────────────────────────────────


def suggested(conn, pid: str, name: str) -> list[tuple[str, int]]:
    return [(s["fixture"]["home"]["name"], s["fixture"]["matchday"]) for s in catalog.suggest(conn, pid, name)]


def test_sugerir_propone_con_motivos_y_no_vincula(conn, season):
    [first, *_] = catalog.suggest(conn, season, "Cabrils - Vallserena 03-10-2026.mp4")
    assert (first["fixture"]["home"]["name"], first["fixture"]["away"]["name"]) == ("C.E. Cabrils Juvenil A", "C.F. Vallserena Juvenil A")
    assert any("fecha" in r for r in first["reasons"])
    assert sum("se parece" in r for r in first["reasons"]) == 2
    assert dump(conn, "catalog_match_links", "catalog_team_links", "matches", "teams") == {
        "catalog_match_links": [],
        "catalog_team_links": [],
        "matches": [],
        "teams": [],
    }


def test_sugerir_no_inventa(conn, season):
    assert catalog.suggest(conn, season, "VID_0001.mp4") == []
    assert catalog.suggest(conn, season, "20261003_150000.mp4") == []  # solo la fecha, y no se sabe cuál es tu equipo
    catalog.link_entry(conn, entry(conn, season, "juvenil a cabrils")["id"], season, None)
    assert suggested(conn, season, "20261003_150000.mp4") == [("C.E. Cabrils Juvenil A", 1)]
    assert suggested(conn, season, "veo_j2.mp4") == [("C.F. Pinedar Juvenil A", 2)]


# ── Lo que encontró la revisión ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "q, club",
    [
        ("club esportiu cabrils juvenil a", "C.E. Cabrils"),
        ("c e cabrils juvenil a", "C.E. Cabrils"),
        ("at. boscalt", "Atlètic Boscalt"),
        ("l hospitalet", "C.F. L'Hospitalet"),
        ("l´hospitalet", "C.F. L'Hospitalet"),
        ("d hortons", "U.E. Sant Llorenç d'Hortons"),
    ],
)
def test_buscar_como_lo_escribe_cada_uno(conn, pid, q, club):
    load(conn, match(), match("Atlètic Boscalt", "C.F. L'Hospitalet"), match("U.E. Sant Llorenç d'Hortons", "C.F. Pinedar"))
    assert names(conn, pid, q) == [f"{club} Juvenil A"]


def test_lo_escrito_exacto_manda_sobre_lo_aproximado(conn, pid):
    load(conn, match("C.E. Montalt", "U.D. Montalt"))
    assert names(conn, pid, "ud montalt") == ["U.D. Montalt Juvenil A"]
    assert len(names(conn, pid, "montalt")) == 2
    assert names(conn, pid, "montalt b") == []


def test_deshacer_funciona_despues_de_elegir_tu_equipo(conn, make, pid):
    """El equipo que se creó solo no se puede borrar mientras un paso de deshacer lo cite."""
    from entrelineas import journal

    load(conn, match())
    mid = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid)
    mine = make.team(pid, name="Cabrils Juvenil")["id"]
    catalog.link_entry(conn, entry(conn, pid, "cabrils")["id"], pid, mine)
    while journal.undo(conn, mid):
        pass
    home = db.get(conn, "matches", mid)["home_team_id"]
    assert home and db.get(conn, "teams", home)
