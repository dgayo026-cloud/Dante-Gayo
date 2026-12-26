"""Contenido de un informe: una función de los datos del proyecto. Mismas entradas, mismo contenido salvo la fecha.

Todo sale de tres sitios: las métricas de `metrics.engine`, los eventos y secuencias que cuentan, y las reglas de
`rules.py`. Lo que no se puede afirmar no se rellena: sale una frase con `tone: "missing"` que dice qué falta.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from typing import Any

from .. import db
from ..domain.text import fold
from ..ids import now_iso
from . import patterns, rules
from .refs import (
    FORMATS,
    PHASES,
    Statement,
    clip_ref,
    count,
    date_es,
    event_refs,
    listing,
    match_ref,
    num,
    sequence_ref,
    statement,
    trait,
)
from .source import Source, tagged

Section = dict[str, Any]

# Métricas que abren cada informe. El catálogo entero sigue en la pestaña Datos.
_CORE = ["touches", "receptions", "passes", "pass_pct"]
ROLE_METRICS = {
    "goalkeeper": ["shots_faced", "saves", "save_pct", "claims", "sweeps", "gk_distribution", "gk_distribution_pct"],
    "centre_back": [*_CORE, "passes_progressive", "duels", "duel_pct", "interceptions", "clearances", "recoveries", "losses"],
    "full_back": [*_CORE, "passes_progressive", "carries_progressive", "cross_pct", "duel_pct", "recoveries", "losses"],
    "midfielder": [*_CORE, "receptions_half_turn", "receptions_under_pressure", "passes_progressive", "passes_final_third", "recoveries", "losses", "pressures"],
    "winger": [*_CORE, "dribbles", "dribble_pct", "cross_pct", "box_entries", "shots", "losses"],
    "forward": [*_CORE, "shots", "shots_on_target", "goals", "runs", "pressures", "losses"],
}
OTHER_ROLE = [*_CORE, "recoveries", "losses", "duels"]
TEAM_METRICS = ["possession", "passes", "pass_pct", "passes_progressive", "passes_final_third", "passes_into_box", "shots", "shots_on_target",
                "goals", "recoveries", "recoveries_opp_half", "losses", "loss_response", "pressures"]

ROLES = {"goalkeeper": "Portero", "centre_back": "Central", "full_back": "Lateral", "midfielder": "Centrocampista", "winger": "Extremo",
         "forward": "Delantero", "other": "Otro"}
CHAIN_GAP_S, CHAIN_MIN, SEQUENCES = 8.0, 2, 3       # jugada seguida: acciones con menos de 8 s entre ellas, al menos 2
RIVAL_MIN_MATCHES = 3                               # con menos partidos no se habla de costumbre
MAX_CLIPS = 12


def build(conn: sqlite3.Connection, kind: str, match_ids: list[str], player_id: str | None = None, team_id: str | None = None) -> dict[str, Any]:
    """`content` de Report (types.ts)."""
    from ..metrics import engine

    source = Source(conn, match_ids)
    query = {"match_ids": source.match_ids, "player_id": player_id, "team_id": None if player_id else team_id}
    result = engine.compute(conn, {**query, "include_proposed": True})
    subject = db.get(conn, "players", player_id) if player_id else db.get(conn, "teams", team_id)
    sections = {"individual": _individual, "team": _team, "rival": _rival}[kind](source, result, subject)
    return {"sections": [s for s in sections if s], "exposure": result["exposure"], "generated_at": now_iso(),
            "criteria_version": result["criteria_version"], "pitch": None if kind == "rival" else _pitch(conn, query)}


def own_team(conn: sqlite3.Connection, matches: list[db.Row]) -> str | None:
    """El equipo propio si es el mismo en todos los partidos."""
    found = set()
    for m in matches:
        sides = {"home": m["home_team_id"], "away": m["away_team_id"]}
        own = sides.get(m["own_side"]) or next((t for t in sides.values() if t and db.get(conn, "teams", t)["is_own"]), None)
        found.add(own)
    return found.pop() if len(found) == 1 else None


# ── Los tres informes ────────────────────────────────────────────────────────────────────────


def _individual(source: Source, result: db.Row, player: db.Row) -> list[Section | None]:
    mine = [e for e in source.events if e["player_id"] == player["id"]]
    parts = {p["match_id"]: p for p in db.rows(source.conn, "SELECT * FROM participations WHERE player_id=?", (player["id"],)) if p["match_id"] in source.titles}
    roles = {(parts.get(m) or {}).get("role") or player["role"] for m in source.match_ids} - {None}
    role = roles.pop() if len(roles) == 1 else None
    numbers = sorted({n for m in source.match_ids if (n := (parts.get(m) or {}).get("number") or player["default_number"]) is not None})
    where = next((p["position_label"] for p in parts.values() if p["position_label"]), "") or player["position_label"]
    rows = [("Jugador", player["name"]), ("Dorsal", ", ".join(map(str, numbers))), ("Posición", where or ROLES.get(role or "", ""))]
    return [
        _context(source, rows),
        _coverage(source, result, player=True),
        _metrics(result, ROLE_METRICS.get(role or "", OTHER_ROLE)),
        _decisions(source, mine, role),
        _sequences(source, mine),
        _clips(source, mine, player["id"]),
    ]


def _team(source: Source, result: db.Row, team: db.Row) -> list[Section | None]:
    ours = [e for e in source.events if e["team_id"] == team["id"]]
    return [
        _context(source, [("Equipo", team["name"])]),
        _coverage(source, result),
        _metrics(result, TEAM_METRICS),
        _phases(source, team["id"]),
        _repeated(source, team["id"]),
        _work_points(source, ours),
        _clips(source, ours),
    ]


def _rival(source: Source, result: db.Row, team: db.Row) -> list[Section | None]:
    theirs = [e for e in source.events if e["team_id"] == team["id"]]
    return [
        _context(source, [("Rival", team["name"]), ("Partidos observados", str(len(source.matches)))]),
        _sample(source, result, theirs),
        _coverage(source, result),
        _rival_patterns(source, team["id"]),
        _phases(source, team["id"]),
        _metrics(result, TEAM_METRICS),
        _clips(source, theirs),
    ]


# ── Contexto, cobertura y cifras ─────────────────────────────────────────────────────────────


def _context(source: Source, rows: list[tuple[str, str]]) -> Section:
    """Los datos de quién y dónde. Lo que no consta se omite: no hace falta para leer el informe."""
    teams = {t["id"]: t["name"] for t in db.rows(source.conn, "SELECT id, name FROM teams WHERE project_id=?", (source.project_id,))}
    for m in source.matches:
        home, away = teams.get(m["home_team_id"]), teams.get(m["away_team_id"])
        score = f"{m['score_home']}–{m['score_away']}" if m["score_home"] is not None and m["score_away"] is not None else "–"
        facts = [date_es(m["date"]), m["competition"], m["venue"], FORMATS.get(m["format"])]
        value = f"{home} {score} {away}" if home and away else m["title"]
        rows.append(("Partido", " · ".join([value, *(f for f in facts if f)])))
    if any(a["origin"] == "synthetic" for tl in source.timelines.values() for a in tl.assets.values()):
        rows.append(("Origen del vídeo", "Sintético: sirve para comprobar el flujo y las fórmulas, no la calidad en vídeo real de grada."))
    return {"id": "context", "title": "Contexto", "kind": "context", "rows": [{"label": k, "value": v} for k, v in rows if v]}


def _coverage(source: Source, result: db.Row, *, player: bool = False) -> Section:
    x = result["exposure"]
    played_from = {"declared": "declarados", "stints": "según sus tramos en el campo"}
    shown = [
        *([("Jugados", x["played_min"], played_from.get(x["played_source"], ""))] if player or x["played_min"] is not None else []),
        ("Grabados", x["recorded_min"], "juego visible en el vídeo"),
        ("Revisados", x["reviewed_min"], "marcados como revisados al etiquetar"),
        *([("En imagen", x["visible_min"], "el jugador se ve en el plano"), ("Identidad fiable", x["reliable_min"], "sin tramos estimados ni de baja calidad"),
           ("Campo calibrado", x["calibrated_min"], "con posición medible")] if player else []),
    ]
    rows = [{"label": label, "value": "No disponible" if value is None else f"{num(value)} min" + (f" · {note}" if note else "")} for label, value, note in shown]
    refs = _match_refs(source)
    notes: list[Statement] = []
    recorded, reviewed = x["recorded_min"], x["reviewed_min"]
    if recorded and reviewed < recorded * source.criteria["coverage_complete"]:
        notes.append(statement("coverage:reviewed", f"Se han marcado como revisados {num(reviewed)} de {num(recorded)} min grabados. Los recuentos describen lo etiquetado, no el partido entero.", refs, "missing"))
    if player and x["visible_min"] is None:
        notes.append(statement("coverage:visible", "Nadie ha identificado al jugador en el vídeo, así que no se sabe cuánto tiempo sale en imagen. Analiza el vídeo y selecciónalo en el editor.", refs, "missing"))
    if player and x["played_min"] is None:
        notes.append(statement("coverage:played", "No constan los minutos jugados. Escríbelos en Configurar para que las tasas usen su tiempo real en el campo.", refs, "missing"))
    notes += [statement(f"coverage:warning:{i}", text, refs, "missing") for i, text in enumerate(result["warnings"])]
    return {"id": "coverage", "title": "Minutos y cobertura", "kind": "coverage", "rows": rows, "statements": notes}


def _metrics(result: db.Row, wanted: list[str]) -> Section:
    by_id = {m["id"]: m for m in result["metrics"]}
    return {"id": "metrics", "title": "Datos principales", "kind": "metrics", "metrics": [by_id[i] for i in wanted if i in by_id]}


def _pitch(conn: sqlite3.Connection, query: db.Row) -> dict[str, Any] | None:
    """Pases con ubicación, para dibujar el campo. None si no hay ninguno."""
    from ..metrics import engine

    data = engine.pitch(conn, {**query, "event_types": ["pass"]})
    return data if data["points"] else None


# ── Mediocentro: decisiones ──────────────────────────────────────────────────────────────────


def _decisions(source: Source, mine: list[db.Row], role: str | None) -> Section | None:
    """Dos ejemplos positivos, hasta dos aspectos a revisar y una acción. Solo para centrocampistas."""
    if role is None:
        return {"id": "decisions", "title": "Decisiones", "kind": "statements", "statements": [statement(
            "decisions:role", "Elige la posición del jugador en su ficha para saber qué reglas aplicar. El bloque de decisiones está preparado para centrocampistas.",
            _match_refs(source), "missing")]}
    if role != "midfielder":
        return None
    scope = rules.Scope(mine, source.criteria, source.titles)
    good, review = rules.positives(scope, 2), rules.reviews(scope, rules.REVIEW_PLAYER, 2)
    out = [statement(f.id, f.text, event_refs(f.events), "positive") for f in good]
    out += [statement(f.id, f.text, event_refs(f.events), "review") for f in review]
    if lead := next(iter([*review, *good]), None):
        out.append(statement(f"action:{lead.rule}", f"Para el próximo partido: {lead.action[:1].lower()}{lead.action[1:]}", event_refs(lead.events)))
        basis = scope.of_type("reception", "pass", "loss")
        if len(basis) < source.criteria["small_sample_n"]:
            out.append(statement("decisions:sample", f"Muestra pequeña: hay {count(len(basis), 'recepción, pase o pérdida', 'recepciones, pases y pérdidas')} en total. Esto describe jugadas concretas, no una costumbre.", event_refs(basis)))
    out += _decision_gaps(source, scope, len(good), bool(review))
    return {"id": "decisions", "title": "Decisiones", "kind": "statements", "statements": out}


def _decision_gaps(source: Source, scope: rules.Scope, n_good: int, has_review: bool) -> list[Statement]:
    """Qué etiquetar para que el bloque pueda decir más."""
    receptions, losses = scope.of_type("reception"), scope.of_type("loss")
    where = _match_refs(source)
    out = []
    if n_good < 2:
        blank = [r for r in receptions if trait(r, "body") is None]
        if not receptions:
            text, refs = "No hay recepciones etiquetadas. Etiqueta cada una con orientación corporal y presión, y también la acción que viene después: de ahí salen los ejemplos.", where
        elif blank:
            text, refs = f"Falta la orientación corporal en {len(blank)} de {count(len(receptions), 'recepción', 'recepciones')}. Complétala, junto con la presión, para encontrar más ejemplos.", event_refs(receptions)
        else:
            text, refs = "Con lo etiquetado no salen dos ejemplos que cumplan las reglas. Comprueba que después de cada recepción está etiquetado el pase, con su dirección y su resultado.", event_refs(receptions)
        out.append(statement("decisions:missing:positive", text, refs, "missing"))
    if not has_review:
        blank = [e for e in losses if trait(e, "zone") is None and trait(e, "danger") is None]
        if not losses:
            text, refs = "No hay pérdidas etiquetadas, así que no se puede señalar nada que revisar. Si el partido está revisado entero, márcalo como revisado.", where
        elif blank:
            text, refs = f"En {count(len(blank), 'pérdida')} no consta la zona ni si fue peligrosa. Complétalo para saber cuáles conviene revisar.", event_refs(blank)
        else:
            text, refs = "Ninguna acción etiquetada cumple las reglas de aspectos a revisar.", event_refs(losses)
        out.append(statement("decisions:missing:review", text, refs, "missing"))
    return out


# ── Secuencias y clips ───────────────────────────────────────────────────────────────────────


def _sequences(source: Source, mine: list[db.Row]) -> Section:
    """Primero las secuencias marcadas por la persona en las que interviene; después, sus jugadas más seguidas."""
    ids = {e["id"]: e for e in mine}
    marked = []
    for s in source.sequences:
        inside = [e for e in mine if e["id"] in s["event_ids"] or (e["asset_id"] == s["asset_id"] and s["t_start"] <= e["t"] < s["t_end"])]
        if inside:
            marked.append((inside, s))
    marked.sort(key=lambda p: -len(p[0]))
    chosen = marked[:SEQUENCES]
    out = [(inside[0], statement(f"sequence:{s['id']}", f"{s['clock']['label']} · {PHASES.get(s['phase'], 'Secuencia')}{': ' + s['title'] if s['title'] else ''}. {_told(inside)}.",
                                 [sequence_ref(s), *event_refs(inside)])) for inside, s in chosen]
    used = {e["id"] for inside, _ in chosen for e in inside}
    for chain in sorted(_chains(mine), key=len, reverse=True):
        if len(out) < SEQUENCES and not used & {e["id"] for e in chain}:
            seconds = chain[-1]["t"] - chain[0]["t"]
            out.append((chain[0], statement(f"sequence:{chain[0]['id']}", f"{chain[0]['clock']['label']} · {_told(chain)}, en {num(seconds, 0)} s.", event_refs(chain))))
    order = {i: n for n, i in enumerate(ids)}
    statements = [s for _, s in sorted(out, key=lambda x: order[x[0]["id"]])]
    if not statements:
        statements = [statement("sequence:missing", f"No hay secuencias marcadas ni jugadas con {CHAIN_MIN} acciones etiquetadas seguidas. Marca una secuencia en el editor para tener ejemplos completos.",
                                _match_refs(source), "missing")]
    return {"id": "sequences", "title": "Jugadas representativas", "kind": "statements", "statements": statements}


def _chains(events: list[db.Row]) -> list[list[db.Row]]:
    """Acciones del mismo jugador con menos de CHAIN_GAP_S entre una y la siguiente."""
    chains: list[list[db.Row]] = []
    for e in events:
        last = chains[-1][-1] if chains else None
        if last and last["asset_id"] == e["asset_id"] and last["clock"]["period_id"] == e["clock"]["period_id"] and e["t"] - last["t"] <= CHAIN_GAP_S:
            chains[-1].append(e)
        else:
            chains.append([e])
    return [c for c in chains if len(c) >= CHAIN_MIN]


def _told(events: list[db.Row]) -> str:
    """«Recepción, giro y pase»."""
    text = listing([e["type_label"].lower() for e in events])
    return text[:1].upper() + text[1:]


def _clips(source: Source, events: list[db.Row], player_id: str | None = None) -> Section | None:
    """Clips guardados de estas acciones, los favoritos primero."""
    ids = {e["id"] for e in events}
    rows = db.rows(source.conn, "SELECT * FROM clips WHERE match_id IN (SELECT value FROM json_each(?)) ORDER BY favorite DESC, match_id, t_start, id", (source.match_ids,))
    found = [c["id"] for c in rows if c["event_id"] in ids or (player_id and c["player_id"] == player_id)]
    return {"id": "clips", "title": "Clips", "kind": "clips", "clip_ids": found[:MAX_CLIPS]} if found else None


# ── Equipo ───────────────────────────────────────────────────────────────────────────────────


def _phases(source: Source, team_id: str) -> Section:
    """Secuencias por fase y, donde no las haya, los episodios de fase etiquetados como evento."""
    outcomes = _outcome_labels()
    out = []
    for phase, label in PHASES.items():
        sequences = [s for s in source.sequences if s["phase"] == phase and s["team_id"] in (team_id, None)]
        episodes = [e for e in source.events if e["type"] == "phase" and e["attrs"].get("phase") == phase and e["t_end"] and e["team_id"] in (team_id, None)
                    and not any(s["asset_id"] == e["asset_id"] and s["t_start"] < e["t_end"] and e["t"] < s["t_end"] for s in sequences)]
        if not sequences and not episodes:
            continue
        seconds = sum(s["t_end"] - s["t_start"] for s in sequences) + sum(e["t_end"] - e["t"] for e in episodes)
        ends = Counter(outcomes.get(s["outcome"], s["outcome"]) for s in sequences if s["outcome"])
        how = f" Final: {listing([f'{k.lower()} ({n})' for k, n in sorted(ends.items(), key=lambda kv: (-kv[1], kv[0]))])}." if ends else ""
        out.append(statement(f"phase:{phase}", f"{label}: {count(len(sequences) + len(episodes), 'secuencia')}, {num(seconds, 0)} s etiquetados.{how}",
                             [*map(sequence_ref, sequences), *event_refs(episodes)]))
    if not out:
        out = [statement("phase:missing", "No hay secuencias ni fases etiquetadas. Márcalas en el editor para ver cuánto dura cada fase y cómo acaba.", _match_refs(source), "missing")]
    return {"id": "phases", "title": "Fases de juego", "kind": "statements", "statements": out}


def _outcome_labels() -> dict[str, str]:
    from ..domain import taxonomy

    return taxonomy.base()["outcomes"]


def _repeated(source: Source, team_id: str) -> Section:
    """Etiquetas propias que aparecen al menos dos veces en acciones del equipo o sin equipo."""
    names: dict[str, str] = {}
    for x in [*source.sequences, *source.events]:
        if x["team_id"] in (team_id, None):
            for tag in x["tags"]:
                names.setdefault(fold(tag), tag)
    found = []
    for key, tag in names.items():
        events, sequences = ([x for x in xs if x["team_id"] in (team_id, None)] for xs in tagged(source, tag))
        n, where = len(events) + len(sequences), {x["match_id"] for x in (*events, *sequences)}
        if n >= 2:
            matches = f" en {len(where)} de {count(len(source.matches), 'partido')}" if len(source.matches) > 1 else ""
            found.append((-n, key, statement(f"tag:{key}", f"«{tag}» aparece {n} veces{matches}.", [*map(sequence_ref, sequences), *event_refs(events)])))
    statements = [s for _, _, s in sorted(found, key=lambda x: x[:2])]
    if not statements:
        statements = [statement("tag:missing", "Ninguna etiqueta propia se repite. Pon la misma etiqueta a las jugadas que se parezcan para verlas juntas aquí.", _match_refs(source), "missing")]
    return {"id": "patterns", "title": "Patrones", "kind": "patterns", "statements": statements}


def _work_points(source: Source, ours: list[db.Row]) -> Section:
    found = rules.reviews(rules.Scope(ours, source.criteria, source.titles), rules.REVIEW_TEAM, 3)
    out = []
    for f in found:
        out.append(statement(f.id, f.text, event_refs(f.events), "review"))
        out.append(statement(f"action:{f.rule}", f"Para entrenar: {rules.TEAM_ACTIONS[f.rule]}", event_refs(f.events)))
    if not out:
        out = [statement("work:missing", "Ninguna acción etiquetada cumple las reglas de puntos de trabajo. Etiqueta las pérdidas con su zona, si fueron peligrosas y qué hizo el equipo después.",
                         _match_refs(source), "missing")]
    return {"id": "work", "title": "Puntos de trabajo", "kind": "statements", "statements": out}


# ── Rival ────────────────────────────────────────────────────────────────────────────────────


def _sample(source: Source, result: db.Row, theirs: list[db.Row]) -> Section:
    minutes, n = result["exposure"]["recorded_min"], len(source.matches)
    refs = _match_refs(source)
    out = [statement("sample:size", f"Muestra: {count(n, 'partido')}, {num(minutes)} min grabados y {count(len(theirs), 'acción etiquetada', 'acciones etiquetadas')} de este equipo.", [*refs, *event_refs(theirs)])]
    if n < RIVAL_MIN_MATCHES or minutes < source.criteria["small_sample_min"]:
        out.append(statement("sample:small", "Muestra pequeña: lo que sigue describe lo visto en estos partidos. No permite asegurar que el rival juegue siempre así.", refs, "review"))
    return {"id": "sample", "title": "Tamaño de la muestra", "kind": "statements", "statements": out}


def _rival_patterns(source: Source, team_id: str) -> Section:
    out: list[Statement] = []
    known = patterns.of_team(source.conn, team_id)
    for p in known:
        seen = patterns.observe(source, p)
        examples, counters = source.clips(p["clip_ids"]), source.clips(p["counter_clip_ids"])
        phase = f" ({PHASES[p['phase']].lower()})" if p["phase"] in PHASES else ""
        if not seen.refs:
            why = f"ninguna jugada de estos partidos lleva la etiqueta «{p['tag']}»" if p["tag"] else "no tiene etiqueta ni clips de ejemplo de estos partidos"
            out.append(statement(f"pattern:{p['id']}", f"«{p['title']}»{phase}: {why}. Etiqueta las jugadas donde ocurra para contarlas.", _match_refs(source), "missing"))
        else:
            times = "aparece 1 vez" if len(seen.refs) == 1 else f"aparece {len(seen.refs)} veces"
            once = " Visto en un solo partido." if len(seen.match_ids) == 1 and len(source.matches) > 1 else ""
            described = f" {p['description']}" if p["description"] else ""
            out.append(statement(f"pattern:{p['id']}", f"«{p['title']}»{phase}: {times} en {len(seen.match_ids)} de {count(len(source.matches), 'partido')}.{once}{described}", seen.refs))
        for key, label, clips in (("examples", "Ejemplos", examples), ("counter", "Contraejemplos", counters)):
            if clips:
                out.append(statement(f"pattern:{p['id']}:{key}", f"{label}: {listing([_clip_name(source, c) for c in clips])}.", [clip_ref(c) for c in clips]))
        if examples and not counters:
            out.append(statement(f"pattern:{p['id']}:counter", "Sin contraejemplos guardados. Busca una jugada en la que no ocurra: ayuda a saber de qué depende.", [clip_ref(c) for c in examples], "missing"))
    if not known:
        out = [statement("pattern:missing", "Este rival no tiene patrones guardados. Crea uno en su ficha y pon su etiqueta a las jugadas donde ocurra.", _match_refs(source), "missing")]
    return {"id": "patterns", "title": "Patrones observados", "kind": "patterns", "statements": out}


def _clip_name(source: Source, c: db.Row) -> str:
    match = f", {source.titles[c['match_id']]}" if len(source.matches) > 1 and c["match_id"] in source.titles else ""
    return f"{c['title']} ({c['clock']['label']}{match})"


def _match_refs(source: Source) -> list[dict[str, Any]]:
    return [match_ref(m) for m in source.matches]

