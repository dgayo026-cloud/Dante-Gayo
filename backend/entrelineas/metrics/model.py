"""Qué es una métrica: su ficha, lo que devuelve su cálculo y cómo se registra."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any

from ..db import Row
from . import criteria as criteria_mod
from .scope import Coverage, Needs, Scope

AREAS = {
    "exposure": "Exposición", "participation": "Participación", "pass": "Pase", "attack": "Ataque", "defence": "Defensa",
    "goalkeeping": "Portería", "space": "Espacio", "load": "Carga observada", "team": "Equipo", "context": "Contexto", "advanced": "Avanzadas",
}
FORMATS = ("F11", "F7", "sala", "custom")
TIME_FILTERS = ("period", "phase", "score_state", "venue", "rival", "role")
EVENT_FILTERS = (*TIME_FILTERS, "zone", "pressure")
FILTER_LABELS = {"period": "periodo", "phase": "fase", "score_state": "marcador", "venue": "local o visitante", "rival": "rival", "role": "rol",
                 "zone": "zona", "pressure": "presión"}
EVERYONE = ("player", "team", "all")


@dataclass
class Result:
    """Lo que calcula una métrica, antes de decidir su estado."""

    value: float | None
    events: list[Row] = field(default_factory=list)     # muestra que respalda el valor
    tagged: list[Row] | None = None                     # lo que se cuenta, si no son esos eventos: de ahí sale si se etiquetó a mano
    bare: list[Row] = field(default_factory=list)       # secuencias que cuentan y no tienen ninguna jugada: se abre su tramo
    n: int | None = None                                # tamaño de muestra si no son eventos
    numerator: float | None = None
    denominator: float | None = None
    unknown: float | None = None                        # lo que no entra por no conocerse su resultado
    breakdown: list[Row] = field(default_factory=list)
    missing: str | None = None                          # requisito que falta → 'unavailable'
    doubt: str | None = None                            # motivo por el que no puede pasar de 'partial'
    coverage: Coverage | None = None                    # si no sale de lo revisado
    observed: bool = False                              # hubo observación aunque no haya eventos (tiempos, trayectorias)
    exact: bool = False                                 # el valor es completo por sí mismo: no depende de lo revisado

    @property
    def size(self) -> int:
        return self.n if self.n is not None else len(self.events)


Compute = Callable[[Scope], Result]
Select = Callable[[Row, Row], bool]


@dataclass(frozen=True)
class Metric:
    id: str
    area: str
    name: str
    unit: str
    definition: str
    compute: Compute
    numerator: str | None = None
    denominator: str | None = None
    inputs: tuple[str, ...] = ()
    source: str = "Eventos confirmados o corregidos"
    needs: Needs = ()                       # qué hay que haber revisado para darlo por completo
    filters: tuple[str, ...] = EVENT_FILTERS
    criteria: tuple[str, ...] = ()
    roles: tuple[str, ...] = ()             # vacío = todos
    formats: tuple[str, ...] = FORMATS
    higher_is_better: bool | None = None
    subjects: tuple[str, ...] = EVERYONE
    rate: bool = False                      # admite tasa: por 90 o equivalente, o por minuto si mide su propio tiempo
    grows: bool = False                     # sin tasa, pero con más minutos sale más: no se compara entre tiempos distintos
    goals: str | None = None                # 'own' o 'rival': de quién cuenta goles, para contrastarla con el resultado guardado
    select: Select | None = None            # qué propuestas entrarían en el recuento
    declared: bool = False                  # la escribe la persona y no sale del vídeo: vale también en los partidos que no lo tienen
    pool: Select | None = None              # acciones candidatas, antes de clasificarlas; por defecto, las de las familias de `needs`
    version: str = "1"

    def card(self) -> Row:
        """MetricCard de types.ts."""
        return {"id": self.id, "area": self.area, "name": self.name, "definition": self.definition, "unit": self.unit,
                "numerator": self.numerator, "denominator": self.denominator, "inputs": list(self.inputs), "source": self.source,
                "filters": list(self.filters), "version": self.version, "criteria": list(self.criteria), "roles": list(self.roles),
                "formats": list(self.formats), "higher_is_better": self.higher_is_better}


REGISTRY: dict[str, Metric] = {}


def add(metric: Metric) -> None:
    if metric.id in REGISTRY:
        raise ValueError(f"métrica repetida: {metric.id}")
    unknown = set(metric.criteria) - set(criteria_mod.DEFAULTS)
    if metric.area not in AREAS or unknown:
        raise ValueError(f"{metric.id}: área o criterios desconocidos {unknown}")
    REGISTRY[metric.id] = metric


def metric(id: str, area: str, name: str, unit: str, definition: str, **card: Any) -> Callable[[Compute], Compute]:
    def register(func: Compute) -> Compute:
        add(Metric(id, area, name, unit, definition, func, **card))
        return func
    return register


def reviewed_self(*families: str) -> Needs:
    return (("self", families),)


def gaps(what: str, kept: int, total: int, fix: str = "") -> Row:
    """Argumentos de Result cuando parte de la muestra no se puede clasificar. Si es toda, no hay dato."""
    lost = total - kept
    text = f"{what}: {lost} de {total}."
    return {"unknown": lost, "missing": f"{text} {fix}".strip() if lost and not kept else None, "doubt": text if lost and kept else None}


def group(events: Iterable[Row], key: Callable[[Row], str | None], labels: dict[str, str], *, keep_empty: bool = False, other: str = "Sin determinar") -> list[Row]:
    """Desglose por categorías, en el orden de `labels`. Lo que no se puede clasificar va al final con su nombre."""
    found: dict[str, list[Row]] = {k: [] for k in labels}
    for e in events:
        k = key(e)
        found.setdefault(k if k in labels else "unknown", []).append(e)
    return [{"key": k, "label": labels.get(k, other), "value": len(v), "n": len(v), "event_ids": [e["id"] for e in v]}
            for k, v in found.items() if v or (keep_empty and k in labels)]
