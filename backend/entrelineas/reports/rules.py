"""Reglas con las que un informe elige ejemplos, aspectos a revisar y la acción para el próximo partido.

No hay puntuaciones ni notas: cada regla mira eventos ya confirmados por la persona, se puede leer aquí entera y se
imprime en el propio informe (`DESCRIPTIONS`). Si no hay eventos que la cumplan, no produce nada.

El orden de las listas es el orden de preferencia. Dentro de una regla gana lo que tenía al rival más cerca y, a
igualdad, lo que ocurrió antes: con los mismos eventos sale siempre lo mismo.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from ..db import Row
from .refs import count, following, moments, seconds_between, trait

FOLLOW_S = 6.0          # margen para que una acción se considere continuación de otra
PRESSED = {"near": "con un rival cerca", "tight": "con un rival encima"}
MISSED = ("intercepted", "incomplete", "out")
BALL_WON = ("recovery", "interception", "tackle")

DESCRIPTIONS = {
    "half_turn_forward": f"Recepción perfilada seguida, en {FOLLOW_S:.0f} s, de un pase adelante completado por el mismo jugador.",
    "turn_under_pressure": f"Giro con un rival cerca o encima sin ninguna pérdida etiquetada en los {FOLLOW_S:.0f} s siguientes.",
    "regained": "Pérdida seguida de una recuperación del mismo jugador dentro de la ventana «Recuperación tras pérdida».",
    "progressive_pass": "Pase completado que es progresivo o que rompe una línea rival.",
    "support_continuity": f"Apoyo logrado seguido, en {FOLLOW_S:.0f} s, de un pase completado del mismo jugador.",
    "costly_loss": "Pérdida en el tercio propio o marcada como peligrosa.",
    "reception_to_loss": f"Recepción seguida, en {FOLLOW_S:.0f} s, de una pérdida del mismo jugador.",
    "own_third_pass": "Pase no completado que sale del tercio propio.",
    "heavy_touch": "Recepción cuyo primer toque está marcado como «Se le va».",
    "conceded_after_loss": "Pérdida tras la que se marcó que el equipo concedió progresión o tiro.",
}

# Una acción por regla: algo que se pueda hacer y comprobar en el vídeo del partido siguiente.
_LOSS_ACTIONS = {
    "turning": "Antes de girar, mira por encima del hombro; si hay un rival cerca, juega de cara con el apoyo.",
    "pass": "Con un rival cerca, elige el apoyo corto antes que el pase interior.",
    "carry": "Suelta el balón antes de que llegue el segundo rival en lugar de seguir conduciendo.",
    "control": "Orienta el primer toque hacia el lado contrario del rival más cercano.",
    "build_up": "En la salida, ten decidido el siguiente pase antes de recibir; si no lo ves, devuelve al que te la da.",
}
_ACTIONS = {
    "costly_loss": "Con un rival cerca, asegura el primer pase de cara o atrás antes de intentar avanzar.",
    "reception_to_loss": "Mira por encima del hombro antes de cada recepción y decide si puedes girar o tienes que jugar de cara.",
    "own_third_pass": "En el tercio propio, da el pase solo cuando veas al receptor libre; si dudas, cambia al apoyo de seguridad.",
    "heavy_touch": "En cada recepción con un rival cerca, lleva el primer toque al pie contrario al rival.",
    "half_turn_forward": "Repite el gesto de los ejemplos: perfílate antes de que llegue el balón y busca primero el pase adelante.",
    "turn_under_pressure": "Repite el gesto de los ejemplos: con un rival cerca, comprueba el espacio a tu espalda y gira si está libre.",
    "regained": "Repite la reacción de los ejemplos: tras cada pérdida, ve a por el balón en los primeros segundos.",
    "progressive_pass": "Repite los ejemplos: cuando recibas de cara, busca primero al compañero más adelantado que esté libre.",
    "support_continuity": "Repite los ejemplos: ofrécete en corto al poseedor y da continuidad con un pase.",
}
# Lo mismo, dicho para un entrenamiento de equipo.
TEAM_ACTIONS = {
    "costly_loss": "salida con un rival cerca, con un apoyo corto de cara y un tercer hombre libre antes de avanzar.",
    "conceded_after_loss": "reacción a la pérdida: el más cercano aprieta y los demás cierran por dentro hasta recuperar o salir de la zona.",
    "own_third_pass": "salida desde atrás con dos apoyos cerca del poseedor antes de dar el pase.",
}
CONTEXTS = {"build_up": "en salida", "turning": "al girar", "pass": "en pase", "carry": "en conducción", "control": "en el control", "duel": "en duelo"}


@dataclass
class Finding:
    rule: str
    id: str                             # estable entre recálculos: de él dependen los textos editados
    text: str
    examples: list[list[Row]]           # cada ejemplo, con los eventos que lo forman
    context: str | None = None          # contexto de pérdida más repetido, para elegir la acción

    @property
    def events(self) -> list[Row]:
        return [e for example in self.examples for e in example]

    @property
    def action(self) -> str:
        return _LOSS_ACTIONS.get(self.context or "", _ACTIONS[self.rule])


@dataclass
class Scope:
    """Eventos que cuentan, en orden, y a quién se miran."""

    events: list[Row]
    criteria: Row
    titles: dict[str, str] = field(default_factory=dict)

    def of_type(self, *types: str) -> list[Row]:
        return [e for e in self.events if e["type"] in types]

    def next_own(self, anchor: Row, types: tuple[str, ...], window_s: float = FOLLOW_S) -> Row | None:
        """Primera acción de esos tipos del mismo jugador después de `anchor`."""
        return next((e for e in following(self.events, anchor, window_s) if e["type"] in types and e["player_id"] == anchor["player_id"]), None)

    def at(self, e: Row) -> str:
        return moments([e], self.titles)


def _under(e: Row) -> str:
    where = PRESSED.get(trait(e, "pressure") or "")
    return f", {where}," if where else ""


# ── Ejemplos positivos ───────────────────────────────────────────────────────────────────────


def _half_turn_forward(s: Scope) -> list[Finding]:
    out = []
    for r in s.of_type("reception"):
        if trait(r, "body") != "half_turn" or r["outcome"] == "fail":
            continue
        nxt = s.next_own(r, ("pass", "loss"))
        if nxt and nxt["type"] == "pass" and nxt["outcome"] == "success" and trait(nxt, "direction") == "forward":
            out.append(Finding("half_turn_forward", f"positive:half_turn_forward:{r['id']}",
                               f"{s.at(r)}: recepción perfilada{_under(r)} y pase adelante completado {seconds_between(r, nxt)} después.", [[r, nxt]]))
    return out


def _turn_under_pressure(s: Scope) -> list[Finding]:
    out = []
    for e in s.of_type("reception", "turn"):
        turned = trait(e, "turned") is True if e["type"] == "reception" else e["outcome"] == "success"
        if turned and trait(e, "pressure") in PRESSED and e["outcome"] != "fail" and s.next_own(e, ("loss",)) is None:
            out.append(Finding("turn_under_pressure", f"positive:turn_under_pressure:{e['id']}",
                               f"{s.at(e)}: giro {PRESSED[trait(e, 'pressure')]}, sin pérdida etiquetada en los {FOLLOW_S:.0f} s siguientes.", [[e]]))
    return out


def _regained(s: Scope) -> list[Finding]:
    out = []
    for loss in s.of_type("loss"):
        won = s.next_own(loss, BALL_WON, s.criteria["recovery_after_loss_s"])
        if won and won["outcome"] != "fail":
            out.append(Finding("regained", f"positive:regained:{loss['id']}",
                               f"{s.at(loss)}: tras la pérdida, vuelve a ganar el balón {seconds_between(loss, won)} después.", [[loss, won]]))
    return out


def _progressive_pass(s: Scope) -> list[Finding]:
    out = []
    for p in s.of_type("pass"):
        kinds = [label for key, label in (("progressive", "progresivo"), ("line_break", "que rompe una línea rival")) if trait(p, key) is True]
        if kinds and p["outcome"] == "success":
            out.append(Finding("progressive_pass", f"positive:progressive_pass:{p['id']}",
                               f"{s.at(p)}: pase {' y '.join(kinds)} completado{_under(p).rstrip(',')}.", [[p]]))
    return out


def _support_continuity(s: Scope) -> list[Finding]:
    out = []
    for a in s.of_type("support"):
        nxt = s.next_own(a, ("pass", "loss"))
        if a["outcome"] == "success" and nxt and nxt["type"] == "pass" and nxt["outcome"] == "success":
            out.append(Finding("support_continuity", f"positive:support_continuity:{a['id']}",
                               f"{s.at(a)}: apoyo{' entre líneas' if trait(a, 'between_lines') is True else ''} logrado y pase completado {seconds_between(a, nxt)} después.", [[a, nxt]]))
    return out


# ── A revisar ────────────────────────────────────────────────────────────────────────────────


def _costly_loss(s: Scope) -> list[Finding]:
    found = [e for e in s.of_type("loss") if trait(e, "danger") is True or trait(e, "zone") == "own_third"]
    if not found:
        return []
    contexts = Counter(c for e in found if (c := trait(e, "loss_context")) in CONTEXTS)
    context, times = min(contexts.items(), key=lambda kv: (-kv[1], kv[0])) if contexts else (None, 0)
    detail = "" if context is None else f" Fue {CONTEXTS[context]}." if len(found) == 1 else f" En {times} consta que fue {CONTEXTS[context]}."
    return [Finding("costly_loss", "review:costly_loss",
                    f"{count(len(found), 'pérdida')} en el tercio propio o marcadas como peligrosas: {moments(found, s.titles)}.{detail}"
                    if len(found) > 1 else f"1 pérdida en el tercio propio o marcada como peligrosa: {moments(found, s.titles)}.{detail}", [[e] for e in found], context)]


def leads_to(events: list[Row], starts: list[Row], types: tuple[str, ...], window_s: float = FOLLOW_S, *, own: bool = True) -> list[tuple[Row, Row]]:
    """(inicio, acción de esos tipos a la que lleva). Cada acción es de un solo inicio, el último antes de ella: dos recepciones y una pérdida son una pérdida.

    `own`: la hace el mismo jugador; si no, cualquiera de su equipo."""
    side = "player_id" if own else "team_id"
    pairs: dict[str, tuple[Row, Row]] = {}
    for a in starts:
        if a[side] and (hit := next((e for e in following(events, a, window_s) if e["type"] in types and e[side] == a[side]), None)):
            pairs[hit["id"]] = (a, hit)
    return list(pairs.values())


def _reception_to_loss(s: Scope) -> list[Finding]:
    pairs = leads_to(s.events, s.of_type("reception"), ("loss",))
    if not pairs:
        return []
    receptions = [r for r, _ in pairs]
    blind, back = (sum(trait(r, key) == value for r in receptions) for key, value in (("scan", "no"), ("body", "back")))
    detail = "".join(f" En {n} consta que {what}." for n, what in ((blind, "no miró antes por encima del hombro"), (back, "recibió de espaldas")) if n)
    verb = "acaba" if len(pairs) == 1 else "acaban"
    return [Finding("reception_to_loss", "review:reception_to_loss",
                    f"{count(len(pairs), 'recepción', 'recepciones')} {verb} en pérdida en menos de {FOLLOW_S:.0f} s: {moments(receptions, s.titles)}.{detail}",
                    [list(pair) for pair in pairs])]


def _own_third_pass(s: Scope) -> list[Finding]:
    found = [p for p in s.of_type("pass") if p["outcome"] in MISSED and trait(p, "zone") == "own_third"]
    return [Finding("own_third_pass", "review:own_third_pass",
                    f"{count(len(found), 'pase no completado', 'pases no completados')} desde el tercio propio: {moments(found, s.titles)}.", [[e] for e in found])] if found else []


def _heavy_touch(s: Scope) -> list[Finding]:
    found = [r for r in s.of_type("reception", "control") if trait(r, "first_touch") == "heavy"]
    return [Finding("heavy_touch", "review:heavy_touch",
                    f"En {count(len(found), 'recepción', 'recepciones')} el primer toque está marcado como «Se le va»: {moments(found, s.titles)}.", [[e] for e in found])] if found else []


def _conceded_after_loss(s: Scope) -> list[Finding]:
    found = [e for e in s.of_type("loss") if trait(e, "team_response") in ("conceded_progress", "conceded_shot")]
    if not found:
        return []
    shots = sum(trait(e, "team_response") == "conceded_shot" for e in found)
    return [Finding("conceded_after_loss", "review:conceded_after_loss",
                    f"Tras {count(len(found), 'pérdida')} se marcó que el equipo concedió progresión o tiro: {moments(found, s.titles)}."
                    + (f" En {shots} acabó en tiro." if shots else ""), [[e] for e in found])]


POSITIVE = (_half_turn_forward, _turn_under_pressure, _regained, _progressive_pass, _support_continuity)
REVIEW_PLAYER = (_costly_loss, _reception_to_loss, _own_third_pass, _heavy_touch)
REVIEW_TEAM = (_costly_loss, _conceded_after_loss, _own_third_pass)


def positives(s: Scope, limit: int) -> list[Finding]:
    """Ejemplos positivos de reglas distintas mientras se pueda, sin repetir eventos."""
    closeness = {"tight": 0, "near": 1}
    per_rule = [sorted(rule(s), key=lambda f: closeness.get(trait(f.events[0], "pressure") or "", 2)) for rule in POSITIVE]
    chosen: list[Finding] = []
    used: set[Any] = set()
    for depth in range(max(map(len, per_rule))):
        for found in per_rule:
            if len(chosen) < limit and depth < len(found) and not used & {e["id"] for e in found[depth].events}:
                chosen.append(found[depth])
                used |= {e["id"] for e in found[depth].events}
    return chosen


def reviews(s: Scope, rules: tuple, limit: int) -> list[Finding]:
    """Aspectos a revisar por orden de regla. Se salta el que solo repite pérdidas ya contadas en otro."""
    chosen: list[Finding] = []
    seen: set[Any] = set()
    for rule in rules:
        for f in rule(s):
            losses = {e["id"] for e in f.events if e["type"] == "loss"}
            if len(chosen) < limit and not (losses and losses <= seen):
                chosen.append(f)
                seen |= losses
    return chosen
