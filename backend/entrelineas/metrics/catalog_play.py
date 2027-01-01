"""Métricas de tiempo y de juego colectivo: exposición, posesión, secuencias, transiciones, PPDA y dominio territorial."""

from __future__ import annotations

from collections.abc import Callable
from statistics import median

from .. import intervals
from ..clocks import COUNTED
from ..db import Row, rows
from . import derived
from .catalog_events import PASS_CRITERIA, PLACE_IT, TOUCH_FAMILIES, is_pass, ok, touch_types
from .model import TIME_FILTERS, Compute, Metric, Result, add, gaps, group, metric, reviewed_self
from .scope import (
    PHASES,
    Coverage,
    MatchScope,
    PeriodTime,
    Scope,
    pt_and,
    pt_minus,
    pt_total,
    pt_union,
    seconds_between,
)

TEAM = ("player", "team")   # con un jugador, se calcula para su equipo mientras está en el campo


# ── Exposición ───────────────────────────────────────────────────────────────────────────────


def _seen(part: MatchScope, key: str) -> PeriodTime | None:
    return part.seen[key] if part.seen is not None else None


def _exposure(id: str, name: str, definition: str, key: str, missing: str, *, subjects: tuple[str, ...] = ("player", "team", "all"), source: str, inputs: tuple[str, ...], declared: bool = False) -> None:
    def compute(s: Scope) -> Result:
        from .engine import exposure_of

        value = exposure_of(s)[key]
        if value is None:
            return Result(None, missing=missing)
        return Result(value, n=0, exact=True, coverage=s.coverage_of({}, on_pitch=False).with_observed(value * 60))

    add(Metric(id, "exposure", name, "min", definition, compute, inputs=inputs, source=source, filters=TIME_FILTERS, subjects=subjects, declared=declared))


_exposure("played_minutes", "Minutos jugados", "Los que declaraste o, si no, la suma de sus tramos en el campo. Un tramo sin final llega hasta el final de la parte. No se deducen de cuánto se le ve.",
          "played_min", "No constan sus minutos. Escríbelos en la participación o marca cuándo entró y salió.", subjects=("player",), source="Participación del partido", inputs=("minutos declarados o tramos de participación",), declared=True)
_exposure("recorded_minutes", "Minutos grabados", "Tiempo de juego que está en el vídeo, sin descansos, repeticiones, primeros planos ni tramos excluidos. Dos cámaras del mismo minuto cuentan una vez.",
          "recorded_min", "", source="Partes y tramos del vídeo", inputs=("partes marcadas en el vídeo",))
_exposure("visible_minutes", "Minutos visibles", "Tiempo en que el jugador está identificado y se le sigue en el vídeo.",
          "visible_min", "Nadie ha identificado al jugador en el vídeo. Selecciónalo en el editor después de analizar.", subjects=("player",), source="Seguimiento con identidad confirmada", inputs=("identidad confirmada en el vídeo",))
_exposure("reliable_minutes", "Minutos con identidad fiable", "Parte de los visibles sin muestras interpoladas ni de baja calidad.",
          "reliable_min", "Nadie ha identificado al jugador en el vídeo. Selecciónalo en el editor después de analizar.", subjects=("player",), source="Seguimiento con identidad confirmada", inputs=("identidad confirmada en el vídeo",))
_exposure("calibrated_minutes", "Minutos calibrados", "Parte de los fiables en que además hay una calibración válida del campo. Son los que pueden dar posiciones y distancias.",
          "calibrated_min", "Nadie ha identificado al jugador en el vídeo. Selecciónalo en el editor después de analizar.", subjects=("player",), source="Seguimiento y calibración", inputs=("identidad confirmada", "calibración válida"))


@metric("reviewed_minutes", "exposure", "Minutos revisados", "min",
        "Tiempo que marcaste como revisado para este jugador o equipo, con alguna familia de eventos. El desglose dice cuánto se revisó de cada una: cada métrica usa las suyas.",
        inputs=("tramos marcados como revisados",), source="Declaración de quien revisa", filters=TIME_FILTERS)
def _reviewed(s: Scope) -> Result:
    from ..domain import taxonomy

    any_family = s.coverage_of({p.id: p.reviewed_any() for p in s.parts})
    items = []
    for f in taxonomy.base()["families"]:
        minutes = sum(pt_total(p.reviewed(reviewed_self(f["id"]))) for p in s.parts) / 60
        items.append({"key": f["id"], "label": f["label"], "value": minutes, "n": 0})
    total = sum(pt_total(p.reviewed_any()) for p in s.parts)
    return Result(total / 60, n=0, exact=True, coverage=any_family, breakdown=items if total else [])


# ── Posesión ─────────────────────────────────────────────────────────────────────────────────


def control_time(part: MatchScope) -> dict[str, PeriodTime]:
    """Reparte el tiempo en propio, rival, disputado, fuera y desconocido, sin contar nada dos veces."""
    raw: dict[str, list[PeriodTime]] = {"own": [], "rival": [], "contested": [], "out": [], "unknown": []}
    for c in rows(part.conn, "SELECT * FROM control_intervals WHERE match_id=?", (part.id,)):
        if c["review_status"] not in COUNTED:
            continue
        key = c["state"]
        if key == "team":
            team = c["team_id"] or part.team_of(c["player_id"])
            key = "own" if team == part.team_id else "rival" if team == part.rival_id and team else "unknown"
        spans = intervals.intersect([(c["t_start"], c["t_end"])], part.observable(c["asset_id"]))
        raw[key].append(part.tl.video_to_period(c["asset_id"], spans))
    area = part.window if part.stints is None else pt_and(part.window, part.stints)
    time = {k: pt_and(pt_union(v), area) for k, v in raw.items()}
    # Si dos etiquetas chocan, nadie controla con seguridad: es disputado.
    time["contested"] = pt_union([time["contested"], pt_and(time["own"], time["rival"])])
    taken = time["contested"]
    for key in ("own", "rival", "out", "unknown"):
        time[key] = pt_minus(time[key], taken)
        taken = pt_union([taken, time[key]])
    return time


@metric("possession_pct", "team", "Posesión observada", "%",
        "Tiempo con control confirmado del equipo entre el tiempo con control atribuido a cualquiera de los dos. Lo disputado, fuera, no grabado y desconocido queda fuera del cálculo y se enseña en el desglose.",
        numerator="Minutos con control del equipo", denominator="Minutos con control de uno u otro equipo", inputs=("tramos de control del balón",), source="Tramos de control confirmados", filters=TIME_FILTERS, subjects=TEAM)
def _possession(s: Scope) -> Result:
    total = dict.fromkeys(("own", "rival", "contested", "out", "unknown", "unlabelled", "not_recorded"), 0.0)
    known: dict[str, PeriodTime] = {}
    for part in s.parts:
        time = control_time(part)
        for k, v in time.items():
            total[k] += pt_total(v)
        area = pt_and(part.full, part.window) if part.stints is None else pt_and(part.stints, part.full)
        recorded = pt_and(part.recorded, area)
        total["unlabelled"] += pt_total(pt_minus(recorded, pt_union(time.values())))
        total["not_recorded"] += pt_total(pt_minus(area, recorded))
        known[part.id] = pt_union([time["own"], time["rival"], time["contested"], time["out"]])
    labels = {"own": "Control propio", "rival": "Control rival", "contested": "Disputado", "out": "Balón fuera", "unknown": "Desconocido", "unlabelled": "Sin etiquetar", "not_recorded": "No grabado"}
    attributed = total["own"] + total["rival"]
    if not attributed + total["contested"] + total["out"] + total["unknown"]:
        return Result(None, coverage=s.coverage_of({}), doubt="Marca en la línea de tiempo quién tiene el balón.")
    return Result(100 * total["own"] / attributed if attributed > 0 else None, n=0, numerator=total["own"] / 60, denominator=attributed / 60,
                  unknown=(total["unknown"] + total["unlabelled"]) / 60, observed=True, coverage=s.coverage_of(known),
                  breakdown=[{"key": k, "label": f"{v} (min)", "value": total[k] / 60, "n": 0} for k, v in labels.items()])


# ── Secuencias y transiciones ────────────────────────────────────────────────────────────────


def team_sequences(s: Scope) -> list[tuple[MatchScope, Row, PeriodTime]]:
    out = []
    for part in s.parts:
        for q in part.all_sequences:
            time = part.tl.video_to_period(q["asset_id"], [(q["t_start"], q["t_end"])])
            if (part.team_id is None or q["team_id"] == part.team_id) and pt_and(time, part.window if part.stints is None else part.stints):
                out.append((part, q, time))
    return out


WITH_BALL = ("build_up", "attack", "transition_off", "set_piece")
SHOTS = ("shot", "penalty")


def plays_of(found: list[tuple[MatchScope, Row, PeriodTime]]) -> list[Row]:
    """Lo que hay que abrir para ver estas secuencias: el evento Fase o, si se marcó como tramo, las jugadas que se le enlazaron o las que caen dentro."""
    out: dict[str, Row] = {}
    for part, q, time in found:
        shown = [q["event"]] if q["event"] else [e for e in part.counted if e["id"] in q["event_ids"]] or events_in(part, time, q)
        out |= {e["id"]: e for e in shown}
    return list(out.values())


def bare_of(found: list[tuple[MatchScope, Row, PeriodTime]]) -> list[Row]:
    """Las que no tienen ninguna jugada que abrir: se ve el tramo que se marcó."""
    return [{"id": q["id"], "match_id": part.id} for part, q, time in found if not plays_of([(part, q, time)])]


def sequences_as(found: list[tuple[MatchScope, Row, PeriodTime]]) -> Row:
    """Argumentos de Result para una cifra que cuenta secuencias y no jugadas."""
    return {"events": plays_of(found), "bare": bare_of(found), "tagged": [q for _, q, _ in found], "n": len(found)}


def from_sequences(compute: Compute) -> Compute:
    """Una secuencia solo existe si alguien la marca: sin ninguna en el partido, haber revisado las acciones no da un cero."""
    def checked(s: Scope) -> Result:
        bare = [p.match["title"] for p in s.parts if not p.all_sequences]
        if len(bare) == len(s.parts):
            return Result(None, coverage=s.coverage_of({}), doubt="Marca en el editor el inicio y el fin de cada ataque o defensa y pulsa «Crear secuencia».")
        r = compute(s)
        r.doubt = " ".join(x for x in (r.doubt, f"Sin ninguna secuencia marcada en: {', '.join(bare)}." if bare else None, *(p.ownerless() for p in s.parts)) if x) or None
        return r
    return checked


def events_in(part: MatchScope, time: PeriodTime, q: Row) -> list[Row]:
    """Acciones del equipo de la secuencia: las que caen dentro y las que se le enlazaron a mano. Al enlazar entran también las del rival,
    porque son parte de la jugada, pero su tiro no es de este equipo."""
    def linked(e: Row) -> bool:
        return e["id"] in q["event_ids"] and (e["team_id"] is None or q["team_id"] is None)
    return [e for e in part.counted if linked(e) or (e["team_id"] == q["team_id"] and (e["id"] in q["event_ids"] or part.in_time(e, time)))]


def shots_in(part: MatchScope, q: Row, inside: list[Row]) -> tuple[bool, list[Row]]:
    """¿Acaba en tiro?, y los tiros etiquetados. También lo dice «Cómo acaba»; en una defensa, ese final es del rival."""
    shots = [e for e in inside if e["type"] in SHOTS]
    return bool(shots) or (q["phase"] in WITH_BALL and q["outcome"] in ("shot", "goal")), shots


@metric("sequences", "team", "Secuencias", "secuencias", "Tramos del equipo que marcas en el editor con «Crear secuencia» o con un evento Fase con inicio y fin, repartidos por tipo. Los que no tienen equipo cuentan como de tu equipo.", inputs=("secuencias o eventos Fase con inicio y fin",), source="Secuencias confirmadas", needs=reviewed_self("context"), filters=TIME_FILTERS, subjects=TEAM, grows=True)
@from_sequences
def _sequences(s: Scope) -> Result:
    found = team_sequences(s)
    items = []
    for phase, label in PHASES.items():
        here = [x for x in found if x[1]["phase"] == phase]
        if here:
            items.append({"key": phase, "label": label, "value": len(here), "n": len(here), "event_ids": [e["id"] for e in plays_of(here)], "sequences": bare_of(here)})
    return Result(len(found), numerator=len(found), breakdown=items, **sequences_as(found))


@metric("sequence_duration", "team", "Duración de las secuencias", "s", "Mediana de la duración de las secuencias.", inputs=("secuencias o eventos Fase con inicio y fin",), source="Secuencias confirmadas", needs=reviewed_self("context"), filters=TIME_FILTERS, subjects=TEAM)
@from_sequences
def _sequence_duration(s: Scope) -> Result:
    found = team_sequences(s)
    return Result(median(q["t_end"] - q["t_start"] for _, q, _ in found) if found else None, **sequences_as(found))


@metric("sequence_shot_pct", "team", "Secuencias que acaban en tiro", "%", "Secuencias de salida, ataque, transición ofensiva o balón parado con al menos un tiro o penalti del equipo dentro, o en las que indicaste que acaban en tiro o en gol.",
        numerator="Secuencias con tiro", denominator="Secuencias con balón", inputs=("secuencias o eventos Fase con inicio y fin", "tiros etiquetados"), source="Secuencias y tiros confirmados", needs=reviewed_self("context", "attack"), filters=TIME_FILTERS, subjects=TEAM, higher_is_better=True)
@from_sequences
def _sequence_shots(s: Scope) -> Result:
    pool = [x for x in team_sequences(s) if x[1]["phase"] in WITH_BALL]
    hits, evidence, bare = 0, {}, []
    for x in pool:
        part, q, time = x
        ended, shots = shots_in(part, q, events_in(part, time, q))
        hits += ended
        evidence |= {e["id"]: e for e in shots or (plays_of([x]) if ended else [])}
        bare += bare_of([x]) if ended else []
    return Result(100 * hits / len(pool) if pool else None, list(evidence.values()), bare=bare, tagged=[q for _, q, _ in pool], n=len(pool), numerator=hits, denominator=len(pool))


@metric("attacks_into_box_pct", "team", "Ataques que llegan al área", "%",
        "Secuencias de ataque o transición ofensiva con un pase completado o conducción al área, una llegada al área o una acción dentro de ella. Si ninguna acción de la secuencia tiene ubicación, no se sabe y va aparte.",
        numerator="Ataques que llegan al área", denominator="Ataques en que se sabe", inputs=("secuencias o eventos Fase con inicio y fin", "ubicación de las acciones"), source="Secuencias y eventos confirmados", needs=reviewed_self("context", "pass", "attack"), filters=TIME_FILTERS, subjects=TEAM, higher_is_better=True)
@from_sequences
def _attacks_into_box(s: Scope) -> Result:
    pool = [x for x in team_sequences(s) if x[1]["phase"] in ("attack", "transition_off")]
    reached, sure, evidence = 0, 0, []
    for part, q, time in pool:
        inside = events_in(part, time, q)
        proof = [e for e in inside if e["type"] == "box_entry" or (e["derived"].get("into_box") is True and (ok(e) or e["type"] == "carry")) or part.zone_match(e, "opp_box")]
        reached += bool(proof)
        sure += bool(proof or any(e["attack_x"] is not None for e in inside))
        evidence += proof
    return Result(100 * reached / sure if sure else None, evidence, n=sure, numerator=reached, denominator=sure,
                  **gaps("Ataques sin ninguna acción con ubicación y sentido de ataque", sure, len(pool), PLACE_IT))


@metric("shot_sequence_origin", "advanced", "Origen de las secuencias de tiro", "secuencias", "Secuencias del equipo con tiro, según el tercio de su primera acción con zona conocida.",
        inputs=("secuencias o eventos Fase con inicio y fin", "tiros", "ubicación"), source="Secuencias y eventos confirmados", needs=reviewed_self("context", "attack"), filters=TIME_FILTERS, subjects=TEAM, grows=True)
@from_sequences
def _shot_sequence_origin(s: Scope) -> Result:
    starts, unplaced = [], 0
    for part, q, time in team_sequences(s):
        inside = events_in(part, time, q)
        if shots_in(part, q, inside)[0]:
            first = next((e for e in inside if e["derived"].get("zone")), None)
            starts += [first] if first else []
            unplaced += first is None
    total = len(starts) + unplaced
    return Result(total, starts, n=total, numerator=total, breakdown=group(starts, lambda e: e["derived"]["zone"], derived.THIRDS),
                  **gaps("Secuencias con tiro sin ninguna acción con zona", len(starts), total, PLACE_IT))


def _next_after(events: list[Row], start: Row, window_s: float) -> tuple[Row, float] | None:
    """Primera acción posterior en la misma parte, dentro de la ventana."""
    later = [(gap, e) for e in events if e["id"] != start["id"] and (gap := seconds_between(start, e)) is not None and 0 <= gap <= window_s]
    if not later:
        return None
    gap, e = min(later, key=lambda x: x[0])
    return e, gap


def _follow(s: Scope, starts: Callable[[Row], bool], ends: Callable[[Row], bool], window_s: float, families: tuple[str, ...]) -> tuple[list[tuple[Row, Row, float]], list[Row], int]:
    """(parejas inicio-fin, inicios sin fin donde se revisó al equipo, inicios en que no se sabe)."""
    pairs, without, unknown = [], [], 0
    for part in s.parts:
        reviewed = part.reviewed((("team", families),))
        team = part.team_events if part.team_id else part.mine
        targets = [e for e in team if ends(e)]
        for e in (e for e in part.mine if starts(e)):
            hit = _next_after(targets, e, window_s)
            if hit:
                pairs.append((e, *hit))
            elif part.in_time(e, reviewed):
                without.append(e)
            else:
                unknown += 1
    return pairs, without, unknown


def _is_regain(e: Row) -> bool:
    return e["type"] in ("recovery", "interception")


@metric("loss_recovered_pct", "team", "Recuperación tras pérdida", "%",
        "Pérdidas tras las que el equipo recupera o intercepta dentro de la ventana, en la misma parte. Donde no se ha revisado la defensa del equipo, la falta de recuperación no se da por hecha.",
        numerator="Pérdidas con recuperación a tiempo", denominator="Pérdidas en que se sabe qué pasó", inputs=("pérdidas", "recuperaciones del equipo"), needs=(("self", ("participation",)), ("team", ("defence",))), criteria=("recovery_after_loss_s",), higher_is_better=True)
def _loss_recovered(s: Scope) -> Result:
    pairs, without, unknown = _follow(s, lambda e: e["type"] == "loss", _is_regain, s.criteria["recovery_after_loss_s"], ("defence",))
    n = len(pairs) + len(without)
    return Result(100 * len(pairs) / n if n else None, [*(p[0] for p in pairs), *without], numerator=len(pairs), denominator=n, unknown=unknown,
                  breakdown=[{"key": "recovered", "label": "Recuperadas a tiempo", "value": len(pairs), "n": len(pairs), "event_ids": [p[1]["id"] for p in pairs]},
                             {"key": "not_recovered", "label": "No recuperadas a tiempo", "value": len(without), "n": len(without), "event_ids": [e["id"] for e in without]}] if n else [])


def _delay(id: str, name: str, text: str, starts: Callable[[Row], bool], ends: Callable[[Row], bool], window: str, families: tuple[str, ...], needs: tuple, better: bool | None) -> None:
    @metric(id, "team", name, "s", text, inputs=("las dos acciones etiquetadas",), needs=needs, criteria=(window,), higher_is_better=better)
    def compute(s: Scope) -> Result:
        pairs, without, unknown = _follow(s, starts, ends, s.criteria[window], families)
        if not pairs and (without or unknown):
            return Result(None, missing=f"No hay ninguna pareja de acciones dentro de la ventana de {s.criteria[window]:g} s.")
        return Result(median(p[2] for p in pairs) if pairs else None, [p[0] for p in pairs], unknown=len(without) + unknown,
                      breakdown=[{"key": a["id"], "label": f"{a['clock']['label']} → {b['clock']['label']}", "value": gap, "n": 1, "event_ids": [a["id"], b["id"]]} for a, b, gap in pairs])


_delay("loss_to_recovery", "Tiempo entre pérdida y recuperación", "Mediana de los segundos entre una pérdida y la siguiente recuperación o intercepción del equipo, solo cuando llega dentro de la ventana.",
       lambda e: e["type"] == "loss", _is_regain, "recovery_after_loss_s", ("defence",), (("self", ("participation",)), ("team", ("defence",))), False)
_delay("recovery_to_shot", "Tiempo entre recuperación y tiro", "Mediana de los segundos entre una recuperación o intercepción y el siguiente tiro del equipo, solo cuando llega dentro de la ventana.",
       _is_regain, lambda e: e["type"] in ("shot", "penalty"), "shot_after_recovery_s", ("attack",), (("self", ("defence",)), ("team", ("attack",))), None)


@metric("pass_connections", "team", "Conexiones de pase", "parejas", "Parejas de jugadores con al menos un pase completado entre ellos, contando los dos sentidos juntos. El desglose enseña las diez más frecuentes.",
        inputs=("autor y receptor del pase",), needs=reviewed_self("pass"), grows=True, subjects=TEAM)
def _pass_connections(s: Scope) -> Result:
    from .engine import connections_of

    done = [e for e in s.mine if is_pass(e, s.criteria) and ok(e)]
    pairs: dict[frozenset, list[Row]] = {}
    for c in connections_of(done):
        pairs.setdefault(frozenset((c["from"], c["to"])), []).append(c)
    items = [{"key": "+".join(sorted(k)), "label": f"{v[0]['from_name']} – {v[0]['to_name']}", "value": sum(c["n"] for c in v), "n": sum(c["n"] for c in v),
              "event_ids": [i for c in v for i in c["event_ids"]]} for k, v in pairs.items()]
    items.sort(key=lambda r: (-r["n"], r["label"]))
    used = {i for r in items for i in r["event_ids"]}
    return Result(len(pairs), [e for e in done if e["id"] in used], breakdown=items[:10],
                  **gaps("Pases completados sin autor o receptor", len(used), len(done), "Añádelos en el evento."))


# ── Presión e influencia territorial ─────────────────────────────────────────────────────────

PPDA_NEEDS = (("rival", ("pass",)), ("team", ("defence",)))
BOTH_TOUCHES = (("team", TOUCH_FAMILIES), ("rival", TOUCH_FAMILIES))
PPDA_ACTIONS = ("tackle", "interception", "foul")


def _both_teams(s: Scope, wanted: Callable[[MatchScope, Row], bool], needs: tuple) -> tuple[list[Row], list[Row], Result | None, Coverage]:
    """Acciones de los dos equipos dentro de los minutos revisados, o el motivo por el que no se puede comparar."""
    c = s.criteria
    own, rival, minutes = [], [], {}
    for part in s.parts:
        minutes[part.id] = part.reviewed(needs)
        own += [e for e in part.team_events if wanted(part, e) and part.in_time(e, minutes[part.id])]
        rival += [e for e in part.rival_events if wanted(part, e) and part.in_time(e, minutes[part.id])]
    coverage = s.coverage_of(minutes)
    observed = sum(pt_total(t) for t in minutes.values()) / 60
    problem = None
    if observed < c["ppda_min_minutes"]:
        problem = f"Hay {observed:.0f} min con los dos equipos revisados y hacen falta {c['ppda_min_minutes']:g}. Etiqueta también al rival y marca el tramo como revisado."
    elif (own or rival) and sum(1 for e in (*own, *rival) if e["attack_x"] is not None) < c["ppda_min_located"] * len([*own, *rival]):
        problem = f"Menos del {100 * c['ppda_min_located']:.0f} % de las acciones tiene ubicación y sentido de ataque."
    return own, rival, Result(None, missing=problem, coverage=coverage) if problem else None, coverage


@metric("ppda", "team", "Pases rivales por acción defensiva (PPDA)", "pases por acción",
        "Pases intentados por el rival lejos de la portería que defiendes, divididos entre entradas, intercepciones y faltas del equipo en esa misma zona. Menos es más presión. Solo cuenta minutos en que se revisaron los pases del rival y la defensa propia, y exige un mínimo de minutos y de acciones con ubicación.",
        numerator="Pases del rival en la zona", denominator="Entradas + intercepciones + faltas del equipo en la zona", inputs=("pases del rival", "acciones defensivas", "ubicación", "sentido de ataque"),
        needs=PPDA_NEEDS, criteria=("ppda_zone", "ppda_min_minutes", "ppda_min_located", *PASS_CRITERIA),
        filters=TIME_FILTERS, subjects=("team",), formats=("F11", "F7"), higher_is_better=False)
def _ppda(s: Scope) -> Result:
    zone = s.criteria["ppda_zone"]

    def wanted(part: MatchScope, e: Row) -> bool:
        return is_pass(e, s.criteria) if e["team_id"] == part.rival_id else e["type"] in PPDA_ACTIONS
    own, rival, problem, coverage = _both_teams(s, wanted, PPDA_NEEDS)
    if problem:
        return problem
    passes = [e for e in rival if e["attack_x"] is not None and e["attack_x"] <= zone * s.part_of(e).dims[0]]
    actions = [e for e in own if e["attack_x"] is not None and e["attack_x"] >= (1 - zone) * s.part_of(e).dims[0]]
    names = {"tackle": "Entradas", "interception": "Intercepciones", "foul": "Faltas"}
    return Result(len(passes) / len(actions) if actions else None, [*passes, *actions], numerator=len(passes), denominator=len(actions), coverage=coverage, observed=True,
                  unknown=sum(1 for e in (*own, *rival) if e["attack_x"] is None),
                  breakdown=[{"key": "passes", "label": "Pases del rival", "value": len(passes), "n": len(passes), "event_ids": [e["id"] for e in passes]}, *group(actions, lambda e: e["type"], names)])


@metric("field_tilt", "team", "Dominio territorial", "%", "Toques del equipo en su último tercio entre los de los dos equipos en los suyos. Solo cuenta minutos en que se revisó a los dos.",
        numerator="Toques del equipo en el último tercio", denominator="Toques de ambos en su último tercio", inputs=("toques de los dos equipos", "ubicación", "sentido de ataque"),
        needs=BOTH_TOUCHES,
        criteria=("third_final_start", "ppda_min_minutes", "ppda_min_located"), filters=TIME_FILTERS, subjects=("team",), higher_is_better=True)
def _field_tilt(s: Scope) -> Result:
    touch = touch_types(s)
    own, rival, problem, coverage = _both_teams(s, lambda _, e: e["type"] in touch, BOTH_TOUCHES)
    if problem:
        return problem
    ours, theirs = ([e for e in side if e["attack_x"] is not None and derived.third(e["attack_x"], s.part_of(e).dims[0], s.criteria) == "final_third"] for side in (own, rival))
    total = len(ours) + len(theirs)
    return Result(100 * len(ours) / total if total else None, [*ours, *theirs], numerator=len(ours), denominator=total, coverage=coverage, observed=True,
                  breakdown=[{"key": "own", "label": "Equipo", "value": len(ours), "n": len(ours), "event_ids": [e["id"] for e in ours]},
                             {"key": "rival", "label": "Rival", "value": len(theirs), "n": len(theirs), "event_ids": [e["id"] for e in theirs]}] if total else [])


# ── Modelos que la aplicación no incluye ─────────────────────────────────────────────────────


def _model(id: str, name: str, unit: str, text: str, instead: str) -> None:
    reason = f"Exige un modelo entrenado y validado con tiros o posesiones reales, y esta aplicación no incluye ninguno. Mientras tanto: {instead}."
    add(Metric(id, "advanced", name, unit, f"{text} No se calcula: la aplicación no inventa probabilidades.", lambda s: Result(None, missing=reason),
               inputs=("modelo con procedencia, versión y validación documentadas",), source="Ninguna"))


_model("xg", "Goles esperados (xG)", "goles esperados", "Probabilidad de gol de cada tiro según un modelo.", "mapa de tiros, distancia y ángulo")
_model("xa", "Asistencias esperadas (xA)", "asistencias esperadas", "Probabilidad de que un pase acabe en gol según un modelo.", "pases clave y pases al área")
_model("xt", "Amenaza esperada (xT)", "probabilidad de gol", "Aumento de la probabilidad de marcar al mover el balón de una zona a otra según un modelo.", "pases y conducciones progresivos")
