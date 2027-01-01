"""Métricas que salen de contar eventos: participación, pase, ataque, defensa, portería, contexto y varias avanzadas."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from math import hypot
from statistics import median
from typing import Any, NamedTuple

from ..db import Row
from . import derived
from .model import EVENT_FILTERS, Metric, Result, add, gaps, group, metric, reviewed_self
from .scope import PHASES, PRESSURES, ROLES, SCORE_STATES, Scope, goals, same_moment, seconds_between

PASS_RESULTS = {"success": "Completados", "intercepted": "Interceptados", "incomplete": "Imprecisos", "out": "Fuera"}
DUEL_RESULTS = {"success": "Ganados", "fail": "Perdidos"}
SHOT_RESULTS = {"goal": "Gol", "saved": "Parado", "blocked": "Bloqueado", "off_target": "Fuera", "post": "Poste"}
ON_TARGET = ("goal", "saved")
BODY = {"facing": "De cara", "half_turn": "Perfilado", "back": "De espaldas"}
BODY_PARTS = {"right": "Pie derecho", "left": "Pie izquierdo", "head": "Cabeza", "other": "Otra"}
DIRECTIONS = {"forward": "Adelante", "side": "Lateral", "back": "Atrás"}
LENGTHS = {"short": "Corto", "medium": "Medio", "long": "Largo"}
PASS_CRITERIA = ("pass_count_crosses", "pass_count_restarts", "pass_count_throw_ins")
TOUCH_FAMILIES = ("participation", "pass", "attack", "defence")
PLACE_IT = "Marca dónde ocurre en el campo, o el dato a mano en el evento, y el sentido de ataque de cada parte."
NO_DIMS = "Falta declarar el largo y el ancho reales del campo. Sin ellos no hay metros."

Test = Callable[[Row, Row], bool]


class Asks(NamedTuple):
    base: Test          # acciones a las que se les hace la pregunta
    key: str            # atributo con la respuesta
    without: str        # cómo se llaman las que no la tienen


# ── Reglas compartidas ───────────────────────────────────────────────────────────────────────


def is_pass(e: Row, c: Row) -> bool:
    """La única definición de intento de pase de la aplicación."""
    if e["type"] != "pass":
        return False
    restart = e["attrs"].get("restart") or "none"
    if restart == "throw_in":
        return c["pass_count_throw_ins"]
    if e["attrs"].get("cross") and not c["pass_count_crosses"]:
        return False
    return restart == "none" or c["pass_count_restarts"]


def is_penalty(e: Row) -> bool:
    return e["type"] == "penalty" or (e["type"] == "shot" and e["attrs"].get("restart") == "penalty")


def is_shot(e: Row, _: Row | None = None) -> bool:
    """Tiros de juego o de falta. Los penaltis van aparte."""
    return e["type"] == "shot" and not is_penalty(e)


def of_type(*types: str) -> Test:
    return lambda e, _: e["type"] in types


def ok(e: Row) -> bool:
    return e["outcome"] == "success"


def known(e: Row) -> bool:
    return e["outcome"] not in (None, "unknown")


def unresolved(out: Result, pool: list[Row]) -> Result:
    """El mismo resultado, salvo que ninguna de las acciones que contarían según cómo acaben lo tenga apuntado: eso no es un cero, es que no se sabe.
    Las acciones que devuelve son las que faltan por completar."""
    if out.missing or not pool or any(known(e) for e in pool):
        return out
    blank = [e for e in pool if e["outcome"] is None]
    text = f"Sin resultado apuntado: {len(blank)} de {len(pool)}. Ponlo en cada jugada." if blank else f"No se ve el resultado: {len(pool)} de {len(pool)}."
    return replace(out, missing=text, events=blank or pool, n=0)


def marked(key: str, *values: Any) -> Test:
    return lambda e, _: e["attrs"].get(key) in (values or (True,))


def outcome_groups(events: list[Row], labels: dict[str, str]) -> list[Row]:
    return group(events, lambda e: e["outcome"], labels, other="Sin resultado conocido")


# ── Formas de métrica ────────────────────────────────────────────────────────────────────────


def count(id: str, area: str, name: str, definition: str, select: Test, families: tuple[str, ...], *, unit: str = "acciones",
          split: Callable[[Row], str | None] | None = None, labels: dict[str, str] | None = None, maybe: Test | None = None, asks: Asks | None = None, **card: Any) -> None:
    """Recuento de eventos, con desglose opcional. `maybe`: acciones que contarían si se supiera su resultado.

    `asks`: la pregunta que hay que haber contestado en cada acción. Una sin contestar no es un «no», y una en que «No se ve», tampoco:
    rebajan el dato a parcial y, si son todas, no hay dato, y las acciones que devuelve son las que faltan por contestar."""
    def compute(s: Scope) -> Result:
        found = [e for e in s.mine if select(e, s.criteria)]
        rows = group(found, split, labels) if split and labels else []
        could = [e for e in s.mine if maybe(e, s.criteria)] if maybe else []
        unknown = sum(1 for e in could if not known(e)) if maybe else None
        out = Result(len(found), found, numerator=len(found), breakdown=rows, unknown=unknown)
        if asks:
            pool = [e for e in s.mine if asks.base(e, s.criteria)]
            blank, unseen = ([e for e in pool if e["attrs"].get(asks.key) == answer] for answer in (None, "unknown"))
            lost = len(blank) + len(unseen)
            text = " ".join(f"{what}: {len(x)} de {len(pool)}." for what, x in ((asks.without, blank), ("No se ve", unseen)) if x)
            out.unknown = lost + (unknown or 0)
            if lost and lost == len(pool):
                out.missing = f"{text} Contéstalo en cada jugada." if blank else text
                out.events, out.n = blank or unseen, 0
            else:
                out.doubt = text or None
        return unresolved(out, could)

    add(Metric(id, area, name, unit, definition, compute, needs=reviewed_self(*families), rate=True, select=select, pool=maybe or (asks.base if asks else select),
               **{"inputs": ("eventos etiquetados",), **card}))


def share(id: str, area: str, name: str, definition: str, base: Test, won: Callable[[Row], bool], families: tuple[str, ...], *,
          is_known: Callable[[Row], bool] = known, labels: dict[str, str] | None = None, split: Callable[[Row], str | None] = lambda e: e["outcome"], **card: Any) -> None:
    """Porcentaje: favorables ÷ con resultado conocido. Los desconocidos se enseñan aparte."""
    def compute(s: Scope) -> Result:
        pool = [e for e in s.mine if base(e, s.criteria)]
        sure = [e for e in pool if is_known(e)]
        hits = sum(1 for e in sure if won(e))
        return Result(100 * hits / len(sure) if sure else None, sure, numerator=hits, denominator=len(sure), unknown=len(pool) - len(sure),
                      breakdown=group(pool, split, labels, other="Sin resultado conocido") if labels else [])

    add(Metric(id, area, name, "%", definition, compute, needs=reviewed_self(*families), select=base, pool=base, **{"inputs": ("eventos con resultado",), **card}))


def flagged(id: str, area: str, name: str, definition: str, base: Test, key: str, families: tuple[str, ...], labels: dict[str, str], **card: Any) -> None:
    """Acciones logradas con un atributo que sale de las coordenadas o se marca a mano.

    Las que no tienen ni ubicación ni marca no se pueden clasificar: rebajan el dato a parcial, y si son todas no hay dato.
    """
    def select(e: Row, c: Row) -> bool:
        return base(e, c) and e["derived"].get(key) is True

    def compute(s: Scope) -> Result:
        pool = [e for e in s.mine if base(e, s.criteria)]
        yes = [e for e in pool if e["derived"].get(key) is True]
        blind = [e for e in pool if e["derived"].get(key) is None]
        done = [e for e in yes if ok(e)]
        reach = gaps("Acciones sin ubicación ni marca a mano", len(pool) - len(blind), len(pool), PLACE_IT)
        reach["unknown"] += sum(1 for e in yes if not known(e))
        rows = [{"key": "attempted", "label": "Intentos", "value": len(yes), "n": len(yes), "event_ids": [e["id"] for e in yes]}, *outcome_groups(yes, labels)]
        return unresolved(Result(len(done), done, numerator=len(done), breakdown=rows if yes else [], **reach), yes)

    add(Metric(id, area, name, "acciones", definition, compute, needs=reviewed_self(*families), rate=True, select=select, pool=base, higher_is_better=True,
               **{"inputs": ("inicio y fin de la acción, o marca a mano", "sentido de ataque"), **card}))


# ── Participación ────────────────────────────────────────────────────────────────────────────


def touch_types(s: Scope) -> dict[str, int]:
    """Tipos con contacto con el balón, incluidos los de los vocabularios propios, con su puesto en la paleta."""
    from ..domain import taxonomy

    definitions = taxonomy.for_project(s.conn, s.parts[0].match["project_id"]) if s.parts else [taxonomy.base()]
    return {x: i for i, x in enumerate(dict.fromkeys(t["id"] for d in definitions for t in d["types"] if t.get("touch")))}


def _touches(s: Scope) -> list[Row]:
    types = touch_types(s)
    return [e for e in s.mine if e["type"] in types]


def _chains(events: list[Row], gap_s: float) -> list[list[Row]]:
    """Agrupa acciones seguidas del mismo jugador separadas menos de `gap_s`, aunque haya otras en medio.

    La primera de cada grupo es la jugada que se abre: así la cifra y los vídeos que enseña son los mismos."""
    chains: list[list[Row]] = []
    last: dict[tuple, list[Row]] = {}
    for e in sorted(events, key=lambda e: (e["match_id"], e["clock"]["period_id"], e["clock"]["period_s"] or 0.0)):
        who = (e["match_id"], e["player_id"] or e["team_id"])
        chain = last.get(who)
        end = seconds_between(chain[-1], e) if chain else None
        if end is not None and end - ((chain[-1]["t_end"] or chain[-1]["t"]) - chain[-1]["t"]) <= gap_s:
            chain.append(e)
        else:
            last[who] = chain = [e]
            chains.append(chain)
    return chains


@metric("touches", "participation", "Toques confirmados", "toques",
        "Momentos etiquetados en que el jugador toca el balón (recepción, control, pase, conducción, tiro, recuperación…). Dos etiquetas casi simultáneas son un toque. No es el número real de contactos: solo lo etiquetado.",
        inputs=("eventos con balón",), needs=reviewed_self(*TOUCH_FAMILIES), rate=True, criteria=("same_touch_s",))
def _touch_count(s: Scope) -> Result:
    chains = _chains(_touches(s), s.criteria["same_touch_s"])
    found = [chain[0] for chain in chains]
    # Un toque con dos etiquetas va aparte («Recepción y pase»): así el desglose suma los toques y no se confunde con el total de pases.
    order = touch_types(s)
    kinds = {chain[0]["id"]: {e["type"]: e["type_label"] for e in sorted(chain, key=lambda e: (e["type"] == "loss", order[e["type"]]))} for chain in chains}
    names = {"+".join(k): " y ".join(filter(None, (", ".join([*k.values()][:-1]), [*k.values()][-1]))).capitalize() for k in kinds.values()}
    return Result(len(found), found, numerator=len(found), breakdown=group(found, lambda e: "+".join(kinds[e["id"]]), names))


@metric("interventions", "participation", "Intervenciones", "intervenciones",
        "Jugadas en que participa con balón: toques seguidos del mismo jugador con una pausa corta entre ellos cuentan como una sola.",
        inputs=("eventos con balón",), needs=reviewed_self(*TOUCH_FAMILIES), rate=True, criteria=("intervention_gap_s",))
def _interventions(s: Scope) -> Result:
    found = [chain[0] for chain in _chains(_touches(s), s.criteria["intervention_gap_s"])]
    return Result(len(found), found, numerator=len(found))


count("receptions", "participation", "Recepciones", "Balones recibidos y etiquetados como Recepción, se controlen o no.", of_type("reception"), ("participation",),
      unit="recepciones", split=lambda e: e["attrs"].get("body"), labels=BODY)
share("reception_control_pct", "participation", "Recepciones controladas", "Recepciones logradas entre las que tienen resultado conocido.",
      of_type("reception"), ok, ("participation",), labels={"success": "Controladas", "fail": "No controladas"},
      numerator="Recepciones logradas", denominator="Recepciones con resultado conocido", higher_is_better=True)
count("receptions_half_turn", "participation", "Recepciones perfiladas", "Recepciones con orientación corporal Perfilado, marcada a mano.",
      lambda e, _: e["type"] == "reception" and e["attrs"].get("body") == "half_turn", ("participation",), unit="recepciones", inputs=("orientación corporal marcada",), higher_is_better=True,
      asks=Asks(of_type("reception"), "body", "Recepciones sin orientación corporal marcada"))
count("receptions_under_pressure", "participation", "Recepciones bajo presión", "Recepciones con presión Cercana o Encima, marcada a mano.",
      lambda e, _: e["type"] == "reception" and e["attrs"].get("pressure") in ("near", "tight"), ("participation",), unit="recepciones", inputs=("presión marcada",),
      split=lambda e: e["attrs"].get("pressure"), labels={"near": "Cercana", "tight": "Encima"}, asks=Asks(of_type("reception"), "pressure", "Recepciones sin presión marcada"))
share("scan_pct", "participation", "Mira antes de recibir", "Recepciones en que marcaste que miró por encima del hombro, entre las que se ve si lo hizo. Es revisión de vídeo hecha a mano, no una medición.",
      of_type("reception"), lambda e: e["attrs"]["scan"] == "yes", ("participation",), is_known=lambda e: e["attrs"].get("scan") in ("yes", "no"),
      split=lambda e: e["attrs"].get("scan"), labels={"yes": "Miró", "no": "No miró"}, numerator="Recepciones con mirada previa", denominator="Recepciones en que se ve",
      inputs=("«Miró por encima del hombro» marcado",), higher_is_better=True)
share("turn_pct", "participation", "Gira al recibir", "Recepciones en que giró, entre las que tienen contestado si giró. Las que marcaste «No se ve» van aparte.",
      of_type("reception"), lambda e: e["attrs"]["turned"] is True, ("participation",), is_known=lambda e: isinstance(e["attrs"].get("turned"), bool),
      split=lambda e: str(e["attrs"].get("turned")), labels={"True": "Giró", "False": "No giró"},
      numerator="Recepciones con giro", denominator="Recepciones en que se sabe si giró", inputs=("«Giró» contestado",))
count("carries", "participation", "Conducciones", "Conducciones etiquetadas.", of_type("carry"), ("participation",), unit="conducciones",
      split=lambda e: e["outcome"], labels={"success": "Logradas", "fail": "Falladas"})
count("turns", "participation", "Giros", "Giros con balón etiquetados, con su resultado.", of_type("turn"), ("participation",), unit="giros",
      split=lambda e: e["outcome"], labels={"success": "Logrados", "fail": "Fallados"})
count("supports", "participation", "Apoyos", "Apoyos sin balón etiquetados.", of_type("support"), ("participation",), unit="apoyos",
      split=lambda e: str(e["attrs"].get("between_lines")), labels={"True": "Entre líneas", "False": "Otros"})
count("runs", "participation", "Desmarques", "Desmarques etiquetados.", of_type("run"), ("participation",), unit="desmarques",
      split=lambda e: e["attrs"].get("target"), labels={"feet": "Al pie", "space": "Al espacio"})
count("losses", "participation", "Pérdidas", "Eventos Pérdida. Un pase fallado no suma aquí si no lo marcas también como pérdida.", of_type("loss"), ("participation",),
      unit="pérdidas", split=lambda e: e["derived"].get("zone"), labels=derived.THIRDS, higher_is_better=False)
count("dangerous_losses", "participation", "Pérdidas peligrosas", "Pérdidas que marcaste como peligrosas.",
      lambda e, _: e["type"] == "loss" and e["attrs"].get("danger") is True, ("participation",), unit="pérdidas", inputs=("«Peligrosa» marcado",), higher_is_better=False,
      asks=Asks(of_type("loss"), "danger", "Pérdidas sin decir si fueron peligrosas"))


# ── Pase ─────────────────────────────────────────────────────────────────────────────────────

PASS_NOTE = "Cuenta cada evento Pase una vez, tenga los atributos que tenga. Centros y saques con el pie incluidos; saques de banda no, salvo que lo cambies en criterios."
count("passes", "pass", "Pases intentados", PASS_NOTE, is_pass, ("pass",), unit="pases", split=lambda e: e["outcome"], labels=PASS_RESULTS, criteria=PASS_CRITERIA)
count("passes_completed", "pass", "Pases completados", f"Pases que llegan a un compañero. {PASS_NOTE}", lambda e, c: is_pass(e, c) and ok(e), ("pass",), unit="pases",
      criteria=PASS_CRITERIA, higher_is_better=True, maybe=is_pass)
share("pass_pct", "pass", "Pases completados %", f"Completados entre intentos con resultado conocido. Un pase desviado vale por cómo acaba. {PASS_NOTE}", is_pass, ok, ("pass",),
      labels=PASS_RESULTS, numerator="Pases completados", denominator="Pases con resultado conocido", criteria=PASS_CRITERIA, higher_is_better=True)
share("pass_pressure_pct", "pass", "Pases completados bajo presión %", "Lo mismo, solo en pases con presión Cercana o Encima marcada.",
      lambda e, c: is_pass(e, c) and e["attrs"].get("pressure") in ("near", "tight"), ok, ("pass",), labels=PASS_RESULTS,
      numerator="Pases completados bajo presión", denominator="Pases bajo presión con resultado conocido", inputs=("presión marcada", "resultado"), criteria=PASS_CRITERIA, higher_is_better=True)

for _id, _name, _key, _text, _criteria in (
    ("passes_progressive", "Pases progresivos", "progressive", "Pases completados que acercan el balón a la portería rival lo que fija el criterio según el tercio de salida. Siguen siendo un solo pase.",
     ("progressive_own_third", "progressive_middle_third", "progressive_final_third", "progressive_min_fraction")),
    ("passes_switch", "Cambios de orientación", "switch", "Pases completados que cruzan el campo a lo ancho.", ("switch_min_width",)),
    ("passes_final_third", "Pases al último tercio", "final_third", "Pases completados que empiezan fuera del último tercio y acaban en él.", ("third_final_start",)),
    ("passes_into_box", "Pases al área", "into_box", "Pases completados que empiezan fuera del área rival y acaban dentro.", ()),
):
    flagged(_id, "pass", _name, _text, is_pass, _key, ("pass",), PASS_RESULTS, criteria=(*_criteria, *PASS_CRITERIA))

for _id, _name, _key, _asked, _text in (
    ("passes_vertical", "Pases verticales", "vertical", "Vertical", "Pases completados que marcaste como verticales."),
    ("passes_line_break", "Pases que rompen línea", "line_break", "Rompe línea rival", "Pases completados que marcaste como «Rompe línea rival». Solo a mano: exige ver la línea rival en el vídeo y que el pase la cruce entre dos jugadores."),
    ("passes_key", "Pases clave", "key", "Clave", "Pases completados que marcaste como clave porque la acción acaba en tiro."),
):
    count(_id, "pass", _name, _text, lambda e, c, k=_key: is_pass(e, c) and ok(e) and e["attrs"].get(k) is True, ("pass",), unit="pases",
          inputs=(f"«{_name}» marcado a mano",), criteria=PASS_CRITERIA, higher_is_better=True, maybe=lambda e, c, k=_key: is_pass(e, c) and e["attrs"].get(k) is not False,
          asks=Asks(lambda e, c: is_pass(e, c) and ok(e), _key, f"Pases completados sin contestar «{_asked}»"))
share("cross_pct", "pass", "Centros completados %", "Centros que toca un compañero entre los de resultado conocido.", lambda e, _: e["type"] == "pass" and e["attrs"].get("cross") is True, ok, ("pass",),
      labels=PASS_RESULTS, numerator="Centros completados", denominator="Centros con resultado conocido", inputs=("«Centro» marcado", "resultado"), higher_is_better=True)
share("pass_forward_pct", "pass", "Pases hacia delante %", "Pases hacia delante entre los que tienen dirección conocida, se completen o no.", is_pass, lambda e: e["derived"]["direction"] == "forward", ("pass",),
      is_known=lambda e: e["derived"].get("direction") is not None, split=lambda e: e["derived"].get("direction"), labels=DIRECTIONS,
      numerator="Pases hacia delante", denominator="Pases con dirección conocida", inputs=("inicio y fin del pase, o dirección marcada",), criteria=("direction_angle_deg", *PASS_CRITERIA))


@metric("pass_length", "pass", "Longitud de pase", "m", "Mediana de la longitud de los pases con inicio y fin marcados. Solo con las medidas reales del campo.",
        inputs=("inicio y fin del pase", "largo y ancho reales del campo"), needs=reviewed_self("pass"), criteria=("short_pass_length", "long_pass_length", *PASS_CRITERIA))
def _pass_length(s: Scope) -> Result:
    pool = [e for e in s.mine if is_pass(e, s.criteria)]
    if pool and not all(p.dims_known for p in s.parts):
        return Result(None, missing=NO_DIMS)
    placed = [e for e in pool if e["field_x"] is not None and e["field_end_x"] is not None]
    value = median(hypot(e["field_end_x"] - e["field_x"], e["field_end_y"] - e["field_y"]) for e in placed) if placed else None
    return Result(value, placed, breakdown=group(placed, lambda e: e["derived"].get("length"), LENGTHS, other="Sin sentido de ataque"),
                  **gaps("Pases sin inicio y fin marcados en el campo", len(placed), len(pool)))


@metric("pass_destinations", "pass", "Destino de los pases", "pases", "Pases con final conocido, según el tercio y el carril donde acaban.",
        inputs=("fin del pase", "sentido de ataque"), needs=reviewed_self("pass"), rate=True, criteria=("third_own_end", "third_final_start", "lane_outer", "lane_half", *PASS_CRITERIA))
def _pass_destinations(s: Scope) -> Result:
    pool = [e for e in s.mine if is_pass(e, s.criteria)]
    placed = [e for e in pool if e["attack_end_x"] is not None]

    def end_third(e: Row) -> str:
        return derived.third(e["attack_end_x"], s.part_of(e).dims[0], s.criteria)
    return Result(len(placed), placed, breakdown=group(placed, end_third, derived.THIRDS) + group(placed, lambda e: e["derived"].get("end_lane"), derived.LANES),
                  **gaps("Pases sin final marcado o sin sentido de ataque", len(placed), len(pool), PLACE_IT))


def receivers(e: Row) -> list[Row]:
    return [p for p in e["participants"] if p["role"] == "receiver"]


@metric("pass_receivers", "pass", "Receptores frecuentes", "receptores", "Compañeros distintos que recibieron sus pases completados, y cuántos cada uno.",
        inputs=("receptor marcado en el pase",), needs=reviewed_self("pass"), grows=True, criteria=PASS_CRITERIA)
def _pass_receivers(s: Scope) -> Result:
    pool = [e for e in s.mine if is_pass(e, s.criteria)]
    done = [e for e in pool if ok(e)]
    named = [e for e in done if receivers(e)]
    names = {receivers(e)[0]["player_id"]: receivers(e)[0].get("player_name") or "Sin nombre" for e in named}
    rows = sorted(group(named, lambda e: receivers(e)[0]["player_id"], names), key=lambda r: (-r["n"], r["label"]))
    return unresolved(Result(len(names), named, breakdown=rows, **gaps("Pases completados sin receptor", len(named), len(done), "Añádelo en el evento.")), pool)


# ── Ataque ───────────────────────────────────────────────────────────────────────────────────

count("shots", "attack", "Tiros", "Tiros sin contar penaltis, que van aparte.", is_shot, ("attack",), unit="tiros", split=lambda e: e["outcome"], labels=SHOT_RESULTS)
count("shots_on_target", "attack", "Tiros a puerta", "Tiros que acaban en gol o en parada. Poste y bloqueado no son a puerta. Sin penaltis.",
      lambda e, _: is_shot(e) and e["outcome"] in ON_TARGET, ("attack",), unit="tiros", split=lambda e: e["outcome"], labels=SHOT_RESULTS, higher_is_better=True, maybe=is_shot)
count("shots_blocked", "attack", "Tiros bloqueados", "Tiros que tapa un rival de campo.", lambda e, _: is_shot(e) and e["outcome"] == "blocked", ("attack",), unit="tiros", maybe=is_shot)


def goal_origin(e: Row) -> str:
    if is_penalty(e):
        return "penalty"
    return "set_piece" if e["attrs"].get("restart") not in (None, "none") else "open"


ORIGINS = {"open": "Juego abierto", "set_piece": "Balón parado", "penalty": "Penalti"}


@metric("goals", "attack", "Goles", "goles", "Tiros y penaltis con resultado Gol. El mismo penalti etiquetado como Tiro y como Penalti cuenta una vez. Los goles en propia puerta se registran con un evento Marcador y no suman aquí.",
        inputs=("tiros con resultado",), needs=reviewed_self("attack"), rate=True, goals="own", higher_is_better=True, select=lambda e, _: e["type"] in ("shot", "penalty") and e["outcome"] == "goal")
def _goals(s: Scope) -> Result:
    found, pool = [g for p in s.parts for g in goals(p.mine)], [e for e in s.mine if e["type"] in ("shot", "penalty")]
    return unresolved(Result(len(found), found, numerator=len(found), breakdown=group(found, goal_origin, ORIGINS), unknown=sum(1 for e in pool if not known(e))), pool)


@metric("penalties", "attack", "Penaltis lanzados", "penaltis", "Penaltis etiquetados como Penalti o como Tiro con saque de penalti. Van fuera de tiros, puntería y conversión.",
        inputs=("eventos etiquetados",), needs=(("self", ("attack", "set_piece")),), rate=True, select=lambda e, _: is_penalty(e))
def _penalties(s: Scope) -> Result:
    found: list[Row] = []
    for e in sorted((e for e in s.mine if is_penalty(e)), key=lambda e: e["type"] != "shot"):
        if not any(same_moment(e, other, 5.0) and e["player_id"] in (None, other["player_id"]) for other in found):
            found.append(e)
    return Result(len(found), found, numerator=len(found), breakdown=outcome_groups(found, SHOT_RESULTS))


@metric("assists", "attack", "Asistencias", "asistencias", "Pases marcados como asistencia, más los goles en que figura como asistente si su pase no está marcado.",
        inputs=("«Asistencia» en el pase o asistente en el gol",), needs=reviewed_self("pass", "attack"), rate=True, goals="own", criteria=("assist_window_s",), higher_is_better=True)
def _assists(s: Scope) -> Result:
    found = [e for e in s.mine if e["type"] == "pass" and e["attrs"].get("assist") is True]
    # El gol dice quién asistió, no desde dónde: con filtro de zona o presión solo valen los pases.
    for part in s.parts if not (s.query.get("zone") or s.query.get("pressure")) else []:
        for goal in goals(part.team_events if part.team_id else part.mine):
            for who in (p["player_id"] for p in goal["participants"] if p["role"] == "assist"):
                if part.player_id not in (None, who):
                    continue
                same = any(a["player_id"] == who and (gap := seconds_between(a, goal)) is not None and 0 <= gap <= s.criteria["assist_window_s"] for a in found)
                if not same:
                    found.append(goal)
    return Result(len(found), found, numerator=len(found))


count("dribbles", "attack", "Regates", "Regates intentados.", of_type("dribble"), ("attack",), unit="regates", split=lambda e: e["outcome"], labels={"success": "Logrados", "fail": "Fallados"})
share("dribble_pct", "attack", "Regates logrados %", "Regates logrados entre los de resultado conocido.", of_type("dribble"), ok, ("attack",), labels={"success": "Logrados", "fail": "Fallados"},
      numerator="Regates logrados", denominator="Regates con resultado conocido", higher_is_better=True)


@metric("box_entries", "attack", "Entradas al área con balón", "entradas", "Conducciones que acaban dentro del área rival empezando fuera y eventos Llegada al área. Los pases al área se cuentan en su propia métrica.",
        inputs=("fin de la conducción o evento Llegada al área",), needs=reviewed_self("participation", "attack"), rate=True, criteria=("intervention_gap_s",), higher_is_better=True)
def _box_entries(s: Scope) -> Result:
    carries = [e for e in s.mine if e["type"] == "carry"]
    found = [e for e in carries if e["derived"].get("into_box") is True]
    for e in (e for e in s.mine if e["type"] == "box_entry"):
        if not any(o["player_id"] == e["player_id"] and same_moment(o, e, s.criteria["intervention_gap_s"]) for o in found):
            found.append(e)
    blind = sum(1 for e in carries if e["derived"].get("into_box") is None)
    return Result(len(found), found, numerator=len(found), breakdown=group(found, lambda e: e["type"], {"carry": "En conducción", "box_entry": "Llegada marcada"}),
                  doubt=f"Conducciones sin final marcado, que no se sabe si entran en el área: {blind}." if blind else None)


count("chances", "attack", "Ocasiones", "Ocasiones etiquetadas a criterio de quien revisa.", of_type("chance"), ("attack",), unit="ocasiones", higher_is_better=True)
count("second_balls", "attack", "Segundas jugadas", "Segundas jugadas etiquetadas, con su resultado.", of_type("second_ball", "set_second_play"), ("attack", "set_piece"), unit="jugadas",
      split=lambda e: e["outcome"], labels={"success": "Ganadas", "fail": "Perdidas"})


# ── Defensa ──────────────────────────────────────────────────────────────────────────────────

count("recoveries", "defence", "Recuperaciones", "Eventos Recuperación. Una intercepción va aparte: si también recuperó el balón, etiqueta las dos cosas.", of_type("recovery"), ("defence",),
      unit="recuperaciones", split=lambda e: e["derived"].get("zone"), labels=derived.THIRDS, higher_is_better=True)


@metric("recoveries_opp_half", "defence", "Recuperaciones en campo rival", "recuperaciones", "Recuperaciones más allá de la línea de medio campo, según el sentido de ataque.",
        inputs=("ubicación", "sentido de ataque"), needs=reviewed_self("defence"), rate=True, higher_is_better=True)
def _recoveries_opp_half(s: Scope) -> Result:
    pool = [e for e in s.mine if e["type"] == "recovery"]
    placed = [e for e in pool if e["attack_x"] is not None]
    found = [e for e in placed if s.part_of(e).zone_match(e, "opp_half")]
    return Result(len(found), found, numerator=len(found), **gaps("Recuperaciones sin ubicación o sin sentido de ataque", len(placed), len(pool), PLACE_IT))


count("interceptions", "defence", "Intercepciones", "Pases rivales que corta.", of_type("interception"), ("defence",), unit="intercepciones", higher_is_better=True)
count("tackles", "defence", "Entradas", "Entradas etiquetadas.", of_type("tackle"), ("defence",), unit="entradas", split=lambda e: e["outcome"], labels=DUEL_RESULTS)
share("tackle_pct", "defence", "Entradas ganadas %", "Entradas logradas entre las de resultado conocido.", of_type("tackle"), ok, ("defence",), labels=DUEL_RESULTS,
      numerator="Entradas logradas", denominator="Entradas con resultado conocido", higher_is_better=True)
count("duels", "defence", "Duelos disputados", "Duelos etiquetados a nombre del jugador. Los que figuran a nombre del rival no se duplican.", of_type("duel"), ("defence",), unit="duelos",
      split=lambda e: e["attrs"].get("duel_kind"), labels={"ground": "Por bajo", "aerial": "Aéreos"})
share("duel_pct", "defence", "Duelos ganados %", "Duelos ganados entre los de resultado conocido.", of_type("duel"), ok, ("defence",), labels=DUEL_RESULTS,
      numerator="Duelos ganados", denominator="Duelos con resultado conocido", higher_is_better=True)
count("pressures", "defence", "Presiones observadas", "Presiones etiquetadas, con su resultado.", of_type("pressing"), ("defence",), unit="presiones",
      split=lambda e: e["outcome"], labels={"forced_loss": "Forzó pérdida", "forced_back": "Obligó a retroceder", "beaten": "Superada"})


@metric("forced_losses", "defence", "Pérdidas forzadas", "pérdidas", "Eventos Pérdida forzada y presiones con resultado Forzó pérdida. Si etiquetas las dos en la misma acción, cuenta una.",
        inputs=("eventos etiquetados",), needs=reviewed_self("defence"), rate=True, criteria=("intervention_gap_s",), higher_is_better=True)
def _forced_losses(s: Scope) -> Result:
    found = [e for e in s.mine if e["type"] == "forced_loss"]
    for e in (e for e in s.mine if e["type"] == "pressing" and e["outcome"] == "forced_loss"):
        end = (e["t_end"] or e["t"]) - e["t"]
        if not any(o["player_id"] == e["player_id"] and (gap := seconds_between(e, o)) is not None and -s.criteria["intervention_gap_s"] <= gap <= end + s.criteria["intervention_gap_s"]
                   for o in found if o["type"] == "forced_loss"):
            found.append(e)
    return Result(len(found), found, numerator=len(found))


count("clearances", "defence", "Despejes", "Despejes etiquetados.", of_type("clearance"), ("defence",), unit="despejes")
count("blocks", "defence", "Bloqueos", "Tiros o centros rivales que tapa.", of_type("block"), ("defence",), unit="bloqueos")
count("covers", "defence", "Coberturas", "Coberturas etiquetadas.", of_type("cover"), ("defence",), unit="coberturas")
count("fouls", "defence", "Faltas cometidas", "Faltas cometidas, con la tarjeta si se marcó.", of_type("foul"), ("defence",), unit="faltas", higher_is_better=False,
      split=lambda e: e["attrs"].get("card") or "none", labels={"none": "Sin tarjeta", "yellow": "Con amarilla", "red": "Con roja"})
count("fouls_won", "defence", "Faltas recibidas", "Faltas que le hacen.", of_type("foul_won"), ("defence",), unit="faltas")


# ── Portería ─────────────────────────────────────────────────────────────────────────────────

GK = {"roles": ("goalkeeper",)}
RIVAL_SHOTS = (("rival", ("attack",)),)


@metric("shots_faced", "goalkeeping", "Tiros a puerta recibidos", "tiros", "Tiros y penaltis del rival que acaban en gol o parada mientras está en el campo. Hay que etiquetar los tiros del rival.",
        inputs=("tiros del rival con resultado",), needs=RIVAL_SHOTS, subjects=("player", "team"), filters=("period", "phase", "score_state", "venue", "rival"), rate=True, goals="rival", **GK)
def _shots_faced(s: Scope) -> Result:
    found = []
    for part in s.parts:
        found += [e for e in part.rival_events if e["type"] == "shot" and e["outcome"] in ON_TARGET]
        found += [e for e in part.rival_events if e["type"] == "penalty" and e["outcome"] in ON_TARGET and not any(same_moment(e, o, 5.0) for o in found)]
    pool = [e for e in s.pooled("rival_events") if e["type"] in ("shot", "penalty")]
    return unresolved(Result(len(found), found, numerator=len(found), breakdown=outcome_groups(found, SHOT_RESULTS), unknown=sum(1 for e in pool if not known(e))), pool)


count("saves", "goalkeeping", "Paradas", "Paradas etiquetadas. Las que no tienen resultado cuentan como parada; las falladas no.", lambda e, _: e["type"] == "save" and e["outcome"] != "fail",
      ("goalkeeping",), unit="paradas", higher_is_better=True, **GK)


@metric("save_pct", "goalkeeping", "Paradas %", "%", "Paradas entre paradas más goles recibidos mientras está en el campo. Incluye penaltis.",
        numerator="Paradas", denominator="Paradas + goles recibidos", inputs=("paradas", "goles del rival"), needs=(("self", ("goalkeeping",)), *RIVAL_SHOTS),
        subjects=("player", "team"), filters=("period", "phase", "score_state", "venue", "rival"), goals="rival", higher_is_better=True, **GK)
def _save_pct(s: Scope) -> Result:
    saved = [e for e in s.mine if e["type"] == "save" and e["outcome"] != "fail"]
    conceded = [g for p in s.parts for g in goals(p.rival_events)]
    total = len(saved) + len(conceded)
    return Result(100 * len(saved) / total if total else None, [*saved, *conceded], numerator=len(saved), denominator=total,
                  breakdown=[{"key": "saved", "label": "Paradas", "value": len(saved), "n": len(saved), "event_ids": [e["id"] for e in saved]},
                             {"key": "conceded", "label": "Goles recibidos", "value": len(conceded), "n": len(conceded), "event_ids": [e["id"] for e in conceded]}] if total else [])


count("claims", "goalkeeping", "Centros interceptados", "Centros que atrapa o despeja el portero.", of_type("claim"), ("goalkeeping",), unit="acciones", split=lambda e: e["outcome"], labels={"success": "Logrados", "fail": "Fallados"}, **GK)
count("sweeps", "goalkeeping", "Salidas", "Salidas del portero fuera de su portería.", of_type("sweep"), ("goalkeeping",), unit="salidas", split=lambda e: e["outcome"], labels={"success": "Logradas", "fail": "Falladas"}, **GK)
count("gk_distribution", "goalkeeping", "Distribuciones", "Saques y pases etiquetados como Distribución del portero. No suman en pases.", of_type("gk_distribution"), ("goalkeeping",), unit="acciones",
      split=lambda e: e["derived"].get("length"), labels=LENGTHS, criteria=("short_pass_length", "long_pass_length"), **GK)
share("gk_distribution_pct", "goalkeeping", "Distribución completada %", "Distribuciones que llegan a un compañero entre las de resultado conocido.", of_type("gk_distribution"), ok, ("goalkeeping",),
      labels=PASS_RESULTS, numerator="Distribuciones completadas", denominator="Distribuciones con resultado conocido", higher_is_better=True, **GK)


# ── Avanzadas ────────────────────────────────────────────────────────────────────────────────

count("receptions_between_lines", "advanced", "Recepciones entre líneas", "Recepciones que marcaste entre líneas. Solo a mano: hay que ver las dos líneas rivales.",
      lambda e, _: e["type"] == "reception" and e["attrs"].get("between_lines") is True, ("participation",), unit="recepciones", inputs=("«Entre líneas» marcado",), higher_is_better=True,
      asks=Asks(of_type("reception"), "between_lines", "Recepciones sin contestar «Entre líneas»"))
count("receptions_behind_defence", "advanced", "Recepciones a espaldas de la defensa", "Recepciones que marcaste a espaldas de la defensa. Solo a mano: hay que ver la última línea rival.",
      lambda e, _: e["type"] == "reception" and e["attrs"].get("behind_defence") is True, ("participation",), unit="recepciones", inputs=("«A espaldas de la defensa» marcado",), higher_is_better=True,
      asks=Asks(of_type("reception"), "behind_defence", "Recepciones sin contestar «A espaldas de la defensa»"))
flagged("carries_progressive", "advanced", "Conducciones progresivas", "Conducciones logradas que acercan el balón a la portería rival lo que fija el criterio de progresión.", of_type("carry"), "progressive", ("participation",),
        {"success": "Logradas", "fail": "Falladas"}, criteria=("progressive_own_third", "progressive_middle_third", "progressive_final_third", "progressive_min_fraction"))
count("passes_target", "advanced", "Pases al pie y al espacio", "Pases según el destino marcado a mano.", lambda e, c: is_pass(e, c) and e["attrs"].get("target") in ("feet", "space"), ("pass",), unit="pases",
      split=lambda e: e["attrs"].get("target"), labels={"feet": "Al pie", "space": "Al espacio"}, inputs=("destino marcado",), criteria=PASS_CRITERIA,
      asks=Asks(is_pass, "target", "Pases sin destino marcado"))


@metric("lane_changes", "advanced", "Pases que cambian de carril", "pases", "Pases completados que empiezan y acaban en carriles distintos.",
        inputs=("inicio y fin del pase", "sentido de ataque"), needs=reviewed_self("pass"), rate=True, criteria=("lane_outer", "lane_half", *PASS_CRITERIA))
def _lane_changes(s: Scope) -> Result:
    pool = [e for e in s.mine if is_pass(e, s.criteria)]
    done = [e for e in pool if ok(e)]
    placed = [e for e in done if e["derived"].get("lane") and e["derived"].get("end_lane")]
    found = [e for e in placed if e["derived"]["lane"] != e["derived"]["end_lane"]]
    return unresolved(Result(len(found), found, numerator=len(found), **gaps("Pases completados sin inicio y fin o sin sentido de ataque", len(placed), len(done), PLACE_IT)), pool)


@metric("second_assists", "advanced", "Segundas asistencias", "pases", "Pases completados a quien da después la asistencia, dentro de la ventana de asistencia.",
        inputs=("receptor del pase", "asistencia marcada en el pase siguiente"), needs=(("team", ("pass",)),), rate=True, criteria=("assist_window_s", *PASS_CRITERIA), higher_is_better=True)
def _second_assists(s: Scope) -> Result:
    found, pool = [], []
    for part in s.parts:
        assists = [e for e in part.team_events if e["type"] == "pass" and e["attrs"].get("assist") is True]
        for a in assists:
            before = [e for e in part.mine if is_pass(e, s.criteria) and e["player_id"] != a["player_id"] and a["player_id"] in [r["player_id"] for r in receivers(e)]
                      and (gap := seconds_between(e, a)) is not None and 0 < gap <= s.criteria["assist_window_s"]]
            pool += before
            found += [e for e in before if ok(e)][-1:]
    return unresolved(Result(len(found), found, numerator=len(found), unknown=sum(1 for e in pool if not known(e))), pool)


@metric("final_third_share", "advanced", "Presencia en el último tercio", "%", "Parte de sus toques con zona conocida que ocurre en el último tercio.",
        numerator="Toques en el último tercio", denominator="Toques con zona conocida", inputs=("zona o ubicación",), needs=reviewed_self(*TOUCH_FAMILIES), criteria=("third_final_start", "same_touch_s"))
def _final_third_share(s: Scope) -> Result:
    chains = _chains(_touches(s), s.criteria["same_touch_s"])
    placed = [e for ch in chains if (e := next((e for e in ch if e["derived"].get("zone")), None))]
    final = sum(1 for e in placed if e["derived"]["zone"] == "final_third")
    return Result(100 * final / len(placed) if placed else None, placed, numerator=final, denominator=len(placed),
                  **gaps("Toques sin zona conocida", len(placed), len(chains), PLACE_IT))


share("shot_accuracy", "advanced", "Puntería", "Tiros a puerta entre tiros con resultado conocido, sin penaltis.", is_shot, lambda e: e["outcome"] in ON_TARGET, ("attack",), labels=SHOT_RESULTS,
      numerator="Tiros a puerta", denominator="Tiros con resultado conocido", higher_is_better=True)
share("shot_conversion", "advanced", "Conversión", "Goles entre tiros con resultado conocido, sin penaltis.", is_shot, lambda e: e["outcome"] == "goal", ("attack",), labels=SHOT_RESULTS,
      numerator="Goles", denominator="Tiros con resultado conocido", goals="own", higher_is_better=True)
count("shot_origin", "advanced", "Origen de los tiros", "Tiros con el origen marcado, en juego abierto o a balón parado. Penaltis aparte.", lambda e, _: is_shot(e) and e["attrs"].get("restart") is not None, ("attack",),
      unit="tiros", split=goal_origin, labels=ORIGINS, inputs=("«Saque» marcado en el tiro",), asks=Asks(is_shot, "restart", "Tiros sin origen marcado"))
count("shot_body_part", "advanced", "Tiros por superficie", "Tiros en que se ve con qué remata.", lambda e, _: is_shot(e) and e["attrs"].get("body_part") not in (None, "unknown"), ("attack",), unit="tiros",
      split=lambda e: e["attrs"].get("body_part"), labels=BODY_PARTS, inputs=("superficie marcada",), asks=Asks(is_shot, "body_part", "Tiros sin superficie marcada"))


def _shot_measure(index: int, what: str) -> Callable[[Scope], Result]:
    def compute(s: Scope) -> Result:
        pool = [e for e in s.mine if is_shot(e)]
        if pool and not all(p.dims_known for p in s.parts):
            return Result(None, missing=NO_DIMS)
        placed = [(e, g) for e in pool if e["attack_x"] is not None and (g := derived.shot_geometry(e["attack_x"], e["attack_y"], (p := s.part_of(e)).match, p.dims))]
        rows = [{"key": e["id"], "label": f"{e['clock']['label']} · {what} del tiro", "value": g[index], "n": 1, "event_ids": [e["id"]]} for e, g in placed]
        return Result(median(g[index] for _, g in placed) if placed else None, [e for e, _ in placed], breakdown=rows,
                      **gaps("Tiros sin ubicación o sin sentido de ataque", len(placed), len(pool), PLACE_IT))
    return compute


for _id, _name, _unit, _index, _text in (
    ("shot_distance", "Distancia de tiro", "m", 0, "Mediana de la distancia al centro de la portería, sin penaltis."),
    ("shot_angle", "Ángulo de tiro", "°", 1, "Mediana del ángulo que forman los dos postes vistos desde el tiro, sin penaltis. Más ángulo, más portería a la vista."),
):
    add(Metric(_id, "advanced", _name, _unit, _text, _shot_measure(_index, _name.split(" ")[0].lower()), inputs=("ubicación del tiro", "sentido de ataque", "medidas reales del campo"),
               needs=reviewed_self("attack"), higher_is_better=None))

for _id, _name, _kind in (("duel_aerial_pct", "Duelos aéreos ganados %", "aerial"), ("duel_ground_pct", "Duelos por bajo ganados %", "ground")):
    share(_id, "advanced", _name, f"{_name.removesuffix(' %')} entre los de resultado conocido, según el tipo marcado.", lambda e, _, k=_kind: e["type"] == "duel" and e["attrs"].get("duel_kind") == k, ok,
          ("defence",), labels=DUEL_RESULTS, numerator="Duelos ganados", denominator="Duelos de ese tipo con resultado conocido", inputs=("tipo de duelo", "resultado"), higher_is_better=True)


def _where(id: str, name: str, unit: str, text: str, select: Test, area: str, family: str) -> None:
    @metric(id, area, name, unit, text, inputs=("ubicación o zona marcada", "sentido de ataque"), needs=reviewed_self(family), rate=True, criteria=("third_own_end", "third_final_start", "lane_outer", "lane_half"))
    def compute(s: Scope) -> Result:
        pool = [e for e in s.mine if select(e, s.criteria)]
        placed = [e for e in pool if e["derived"].get("zone")]
        lanes = [e for e in placed if e["derived"].get("lane")]
        return Result(len(placed), placed, breakdown=group(placed, lambda e: e["derived"]["zone"], derived.THIRDS) + group(lanes, lambda e: e["derived"]["lane"], derived.LANES),
                      **gaps("Acciones sin zona conocida", len(placed), len(pool), PLACE_IT))


_where("reception_zones", "Zonas de recepción", "recepciones", "Recepciones con zona conocida, por tercio y por carril.", of_type("reception"), "space", "participation")
_where("first_pressure_zone", "Zona de presión", "presiones", "Presiones con zona conocida, por tercio y por carril: dónde empieza a apretar.", of_type("pressing"), "advanced", "defence")


@metric("loss_response", "advanced", "Progresión concedida tras pérdida", "%", "Pérdidas tras las que el rival progresó o tiró, entre las que tienen marcado qué hizo el equipo después.",
        numerator="Pérdidas con progresión o tiro concedido", denominator="Pérdidas con la respuesta marcada", inputs=("«Qué hizo el equipo después» marcado",), needs=reviewed_self("participation"), higher_is_better=False)
def _loss_response(s: Scope) -> Result:
    labels = {"recovered": "Recuperó pronto", "dropped": "Replegó", "conceded_progress": "Concedió progresión", "conceded_shot": "Concedió tiro"}
    pool = [e for e in s.mine if e["type"] == "loss"]
    sure = [e for e in pool if e["attrs"].get("team_response") in labels]
    if pool and not sure:
        return Result(None, missing="Ninguna pérdida tiene marcado qué hizo el equipo después.")
    bad = sum(1 for e in sure if e["attrs"]["team_response"].startswith("conceded"))
    return Result(100 * bad / len(sure) if sure else None, sure, numerator=bad, denominator=len(sure), unknown=len(pool) - len(sure), breakdown=group(sure, lambda e: e["attrs"]["team_response"], labels))


# ── Contexto ─────────────────────────────────────────────────────────────────────────────────


@metric("events_by_type", "context", "Eventos por tipo", "eventos", "Todo lo etiquetado, incluidas tus etiquetas propias, por tipo.", inputs=("eventos etiquetados",),
        needs=(("self", ("*",)),), grows=True, select=lambda e, _: True)
def _events_by_type(s: Scope) -> Result:
    found = s.mine
    return Result(len(found), found, numerator=len(found), breakdown=group(found, lambda e: e["type"], {e["type"]: e["type_label"] for e in found}))


def _context(id: str, name: str, text: str, key: Callable[[Scope, Row], str | None], labels: dict[str, str] | Callable[[Scope], dict[str, str]], inputs: tuple[str, ...]) -> None:
    @metric(id, "context", name, "toques", f"Los mismos toques de «Toques confirmados» repartidos por {text}, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.",
            inputs=inputs, needs=reviewed_self(*TOUCH_FAMILIES), filters=EVENT_FILTERS, grows=True, criteria=("same_touch_s",))
    def compute(s: Scope) -> Result:
        chains = _chains(_touches(s), s.criteria["same_touch_s"])
        found, names = [chain[0] for chain in chains], labels(s) if callable(labels) else labels
        where = {chain[0]["id"]: next((k for e in chain if (k := key(s, e)) in names), None) for chain in chains}
        rows = group(found, lambda e: where[e["id"]], names, other="Sin dato")
        blind = next((r["n"] for r in rows if r["key"] == "unknown"), 0)
        return Result(len(found), found, numerator=len(found), breakdown=rows, **gaps(f"Toques sin {text}", len(found) - blind, len(found)))


def _rival(s: Scope, e: Row) -> str | None:
    return s.part_of(e).rival_id


def _score(s: Scope, e: Row) -> str | None:
    states, _ = s.part_of(e).score_states
    return next((k for k, time in states.items() if s.part_of(e).in_time(e, time)), None)


def _phase(s: Scope, e: Row) -> str | None:
    part = s.part_of(e)
    return next((k for k in PHASES if part.in_time(e, part.phases[k])), None)


def _period_names(s: Scope) -> dict[str, str]:
    return {p["kind"]: p["name"] for part in s.parts for p in part.tl.periods}


_context("by_period", "Toques por parte", "parte", lambda s, e: s.part_of(e).tl.period_by_id[e["clock"]["period_id"]]["kind"], _period_names, ("partes marcadas",))
_context("by_score", "Toques por marcador", "marcador en ese momento", _score, SCORE_STATES, ("goles etiquetados", "resultado"))
_context("by_phase", "Toques por fase", "fase del juego", _phase, PHASES, ("eventos Fase con inicio y fin",))
_context("by_zone", "Toques por zona", "tercio", lambda s, e: e["derived"].get("zone"), derived.THIRDS, ("ubicación o zona", "sentido de ataque"))
_context("by_pressure", "Toques por presión", "tipo de presión", lambda s, e: e["attrs"].get("pressure"), {k: v for k, v in PRESSURES.items() if k != "any"}, ("presión marcada",))
_context("by_venue", "Toques en casa y fuera", "sede", lambda s, e: s.part_of(e).venue, {"home": "Local", "away": "Visitante"}, ("equipos del partido",))
_context("by_role", "Toques por rol", "rol en el partido", lambda s, e: s.part_of(e).role_of(e["player_id"]), ROLES, ("rol en la participación o en la ficha",))
_context("by_rival", "Toques por rival", "rival", _rival,
         lambda s: {p.rival_id: s.conn.execute("SELECT name FROM teams WHERE id=?", (p.rival_id,)).fetchone()["name"] for p in s.parts if p.rival_id}, ("equipos del partido",))
