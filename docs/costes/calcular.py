#!/usr/bin/env python3
"""Rehace las tablas de docs/COSTES_Y_PILOTO.md con lo que diga docs/costes/variables.json. Solo usa Python.

    python3 docs/costes/calcular.py               # escribe las tablas en el documento
    python3 docs/costes/calcular.py --ver         # solo las enseña
    python3 docs/costes/calcular.py otras.json    # con otras variables, sin tocar el documento
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).parent
DOC = HERE.parent / "COSTES_Y_PILOTO.md"
MARKS = "<!-- tablas: generadas por docs/costes/calcular.py -->", "<!-- fin de las tablas -->"
LOADS = {      # nombre: (minutos analizados, perfil, veces que se analiza entero)
    "Ligera": ("tramo_min", "rapido", 1, "solo los minutos que interesan, perfil Rápido"),
    "Habitual": ("juego_min", "rapido", 1, "partido entero, perfil Rápido"),
    "Intensiva": ("juego_min", "detallado", 2, "partido entero, perfil Detallado, y otra vez entero con otro perfil o vídeo"),
}


def flat(data: dict[str, Any]) -> dict[str, float]:
    return {k: v["valor"] for group, items in data.items() if not group.startswith("_") and group != "ofertas" for k, v in items.items()}


def hours(v: dict[str, float], minutes: float, profile: str, imports: bool) -> float:
    """Horas de cálculo en un equipo como el medido (4 núcleos)."""
    return ((v["grabacion_min"] * v["importar_s_por_min"] / 60 if imports else 0) + minutes * v[f"{profile}_min_por_min"]) / 60


def compute(v: dict[str, float], h: float) -> float:
    return h * v["factor_nube"] * v["holgura"] * v["cpu_eur_hora"]


def match(v: dict[str, float], load: str) -> dict[str, float]:
    """Coste variable en nube de un partido, con todo lo que se hace con él mientras se guarda."""
    minutes, profile, times, _ = LOADS[load]
    first = hours(v, v[minutes], profile, True)
    again = (times - 1) * hours(v, v[minutes], profile, False)
    derived = v["grabacion_min"] * v["derivados_mb_por_min"] / 1000
    store = (v["original_gb"] * v["original_meses"] + derived * v["derivados_meses"]) * v["almacen_eur_gb_mes"]
    out = (v["video_visto_gb"] + (v["veces_que_se_abre"] * v["informe_mb"] + v["clips_mb"]) / 1000) * v["salida_eur_gb"]
    cpu = compute(v, first + again)
    return {"horas": first + again, "cpu": cpu, "almacen": store, "salida": out, "servicios": v["servicios_opcionales_eur"], "total": cpu + store + out + v["servicios_opcionales_eur"]}


def eur(x: float, digits: int = 2) -> str:
    return f"{x:.{digits}f}".replace(".", ",") + " €"


def num(x: float, digits: int = 1) -> str:
    return f"{x:.{digits}f}".replace(".", ",").removesuffix(",0")


def table(head: list[str], rows: list[list[str]]) -> str:
    return "\n".join(["| " + " | ".join(r) + " |" for r in (head, ["---"] * len(head), *rows)])


def offers(v: dict[str, float], data: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for o in data["ofertas"].values():
        n, per_match = o["partidos_mes"], o["cada"].startswith("partido")
        income = o["precio_eur"] * (n if per_match else 1)
        fee = income * v["cobro_porcentaje"] / 100 + o["cobros_al_mes"] * v["cobro_fijo_eur"]
        variable = n * match(v, "Habitual")["total"] if o["en_nube"] else 0.0
        support = v["soporte_horas_equipo_mes"] * v["soporte_eur_hora"]
        fixed = o["fijo_eur_mes"] if o["fijo_eur_mes"] is not None else v["servidor_eur_mes"] + v["legal_y_seguridad_eur_mes"]
        left = income - fee - variable - support
        out.append({**o, "ingreso": income, "comision": fee, "variable": variable, "soporte": support, "queda": left, "fijo": fixed,
                    "margen": left / income if income else 0.0, "minimo": math.ceil(fixed / left) if left > 0 else None})
    return out


def tables(data: dict[str, Any]) -> str:
    v = flat(data)
    parts = ["### Un partido en nube, según cómo se use", "",
             table(["Carga", "Qué incluye", "Horas de cálculo", "Cálculo", "Guardar", "Descargar", "Total por partido"],
                   [[k, LOADS[k][3], num(m["horas"]), eur(m["cpu"]), eur(m["almacen"]), eur(m["salida"]), f"**{eur(m['total'])}**"] for k in LOADS for m in [match(v, k)]]), "",
             "### Un equipo al mes", "",
             table(["Carga", "1 partido", "4 partidos", "12 partidos"], [[k, *(eur(n * match(v, k)["total"]) for n in (1, 4, 12))] for k in LOADS]), "",
             "Es solo el coste variable. Faltan el fijo, el soporte y la comisión de cobro, que van en la tabla de ofertas.", ""]
    whole, derived = v["juego_min"], v["grabacion_min"] * v["derivados_mb_por_min"] / 1000
    first, other = hours(v, whole, "rapido", True), hours(v, whole, "rapido", False)
    relabel = v["reetiquetar_min"] / 60
    parts += ["### Primera vez, repetir y solo mirar", "",
              table(["Qué se hace", "Horas de cálculo", "Coste en nube", "Por qué"], [
                  ["Importar y analizar por primera vez", num(first), eur(compute(v, first)), "Se mira el vídeo entero"],
                  ["Analizar otra vez con otro perfil", num(other), eur(compute(v, other)), "Otro detector ve cosas distintas; no se vuelve a importar"],
                  ["Cambiar camisetas o el seguimiento", num(relabel, 2), eur(compute(v, relabel), 3), "Se reaprovecha lo ya visto"],
                  ["Confirmar un dorsal o corregir una acción", "0", eur(0), "Solo cambian datos"],
                  ["Abrir cinco veces un informe", "0", eur(5 * v["informe_mb"] / 1000 * v["salida_eur_gb"], 4), "Se descarga lo ya hecho"]]), "",
              "### En tu ordenador", "",
              table(["Por partido entero", "Valor"], [
                  ["Tiempo de cálculo, Rápido", f"{num(first)} h (equipo medido, no un Mac)"], ["Tiempo de cálculo, Detallado", f"{num(hours(v, whole, 'detallado', True))} h (equipo medido, no un Mac)"],
                  ["Espacio del original", f"{num(v['original_gb'])} GB"], ["Espacio de lo derivado", f"{num(derived)} GB"], ["Coste en servidores", "0 €"]]), "",
              "### Las tres ofertas, con cuatro partidos al mes", "",
              table(["Oferta", "Precio", "Ingreso por equipo", "Comisión", "Nube", "Soporte", "Queda por equipo", "Margen", "Fijo al mes", "Equipos mínimos"],
                    [[o["nombre"], f"{eur(o['precio_eur'])} por {o['cada']}", eur(o["ingreso"]), eur(o["comision"]), eur(o["variable"]), eur(o["soporte"]), eur(o["queda"]), f"{num(100 * o['margen'], 0)} %", eur(o["fijo"]),
                      str(o["minimo"]) if o["minimo"] else "no se sostiene"] for o in offers(v, data)]), "",
              *[f"- **{o['nombre']}.** {o['nota']}." for o in data["ofertas"].values()], "",
              "### Qué pasa si el soporte cuesta más", "",
              table(["Soporte por equipo al mes", *(o["nombre"] for o in data["ofertas"].values())],
                    [[f"{num(60 * h, 0)} min", *(f"{o['minimo']} equipos" if o["minimo"] else "no se sostiene" for o in offers({**v, "soporte_horas_equipo_mes": h}, data))] for h in (.1, .25, .5, 1.0)]), "",
              "### Variables usadas", "",
              table(["Variable", "Valor", "Origen", "Nota"], [[f"`{k}`", str(x["valor"]).replace(".", ","), x["origen"], x["nota"]] for g, items in data.items() if not g.startswith("_") and g != "ofertas" for k, x in items.items()])]
    return "\n".join(parts)


def main(args: list[str]) -> int:
    paths = [a for a in args if not a.startswith("--")]
    text = tables(json.loads(Path(paths[0] if paths else HERE / "variables.json").read_text(encoding="utf-8")))
    if paths or "--ver" in args:
        print(text)
        return 0
    before, _, rest = DOC.read_text(encoding="utf-8").partition(MARKS[0])
    _, _, after = rest.partition(MARKS[1])
    DOC.write_text(f"{before}{MARKS[0]}\n\n{text}\n\n{MARKS[1]}{after}", encoding="utf-8")
    print(f"Tablas al día en {DOC}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
