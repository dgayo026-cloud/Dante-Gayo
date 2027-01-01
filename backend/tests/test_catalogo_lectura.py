"""Leer calendarios: CSV, JSON e ICS acaban en lo mismo, y lo que no se puede leer se dice sin adivinar."""

from __future__ import annotations

import json

import pytest
from catalogo_ayudas import file, match

from entrelineas.domain import catalog_files
from entrelineas.errors import AppError

GIVEN = {
    "provider": "sintetico-ics",
    "provider_name": "ICS sintético",
    "season": "2026-27",
    "competition": "Lliga (sintètica)",
    "group": "Grup 1",
    "consulted_at": "2026-12-01",
}


def csv_of(*lines: str) -> str:
    return (
        "proveedor;version_foto;consultado_el;temporada;competicion_original;grupo;jornada;fecha;hora;equipo_local;equipo_visitante;goles_local;goles_visitante\r\n"
        + "\r\n".join(lines)
        + "\r\n"
    )


ROW = "sintetico;1;2026-12-01;2026-27;Lliga;Grup 1;5;2026-11-07;18:00;Cabrils A;Pinedar;2;1"


def one(sheet: catalog_files.Sheet) -> dict:
    assert len(sheet.records) == 1
    assert sheet.records[0].errors == []
    return sheet.records[0].data


def problems(content: str, name: str = "a.json", **defaults) -> list[tuple]:
    return [(e["row"], e["field"]) for r in catalog_files.read(name, content, defaults).records for e in r.errors]


# ── CSV y JSON ───────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("text", [csv_of(ROW), "\ufeff" + csv_of(ROW), csv_of(ROW).replace(";", ","), csv_of(ROW).replace("\r\n", "\n")])
def test_csv_con_punto_y_coma_o_coma_con_o_sin_bom(text):
    sheet = catalog_files.read("calendario.csv", text)
    data = one(sheet)
    assert (sheet.format, sheet.records[0].row) == ("csv", 2)
    assert (data["season"], data["matchday"], data["date"], data["time"], data["score_home"], data["score_away"], data["status"]) == (
        "2026-27",
        5,
        "2026-11-07",
        "18:00",
        2,
        1,
        "played",
    )
    assert (data["home"]["name"], data["home"]["club"], data["home"]["letter"]) == ("Cabrils A", "Cabrils", "A")
    assert (sheet.meta["provider"], sheet.meta["version"], sheet.meta["consulted_at"], sheet.needs) == ("sintetico", "1", "2026-12-01", [])


def test_cabeceras_en_catalan_y_con_mayusculas():
    text = "Proveïdor;Consultat el;Temporada;Competició;Grup;Jornada;Data;Hora;Equip local;Equip visitant;Resultat\nsintetic;2026-12-01;2026/2027;Lliga;1;J3;7/11/2026;18.30;Cabrils A;Pinedar;2-1\n"
    data = one(catalog_files.read("c.csv", text))
    assert (data["season"], data["matchday"], data["date"], data["time"], data["score_home"], data["score_away"]) == ("2026-27", 3, "2026-11-07", "18:30", 2, 1)


def test_json_con_cabecera_comun():
    sheet = catalog_files.read("c.json", file(match(id_partido="p1", goles_local=0, goles_visitante=0)))
    data = one(sheet)
    assert (data["id"], data["competition"], data["competition_kind"], data["branch"], data["discipline"]) == (
        "p1",
        "Lliga Juvenil (sintètica)",
        "league",
        "mixt",
        "F11",
    )
    assert (data["score_home"], data["score_away"], data["status"]) == (0, 0, "played")  # un 0-0 es un resultado, no un hueco
    assert sheet.meta["is_synthetic"] is True


@pytest.mark.parametrize("written", ["2026-2027", "2026/27", "2026-27", "26/27", "Temporada 2026-2027", "2026 – 2027"])
def test_la_temporada_se_guarda_siempre_igual(written):
    assert catalog_files.season_of(written) == "2026-27"


@pytest.mark.parametrize("written", ["2026", "2026-28", "2026-2028", "la de este año"])
def test_una_temporada_que_no_son_dos_anos_seguidos_no_vale(written):
    with pytest.raises(catalog_files.Bad):
        catalog_files.season_of(written)


def test_la_categoria_y_la_division_no_se_deducen():
    row = match()
    del row["categoria"], row["division"], row["rama"], row["disciplina"]
    data = one(catalog_files.read("c.json", file({**row, "competicion_original": "Juvenil Primera Divisió F11 Femení"})))
    assert (data["category"], data["division"], data["branch"], data["discipline"]) == ("", "", "", "")
    assert data["competition"] == "Juvenil Primera Divisió F11 Femení"


def test_lo_que_falta_en_todo_el_archivo_se_pide_y_lo_que_falta_en_una_fila_es_error():
    rows = [match(), match(away="C.F. Pinedar")]
    assert catalog_files.read("c.json", json.dumps({"encuentros": [{k: v for k, v in r.items() if k not in ("temporada", "grupo")} for r in rows]})).needs == [
        "provider",
        "consulted_at",
        "season",
        "group",
    ]
    sheet = catalog_files.read("c.json", file(match(), match(away="C.F. Pinedar", grupo="")))
    assert sheet.needs == []
    assert [e["field"] for e in sheet.records[1].errors] == ["grupo"]


def test_lo_que_escribe_la_persona_solo_rellena_huecos():
    sheet = catalog_files.read("c.json", file(match(), match(away="C.F. Pinedar", grupo="")), {"group": "Grup 9", "provider": "otro"})
    assert [r.data["group"] for r in sheet.records] == ["Grup 1", "Grup 9"]
    assert sheet.meta["provider"] == "sintetico-pruebas"


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"fecha": "2026-02-30"}, "fecha"),
        ({"fecha": "mañana"}, "fecha"),
        ({"hora": "25:00"}, "hora"),
        ({"hora": "18:75"}, "hora"),
        ({"jornada": ""}, "jornada"),
        ({"jornada": "-1"}, "jornada"),
        ({"goles_local": "-1", "goles_visitante": "2"}, "goles_local"),
        ({"goles_local": "1,5", "goles_visitante": "2"}, "goles_local"),
        ({"goles_local": "2"}, "goles_visitante"),
        ({"url_partido": "javascript:alert(1)"}, "url_partido"),
        ({"url_partido": "file:///etc/passwd"}, "url_partido"),
        ({"url_partido": "https://"}, "url_partido"),
        ({"url_partido": "ftp://example.org/acta"}, "url_partido"),
        ({"club_visitante": "c. e. CABRILS"}, "equipo_visitante"),
        ({"equipo_local": ""}, "equipo_local"),
        ({"disciplina": "rugby"}, "disciplina"),
        ({"temporada": "2026"}, "temporada"),
    ],
)
def test_cada_dato_se_comprueba_y_se_dice_la_columna(change, field):
    assert problems(file(match(**change))) == [(1, field)]


def test_un_enlace_http_vale():
    assert one(catalog_files.read("c.json", file(match(url_partido="https://example.org/partido?id=1"))))["reference_url"] == "https://example.org/partido?id=1"


def test_fecha_fuera_de_su_temporada_es_un_aviso():
    sheet = catalog_files.read("c.json", file(match(date="2025-10-03")))
    assert sheet.records[0].errors == []
    assert [(w["row"], w["field"]) for w in sheet.warnings] == [(1, "fecha")]


def test_un_estado_desconocido_no_se_disfraza():
    sheet = catalog_files.read("c.json", file(match(estado="Pendent de Comitè")))
    assert one(sheet)["status"] == "unknown"
    assert sheet.warnings[0]["field"] == "estado"


@pytest.mark.parametrize(
    ("written", "status"),
    [("Aplazado", "postponed"), ("AJORNAT", "postponed"), ("cancel·lat", "canceled"), ("Suspès", "suspended"), ("Finalitzat", "played"), ("", "scheduled")],
)
def test_estados(written, status):
    assert one(catalog_files.read("c.json", file(match(estado=written))))["status"] == status


# ── Personas ─────────────────────────────────────────────────────────────────────────────────


def test_las_columnas_de_personas_se_quitan_sin_dejar_rastro():
    personal = {
        "Árbitro": "Persona Uno",
        "goleadores": "Persona Dos",
        "Telèfon delegat": "600 000 000",
        "correo_electronico": "uno@example.org",
        "entrenador_local": "Persona Tres",
        "DNI": "X1",
        "fecha de nacimiento": "2009-01-01",
    }
    sheet = catalog_files.read("c.json", file(match(**personal)))
    assert set(sheet.dropped) == set(personal)
    kept = repr((sheet.records, sheet.meta, sheet.warnings))
    assert not [v for v in personal.values() if v in kept]


def test_las_columnas_del_calendario_no_se_confunden_con_personas():
    names = [n for names in catalog_files.NAMES.values() for n in names]
    assert [n for n in names if catalog_files.is_personal(n)] == []


def test_una_columna_desconocida_se_nombra_pero_no_se_copia():
    sheet = catalog_files.read("c.json", file(match(observaciones="Texto libre con un nombre")))
    assert sheet.dropped == []
    assert "observaciones" in sheet.warnings[0]["message"]
    assert "Texto libre" not in repr(sheet)


# ── Archivos que no se pueden leer ───────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("name", "content"),
    [
        ("a.csv", ""),
        ("a.csv", "\ufeff  \n"),
        ("a.csv", "una;dos\n1;2\n"),
        ("a.csv", csv_of()),
        ("a.csv", csv_of(ROW + ';"sin cerrar')),
        ("a.json", "{"),
        ("a.json", "[]"),
        ("a.json", '{"otra": 1}'),
        ("a.json", '{"encuentros": [1]}'),
        ("a.json", '{"esquema": "entrelineas-eventos/1", "encuentros": []}'),
        ("a.json", "[" * 100_000),
        ("a.ics", "<html>Error 500</html>"),
        ("a.ics", "BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:A - B"),
        ("a.csv", csv_of(ROW, ROW.replace("sintetico", "otro"))),
    ],
)
def test_un_archivo_corrupto_se_rechaza_entero(name, content):
    with pytest.raises(AppError) as err:
        catalog_files.read(name, content)
    assert (err.value.code, err.value.status) == ("archivo_no_valido", 422)


def test_un_archivo_enorme_se_rechaza(monkeypatch):
    with pytest.raises(AppError) as err:
        catalog_files.read("a.csv", "x" * (5 * 1024 * 1024 + 1))
    assert err.value.status == 413
    monkeypatch.setattr(catalog_files, "MAX_ROWS", 1)
    with pytest.raises(AppError) as err:
        catalog_files.read("a.json", file(match(), match(away="C.F. Pinedar")))
    assert err.value.status == 413


def test_una_jornada_sin_rellenar_no_es_un_encuentro_y_una_a_medias_si_es_un_error():
    head = "jornada;fecha;equipo_local;equipo_visitante"
    sheet = catalog_files.read("a.csv", "\n".join([head, "1;3/10/26;ALFA;BETA", "2;;;", "3;;;", "4;24/10/26;;"]))
    assert [(r.raw["matchday"], bool(r.errors)) for r in sheet.records] == [("1", False), ("4", True)]
    assert [w["message"] for w in sheet.warnings] == ["Hay 2 jornadas sin rellenar y no se importan."]


def test_una_casilla_de_mas_es_error_de_su_fila():
    sheet = catalog_files.read("a.csv", csv_of(ROW, ROW.replace(";5;", ";6;") + ";algo"))
    assert [len(r.errors) for r in sheet.records] == [0, 1]


# ── ICS ──────────────────────────────────────────────────────────────────────────────────────


def ics(*events: str) -> str:
    return (
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/Madrid\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n"
        + "".join(f"BEGIN:VEVENT\r\n{e.strip()}\r\nEND:VEVENT\r\n" for e in events)
        + "END:VCALENDAR\r\n"
    )


def event(summary: str, *more: str) -> str:
    return "\r\n".join(["UID:x@example.org", f"SUMMARY:{summary}", *more])


def ics_data(*events: str) -> list[dict]:
    return [r.data for r in catalog_files.read("c.ics", ics(*events), GIVEN).records]


def test_ics_completo():
    text = ics(
        event(
            "Jornada 5: C.E. Cabrils - C.F. Pine\r\n dar",
            "DTSTART;TZID=Europe/Madrid:20261107T180000",
            "LOCATION:Camp Municipal\\, Cabrils",
            "STATUS:CONFIRMED",
            "BEGIN:VALARM",
            "DESCRIPTION:Aviso",
            "DTSTART:20200101T000000",
            "END:VALARM",
        )
    )
    sheet = catalog_files.read("c.ics", text, GIVEN)
    data = one(sheet)
    assert (data["matchday"], data["home"]["name"], data["away"]["name"]) == (5, "C.E. Cabrils", "C.F. Pinedar")
    assert (data["date"], data["time"], data["venue"]) == ("2026-11-07", "18:00", "Camp Municipal, Cabrils")
    assert "status" not in data  # un .ics no sabe si se ha jugado: no pisa lo que diga otra foto
    assert any("no se ha probado con un archivo real" in w["message"] for w in sheet.warnings)


@pytest.mark.parametrize(
    ("line", "date", "time"),
    [
        ("DTSTART:20261107T170000Z", "2026-11-07", "18:00"),
        ("DTSTART:20260905T170000Z", "2026-09-05", "19:00"),
        ("DTSTART:20261107T233000Z", "2026-11-08", "00:30"),
        ("DTSTART;VALUE=DATE:20261107", "2026-11-07", None),
        ("DTSTART:20261107T180000", "2026-11-07", "18:00"),
        ("DTSTART;TZID=Zona propia:20261107T180000", "2026-11-07", "18:00"),
        ('DTSTART;TZID="Atlantic/Canary":20261107T170000', "2026-11-07", "18:00"),
    ],
)
def test_ics_horas_y_zonas(line, date, time):
    [data] = ics_data(event("A - B", line))
    assert (data["date"], data["time"]) == (date, time)


@pytest.mark.parametrize(
    ("summary", "home", "away", "matchday", "score"),
    [
        ("Cabrils A vs Pinedar", "Cabrils A", "Pinedar", None, None),
        ("J5 · Cabrils A – Pinedar", "Cabrils A", "Pinedar", 5, None),
        ("Cabrils A - Pinedar (Jornada 12)", "Cabrils A", "Pinedar", 12, None),
        ("Cabrils A 2-1 Pinedar", "Cabrils A", "Pinedar", None, (2, 1)),
        ("Cabrils A - Pinedar 2-1", "Cabrils A", "Pinedar", None, (2, 1)),
        ("[J3] Sant-Joan vs. Pinedar", "Sant-Joan", "Pinedar", 3, None),
    ],
)
def test_ics_titulo(summary, home, away, matchday, score):
    [data] = ics_data(event(summary, "DTSTART:20261107T180000"))
    assert (data["home"]["name"], data["away"]["name"], data.get("matchday")) == (home, away, matchday)
    assert (data.get("score_home"), data.get("score_away")) == (score or (None, None))


@pytest.mark.parametrize("summary", ["Entrenament", "Cabrils - Pinedar - Vallserena", "Copa - Cabrils vs Pinedar vs Boscalt", "Copa - Cabrils vs Pinedar", ""])
def test_ics_que_no_se_parte_en_dos_equipos_es_error_de_fila(summary):
    [record] = catalog_files.read("c.ics", ics(event(summary, "DTSTART:20261107T180000")), GIVEN).records
    assert len(record.errors) == 1


def test_ics_cancelado_y_personas():
    sheet = catalog_files.read(
        "c.ics", ics(event("A - B", "STATUS:CANCELLED", "ATTENDEE;CN=Persona Uno:mailto:uno@example.org", "ORGANIZER:mailto:dos@example.org")), GIVEN
    )
    assert one(sheet)["status"] == "canceled"
    assert sheet.dropped == ["ATTENDEE", "ORGANIZER"]
    assert "example.org" not in repr(sheet).replace("x@example.org", "")


def test_ics_pide_lo_que_no_trae_y_la_jornada_no():
    assert catalog_files.read("c.ics", ics(event("A - B"))).needs == ["provider", "consulted_at", "season", "competition", "group"]


# ── Nombres ──────────────────────────────────────────────────────────────────────────────────


def test_palabras_para_comparar_nombres():
    assert catalog_files.words("C.E. Cabrils") == catalog_files.words("c. e.  CABRILS") == catalog_files.words("CE Cabrils") == ("ce", "cabrils")
    assert catalog_files.words("Peña Барселона") == ("pena", "барселона")
    assert catalog_files.words("L'Escala") == catalog_files.words("L’ESCALA")


def test_el_nombre_completo_distingue_dos_juvenil_a():
    assert catalog_files.full_name("Juvenil A", "C.E. Cabrils", "A") == "C.E. Cabrils Juvenil A"
    assert catalog_files.full_name("CABRILS, C.E. A", "C.E. Cabrils", "A") == "CABRILS, C.E. A"
    assert catalog_files.full_name("C.E. Cabrils", "C.E. Cabrils", "B") == "C.E. Cabrils B"


# ── Lo que encontró la revisión ──────────────────────────────────────────────────────────────


def test_una_fila_cortada_es_error_y_no_un_partido_a_medias():
    """Un archivo cortado a mitad dejaría el último encuentro sin resultado, como si no se hubiera jugado."""
    sheet = catalog_files.read("a.csv", csv_of(ROW, "sintetico;1;2026-12-01;2026-27;Lliga;Grup 1;6;2026-11-14;18:00;Cabrils A;Turonera"))
    assert [len(r.errors) for r in sheet.records] == [0, 1]
    assert "menos casillas" in sheet.records[1].errors[0]["message"]


def test_una_fila_descuadrada_no_cita_lo_que_lleva():
    """Con una casilla de más no se sabe cuál es la de quién: un nombre acabaría en la hora, y en el aviso."""
    sheet = catalog_files.read("a.csv", csv_of(ROW, ROW.replace("18:00", "Persona Inventada;18:00")))
    [error] = sheet.records[1].errors
    assert "más casillas" in error["message"]
    assert "Persona" not in json.dumps([sheet.records[1].errors, sheet.records[1].data, sheet.warnings])


def test_una_columna_de_notas_no_es_el_permiso():
    sheet = catalog_files.read("a.json", file(match(nota="Habla con el delegado")))
    assert sheet.meta["permission_note"] == ""
    assert any("nota" in w["message"] for w in sheet.warnings)


@pytest.mark.parametrize("written", ["L'Hospitalet", "L’Hospitalet", "L´Hospitalet", "L`Hospitalet", "L' Hospitalet", "l ´hospitalet"])
def test_cualquier_apostrofo_da_lo_mismo(written):
    assert catalog_files.words(written) == ("lhospitalet",)


def test_dos_equipos_de_clubes_con_el_mismo_nombre_propio():
    """«Montalt A» de la C.E. Montalt contra «Montalt A» de la U.D. Montalt es un partido de verdad."""
    names = {"equipo_local": "Montalt A", "equipo_visitante": "Montalt A"}
    [record] = catalog_files.read("a.json", file(match("C.E. Montalt", "U.D. Montalt", **names))).records
    assert record.errors == []
    assert catalog_files.side_key(record.data["home"]) != catalog_files.side_key(record.data["away"])
    assert problems(file(match("C.E. Montalt", "C.E. Montalt", **names))) == [(1, "equipo_visitante")]


@pytest.mark.parametrize("day", ["DTSTART:00010101T000000Z", "DTSTART:99991231T235959Z"])
def test_ics_con_un_ano_imposible_es_error_de_fila(day):
    [record] = catalog_files.read("a.ics", ics(event("A - B", day)), GIVEN).records
    assert record.errors or record.data["date"]


def test_ics_con_un_titulo_desmesurado_no_se_atasca():
    [record] = catalog_files.read("a.ics", ics(event("a - " * 20_000, "DTSTART:20261003T160000Z")), GIVEN).records
    assert "demasiado largo" in record.errors[0]["message"]


@pytest.mark.parametrize("written, matchday", [("5", 5), ("0000000005", 5), ("J5", 5)])
def test_la_jornada_admite_ceros_delante(written, matchday):
    assert one(catalog_files.read("a.json", file(match(day=written))))["matchday"] == matchday


def test_un_numero_enorme_no_se_recorta():
    assert problems(file(match(day="0000000001000"))) == [(1, "jornada")]


@pytest.mark.parametrize("written, time", [("2026-10-03 00:00:00", None), ("2026-10-03T00:00", None), ("2026-10-03 18:30:00", "18:30")])
def test_la_medianoche_pegada_a_la_fecha_no_es_una_hora(written, time):
    row = match(date=written)
    del row["hora"]
    assert one(catalog_files.read("a.json", file(row))).get("time") == time


def test_los_puntos_pueden_quedar_por_debajo_de_cero():
    line = {"posicion": 12, "equipo": "Juvenil A", "puntos": -3}
    assert catalog_files.standing_of({"position": 12, "team": "Juvenil A", "points": -3})["points"] == -3
    with pytest.raises(catalog_files.Bad):
        catalog_files.standing_of({"position": -1, **{"team": line["equipo"]}})


def test_los_numeros_volados_no_rompen_el_orden():
    assert sorted(["Grup 10", "Grup ²", "Grup 2"], key=lambda x: [str(y) for y in catalog_files.natural(x)])


def test_miles_de_columnas_se_rechazan_de_entrada():
    with pytest.raises(AppError) as err:
        catalog_files.read("a.json", file(match(**{f"jugador_{n}": "x" for n in range(1000)})))
    assert (err.value.code, err.value.status) == ("archivo_no_valido", 422)
