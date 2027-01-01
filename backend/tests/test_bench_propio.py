"""Medida con un vídeo propio: que las cifras sean las que salen a mano, que la anotación se compruebe y que nada acabe en el repositorio."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from entrelineas import cli
from entrelineas.bench import anotacion, propio, real
from entrelineas.bench.anotacion import Person, Play, Still
from entrelineas.config import Settings
from entrelineas.errors import AppError
from entrelineas.synth.scenarios import build, short

ROOT = Path(__file__).resolve().parents[2]
EXAMPLE = ROOT / "docs" / "ejemplos" / "anotacion-plantilla.json"


@pytest.fixture
def private(tmp_path, monkeypatch):
    folder = tmp_path / "privada"
    folder.mkdir()
    monkeypatch.setenv("ENTRELINEAS_VIDEOS_REALES", str(folder))
    monkeypatch.setenv("ENTRELINEAS_DATOS", str(tmp_path / "datos"))
    return folder


def valid(**changes) -> dict:
    return {"esquema": "entrelineas-anotacion", "version": 1, "video": {"archivo": "partido.mp4", "duracion_s": 600, "tamano": [1000, 500]}, "reparto": "desarrollo",
            "equipos": {"local": {"color": "#cc2020"}, "visitante": {"color": "#f0f0f0"}}, "tramos": [{"nombre": "Salida", "desde": "1:00", "hasta": "3:00"}, {"nombre": "Contra", "desde": 300, "hasta": 360}]} | changes


def write(folder: Path, data: dict, name: str = "nota.json") -> Path:
    path = folder / name
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def problems(folder: Path, file: dict | None = None, **changes) -> list[str]:
    with pytest.raises(AppError) as e:
        anotacion.load(write(folder, valid(**changes)), file)
    return e.value.detail


# ── Anotación ────────────────────────────────────────────────────────────────────────────────


def test_lee_instantes_tipos_y_resultados(tmp_path):
    note = anotacion.load(write(tmp_path, valid(
        no_observable=[{"desde": "2:00", "hasta": "2:10", "motivo": "repetición"}],
        eventos=[{"t": "1:30,5", "tipo": "pérdida", "equipo": "visitante", "dorsal": 4}, {"t": 70, "tipo": "Pase", "resultado": "Interceptado", "equipo": "local"}, {"t": 80, "tipo": "pass", "resultado": "No se ve"}],
        fotogramas=[{"t": 61, "personas": None}, {"t": 62, "personas": [{"caja": [10, 20, 30, 40], "equipo": "local", "dorsal": 8}, {"caja": [100, 20, 30, 40], "persona": "portera"}]}])))
    assert [(p.type, p.t, p.outcome, p.side, p.number) for p in note.plays] == [("pass", 70, "intercepted", "local", None), ("pass", 80, None, None, None), ("loss", 90.5, None, "visitante", 4)]
    assert note.observable(note.stretches[0]) == [(60, 120), (130, 180)] and note.blank_stills == 1
    assert [(p.box, p.who) for p in note.stills[0].people] == [((10, 20, 40, 60), "local 8"), ((100, 20, 130, 60), "portera")] and note.stills[0].ball == "dudoso"


@pytest.mark.parametrize("value, expected", [(754.2, 754.2), ("754,2", 754.2), ("12:34.2", 754.2), ("1:12:34", 4354), ("12:75", None), ("doce", None), (True, None), (-1, None), (None, None)])
def test_instantes(value, expected):
    assert anotacion.seconds(value) == (pytest.approx(expected) if expected is not None else None)


@pytest.mark.parametrize("changes, said", [
    ({"tramos": []}, "tramos: falta"),
    ({"tramos": [{"nombre": "A", "desde": "3:00", "hasta": "1:00"}]}, "acaba (1:00) antes de empezar (3:00)"),
    ({"tramos": [{"nombre": "A", "desde": 0, "hasta": 60}, {"nombre": "B", "desde": 50, "hasta": 90}]}, "«B» se pisa con «A»"),
    ({"tramos": [{"nombre": "A", "desde": "9:00", "hasta": "11:00"}]}, "«hasta» es 11:00 y el vídeo acaba en 10:00"),
    ({"eventos": [{"tipo": "pase"}]}, "eventos, n.º 1: falta «t»"),
    ({"eventos": [{"t": "4:00", "tipo": "pase"}]}, "el instante 4:00 está fuera de los tramos. El más cercano es «Salida», de 1:00 a 3:00"),
    ({"eventos": [{"t": 65, "tipo": "pase"}], "no_observable": [{"desde": 60, "hasta": 70}]}, "cae en un rato marcado como no observable"),
    ({"eventos": [{"t": 65, "tipo": "córner"}]}, "'córner' no se mide. Vale Recepción, Pase"),
    ({"eventos": [{"t": 65, "tipo": "tiro", "resultado": "intercepted"}]}, "no es de Tiro. Vale goal"),
    ({"eventos": [{"t": 65, "tipo": "pase", "equipo": "Rojos"}]}, "tiene que ser local o visitante"),
    ({"eventos": [{"t": 65, "tipo": "pase", "dorsal": 100}]}, "de 0 a 99"),
    ({"eventos": [{"t": 65, "tipo": "pase"}, {"t": 65, "tipo": "pass"}]}, "hay dos Pase iguales en 1:05"),
    ({"no_observable": [{"desde": 0, "hasta": 200}]}, "tapa entero el tramo «Salida»"),
    ({"reparto": "prueba"}, "tiene que ser desarrollo o reservado"),
    ({"equipos": {"local": {"color": "#cc2020"}}}, "equipos, visitante: falta «color»"),
    ({"fotogramas": [{"t": 65, "personas": [{"caja": [990, 0, 40, 40]}]}]}, "se sale de la imagen, que mide 1000×500"),
    ({"fotogramas": [{"t": 65, "personas": [{"caja": [0, 0, 0, 40]}]}]}, "ancho y alto mayores que cero"),
    ({"fotogramas": [{"t": 65, "personas": [{"caja": [0, 0, 9, 9], "dorsal": 3}]}]}, "un dorsal necesita «equipo»"),
    ({"fotogramas": [{"t": 65, "personas": [{"caja": [0, 0, 9, 9], "persona": "a"}, {"caja": [50, 0, 9, 9], "persona": "a"}]}]}, "«a» sale dos veces"),
    ({"fotogramas": [{"t": 65, "personas": [], "balon": {"estado": "visto"}}]}, "falta «centro»"),
    ({"fotogramas": [{"t": 65, "personas": [], "balon": [500, 200]}]}, "fotogramas, n.º 1, balon: necesita «estado» y «centro»"),
    ({"fotogramas": [{"t": 65, "personas": None}, {"t": 66, "personas": [], "no_cuentan": 5}]}, "fotogramas, n.º 2, no_cuentan: tiene que ser una lista"),
    ({"cambios_identidad": [{"t": 65, "perfil": ["rapido"]}]}, "cambios_identidad, n.º 1: «perfil» es ['rapido'] y tiene que ser"),
    ({"eventos": [{"t": 1e308, "tipo": "pase"}]}, "«t» no es un instante: 1e+308"),
    ({"eventos": [{"t": "9" * 400, "tipo": "pase"}]}, "«t» no es un instante"),
    ({"video": {"archivo": "partido.mp4", "duracion_s": 600, "sha256": 5}}, "«sha256» tiene que ser texto"),
    ({"cambios_identidad": [{"t": 65}]}, "falta «perfil»"),
    ({"trabajo": [{"modo": "manual", "tramo": "Salida", "minutos": 5}]}, "falta «eventos», lo que quedó etiquetado"),
    ({"trabajo": [{"modo": "manual", "tramo": "Otro", "minutos": 5, "eventos": []}]}, "no coincide con el nombre de ningún tramo"),
])
def test_cada_error_se_explica(tmp_path, changes, said):
    found = problems(tmp_path, **changes)
    assert len(found) == 1 and said in found[0], found


def test_balon_y_no_cuentan_en_null_siguen_siendo_sin_anotar(tmp_path):
    note = anotacion.load(write(tmp_path, valid(fotogramas=[{"t": 65, "personas": [], "balon": None, "no_cuentan": None}])))
    assert (note.stills[0].ball, note.stills[0].aside) == ("dudoso", [])


def test_se_dicen_todos_los_errores_y_que_el_video_no_es_ese(tmp_path):
    found = problems(tmp_path, {"duration_s": 200.0, "width": 1920, "height": 1080, "sha256": "bb"}, video={"archivo": "partido.mp4", "tamano": [1000, 500], "sha256": "aa"}, reparto=None)
    assert len(found) == 5 and ["1000×500" in found[0], "huella" in found[1], "falta «reparto»" in found[2], "3:20" in found[3], "3:20" in found[4]] == [True] * 5
    for text, said in (("{", "línea 1"), ("[]", "falta «esquema»"), (json.dumps({**valid(), "version": 2}), "versión 2")):
        (tmp_path / "mala.json").write_text(text)
        with pytest.raises(AppError, match=said):
            anotacion.load(tmp_path / "mala.json")


def test_jugadas_etiquetadas_en_la_aplicacion(tmp_path):
    def event(t, type_="pass", **kw):
        return {"t": t, "type": type_, "video_id": "v1", "review_status": "confirmed", "team": "Rojas", "player_number": 8, "outcome": "success", **kw}
    export = {"schema": "entrelineas-eventos", "version": 1, "match": {"home_team": "Rojas", "away_team": "Azules"}, "videos": [{"id": "v1", "sha256": "aa"}, {"id": "v2", "sha256": "bb"}],
              "events": [event(70), event(75, "interception", team="Azules", outcome=None), event(80, review_status="proposed"), event(85, "tackle"), event(250), event(90, video_id="v2"), event(95, is_replay=True)]}
    write(tmp_path, export, "etiquetas.json")
    note = anotacion.load(write(tmp_path, valid(eventos="etiquetas.json")), {"sha256": "aa"})
    assert [(p.type, p.t, p.side, p.number) for p in note.plays] == [("pass", 70, "local", 8), ("recovery", 75, "visitante", 8)]
    assert [n.split(": ")[1].split(",")[0] for n in note.notes] == ["1 acciones sin confirmar o rechazadas", "1 acciones de tipos que aquí no se miden", "1 acciones fuera de los tramos o en ratos no observables"]
    assert "ninguno tiene la huella" in problems(tmp_path, eventos="etiquetas.json")[0]
    for broken in ({"match": "Rojas"}, {"videos": 5}, {"videos": [None]}, {"events": ["pase"]}, {"events": [event(70, ["pass"])]}):
        write(tmp_path, export | broken, "etiquetas.json")
        assert "no tiene por dentro la forma" in problems(tmp_path, {"sha256": "aa"}, eventos="etiquetas.json")[0]
    write(tmp_path, {**export, "match": {"home_team": "Rojas", "away_team": "Rojas"}}, "etiquetas.json")
    assert "se llaman igual" in problems(tmp_path, {"sha256": "aa"}, eventos="etiquetas.json")[0]


def test_el_ejemplo_de_la_documentacion_es_valido():
    note = anotacion.load(EXAMPLE)
    guide = (ROOT / "docs" / "BENCHMARK.md").read_text(encoding="utf-8")
    keys = {k for item in _objects(json.loads(EXAMPLE.read_text(encoding="utf-8"))) for k in item}
    assert len(note.stretches) == 3 and note.plays and note.stills and note.passes and note.jumps
    assert [k for k in sorted(keys) if f"`{k}`" not in guide] == [], "cada campo del ejemplo se explica en la guía"


def _objects(value):
    if isinstance(value, dict):
        yield value
        value = list(value.values())
    for v in value if isinstance(value, list) else ():
        yield from _objects(v)


# ── Jugadas ──────────────────────────────────────────────────────────────────────────────────


def test_parejas_uno_a_uno_con_el_maximo_de_aciertos():
    # Emparejando primero lo más cercano, 10,4 se quedaría con 10,5 y 11,3 sin pareja.
    assert propio.pair([10.4, 9.8], [10.5, 11.3], 1.0) == [(0, 1), (1, 0)]
    assert propio.pair([1.0], [2.0], 1.0) == [(0, 0)] and propio.pair([1.0], [2.01], 1.0) == [] and propio.pair([], [1.0], 1.0) == []


def test_cifras_de_jugadas_a_mano():
    truth = [Play("pass", 10, "success", "local", 8), Play("pass", 20, "success", "local", 6), Play("pass", 30, "intercepted", "visitante", 5), Play("pass", 40, None, "local", 8),
             Play("pass", 50, None, "local", 8), Play("shot", 60, "goal", "local", 9)]
    pred = [Play("pass", 10.2, "success", "local", 8), Play("pass", 10.7, "success", "local", 8), Play("pass", 20.4, "success", "visitante", 6), Play("pass", 29.9, "success", "visitante", None),
            Play("pass", 45, None, "local", 8), Play("pass", 200, None, "local", 8), Play("loss", 30, None, "local")]
    rows = {r["acción"]: r for r in propio.score_plays([(pred, truth, [(0, 100)])], 1.0)}
    p = rows["Pase"]
    # Aciertos: 10,2, 20,4 y 29,9. De más: 10,7 (duplicada) y 45. El de 200 cae fuera de lo observable.
    assert [p[k] for k in ("reales", "propuestas", "aciertos", "falsas", "sin proponer", "duplicadas")] == [5, 5, 3, 2, 2, 1]
    assert (p["precisión"], p["exhaustividad"], p["F1"]) == (.6, .6, .6)
    assert (p["error mediano s"], p["error p90 s"]) == (.2, .36)                  # errores 0,1, 0,2 y 0,4: el p90 está al 80 % del camino entre los dos últimos
    assert (p["equipo"], p["dorsal"], p["resultado"], p["aviso"]) == ("2/3", "1/2", "2/3", None), "el 6 del otro equipo no es el mismo jugador"
    assert (rows["Tiro"]["exhaustividad"], rows["Tiro"]["precisión"]) == (0, None) and "menos de 5" in rows["Tiro"]["aviso"]
    assert (rows["Pérdida"]["falsas"], rows["Pérdida"]["exhaustividad"], rows["Pérdida"]["aviso"]) == (1, None, "no hay ninguna anotada")
    assert [rows["Todas"][k] for k in ("reales", "propuestas", "aciertos", "F1")] == [6, 6, 3, .5]
    both = propio.score_plays([(pred, truth, [(0, 100)])] * 2, 1.0)
    assert [both[1][k] for k in ("reales", "aciertos", "duplicadas", "equipo")] == [10, 6, 2, "4/6"], "varios tramos se suman sin mezclar sus parejas"


# ── Identidad ────────────────────────────────────────────────────────────────────────────────


def still(t: float, people: dict[str | None, float], aside: tuple[float, ...] = ()) -> Still:
    return Still(t, [Person((x, 0, x + 10, 20), None, None, who) for who, x in people.items()], [(x, 0, x + 10, 20) for x in aside], "dudoso", None)


def tracks(**at: float) -> tuple[list[str], np.ndarray]:
    return list(at), np.array([(x, 0, x + 10, 20) for x in at.values()], float).reshape(-1, 4)


def test_identidad_a_mano():
    """Ana y Bea en cuatro fotogramas de un minuto. La pista 1 pasa de Ana a Bea en el tercero, y a Ana la sigue entonces la 3."""
    found = [(still(0, {"ana": 0, "bea": 100}), *tracks(p1=0, p2=100)),
             (still(20, {"ana": 0, "bea": 100, None: 200}, aside=(300,)), *tracks(p1=0, p2=100, p9=200, p8=300)),       # sobre un desconocido y sobre el banquillo: ni suma ni resta
             (still(40, {"ana": 0, "bea": 100}), *tracks(p3=0, p1=100, p7=500)),                                        # p7 no sigue a nadie
             (still(60, {"ana": 0, "bea": 100}), *tracks(p3=0))]
    got = propio.score_identity(found, [(0, 60)])
    # 8 apariciones, 7 seguidas. Cada pista a una persona: Ana con p1 (2) o p3 (2) y Bea con p2 (2) → 4 bien. En total hay 8 cajas de pista que cuentan.
    assert (got["apariciones"], got["seguidas"], got["bien asociadas"], got["% bien asociado"], got["IDF1"]) == (8, 7, 4, 50.0, .5)
    assert (got["saltos a otra persona"], got["saltos por min"], got["cortes de pista"]) == (1, 1.0, 2)
    alone = propio.score_identity(found[:1], [(0, 60)])
    assert alone["IDF1"] == 1 and alone["saltos a otra persona"] is None, "con un solo fotograma no se sabe si salta"
    nobody = propio.score_identity([(still(0, {None: 0}), *tracks(p1=0))], [(0, 60)])
    assert nobody["fotogramas con identidad"] == 0 and nobody["IDF1"] is None and nobody["% bien asociado"] is None


# ── A mano frente a asistido ─────────────────────────────────────────────────────────────────


def work(tmp_path, *passes: dict):
    truth = [{"t": 60 + 10 * i, "tipo": "pase"} for i in range(1, 7)]
    rows = [{"modo": mode, "tramo": s, "orden": order, "minutos": minutes, "eventos": truth[:n] + [{"t": 175, "tipo": "tiro"}] * extra} for mode, s, order, minutes, n, extra in passes]
    return propio.compare_work(anotacion.load(write(tmp_path, valid(eventos=truth, trabajo=rows))), 1.0)


def test_ir_mas_rapido_dejando_jugadas_no_es_un_ahorro(tmp_path):
    rows, said = work(tmp_path, ("manual", "Salida", 1, 12, 6, 0), ("asistido", "Salida", 2, 6, 4, 0))
    assert [(r["modo"], r["válidas"], r["sin etiquetar"], r["válidas por minuto"]) for r in rows] == [("manual", 6, 0, .5), ("asistido", 4, 2, .67)]
    assert "6,0 min de trabajo (50 %) menos, pero deja 2 acciones válidas menos" in said[0] and "no cuenta como ahorro" in said[0]
    assert "Alterna el orden" in said[1]
    _, said = work(tmp_path, ("asistido", "Salida", 1, 9, 6, 0), ("manual", "Salida", 2, 12, 6, 0))
    assert "3,0 min de trabajo (25 %) menos, con al menos las mismas acciones válidas (6 frente a 6)" in said[0]
    _, said = work(tmp_path, ("asistido", "Salida", 1, 9, 6, 1), ("manual", "Salida", 2, 12, 6, 0))
    assert "deja 1 de más que no lo son" in said[0]
    _, said = work(tmp_path, ("asistido", "Salida", 1, 9, 6, 0))
    assert said == ["Salida: solo hay pasadas en modo asistido. Falta la otra para comparar."]


def test_lo_que_cae_entre_dos_tramos_seguidos_cuenta_una_vez(tmp_path, monkeypatch):
    times, two = (70, 90, 120, 150, 180), [{"nombre": "Dos", "desde": "2:00", "hasta": "3:00"}, {"nombre": "Uno", "desde": "1:00", "hasta": "2:00"}]
    plays = [{"t": t, "tipo": "Pase"} for t in times]
    note = anotacion.load(write(tmp_path, valid(
        tramos=two, eventos=plays, fotogramas=[{"t": 120, "personas": []}], cambios_identidad=[{"t": 120, "perfil": "basico"}],
        trabajo=[{"modo": "manual", "tramo": s["nombre"], "minutos": 5, "eventos": [p for p in plays if p["t"] in near]} for s, near in zip(two, ((120, 150, 180), (70, 90)), strict=True)])))

    class Analysed:
        compute_s, run = 1.0, None
        def __init__(self, path, info, note, s, name): self.s, self.ball, self.point_out = s, lambda *a: {}, lambda *a: None
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def seen(self, still): return still
        def plays(self): return [Play("pass", float(t)) for t in times if self.s.a <= t <= self.s.b]
    monkeypatch.setattr(propio, "_Bench", Analysed)
    monkeypatch.setattr(propio, "_detection", lambda *a: [])
    monkeypatch.setattr(propio, "score_identity", lambda stills, where: {"fotogramas": len(stills)})
    out = propio.measure(tmp_path, note, {}, ["basico"], 1.0)
    assert [(r["tramo"], r["reales"], r["propuestas"], r["aciertos"]) for r in out["jugadas"] if r["acción"] == "Todas"] == [("Dos", 3, 3, 3), ("Uno", 2, 2, 2), ("Todos los tramos", 5, 5, 5)]
    assert [(r["tramo"], r["fotogramas"], r["saltos vistos a mano"]) for r in out["seguimiento"]] == [("Dos", 1, 1), ("Uno", 0, None)]
    rows, _ = propio.compare_work(note, 1.0)
    assert [(r["tramo"], r["acciones de referencia"], r["válidas"], r["sin etiquetar"]) for r in rows] == [("Uno", 2, 2, 0), ("Dos", 3, 3, 0)]


# ── De punta a punta, con un vídeo sintético en un archivo ───────────────────────────────────


@pytest.fixture(scope="module")
def clip(tmp_path_factory):
    return build(short("paneo", 8.0), tmp_path_factory.mktemp("sintetico"))


def annotate(clip, data: dict) -> dict:
    """Rellena una plantilla con la verdad del vídeo."""
    def side(k):
        return {"equipo": "local" if k < clip.n else "visitante", "dorsal": int(k) % clip.n + 1} if k < 2 * clip.n else {"equipo": "arbitro"}
    w, h = data["video"]["tamano"]
    (s,) = data["tramos"]
    a, b = anotacion.seconds(s["desde"]), anotacion.seconds(s["hasta"])
    data |= {"reparto": "desarrollo", "equipos": {"local": {"color": "#cd3c28"}, "visitante": {"color": "#e1e1e1"}},
             "eventos": [{"t": round(e.t, 2), "tipo": e.type, **side(e.player)} for e in clip.events if e.type in anotacion.CLASSES and a <= e.t <= b]}
    for f in data["fotogramas"]:
        truth = clip.frames[clip.frame_index(f["t"])]
        f["personas"] = [{"caja": [float(v) for v in box * (w, h, w, h)], **side(k)} for k, box, seen in zip(truth.ids, truth.boxes, truth.visible, strict=True) if seen >= .4]
        f["balon"] = {"estado": "visto", "centro": [float((truth.ball[0] + truth.ball[2] / 2) * w), float((truth.ball[1] + truth.ball[3] / 2) * h)]} if truth.ball_visible else {"estado": "no_visible"}
    return data


@pytest.mark.lento
def test_mide_un_video_de_fuera_con_su_anotacion(clip, private, capsys):
    """Plantilla, anotación con la verdad y medida, por la línea de órdenes. Lo que hay de verdad en la tabla es lo que se anotó."""
    args = ["bench", "--video", str(clip.path)]
    assert cli.main([*args, "--plantilla", "mi-partido", "--tramo", "Salida=0:00,5-0:07", "--fotogramas", "2"]) == 0
    path = private / "mi-partido.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    assert [f["t"] for f in data["fotogramas"]] == [2.0, 5.52] and all((private / f["imagen"]).is_file() for f in data["fotogramas"]), "los primeros fotogramas desde 2 y 5,5 s, a 25 por segundo"
    assert cli.main([*args, "--plantilla", "mi-partido", "--tramo", "Salida=0:01-0:07"]) == 1 and "ya existe" in capsys.readouterr().err
    assert cli.main([*args, "--anotacion", str(path)]) == 1 and "falta «reparto»" in capsys.readouterr().err
    data = annotate(clip, data)
    path.write_text(anotacion.dumps(data), encoding="utf-8")
    docs = {p: p.stat().st_mtime_ns for p in (ROOT / "docs").glob("*enchmark*")} | {p: p.stat().st_mtime_ns for p in (ROOT / "docs").glob("BENCHMARK*")}
    assert cli.main([*args, "--anotacion", str(path), "--perfil", "basico"]) == 0
    assert "Resultado de desarrollo" in capsys.readouterr().out and all(p.stat().st_mtime_ns == t for p, t in docs.items())
    result = json.loads(next((private / "resultados").glob("mi-partido-*.json")).read_text(encoding="utf-8"))
    people = sum(len(f["personas"]) for f in data["fotogramas"])
    (found,), (followed,), plays = result["deteccion"], result["seguimiento"], result["jugadas"]
    assert (found["fotogramas"], found["personas"]) == (2, people) and found["vistas"] > .5 * people
    assert (followed["observable s"], followed["fotogramas con identidad"]) == (6.5, 2) and followed["bien asociadas"] <= followed["seguidas"] <= followed["apariciones"]
    assert followed["seguidas"] > .4 * people and followed["IDF1"] > .4, "las cajas de las pistas y las anotadas están en la misma escala y el mismo instante"
    assert plays[-1]["reales"] == len(data["eventos"]) > 0 and plays[-1]["aciertos"] + plays[-1]["sin proponer"] == plays[-1]["reales"]


@pytest.mark.lento
def test_señalar_a_las_personas_da_dorsal_a_sus_pistas(clip, private):
    """Dos fotogramas con el mismo dorsal sobre una pista: toda ella es de esa persona. Si cambia, se parte a medio camino."""
    from entrelineas import db
    data = annotate(clip, anotacion.blank("x.mp4", propio.facts(clip.path), [anotacion.stretch_of("Salida=0:01-0:07")], 2))
    path = write(private, data)
    info = propio.facts(clip.path)
    note = anotacion.load(path, info)
    with propio._Bench(clip.path, info, note, note.stretches[0], "basico") as b:
        n = b.point_out(note.stills)
        links = db.rows(b.conn, "SELECT l.*, t.t_start AS a, t.t_end AS b FROM identity_links l JOIN tracks t ON t.id=l.track_id WHERE l.status='confirmed'")
        assert n == len({x["track_id"] for x in links}) > 5 and all(x["a"] <= x["t_start"] < x["t_end"] <= x["b"] for x in links)
        assert len({x["player_id"] for x in links}) == len(b.players)
        folder = b.lab.root
    assert not folder.exists()


def test_lo_privado_no_entra_en_el_repositorio(private, tmp_path, capsys, monkeypatch):
    with pytest.raises(AppError, match="dentro del repositorio"):
        propio.private(ROOT / "docs" / "resultados")
    assert propio.private(tmp_path) == tmp_path.resolve()
    monkeypatch.setattr(propio, "get_settings", lambda: Settings(ROOT / "misdatos"))      # una carpeta de datos dentro del repositorio que git no ignora
    with pytest.raises(AppError, match="dentro del repositorio"):
        propio.private(ROOT / "misdatos" / "videos-de-prueba")
    monkeypatch.setattr(propio, "get_settings", lambda: Settings(ROOT / "datos"))
    assert propio.private(ROOT / "datos" / "videos-de-prueba")
    # Una anotación propia en la carpeta de los vídeos no pasa al benchmark, que escribe en docs/.
    write(private, valid(id="mio"), "mio.json")
    (private / "mio.mp4").touch()
    assert real.clips()[0] == []
    note = write(private, valid())
    assert cli.main(["bench", "--anotacion", str(note)]) == 0 and "La anotación es correcta" in capsys.readouterr().out and not (private / "resultados").exists()
    assert cli.main(["bench", "--anotacion", str(note), "--salida", str(ROOT / "docs")]) == 1
    assert cli.main(["bench", "--anotacion", str(note), "--perfil", "magico"]) == 1 and "No existe el perfil" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        cli.main(["bench", "--video", str(private / "mio.mp4")])
