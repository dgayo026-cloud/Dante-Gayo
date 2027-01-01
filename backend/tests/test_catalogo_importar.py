"""Importar un calendario: todo o nada, sin duplicar, y conservando lo que ya estaba vinculado."""

from __future__ import annotations

import re
import sqlite3
import threading

import pytest
from catalogo_ayudas import CATALOG, HEAD, SAMPLE, dump, entry, file, fixture, load, match

from entrelineas import db
from entrelineas.domain import catalog, catalog_import, matches
from entrelineas.errors import AppError, Conflict

STABLE = [t for t in CATALOG if t not in ("catalog_sources", "catalog_snapshots")]


def without_photo(data: dict) -> dict:
    return {t: [{k: v for k, v in r.items() if k != "snapshot_id"} for r in rows] for t, rows in data.items()}


# ── Vista previa y reimportación ─────────────────────────────────────────────────────────────


def test_la_vista_previa_no_escribe_nada(conn):
    load(conn, match())
    before = dump(conn)
    seen = catalog_import.preview(conn, "b.json", file(match(date="2026-10-17"), match("C.F. Pinedar", "C.F. Turonera")))
    assert dump(conn) == before
    assert [(r["status"], r["changes"]) for r in seen["rows"]] == [("updated", [{"field": "date", "before": "2026-10-03", "after": "2026-10-17"}]), ("new", [])]
    assert seen["stats"] == {"rows": 2, "new": 1, "updated": 1, "unchanged": 0, "missing": 0, "skipped": 0}
    assert seen["groups"] == [{"season": "2026-27", "competition": "Lliga Juvenil (sintètica)", "group": "Grup 1", "n_entries": 4, "n_fixtures": 2}]


def test_importar_otra_vez_lo_mismo_no_cambia_nada(conn):
    matches_ = [match(), match("C.F. Pinedar", "C.F. Turonera", goles_local=2, goles_visitante=0)]
    first = load(conn, *matches_)
    before = dump(conn)
    again = load(conn, *matches_)
    assert (first["already_imported"], again["already_imported"]) == (False, True)
    assert again["stats"] == {"rows": 2, "new": 0, "updated": 0, "unchanged": 2, "missing": 0, "skipped": 0}
    assert dump(conn) == before
    # Otra foto con lo mismo dentro: cambia la procedencia y nada más, ni siquiera la fecha de edición.
    third = load(conn, *matches_, version_foto="2")
    assert third["already_imported"] is False
    assert without_photo(dump(conn, *STABLE)) == without_photo({t: before[t] for t in STABLE})
    assert len(db.rows(conn, "SELECT id FROM catalog_snapshots")) == 2


def test_los_dos_formatos_de_la_muestra_dicen_lo_mismo(conn):
    text = {ext: (SAMPLE / f"calendario-sintetico.{ext}").read_bytes().decode() for ext in ("json", "csv")}
    first = catalog_import.run(conn, "a.json", text["json"])
    assert first["source"]["is_synthetic"] is True
    assert first["stats"]["skipped"] == 0
    second = catalog_import.run(conn, "a.csv", text["csv"])
    assert (second["stats"]["new"], second["stats"]["updated"], second["stats"]["missing"]) == (0, 0, 0)
    assert second["stats"]["unchanged"] == first["stats"]["new"] > 100


def test_el_mismo_archivo_con_otros_datos_escritos_es_otra_importacion(conn):
    row = match()
    del row["grupo"]
    text = file(row)
    for group, already in (("Grup 1", False), ("Grup 1", True), ("Grup 2", False)):
        assert catalog_import.run(conn, "a.json", text, {"group": group})["already_imported"] is already
    assert [g["name"] for g in db.rows(conn, "SELECT name FROM catalog_groups ORDER BY name")] == ["Grup 1", "Grup 2"]


# ── Cambios ──────────────────────────────────────────────────────────────────────────────────


def test_una_fecha_nueva_no_es_otro_encuentro_y_queda_en_su_historia(conn, make):
    pid = make.project()["id"]
    load(conn, match())
    id_ = fixture(conn, pid)["id"]
    load(conn, match(date=None, hora=None, estado="ajornat"), consultado_el="2026-12-02")
    load(conn, match(date="2027-02-06", hora="12:00", goles_local=1, goles_visitante=1), consultado_el="2027-02-07")
    now = fixture(conn, pid)
    assert (now["id"], now["date"], now["time"], now["status"], now["score_home"]) == (id_, "2027-02-06", "12:00", "played", 1)
    assert now["history"] == [
        {"on": "2026-12-02", "changes": {"date": ["2026-10-03", None], "time": ["18:00", None], "status": ["scheduled", "postponed"]}},
        {
            "on": "2027-02-07",
            "changes": {
                "date": [None, "2027-02-06"],
                "time": [None, "12:00"],
                "status": ["postponed", "played"],
                "score_home": [None, 1],
                "score_away": [None, 1],
            },
        },
    ]


def test_un_archivo_mas_antiguo_que_el_guardado_se_avisa(conn):
    load(conn, match(date="2027-01-10"), consultado_el="2026-12-10")
    for day, warned in (("2026-12-01", True), ("2026-12-10", False), ("2026-12-11", False)):
        assert bool(catalog_import.preview(conn, "a.json", file(match(), consultado_el=day))["warnings"]) is warned


def test_lo_que_el_archivo_no_dice_no_borra_lo_que_ya_se_sabia(conn, make):
    pid = make.project()["id"]
    load(conn, match(goles_local=2, goles_visitante=1))
    short = {k: v for k, v in match().items() if k not in ("campo", "hora")}
    assert load(conn, short)["stats"]["unchanged"] == 1
    now = fixture(conn, pid)
    assert (now["venue"], now["time"], now["score_home"], now["status"]) == ("Camp Municipal", "18:00", 2, "played")


def test_un_encuentro_que_desaparece_se_conserva_y_si_vuelve_se_limpia(conn, make):
    pid = make.project()["id"]
    both = [match(), match("C.F. Pinedar", "C.F. Turonera")]
    load(conn, *both)
    gone = load(conn, both[0], version_foto="2")
    assert (gone["stats"]["missing"], gone["stats"]["unchanged"]) == (1, 1)
    assert fixture(conn, pid, q="turonera")["missing"] is True
    assert fixture(conn, pid, q="cabrils")["missing"] is False
    assert load(conn, both[0], version_foto="3")["stats"]["missing"] == 0  # ya se había dicho
    back = load(conn, *both, version_foto="4")
    assert (back["stats"]["updated"], fixture(conn, pid, q="turonera")["missing"]) == (1, False)


def test_un_grupo_que_no_sale_en_el_archivo_no_se_toca(conn, make):
    load(conn, match(), match("C.F. Pinedar", "C.F. Turonera", grupo="Grup 2"))
    assert load(conn, match(), version_foto="2")["stats"]["missing"] == 0
    assert fixture(conn, make.project()["id"], q="turonera")["missing"] is False


def test_un_nombre_nuevo_con_el_mismo_identificador_deja_el_viejo_como_alias(conn, make):
    pid = make.project()["id"]
    ids = {"id_local": "e1", "id_visitante": "e2", "id_club_local": "c1", "id_club_visitante": "c2"}
    load(conn, match(**ids))
    before = entry(conn, pid, "cabrils")
    changed = load(conn, match("C.E. Cabrils 1964", **{**ids, "equipo_local": "Juvenil Blau"}))
    assert changed["stats"]["updated"] == 1
    now = entry(conn, pid, "cabrils 1964")
    assert (now["id"], now["name"], now["club_id"]) == (before["id"], "Juvenil Blau", before["club_id"])
    assert now["aliases"] == ["Juvenil A", "C.E. Cabrils"]
    assert entry(conn, pid, "cabrils juvenil a")["id"] == before["id"]


def test_el_mismo_equipo_en_dos_temporadas_son_dos_inscripciones(conn, make):
    pid = make.project()["id"]
    load(conn, match(), match(temporada="2025-26", date="2025-10-04"))
    found = catalog.entries(conn, pid, {}, q="cabrils")["entries"]
    assert [e["season"] for e in found] == ["2026-27", "2025-26"]
    assert found[0]["club_id"] == found[1]["club_id"]


def test_la_jornada_que_faltaba_se_completa_sin_duplicar(conn, make):
    """Un .ics sin jornada y después el archivo completo, sin identificadores en ninguno."""
    pid = make.project()["id"]
    text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:C.E. Cabrils A - C.F. Pinedar\nDTSTART:20261003T180000\nEND:VEVENT\nEND:VCALENDAR\n"
    given = {
        "provider": "sintetico-pruebas",
        "provider_name": "Pruebas",
        "season": "2026-27",
        "competition": "Lliga",
        "group": "Grup 1",
        "consulted_at": "2026-12-01",
    }
    catalog_import.run(conn, "a.ics", text, given)
    assert fixture(conn, pid)["matchday"] is None
    full = {
        "temporada": "2026-27",
        "competicion_original": "Lliga",
        "grupo": "Grup 1",
        "jornada": 4,
        "fecha": "2026-10-03",
        "equipo_local": "C.E. Cabrils A",
        "equipo_visitante": "C.F. Pinedar",
    }
    assert load(conn, full)["stats"]["updated"] == 1
    assert fixture(conn, pid)["matchday"] == 4
    assert catalog_import.run(conn, "a.ics", text + "\n", given)["stats"]["unchanged"] == 1
    assert fixture(conn, pid)["matchday"] == 4


def test_el_identificador_que_faltaba_se_adopta_sin_duplicar(conn, make):
    pid = make.project()["id"]
    load(conn, match(), match(day=9, date="2026-12-12"))
    ids = [f["id"] for f in catalog.fixtures(conn, pid)["fixtures"]]
    given = [match(id_partido="P1", date="2026-10-10"), match(day=9, date="2026-12-12", id_partido="P9")]
    for rows, updated in ((given, 1), ([match(date="2026-10-10"), match(day=9, date="2026-12-12")], 0), (given, 0)):
        done = load(conn, *rows)["stats"]
        assert (done["new"], done["updated"], done["missing"]) == (0, updated, 0)
    assert [f["id"] for f in catalog.fixtures(conn, pid)["fixtures"]] == ids
    assert load(conn, *given, match(id_partido="P2"))["stats"]["new"] == 1  # otro identificador es otro encuentro, aunque todo lo demás sea igual


def test_un_ics_solo_echa_en_falta_partidos_de_su_equipo(conn, make):
    pid = make.project()["id"]
    given = {"provider": "sintetico-pruebas", "season": "2026-27", "competition": "Lliga", "group": "Grup 1", "consulted_at": "2026-12-01"}
    base = {"temporada": "2026-27", "competicion_original": "Lliga", "grupo": "Grup 1"}

    def game(day: int, home: str, away: str) -> dict:
        return {**base, "jornada": day, "fecha": f"2026-10-{day + 2:02d}", "equipo_local": home, "equipo_visitante": away}

    load(conn, game(1, "Cabrils", "Pinedar"), game(2, "Boscalt", "Cabrils"), game(3, "Cabrils", "Turonera"), game(1, "Boscalt", "Turonera"))
    text = (
        "BEGIN:VCALENDAR\n"
        + "".join(
            f"BEGIN:VEVENT\nSUMMARY:J{d}: {a} - {b}\nDTSTART:202610{d + 2:02d}T180000\nEND:VEVENT\n"
            for d, a, b in ((1, "Cabrils", "Pinedar"), (2, "Boscalt", "Cabrils"))
        )
        + "END:VCALENDAR"
    )
    assert catalog_import.run(conn, "a.ics", text, given)["stats"]["missing"] == 1
    assert [(f["home"]["name"], f["away"]["name"]) for f in catalog.fixtures(conn, pid)["fixtures"] if f["missing"]] == [("Cabrils", "Turonera")]


def test_un_ics_que_deja_de_decir_cancelado_lo_devuelve_a_programado(conn, make):
    pid = make.project()["id"]
    given = {"provider": "sintetico-pruebas", "season": "2026-27", "competition": "Lliga", "group": "Grup 1", "consulted_at": "2026-12-01"}
    for line, status in (("STATUS:CANCELLED\n", "canceled"), ("", "scheduled")):
        catalog_import.run(conn, "a.ics", f"BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:J1: A - B\n{line}END:VEVENT\nEND:VCALENDAR", given)
        assert fixture(conn, pid)["status"] == status


# ── Errores: no se guarda nada ───────────────────────────────────────────────────────────────


def test_con_una_fila_mala_no_se_guarda_ninguna_salvo_que_se_pida(conn):
    rows = [match(), match("C.F. Pinedar", "C.F. Turonera", date="2026-13-01")]
    with pytest.raises(AppError) as err:
        load(conn, *rows)
    assert (err.value.code, err.value.status, err.value.detail["errors"][0]["row"]) == ("filas_no_validas", 422, 2)
    assert dump(conn) == {t: [] for t in CATALOG}
    done = load(conn, *rows, skip_invalid=True)
    assert (done["stats"]["new"], done["stats"]["skipped"]) == (1, 1)


def test_saltarse_filas_no_marca_ausencias(conn):
    """El encuentro sí venía en el archivo: con un error, pero venía."""
    rows = [match(), match("C.F. Pinedar", "C.F. Turonera")]
    load(conn, *rows)
    assert load(conn, rows[0], {**rows[1], "hora": "99:99"}, skip_invalid=True)["stats"]["missing"] == 0


def test_si_ninguna_fila_vale_se_dice(conn):
    with pytest.raises(AppError) as err:
        load(conn, match(date="nunca"), skip_invalid=True)
    assert err.value.code == "sin_filas_validas"
    assert dump(conn, "catalog_sources") == {"catalog_sources": []}


@pytest.mark.parametrize("rows", [[match(id_partido="p1"), match("C.F. Pinedar", "C.F. Turonera", id_partido="p1")], [match(), match(date="2026-10-04")]])
def test_un_encuentro_repetido_es_error_en_todas_sus_filas(conn, rows):
    seen = catalog_import.preview(conn, "a.json", file(*rows, match("C.F. Turonera", "C.F. Boscalt")))
    assert [r["status"] for r in seen["rows"]] == ["error", "error", "new"]
    assert {e["row"] for e in seen["errors"]} == {1, 2}


def test_dos_grupos_con_el_mismo_nombre_y_distinta_rama_no_se_mezclan(conn):
    seen = catalog_import.preview(conn, "a.json", file(match(), match("C.F. Pinedar", "C.F. Turonera", rama="Femení")))
    assert [(e["row"], e["field"]) for e in seen["errors"]] == [(2, "rama")]
    split = catalog_import.preview(conn, "a.json", file(match(id_grupo="m"), match("C.F. Pinedar", "C.F. Turonera", rama="Femení", id_grupo="f")))
    assert (split["errors"], len(split["groups"])) == ([], 2)


def test_falta_un_dato_de_todo_el_archivo(conn):
    row = match()
    del row["temporada"]
    assert catalog_import.preview(conn, "a.json", file(row))["needs"] == ["season"]
    with pytest.raises(AppError) as err:
        catalog_import.run(conn, "a.json", file(row))
    assert (err.value.code, err.value.detail) == ("faltan_datos", {"needs": ["season"]})
    assert catalog_import.run(conn, "a.json", file(row), {"season": "2026-2027"})["stats"]["new"] == 1


def test_datos_de_prueba_y_de_verdad_no_comparten_fuente(conn):
    load(conn, match(), proveedor="uno")
    with pytest.raises(Conflict) as err:
        load(conn, match(), proveedor="uno", sintetico=False)
    assert err.value.code == "fuente_mezclada"


def test_un_guardado_que_se_corta_deja_lo_anterior(conn, monkeypatch):
    load(conn, match())
    before = dump(conn)

    def fail(*_):
        raise sqlite3.OperationalError("database or disk is full")

    monkeypatch.setattr(catalog_import, "_follow_dates", fail)  # lo último que se hace, con todo lo demás ya escrito
    with pytest.raises(sqlite3.OperationalError):
        load(conn, match(date="2026-11-01"), match("C.F. Pinedar", "C.F. Turonera"))
    assert dump(conn) == before


def test_dos_importaciones_a_la_vez_no_duplican(settings, conn):
    rows = [match(f"C.F. Poble {n}", f"C.F. Vila {n}", day=n % 9 + 1) for n in range(60)]
    barrier, results, errors = threading.Barrier(4), [], []

    def work(version: str) -> None:
        own = db.connect(settings.db_path)
        try:
            barrier.wait()
            results.append(load(own, *rows, version_foto=version)["stats"]["new"])
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            own.close()

    threads = [threading.Thread(target=work, args=(v,)) for v in ("1", "1", "2", "3")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []
    assert sorted(results) == [0, 0, 0, 60]
    counts = {t: len(rows_) for t, rows_ in dump(conn).items()}
    assert (counts["catalog_sources"], counts["catalog_groups"], counts["catalog_entries"], counts["catalog_fixtures"], counts["catalog_snapshots"]) == (
        1,
        1,
        120,
        60,
        3,
    )


# ── Clasificación y clubes ───────────────────────────────────────────────────────────────────


def test_clasificacion_y_otros_nombres_de_los_clubes(conn, make):
    pid = make.project()["id"]
    done = load(
        conn,
        match(),
        clubes=[{"nombre": "C.E. Cabrils", "alias": ["Cabrils FC", "CE Cabrils"]}],
        clasificacion=[
            {"posicion": 2, "equipo": "Juvenil A", "club": "C.F. Vallserena", "puntos": 0},
            {"posicion": 1, "equipo": "Juvenil A", "club": "C.E. Cabrils", "puntos": 3, "jugados": 1},
            {"posicion": 3, "equipo": "Juvenil A", "club": "C.F. No Existe"},
        ],
    )
    assert done["stats"]["new"] == 1
    here = entry(conn, pid, "cabrils fc")
    assert here["aliases"] == ["Cabrils FC"]
    table = catalog.group(conn, here["group_id"], pid)
    assert [(x["position"], x["name"], x["points"], x["played"]) for x in table["standings"]] == [
        (1, "C.E. Cabrils Juvenil A", 3, 1),
        (2, "C.F. Vallserena Juvenil A", 0, None),
    ]
    assert table["standings_on"] == "2026-12-01"
    assert load(conn, match(), version_foto="2")["stats"]["unchanged"] == 1
    assert len(catalog.group(conn, here["group_id"], pid)["standings"]) == 2  # una foto sin clasificación no la borra


def test_los_ejemplos_de_la_documentacion_se_importan(conn, make):
    text = (SAMPLE.parent / "CALENDARIO.md").read_text(encoding="utf-8")
    pid = make.project()["id"]
    for ext in ("csv", "json"):
        [example] = re.findall(rf"```{ext}\n(.*?)```", text, re.DOTALL)
        seen = catalog_import.preview(conn, f"ejemplo.{ext}", example)
        assert (seen["needs"], seen["errors"], seen["warnings"], seen["stats"]["rows"]) == ([], [], [], 1), ext
        catalog_import.run(conn, f"ejemplo.{ext}", example)
    here = entry(conn, pid, "club esportiu cabrils juvenil a")
    assert catalog.group(conn, here["group_id"], pid)["standings"][0]["points"] == 13


def test_el_mismo_grupo_con_y_sin_identificador_se_avisa(conn):
    """Entraría dos veces: se dice antes de guardar, y no se une por el nombre."""
    load(conn, match())
    seen = catalog_import.preview(conn, "a.json", file(match(id_grupo="G1", id_partido="P1")))
    assert (seen["stats"]["new"], len(seen["warnings"])) == (1, 1)
    assert "Grup 1" in seen["warnings"][0]["message"]


# ── Actualizar desde un proveedor ────────────────────────────────────────────────────────────


class Fake:
    def __init__(self, answer):
        self.answer = answer

    def fetch(self, source):
        if isinstance(self.answer, Exception):
            raise self.answer
        return "respuesta.json", self.answer


@pytest.fixture
def remote(conn, monkeypatch):
    """Una fuente que se puede actualizar sola; sin tocar la red."""
    source = load(conn, match())["source"]
    db.update(conn, "catalog_sources", source["id"], {"kind": "prueba"})
    return lambda answer: (monkeypatch.setitem(catalog.PROVIDERS, "prueba", Fake(answer)), source["id"])[1]


def test_un_calendario_de_archivo_se_actualiza_importando(conn):
    source = load(conn, match())["source"]
    assert (source["can_refresh"], catalog.PROVIDERS) == (False, {})
    with pytest.raises(Conflict) as err:
        catalog_import.refresh(conn, source["id"])
    assert err.value.code == "fuente_de_archivo"


def test_actualizar_pasa_por_el_mismo_camino(conn, make, remote):
    updated = catalog_import.refresh(conn, remote(file(match(date="2026-10-10"), version_foto="2")))
    assert (updated["can_refresh"], updated["last_error"], updated["snapshot"]["version"]) == (True, None, "2")
    assert fixture(conn, make.project()["id"])["date"] == "2026-10-10"


@pytest.mark.parametrize(
    ("answer", "code"),
    [
        (TimeoutError("sin respuesta"), "fuente_no_disponible"),
        (AppError("permiso_retirado", "La fuente ha retirado el permiso.", status=403), "permiso_retirado"),
        ("<html>502</html>", "archivo_no_valido"),
        (file(match(date="2026-13-40")), "filas_no_validas"),
        (file(match(), proveedor="otra-fuente"), "otra_fuente"),
    ],
)
def test_si_la_fuente_falla_el_calendario_se_queda_como_estaba(conn, remote, answer, code):
    id_ = remote(answer)
    before = dump(conn, *STABLE, "catalog_snapshots")
    with pytest.raises(AppError) as err:
        catalog_import.refresh(conn, id_)
    assert err.value.code == code
    assert err.value.status in (403, 502)
    assert "sigue igual" in err.value.message
    assert dump(conn, *STABLE, "catalog_snapshots") == before
    source = catalog.source(conn, id_)
    assert (source["last_error"]["code"], source["n_fixtures"]) == (code, 1)
    assert source["last_attempt_at"] > source["snapshot"]["created_at"]
    assert catalog_import.refresh(conn, remote(file(match())))["last_error"] is None


# ── Lo que ya está vinculado ─────────────────────────────────────────────────────────────────


def test_un_partido_sin_video_sigue_la_fecha_del_calendario(conn, make):
    pid = make.project()["id"]
    load(conn, match())
    id_ = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid)
    load(conn, match(date=None, estado="aplazado"))
    assert matches.detail(conn, id_)["date"] is None
    load(conn, match(date="2027-01-30"))
    detail = matches.detail(conn, id_)
    assert (detail["date"], detail["fixture"]["differences"]) == ("2027-01-30", [])


def test_una_fecha_cambiada_a_mano_no_se_pisa(conn, make):
    pid = make.project()["id"]
    load(conn, match())
    id_ = catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid)
    matches.update(conn, id_, {"date": "2026-10-04"})
    load(conn, match(date="2027-01-30"))
    detail = matches.detail(conn, id_)
    assert detail["date"] == "2026-10-04"
    assert detail["fixture"]["differences"] == [{"field": "date", "label": "Fecha", "calendar": "2027-01-30", "match": "2026-10-04"}]


# ── Base anterior ────────────────────────────────────────────────────────────────────────────


def test_una_base_de_la_beta_anterior_conserva_todo_al_migrar(tmp_path):
    conn = db.connect(tmp_path / "vieja.db")
    db.migrate(conn, up_to=2)
    stamp = "2026-05-01T00:00:00.000Z"
    old = {
        "projects": [{"id": "prj_1", "name": "Proyecto"}],
        "teams": [
            {"id": "tea_1", "project_id": "prj_1", "name": "C.E. Cabrils Juvenil A", "is_own": 1},
            {"id": "tea_2", "project_id": "prj_1", "name": "Rival"},
        ],
        "matches": [
            {
                "id": "mat_1",
                "project_id": "prj_1",
                "title": "Local – Visitante",
                "season": "2026-27",
                "competition": "Lliga",
                "date": "2026-10-03",
                "home_team_id": "tea_1",
                "away_team_id": "tea_2",
                "own_side": "home",
                "score_home": 2,
                "score_away": 1,
            }
        ],
        "video_assets": [
            {"id": "ast_1", "match_id": "mat_1", "filename": "a.mp4", "original_path": "media/mat_1/a.mp4", "status": "ready", "duration_s": 100.0}
        ],
        "events": [
            {
                "id": f"evt_{n}",
                "match_id": "mat_1",
                "asset_id": "ast_1",
                "type": "shot",
                "family": "attack",
                "t": 10.0 + n,
                "team_id": "tea_1",
                "outcome": "goal",
            }
            for n in range(2)
        ],
    }
    for table, rows in old.items():
        known = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
        for row in rows:
            row = {**row, **{k: stamp for k in ("created_at", "updated_at") if k in known}}
            conn.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", tuple(row.values()))
    before = {t: conn.execute(f"SELECT * FROM {t} ORDER BY id").fetchall() for t in old}
    before = {t: [dict(r) for r in rows] for t, rows in before.items()}
    db.migrate(conn)
    after = {t: [dict(r) for r in conn.execute(f"SELECT * FROM {t} ORDER BY id")] for t in old}
    assert {t: [{k: r[k] for k in b} for r, b in zip(after[t], before[t], strict=True)] for t in old} == before
    detail = matches.detail(conn, "mat_1")
    assert (detail["fixture"], detail["matchday"], detail["group_name"], detail["n_events"]) == (None, None, "", 2)
    load(conn, match())
    linked = catalog.match_from_fixture(conn, fixture(conn, "prj_1")["id"], "prj_1", match_id="mat_1")
    assert linked == "mat_1"
    assert (matches.detail(conn, "mat_1")["matchday"], matches.detail(conn, "mat_1")["score_home"]) == (1, 2)
    conn.close()


# ── Lo que encontró la revisión: identificadores que no son lo que parecen ───────────────────

IDS = {"id_grupo": "7", "id_local": "10", "id_visitante": "20", "id_partido": "100", "id_club_local": "1", "id_club_visitante": "2"}


def test_una_fuente_que_vuelve_a_numerar_cada_ano_no_pisa_la_temporada_anterior(conn, make):
    pid = make.project()["id"]
    load(conn, match(resultado="2-1", **IDS))
    before = {r["id"]: r for r in db.rows(conn, "SELECT * FROM catalog_fixtures")}
    other = match("C.E. Cabrils", "C.F. Pinedar", date="2027-10-02", temporada="2027-28", **{**IDS, "id_visitante": "30", "id_club_visitante": "3"})
    assert load(conn, other, version_foto="2")["stats"]["new"] == 1
    assert [g["season"] for g in db.rows(conn, "SELECT season FROM catalog_groups ORDER BY season")] == ["2026-27", "2027-28"]
    old = catalog.fixtures(conn, pid, season="2026-27")["fixtures"]
    assert [(f["id"], f["official"]["home"] if f.get("official") else None) for f in old] or before
    assert {r["id"]: (r["date"], r["score_home"], r["missing_since"]) for r in db.rows(conn, "SELECT * FROM catalog_fixtures WHERE date<'2027-07-01'")} == {
        k: (v["date"], v["score_home"], None) for k, v in before.items()
    }


@pytest.mark.parametrize(
    "change, column",
    [
        ({"competicion_original": "Copa Juvenil (sintètica)"}, "id_grupo"),
        ({"grupo": "Grup 2"}, "id_grupo"),
        ({"id_local": "20", "id_club_local": "1", "club_local": "C.E. Cabrils"}, "id_local"),
    ],
)
def test_un_identificador_para_dos_cosas_en_el_mismo_archivo_es_error(conn, change, column):
    second = {**match("C.E. Cabrils", "C.F. Pinedar", day=2, date="2026-10-10"), **IDS, "id_partido": "101", "id_visitante": "30", "id_club_visitante": "3", **change}
    seen = catalog_import.preview(conn, "a.json", file(match(**IDS), second))
    assert [(e["row"], e["field"]) for e in seen["errors"]] == [(2, column)]


def test_el_identificador_de_un_equipo_no_pasa_a_otro_club(conn):
    load(conn, match(**IDS))
    seen = catalog_import.preview(conn, "b.json", file(match("C.F. Pinedar", **IDS), version_foto="2"))
    [error] = seen["errors"]
    assert error["field"] == "id_local"
    assert "C.E. Cabrils Juvenil A" in error["message"] and "C.F. Pinedar Juvenil A" in error["message"]


def test_el_mismo_club_escrito_mas_corto_sigue_siendo_el_mismo(conn):
    load(conn, match(**IDS))
    assert load(conn, match("Cabrils", **IDS), version_foto="2")["stats"]["updated"] == 1


def test_otra_categoria_para_el_mismo_grupo_en_otro_archivo_se_avisa(conn):
    load(conn, match())
    seen = catalog_import.preview(conn, "b.json", file(match(categoria="Cadet"), version_foto="2"))
    assert [(w["field"], "Juvenil" in w["message"] and "Cadet" in w["message"]) for w in seen["warnings"]] == [("categoria", True)]


def test_otro_identificador_de_partido_entre_los_mismos_equipos_se_avisa(conn, make):
    pid = make.project()["id"]
    load(conn, match(**IDS))
    catalog.match_from_fixture(conn, fixture(conn, pid)["id"], pid)
    seen = catalog_import.preview(conn, "b.json", file(match(**{**IDS, "id_partido": "999"}), version_foto="2"))
    assert seen["stats"]["missing"] == 1
    [warning] = seen["warnings"]
    assert "los mismos equipos" in warning["message"] and "partido vinculado" in warning["message"]


def test_un_archivo_sin_nombre_de_proveedor_no_borra_el_que_habia(conn):
    load(conn, match())
    done = load(conn, match(day=1, date="2026-10-04"), nombre_proveedor="", version_foto="2")
    assert done["source"]["name"] == HEAD["nombre_proveedor"]


def test_un_club_escrito_de_dos_maneras_no_cambia_en_cada_importacion(conn):
    both = [match(**IDS), match("C.F. Vallserena", "CABRILS, C.E.", day=2, **{**IDS, "id_partido": "101", "id_local": "20", "id_visitante": "10", "id_club_local": "2", "id_club_visitante": "1"})]
    load(conn, *both)
    assert load(conn, *both)["already_imported"]
    assert [c["name"] for c in db.rows(conn, "SELECT name FROM catalog_clubs WHERE external_id='1'")] == ["C.E. Cabrils"]
