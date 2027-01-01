"""Registro completo de métricas y sus fichas.

Una métrica nueva se escribe en catalog_events.py, catalog_play.py o catalog_tracks.py. `docs/METRICAS.md` sale de aquí:

    uv run python -m entrelineas.metrics.registry > ../docs/METRICAS.md
"""

from __future__ import annotations

from typing import Any

from ..db import Row
from . import catalog_events, catalog_play, catalog_tracks, derived  # noqa: F401  (las métricas se registran al importarse)
from . import criteria as criteria_mod
from .model import AREAS, FILTER_LABELS, FORMATS, REGISTRY
from .scope import PRESSURES, SCORE_STATES


def cards() -> Row:
    """Respuesta de GET /meta/metrics."""
    return {"metrics": [m.card() for m in REGISTRY.values()], "criteria": criteria_mod.cards(),
            "areas": [{"id": k, "label": v} for k, v in AREAS.items()], "zones": [{"id": k, "label": v} for k, v in derived.ZONES.items()]}


def _number(value: Any) -> str:
    if isinstance(value, bool):
        return "sí" if value else "no"
    return f"{value:.3g}".replace(".", ",")


STATUS_DOC = (
    ("ok", "Hay valor y se ha revisado al menos la parte del ámbito que fija `coverage_complete`."),
    ("zero", "Cero eventos con esa misma cobertura revisada: es un cero observado."),
    ("partial", "Hay valor, pero falta revisar parte del ámbito o algún dato no se pudo clasificar. El motivo lo dice."),
    ("pending", "No hay eventos que la formen ni tiempo revisado. No es un cero."),
    ("unavailable", "Falta un requisito (ubicación, calibración, medidas, un modelo) o el denominador es cero. El motivo dice cuál."),
)


def markdown() -> str:
    out = ["# Métricas", "",
           "Generado por `uv run python -m entrelineas.metrics.registry > ../docs/METRICAS.md` (desde `backend/`). No lo edites a mano:",
           "una prueba comprueba que coincide con el código.", "",
           "Las fórmulas se prueban con números hechos a mano y con trayectorias sintéticas. Eso acredita el cálculo, no la calidad de lo",
           "que se observe en un vídeo real de grada.", "",
           "## Reglas comunes", "",
           "- **Qué cuenta.** Eventos confirmados o corregidos, dentro de una parte y fuera de repeticiones, descansos y tramos excluidos. Las",
           "  propuestas van aparte en `proposed` y nunca se suman.",
           "- **Minutos.** Todo se mide en reloj de periodo: dos cámaras o dos revisiones del mismo minuto cuentan una vez.",
           "- **Ámbito.** Minutos jugados si constan (declarados o por tramos). Si no constan, las partes completas, que son una cota superior.",
           "- **Revisado sin casar.** Si solo consta cuánto jugó y no cuándo, lo revisado de una parte del partido no se puede casar con sus",
           "  minutos: no cuenta como observado y el motivo lo dice. Con los tramos de entrada y salida se resuelve.",
           "- **Tasa.** Por la duración estándar del formato (90 en fútbol 11, 60 en fútbol 7, 40 en sala, 10 en ejercicios). Usa solo lo que",
           "  ocurre dentro de los minutos revisados y se rotula como tasa del tramo observado cuando no cubren todo lo jugado. Si caen ahí",
           "  solo algunas de sus acciones, dice cuántas; si no cae ninguna, no hay tasa: no es un 0. La carga observada (distancia,",
           "  sprints…) va por minuto rastreado: no se extrapola al partido.",
           "- **Porcentajes.** Numerador ÷ denominador de resultado conocido. Lo desconocido se enseña aparte. Con denominador cero no hay valor.",
           "  Con pocas acciones en el denominador (`small_sample_n`) el valor lleva el aviso de muestra pequeña, aunque la cobertura sea completa.",
           "- **Preguntas sin contestar.** «Recepciones bajo presión», «Pases clave» y las demás que salen de contestar algo a mano: una acción",
           "  sin contestar no es un «no». Si falta en todas, no hay dato; si falta en algunas, el valor es parcial y dice en cuántas.",
           "- **Resultado sin apuntar.** En pases completados, tiros a puerta, goles y los demás recuentos que dependen de cómo acaba la acción,",
           "  si ninguna tiene resultado conocido no hay dato, y si solo falta en algunas, un 0 exige haber revisado.",
           "- **Goles y resultado.** Si los goles etiquetados no dan el resultado guardado, goles, asistencias, conversión y goles recibidos se",
           "  quedan en parcial y dicen que faltan goles por etiquetar.",
           "- **Varios partidos.** Se suman numeradores, denominadores y minutos. Nunca se promedian porcentajes. Lo observado se recorta a lo",
           "  jugado en cada partido antes de sumar: lo visto de más en uno no tapa lo que falta en otro. La tasa sale de los partidos en que se",
           "  puede calcular y dice de cuántos («1 de 2 partidos»).",
           "- **Partidos sin vídeo.** No aportan acciones ni ceros. Si constan minutos jugados en ellos, quedan como no observados.",
           "- **Rol.** Al filtrar por rol cuentan los minutos y las acciones de los ratos en ese rol, también si tuvo dos en el mismo partido.",
           "- **Pases, igual en todas partes.** Cuenta cada evento Pase una vez, aunque sea progresivo, clave y al área. Los centros y los saques",
           "  con el pie cuentan; los de banda no (se puede cambiar en criterios). Un pase desviado vale por cómo acaba. Los eventos de balón",
           "  parado (Córner, Falta…) y la distribución del portero no son pases.",
           "- **Sentido de ataque.** Zonas, direcciones y progresión se calculan con el equipo atacando siempre hacia la derecha.", "",
           "## Estados", "", "| Estado | Significado |", "| --- | --- |", *(f"| `{k}` | {v} |" for k, v in STATUS_DOC), "",
           "## Filtros", "",
           f"- **Zona:** {', '.join(f'{v} (`{k}`)' for k, v in derived.ZONES.items())}.",
           f"- **Marcador:** {', '.join(f'{v} (`{k}`)' for k, v in SCORE_STATES.items())}, reconstruido con los goles y los eventos Marcador.",
           f"- **Presión:** {', '.join(f'{v} (`{k}`)' for k, v in PRESSURES.items())}.", ""]
    for area, label in AREAS.items():
        out += [f"## {label}", ""]
        for m in (m for m in REGISTRY.values() if m.area == area):
            out += [f"### {m.name} · `{m.id}`", "", m.definition, ""]
            rows = [("Unidad", m.unit), ("Numerador", m.numerator), ("Denominador", m.denominator), ("Necesita", "; ".join(m.inputs)), ("Fuente", m.source),
                    ("Filtros", ", ".join(FILTER_LABELS[f] for f in m.filters)),
                    ("Criterios", ", ".join(f"{criteria_mod.DEFAULTS[c].label.lower()} ({_number(criteria_mod.DEFAULTS[c].default)} {criteria_mod.DEFAULTS[c].unit})" for c in m.criteria)),
                    ("Formatos", "" if m.formats == FORMATS else ", ".join(m.formats)), ("Versión", m.version)]
            out += [*(f"- {k}: {v}" for k, v in rows if v), ""]
    return "\n".join(out).rstrip() + "\n"


if __name__ == "__main__":
    print(markdown(), end="")
