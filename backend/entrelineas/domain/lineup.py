"""Alineación de un partido: quién estuvo, con qué dorsal, de inicio o en el banquillo, y los cambios.

Cada operación es un solo paso de deshacer. Un rato en el campo (`stints`) va en reloj de periodo; sin final, hasta que acaba la parte.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from .. import db, journal
from ..clocks import Timeline, fmt
from ..errors import AppError, Conflict
from . import people
from .matches import _checked, _entry, _follow_team

FIELDS = ("number", "role", "position_label", "starter", "played")


# ── La lista entera ──────────────────────────────────────────────────────────────────────────


def replace(conn: sqlite3.Connection, match_id: str, team_id: str, entries: list[db.Row]) -> None:
    """Deja la alineación de un equipo como dice `entries`. De quien sigue se conserva lo que no venga, y siempre sus ratos en el campo.

    Escribir un nombre crea una ficha nueva: para alguien que ya existe se manda su `player_id`."""
    match = db.get(conn, "matches", match_id)
    if team_id not in (match["home_team_id"], match["away_team_id"]):
        raise AppError("equipo_de_otro_partido", "Ese equipo no juega este partido.", {"team_id": team_id}, status=422)
    with journal.change(conn, match_id, "Guardar la alineación") as ch:
        here = {r["player_id"]: r for r in db.rows(conn, "SELECT * FROM participations WHERE match_id=? ORDER BY number IS NULL, number, id", (match_id,))}
        listed: list[db.Row] = []
        for e in entries:
            old = here.get(e.get("player_id"))
            player = _player(conn, match, team_id, e)
            if any(r["player_id"] == player["id"] for r in listed):
                raise AppError("jugador_repetido", f"«{player['name']}» está dos veces en la lista.", {"player_id": player["id"]}, status=422)
            if old and old["team_id"] not in (None, team_id):
                raise Conflict("en_el_otro_equipo", f"«{player['name']}» ya está en la alineación del otro equipo. Quítalo de allí primero.", {"player_id": player["id"]})
            given = _checked(conn, match, {k: e[k] for k in FIELDS if k in e})
            before = people.team_in(match, old, player)
            row = (ch.update("participations", old["id"], {**given, "team_id": team_id}) if old
                   else ch.insert("participations", {**_entry(conn, match, player["id"]), **given, "team_id": team_id}))
            _follow_team(conn, ch, row, before)
            _sensible(row, player["name"])
            listed.append({**row, "name": player["name"]})
        _own_numbers(listed)
        kept = {r["player_id"] for r in listed}
        gone = [r for r in here.values() if r["team_id"] == team_id and r["player_id"] not in kept]
        _free_to_go(conn, match_id, gone)
        for r in gone:
            ch.delete("participations", r["id"])
        # «Soy yo» se dice una vez: en los demás partidos en los que estás, las jugadas que etiquetes también salen a tu nombre.
        if not match["main_player_id"] and (me := next((p for p in kept if db.get(conn, "players", p)["is_me"]), None)):
            db.update(conn, "matches", match_id, {"main_player_id": me})


def _player(conn: sqlite3.Connection, match: db.Row, team_id: str, entry: db.Row) -> db.Row:
    if entry.get("player_id"):
        player = db.get(conn, "players", entry["player_id"])
        if player["project_id"] != match["project_id"]:
            raise AppError("otro_proyecto", "Ese jugador es de otro proyecto.", status=422)
        return player
    name = (entry.get("player_name") or "").strip()
    if not name:
        raise AppError("falta_jugador", "Elige un jugador o escribe su nombre.", status=422)
    return db.insert(conn, "players", {"project_id": match["project_id"], "team_id": team_id, "name": name, "default_number": entry.get("number"),
                                       "role": entry.get("role"), "position_label": entry.get("position_label") or ""})


def _sensible(row: db.Row, name: str) -> None:
    if row["played"] is False and (row["starter"] or row["stints"] or row["minutes_declared"]):
        why = "es titular" if row["starter"] else "tiene minutos apuntados en este partido"
        raise AppError("no_jugo_con_minutos", f"«{name}» {why}: no puede constar que no jugó. Corrige una de las dos cosas.", {"player_id": row["player_id"]}, status=422)


def _own_numbers(rows: list[db.Row]) -> None:
    """Cada dorsal es de uno solo."""
    wearing: dict[int, str] = {}
    for r in rows:
        if r["number"] is None:
            continue
        if r["number"] in wearing:
            raise _same_number(r["number"], wearing[r["number"]], r["name"])
        wearing[r["number"]] = r["name"]


def _same_number(number: int, one: str, other: str) -> AppError:
    return AppError("dorsal_repetido", f"El {number} lo llevan «{one}» y «{other}». Si uno cambió de dorsal a mitad del partido, apúntalo en su rato en el campo.",
                    {"number": number}, status=422)


def _free_to_go(conn: sqlite3.Connection, match_id: str, rows: list[db.Row]) -> None:
    """No se quita de la lista a quien ya tiene algo en el partido: dejaría jugadas y minutos de alguien que no estuvo."""
    busy = []
    for r in rows:
        who = {"m": match_id, "p": r["player_id"]}
        events = db.one(conn, """SELECT count(*) AS n FROM events WHERE match_id=:m AND review_status<>'rejected'
            AND (player_id=:p OR EXISTS (SELECT 1 FROM json_each(participants) WHERE json_extract(value,'$.player_id')=:p))""", who)["n"]
        seen = db.one(conn, "SELECT id FROM identity_links WHERE match_id=:m AND player_id=:p AND status='confirmed' LIMIT 1", who) is not None
        minutes = bool(r["stints"] or r["minutes_declared"])
        if events or seen or minutes:
            busy.append({"player_id": r["player_id"], "name": db.get(conn, "players", r["player_id"])["name"], "events": events, "identity": seen, "minutes": minutes})
    if busy:
        raise Conflict("jugador_con_datos", f"{_listed([_why(b) for b in busy])} en este partido. Déjal{'o' if len(busy) == 1 else 'os'} en la lista, o corrige antes lo que tenga{'' if len(busy) == 1 else 'n'}.",
                       {"players": busy})


def _why(b: dict[str, Any]) -> str:
    n = b["events"]
    has = [text for text, yes in ((f"{n} jugada{'' if n == 1 else 's'}", n), ("su recorrido en el vídeo", b["identity"]), ("minutos apuntados", b["minutes"])) if yes]
    return f"«{b['name']}» tiene {_listed(has)}"


def _listed(texts: list[str]) -> str:
    return " y ".join([", ".join(texts[:-1]), texts[-1]] if len(texts) > 1 else texts)


# ── Propuesta ────────────────────────────────────────────────────────────────────────────────


def suggestion(conn: sqlite3.Connection, match_id: str, team_id: str) -> dict[str, Any]:
    """`LineupSuggestion` de types.ts: la del partido anterior de ese equipo o, si no hay ninguna, su plantilla. No guarda nada."""
    match = db.get(conn, "matches", match_id)
    if db.get(conn, "teams", team_id)["project_id"] != match["project_id"]:
        raise AppError("otro_proyecto", "Ese equipo es de otro proyecto.", status=422)
    # El más cercano hacia atrás; si solo los hay posteriores, el siguiente. Los que no tienen fecha, al final.
    last = db.one(conn, """SELECT m.id, m.title FROM matches m WHERE m.id<>:m AND m.kind='match' AND :t IN (m.home_team_id, m.away_team_id)
        AND EXISTS (SELECT 1 FROM participations p WHERE p.match_id=m.id AND p.team_id=:t)
        ORDER BY m.date IS NULL, CASE WHEN m.date > :d THEN m.date END, m.date DESC, m.created_at DESC LIMIT 1""", {"m": match_id, "t": team_id, "d": match["date"] or "9999"})
    if last:
        rows = db.rows(conn, """SELECT pa.player_id, p.name AS player_name, pa.number, pa.role, pa.position_label, pa.starter FROM participations pa JOIN players p ON p.id=pa.player_id
            WHERE pa.match_id=? AND pa.team_id=? ORDER BY pa.starter IS NULL, pa.starter DESC, pa.number IS NULL, pa.number, p.name""", (last["id"], team_id))
    else:
        rows = db.rows(conn, """SELECT id AS player_id, name AS player_name, default_number AS number, role, position_label, NULL AS starter FROM players
            WHERE team_id=? ORDER BY default_number IS NULL, default_number, name""", (team_id,))
    worn: set[int] = set()
    for r in rows:      # con el mismo dorsal en dos fichas, el segundo entra sin él
        r["starter"] = None if r["starter"] is None else bool(r["starter"])
        r["number"] = None if r["number"] in worn else r["number"]
        worn |= {r["number"]} - {None}
    return {"source": "last_match" if last else "roster", "title": last["title"] if last else None, "entries": rows}


# ── Cambios ──────────────────────────────────────────────────────────────────────────────────


def substitute(conn: sqlite3.Connection, match_id: str, period_id: str, at_s: float, out_id: str | None, in_id: str | None, number: int | None = None) -> None:
    """Cierra el rato de quien sale y abre el de quien entra. Vale con uno solo: una expulsión, o alguien que se incorpora tarde."""
    db.get(conn, "matches", match_id)
    periods = db.rows(conn, "SELECT * FROM periods WHERE match_id=? AND kind<>'PENS' ORDER BY ord", (match_id,))
    k = next((i for i, p in enumerate(periods) if p["id"] == period_id), None)
    if k is None:
        raise AppError("parte_no_valida", "Esa parte no es de este partido, o es una tanda de penaltis.", {"period_id": period_id}, status=422)
    if not out_id and not in_id:
        raise AppError("falta_jugador", "Di quién sale o quién entra.", status=422)
    if out_id == in_id:
        raise AppError("mismo_jugador", "Quien sale y quien entra no pueden ser la misma persona.", status=422)
    timeline = Timeline.load(conn, match_id)
    minute, end = timeline.clock_label(period_id, at_s), _length(timeline, periods[k])
    if at_s < 0 or (end and at_s >= end):
        raise AppError("minuto_fuera", f"«{periods[k]['name']}» dura {fmt(end or 0)} y el cambio no cae dentro. Si duró más, apunta su duración en las partes.", {"at_s": at_s, "length_s": end}, status=422)
    leaves, enters = (_in_match(conn, match_id, p) if p else None for p in (out_id, in_id))
    if leaves and enters and leaves["team_id"] != enters["team_id"]:
        raise AppError("equipos_distintos", f"«{leaves['name']}» y «{enters['name']}» no son del mismo equipo.", status=422)
    ids = [p["id"] for p in periods]
    with journal.change(conn, match_id, "Apuntar un cambio" if leaves and enters else "Apuntar quién sale" if leaves else "Apuntar quién entra") as ch:
        if leaves:
            stints = _out(leaves, ids, k, at_s, minute)
            patch = {"stints": stints, "played": True} if stints else {"stints": [], "played": False, "starter": False}       # se cayó antes de empezar
            ch.update("participations", leaves["id"], _checked(conn, {"id": match_id}, patch))
        if enters:
            patch = {"stints": _in(enters, ids, k, at_s, minute), "played": True}
            kick_off = not k and not at_s
            if kick_off or (enters["starter"] is None and not enters["stints"]):
                patch["starter"] = kick_off     # quien entra con el partido empezado no salió de inicio
            if number is not None:
                patch |= _wears(conn, match_id, enters, number, patch["stints"], period_id, at_s)
            ch.update("participations", enters["id"], _checked(conn, {"id": match_id}, patch))


def _length(timeline: Timeline, period: db.Row) -> float:
    """Lo que dura la parte para las métricas: lo declarado o, si no, lo mayor entre lo reglamentario y lo grabado. 0 si no se sabe."""
    recorded = max(((s["period_start_s"] or 0.0) + s["t_end"] - s["t_start"] for s in timeline.clocked if s["period_id"] == period["id"]), default=0.0)
    return period["duration_s"] or max(period["nominal_s"] or 0.0, recorded)


def _in_match(conn: sqlite3.Connection, match_id: str, player_id: str) -> db.Row:
    row = db.one(conn, "SELECT pa.*, p.name FROM participations pa JOIN players p ON p.id=pa.player_id WHERE pa.match_id=? AND pa.player_id=?", (match_id, player_id))
    if row is None:
        raise AppError("no_esta_en_la_lista", f"«{db.get(conn, 'players', player_id)['name']}» no está en la alineación de este partido. Añádelo primero.", {"player_id": player_id}, status=422)
    return row


def _ratos(row: db.Row, periods: list[str]) -> list[db.Row]:
    """Sus ratos en el campo. Si no constan y salió de inicio, las partes enteras."""
    return [dict(s) for s in row["stints"]] or ([{"period_id": p, "start_s": 0.0, "end_s": None} for p in periods] if row["starter"] else [])


def _current(stints: list[db.Row], period_id: str, at_s: float) -> db.Row | None:
    return next((s for s in stints if s["period_id"] == period_id and s["start_s"] <= at_s and (s["end_s"] is None or at_s < s["end_s"])), None)


def _out(row: db.Row, periods: list[str], k: int, at_s: float, minute: str) -> list[db.Row]:
    stints = _ratos(row, periods)
    now = _current(stints, periods[k], at_s)
    if now is None:
        raise AppError("no_esta_en_el_campo", f"No consta que «{row['name']}» esté en el campo en {minute}. Márcalo como titular o apunta antes cuándo entró.", {"player_id": row["player_id"]}, status=422)
    straight_on = now["end_s"] is None
    now["end_s"] = at_s
    gone = [now] if now["start_s"] >= at_s else []      # cambio en el descanso: esa parte no la juega
    for p in periods[k + 1:]:       # seguía en el campo en las partes siguientes: ya no. Una vuelta posterior, apuntada aparte, se queda
        after = next((s for s in stints if s["period_id"] == p and s["start_s"] == 0), None) if straight_on else None
        if after is None:
            break
        gone.append(after)
        straight_on = after["end_s"] is None
    return [s for s in stints if not any(s is g for g in gone)]


def _in(row: db.Row, periods: list[str], k: int, at_s: float, minute: str) -> list[db.Row]:
    stints = _ratos(row, periods)
    if _current(stints, periods[k], at_s):
        raise AppError("ya_esta_en_el_campo", f"«{row['name']}» ya está en el campo en {minute}.", {"player_id": row["player_id"]}, status=422)
    if any(s["period_id"] == periods[k] and s["start_s"] > at_s for s in stints):
        raise AppError("ya_entra_despues", f"Ya consta que «{row['name']}» entra más tarde en esa parte. Corrige ese rato en lugar de añadir otro.", {"player_id": row["player_id"]}, status=422)
    later = [p for p in periods[k + 1:]]
    played = {s["period_id"] for s in stints}
    return [*stints, {"period_id": periods[k], "start_s": at_s, "end_s": None}, *({"period_id": p, "start_s": 0.0, "end_s": None} for p in later if p not in played)]


def _wears(conn: sqlite3.Connection, match_id: str, row: db.Row, number: int, stints: list[db.Row], period_id: str, at_s: float) -> db.Row:
    """El dorsal con el que entra: el suyo del partido o, si ya tenía otro, solo el de ese rato."""
    if number == row["number"]:
        return {}
    for mate in db.rows(conn, "SELECT pa.*, p.name FROM participations pa JOIN players p ON p.id=pa.player_id WHERE pa.match_id=? AND pa.team_id IS ? AND pa.player_id<>?", (match_id, row["team_id"], row["player_id"])):
        now = _current(mate["stints"], period_id, at_s)
        if number in (mate["number"], (now or {}).get("number")):
            raise _same_number(number, mate["name"], row["name"])
    if row["number"] is None:
        return {"number": number}
    return {"stints": [{**s, "number": number} if s["period_id"] == period_id and s["start_s"] == at_s or s not in row["stints"] else s for s in stints]}
