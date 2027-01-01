"""La calculadora de costes del documento: tablas al día y cuentas que cuadran con sus variables."""

import importlib.util
import json
from pathlib import Path

import pytest

DOCS = Path(__file__).parents[2] / "docs"
spec = importlib.util.spec_from_file_location("costes", DOCS / "costes" / "calcular.py")
costes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(costes)
DATA = json.loads((DOCS / "costes" / "variables.json").read_text(encoding="utf-8"))


def test_las_tablas_del_documento_estan_al_dia():
    assert costes.tables(DATA) in (DOCS / "COSTES_Y_PILOTO.md").read_text(encoding="utf-8"), "ejecuta python3 docs/costes/calcular.py"


def test_un_partido_habitual_hecho_a_mano():
    """110 min a 15,5 s y 94 min a 3,5 min por minuto: 0,474 + 5,483 h. Por 1,5 × 1,15 × 0,117249 €."""
    v = {**costes.flat(DATA), "grabacion_min": 110, "juego_min": 94, "importar_s_por_min": 15.5, "rapido_min_por_min": 3.5, "factor_nube": 1.5, "holgura": 1.15,
         "cpu_eur_hora": .117249, "original_gb": 6, "original_meses": 1, "derivados_mb_por_min": 14, "derivados_meses": 10, "almacen_eur_gb_mes": .0168}
    m = costes.match(v, "Habitual")
    assert m["horas"] == pytest.approx(5.957, abs=.001) and m["cpu"] == pytest.approx(1.205, abs=.001)
    assert m["almacen"] == pytest.approx((6 + 15.4) * .0168) and m["total"] == pytest.approx(m["cpu"] + m["almacen"] + m["salida"])


def test_cada_variable_dice_de_donde_sale():
    for group, items in DATA.items():
        if not group.startswith("_") and group != "ofertas":
            assert all(x["origen"] in ("medido", "publicado", "tercero", "supuesto") for x in items.values())


def test_una_oferta_que_pierde_dinero_no_da_un_volumen_minimo():
    v = costes.flat(DATA)
    assert all(o["minimo"] and o["minimo"] * o["queda"] >= o["fijo"] for o in costes.offers(v, DATA))
    assert costes.offers({**v, "soporte_horas_equipo_mes": 5}, DATA)[2]["minimo"] is None
