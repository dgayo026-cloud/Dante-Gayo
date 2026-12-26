"""Piezas comunes de informes y asistente: frases con su prueba enlazada, y textos en español.

Una frase con cifra lleva siempre en `refs` los eventos, secuencias, clips o métricas de los que sale.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

from .. import clocks, geometry
from ..db import Row

Ref = dict[str, Any]
Statement = dict[str, Any]
COUNTED = clocks.COUNTED


def ref(kind: str, id_: str, label: str, match_id: str | None = None, asset_id: str | None = None, t: float | None = None) -> Ref:
    return {"kind": kind, "id": id_, "label": label, "match_id": match_id, "asset_id": asset_id, "t": t}


def event_ref(e: Row) -> Ref:
    return ref("event", e["id"], f"{e['clock']['label']} · {e['type_label']}", e["match_id"], e["asset_id"], e["t"])


def event_refs(events: Iterable[Row]) -> list[Ref]:
    return [event_ref(e) for e in events]


def metric_ref(m: Row, match_id: str | None = None) -> Ref:
    return ref("metric", m["id"], m["name"], match_id)


def clip_ref(c: Row, label: str | None = None) -> Ref:
    return ref("clip", c["id"], label or c["title"], c["match_id"], c["asset_id"], c["t_start"])


def sequence_ref(s: Row) -> Ref:
    if s["event"]:                          # marcada como Fase en el editor: lo que se abre es ese evento
        return event_ref(s["event"])
    return ref("sequence", s["id"], f"{s['clock']['label']} · {s['title'] or PHASES.get(s['phase'], 'Secuencia')}", s["match_id"], s["asset_id"], s["t_start"])


def match_ref(m: Row) -> Ref:
    return ref("match", m["id"], m["title"], m["id"])


def statement(id_: str, text: str, refs: Iterable[Ref] = (), tone: str = "neutral") -> Statement:
    return {"id": id_, "text": text, "refs": list(refs), "tone": tone}


PHASES = {
    "build_up": "Salida de balón", "attack": "Ataque organizado", "defence": "Defensa", "transition_off": "Transición ofensiva",
    "transition_def": "Transición defensiva", "set_piece": "Balón parado", "other": "Otras",
}
FORMATS = {k: v["label"] for k, v in geometry.FORMATS.items()}


# ── Texto ────────────────────────────────────────────────────────────────────────────────────


def num(value: float, decimals: int = 1) -> str:
    """31.40 -> «31,4»; 45.0 -> «45»."""
    text = f"{value:.{decimals}f}"
    return (text.rstrip("0").rstrip(".") if "." in text else text).replace(".", ",")


def count(n: int, singular: str, plural: str | None = None) -> str:
    return f"{n} {singular if n == 1 else plural or plural_of(singular)}"


def plural_of(text: str) -> str:
    """Plural de un nombre de evento: «pérdida forzada» -> «pérdidas forzadas», «saque de banda» -> «saques de banda»."""
    words = text.split(" ")
    for i, w in enumerate(words):
        if w in ("de", "del", "al", "a") or w.startswith("("):
            break
        if w.endswith(("ción", "sión")):
            words[i] = w[:-2] + "ones"
        elif not w.endswith("s"):
            words[i] = w + ("s" if w[-1:] in "aeiou" else "es")
    return " ".join(words)


def listing(items: list[str], limit: int = 8) -> str:
    """«a, b y c». Con más de `limit`, corta y dice cuántos faltan: los enlaces llevan todos."""
    if len(items) > limit:
        return f"{', '.join(items[:limit])} y {len(items) - limit} más"
    return _joined(items, "e" if items and re.match(r"\W*h?[ií](?![aeou])", items[-1], re.IGNORECASE) else "y")


def either(items: list[str]) -> str:
    """«a, b o c»."""
    return _joined(items, "u" if items and re.match(r"\W*h?[oó]", items[-1], re.IGNORECASE) else "o")


def _joined(items: list[str], word: str) -> str:
    return f"{', '.join(items[:-1])} {word} {items[-1]}" if len(items) > 1 else "".join(items)


def moments(events: list[Row], titles: dict[str, str] | None = None) -> str:
    """Minutos de una lista de eventos. Si se miran varios partidos (`titles`), cada minuto va con el suyo, aunque todos sean del mismo."""
    several = titles and len(titles) > 1
    return listing([f"{e['clock']['label']} ({titles[e['match_id']]})" if several else e["clock"]["label"] for e in events])


def date_es(iso: str | None) -> str | None:
    parts = (iso or "").split("-")
    return "/".join(reversed(parts)) if len(parts) == 3 else iso


# ── Lectura de eventos ───────────────────────────────────────────────────────────────────────


def trait(e: Row, key: str) -> Any:
    """Cualidad de un evento: lo marcado a mano o lo que sale de las coordenadas. None si no se sabe."""
    value = e["derived"].get(key)
    if value is None:
        value = e["attrs"].get(key)
    return None if value in ("", "unknown") else value


def following(events: list[Row], anchor: Row, window_s: float) -> list[Row]:
    """Eventos desde `anchor` en el mismo vídeo y la misma parte, dentro de la ventana. `events` va por orden de tiempo.

    Entra también lo etiquetado en el mismo instante: entre dos etiquetas iguales de tiempo no hay orden que valga.
    """
    return [e for e in events if e["id"] != anchor["id"] and e["match_id"] == anchor["match_id"] and e["asset_id"] == anchor["asset_id"]
            and e["clock"]["period_id"] == anchor["clock"]["period_id"] and 0 <= e["t"] - anchor["t"] <= window_s]


def seconds_between(a: Row, b: Row) -> str:
    return f"{num(b['t'] - a['t'], 0)} s"
