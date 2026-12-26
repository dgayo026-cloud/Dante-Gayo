"""Medidas con vídeo real: que las cuentas sean las que se dicen. Los vídeos no hacen falta."""
import json

import numpy as np
import pytest

from entrelineas.bench import real
from entrelineas.vision.samples import BALL, DETECTION


def touch(t0, team, kind="control", t1=None):
    return {"t0": t0, "t1": t1 if t1 is not None else t0 + (1 if kind == "control" else 0), "equipo": team, "tipo": kind}


def test_de_contactos_a_jugadas():
    found = real.plays([touch(0, "local"), touch(2, "local"), touch(4, "visitante", "toque"), touch(5, "local"), touch(7, "visitante"), touch(20, "visitante")], [[9, 19]])
    assert [(e["type"], e["t"], e["team_id"]) for e in found] == [
        ("pass", 1, "local"), ("reception", 2, "local"),
        ("pass", 3, "local"), ("reception", 5, "local"),        # el rival solo la desvía
        ("loss", 6, "local"), ("recovery", 7, "visitante")]     # y el saque de después de la pausa no es un pase del de antes
    found = real.plays([touch(0, "local"), touch(3, "visitante", "toque"), touch(5, "visitante", "toque"), touch(6, "desconocido", "toque"), touch(8, "visitante")], [])
    assert [(e["type"], e["t"], e["team_id"]) for e in found] == [
        ("loss", 1, "local"), ("recovery", 3, "visitante"), ("pass", 3, "visitante"), ("reception", 5, "visitante")]     # dos rivales seguidos sí la tienen


def test_cuenta_personas_y_balon_de_un_fotograma():
    def det(x, y, w, h, cls=0):
        return (0.0, cls, x / 1920, y / 1080, w / 1920, h / 1080, .9)
    dets = np.array([det(100, 100, 40, 100), det(500, 100, 40, 100), det(900, 100, 40, 100), det(1000, 500, 12, 12, BALL), det(50, 50, 12, 12, BALL)], DETECTION)
    note = {"personas": [[102, 98, 142, 201, "local"], [700, 100, 740, 200, "visitante"]], "no_cuentan": [[900, 100, 940, 200]], "balon": {"estado": "visto", "xy": [1008, 509]}}
    assert real.score_frame(note, dets, 1920, 1080) == {"personas": 2, "vistas": 1, "otras": 1, "balon": 1, "balon_visto": 1, "balon_claro": 1, "balon_falso": 1}
    unsure = real.score_frame({**note, "balon": {"estado": "dudoso", "xy": None}}, dets, 1920, 1080)
    assert (unsure["balon"], unsure["balon_claro"], unsure["balon_falso"]) == (0, 0, 0)


def test_sin_los_videos_se_dice_que_falta_y_no_se_borra_lo_medido(tmp_path, monkeypatch, capsys):
    from entrelineas.bench import run
    monkeypatch.setenv("ENTRELINEAS_VIDEOS_REALES", str(tmp_path / "nada"))
    before = {"titulo": "x", "modo": "completo", "fecha": "2026-01-01", "segundos": 1.0, "filas": [{"video": "bravo"}]}
    (tmp_path / "benchmark.json").write_text(json.dumps({"casos": {"real_deteccion": before}}))
    assert run.main(["real_deteccion", "real_jugadas"], tmp_path) == 0
    assert json.loads((tmp_path / "benchmark.json").read_text())["casos"] == {"real_deteccion": before}
    said = capsys.readouterr().out
    assert "commons.wikimedia.org/wiki/File:" in said and "como " in said


def test_dos_anotaciones_comparten_un_video(tmp_path, monkeypatch):
    notes, videos = tmp_path / "notas", tmp_path / "videos"
    notes.mkdir(), videos.mkdir()
    monkeypatch.setenv("ENTRELINEAS_VIDEOS_REALES", str(videos))
    monkeypatch.setattr(real, "HERE", notes)
    for note in ({"id": "uno"}, {"id": "uno-2", "archivo": "uno", "desde_s": 120.0}):
        (notes / f"{note['id']}.json").write_text(json.dumps(note))
    assert real.clips()[0] == [] and len(real.clips()[1]) == 1                  # se pide una sola vez
    (videos / "uno.mp4").touch()
    found, missing = real.clips()
    assert [(c.id, c.path.name, real.name(c)) for c in found] == [("uno", "uno.mp4", "uno"), ("uno-2", "uno.mp4", "uno")] and not missing


@pytest.mark.parametrize("path", sorted(real.HERE.glob("*.json")), ids=lambda p: p.stem)
def test_cada_anotacion_dice_de_donde_sale(path):
    d = json.loads(path.read_text())
    assert d["id"] == path.stem and d["reparto"] in ("ajuste", "evaluacion", "otro tramo")
    assert all(d[k] for k in ("autor", "licencia", "licencia_url", "pagina", "video", "anotado_por", "camara"))
    assert [c["t0"] for c in d["contactos"]] == sorted(c["t0"] for c in d["contactos"]) and all(c["t0"] <= c["t1"] <= d["hasta_s"] + 1 for c in d["contactos"])
