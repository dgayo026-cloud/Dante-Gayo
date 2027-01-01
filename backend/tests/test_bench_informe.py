"""El informe del benchmark enseña todas las tablas que devuelve cada caso. No mide nada: los datos son inventados."""

from __future__ import annotations

import json

from entrelineas.bench import run


def test_el_informe_incluye_el_resumen_y_los_huecos():
    case = {"titulo": "Detección y seguimiento", "modo": "rápido", "fecha": "2026-01-01", "segundos": 1.5,
            "filas": [{"escenario": "paneo", "idf1": 0.8}], "resumen": [{"detector": "basico", "reparto": "reservado", "idf1": 0.75}],
            "huecos": [{"hueco_s": 0.5, "casos": 12, "iou_ok": 0.9}], "mejor_idf1_en_ajuste": "botsort"}
    plain = {"titulo": "Tiempo y recursos", "modo": "rápido", "fecha": "2026-01-01", "segundos": 2.0, "filas": [{"trabajo": "importar"}]}
    text = run.report({"equipo": {"sistema": "Linux", "nucleos": 4, "python": "3.13"}, "casos": {"seguimiento": case, "recursos": plain}})
    tracking, resources = text.split("## Mide tu propio vídeo")[0].split("## Tiempo y recursos")
    marks = ["| paneo | 0,8 |", "### Resumen", "| basico | reservado | 0,75 |", "### Relleno de huecos", "| 0,5 | 12 | 0,9 |", "- mejor idf1 en ajuste: botsort"]
    assert [m for m in marks if m not in tracking] == [] and sorted(marks, key=tracking.index) == marks
    assert "| importar |" in resources and "###" not in resources


def test_la_guia_para_medir_tu_video_sobrevive_a_un_benchmark_nuevo():
    published = (run.ROOT / "docs" / "BENCHMARK.md").read_text(encoding="utf-8")
    stored = json.loads((run.ROOT / "docs" / "benchmark.json").read_text(encoding="utf-8"))
    assert run.report(stored) == published, "docs/BENCHMARK.md es lo que escribe `entrelineas bench` con los resultados guardados"
    assert "## Mide tu propio vídeo" in published
