"""Personas: qué partidos son de cada jugador, su historial al cambiar la ficha y la unión de fichas duplicadas."""

from __future__ import annotations

import sqlite3
from typing import Any

from .. import db, journal
from ..errors import AppError, Conflict
from ..ids import now_iso

# ── Sus partidos ─────────────────────────────────────────────────────────────────────────────


# Lo que pone a un jugador en un partido: (tabla, partido, jugador, condición). Está en la lista, es el jugador principal o hay algo suyo
# confirmado. Una propuesta sin confirmar no lo pone. Es la única definición de «sus partidos» de la aplicación.
_ACTED = (("events", "match_id", "player_id", "review_status IN ('confirmed','corrected')"), ("identity_links", "match_id", "player_id", "status='confirmed'"))
_SOURCES = (("participations", "match_id", "player_id", "1"), ("matches", "id", "main_player_id", "1"), *_ACTED)


def matches_of(player: str, sources: tuple = _SOURCES) -> str:
    """Partidos de un jugador, como subconsulta. `player` es la expresión SQL con su id."""
    return f"({' UNION '.join(f'SELECT {match} FROM {table} WHERE {who}={player} AND {where}' for table, match, who, where in sources)})"


def acted_in(conn: sqlite3.Connection, player_id: str) -> set[str]:
    """Partidos en los que hay algo suyo confirmado: una acción o su identidad en el vídeo."""
    return {r["id"] for r in conn.execute(f"SELECT id FROM matches WHERE id IN {matches_of(':p', _ACTED)}", {"p": player_id})}


def players_in(conn: sqlite3.Connection, match_ids: list[str]) -> dict[str, list[str]]:
    """Lo mismo visto desde los partidos: {jugador: sus partidos entre estos}, en el orden en que llegan."""
    sql = " UNION ".join(f"SELECT {who} AS player_id, {match} AS match_id FROM {table} WHERE {match} IN (SELECT value FROM json_each(:ids)) "
                         f"AND {who} IS NOT NULL AND {where}" for table, match, who, where in _SOURCES)
    out: dict[str, list[str]] = {}
    for r in db.rows(conn, sql, {"ids": match_ids}):
        out.setdefault(r["player_id"], []).append(r["match_id"])
    order = {m: i for i, m in enumerate(match_ids)}
    return {p: sorted(found, key=order.__getitem__) for p, found in out.items()}


# Cómo estuvo en un partido: sale de su participación. De la ficha solo se toma lo que en el partido no se apuntó.


def team_in(match: db.Row, participation: db.Row | None, player: db.Row | None) -> str | None:
    """Su equipo en el partido; si no consta, el de su ficha cuando es uno de los dos que juegan."""
    usual = (player or {}).get("team_id")
    return (participation or {}).get("team_id") or (usual if usual and usual in (match["home_team_id"], match["away_team_id"]) else None)


def role_in(participation: db.Row | None, player: db.Row | None) -> str | None:
    return (participation or {}).get("role") or (player or {}).get("role")


def roles_in(participation: db.Row | None, player: db.Row | None) -> set[str | None]:
    """Todos sus roles en el partido: el de cada rato o, si no hay ratos, el del partido."""
    usual = role_in(participation, player)
    return {s.get("role") or usual for s in (participation or {}).get("stints") or []} or {usual}


def did_play(participation: db.Row | None) -> bool | None:
    """¿Jugó, según su participación? None si no se ha apuntado nada que lo diga."""
    p = participation or {}
    if p.get("played") is not None:
        return bool(p["played"])
    if p.get("minutes_declared") is not None:
        return p["minutes_declared"] > 0
    return True if p.get("stints") or p.get("starter") else None


# Los entrenamientos y los vídeos sueltos se ven en la biblioteca, pero no son partidos de temporada.
PLAYERS_SQL = f"""SELECT p.*, t.name AS team_name, (SELECT count(*) FROM matches m WHERE m.kind='match' AND m.id IN {matches_of("p.id")}) AS n_matches
    FROM players p LEFT JOIN teams t ON t.id=p.team_id"""


def view(conn: sqlite3.Connection, player_id: str) -> dict[str, Any]:
    """`Player` de types.ts."""
    db.get(conn, "players", player_id)
    return db.one(conn, f"{PLAYERS_SQL} WHERE p.id=?", (player_id,))


def season_matches(conn: sqlite3.Connection, player_id: str) -> list[db.Row]:
    """Sus partidos de temporada, del más antiguo al más reciente."""
    return db.rows(conn, f"SELECT m.* FROM matches m WHERE m.kind='match' AND m.id IN {matches_of(':p')} ORDER BY m.date IS NULL, m.date, m.created_at, m.id",
                   {"p": player_id})


# ── Historial ────────────────────────────────────────────────────────────────────────────────

# Lo que un partido toma de la ficha cuando en él no se apuntó nada.
USUAL = {"team_id": "team_id", "role": "role", "default_number": "number", "position_label": "position_label"}


def keep_history(conn: sqlite3.Connection, player: db.Row, fields: tuple[str, ...] = tuple(USUAL)) -> None:
    """Antes de cambiar una ficha, los partidos que dependían de ella se quedan con lo que venían usando: equipo, rol, dorsal y posición.

    En los suyos en que no está en la lista (tiene acciones o es el jugador principal), se le apunta con esos mismos datos, y se va si deja de tener algo
    allí (`journal.bump`). No cambia ninguna cifra, así que no sube la revisión ni gasta un paso de deshacer."""
    usual = {USUAL[f]: player[f] for f in fields if player[f] not in (None, "")}
    if not usual:
        return
    listed = db.rows(conn, "SELECT pa.*, m.home_team_id, m.away_team_id FROM participations pa JOIN matches m ON m.id=pa.match_id WHERE pa.player_id=?",
                     (player["id"],))
    for p in listed:
        plays = usual.get("team_id") in (p["home_team_id"], p["away_team_id"])
        if patch := {k: v for k, v in usual.items() if p[k] in (None, "") and (k != "team_id" or plays)}:
            db.update(conn, "participations", p["id"], patch)
    unlisted = db.rows(conn, f"""SELECT id, home_team_id, away_team_id FROM matches WHERE id IN {matches_of(':p')}
        AND id NOT IN (SELECT match_id FROM participations WHERE player_id=:p)""", {"p": player["id"]})
    for m in unlisted:
        everything = {USUAL[f]: player[f] for f in USUAL if player[f] is not None}
        if everything.get("team_id") not in (m["home_team_id"], m["away_team_id"]):
            everything.pop("team_id", None)
        db.insert(conn, "participations", {"match_id": m["id"], "player_id": player["id"], "implied": True, **everything})


def update(conn: sqlite3.Connection, player: db.Row, patch: db.Row) -> None:
    changed = tuple(f for f in USUAL if f in patch and patch[f] != player[f])
    if changed:
        keep_history(conn, player, changed)
    db.update(conn, "players", player["id"], patch)


# ── Unir dos fichas ──────────────────────────────────────────────────────────────────────────

def _tables(conn: sqlite3.Connection) -> dict[str, tuple[list[str], str]]:
    """Columnas de texto y JSON de cada tabla, y qué filas son de unos partidos (`:matches`). El id de un jugador puede estar en cualquiera:
    buscarlo en todas evita dejarse una."""
    found, chosen = {}, "(SELECT value FROM json_each(:matches))"
    for t in [r["name"] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]:
        columns = {c["name"]: c["type"] for c in conn.execute(f"PRAGMA table_info({t})")}
        texts = [c for c, kind in columns.items() if kind in ("TEXT", "JSON") and c != "id"]
        if texts and "id" in columns and t not in ("players", "player_merges"):
            own = {"matches": f"id IN {chosen}", "changes": f"group_id IN (SELECT id FROM change_groups WHERE match_id IN {chosen})"}
            found[t] = texts, own.get(t, f"match_id IN {chosen}" if "match_id" in columns else "0")
    return found


def _citing(conn: sqlite3.Connection, table: str, columns: list[str], player_id: str, *, where: str = "1", matches: list[str] | None = None,
            ids: list[Any] | None = None) -> dict[Any, dict[str, str]]:
    """Filas que citan a un jugador: {id: {columna: texto tal como está guardado}}. Con `where`, solo las de esos partidos o esos ids."""
    found = conn.execute(f"""SELECT id, {', '.join(f'CAST({c} AS TEXT) AS {c}' for c in columns)} FROM {table}
        WHERE ({' OR '.join(f'instr({c}, :who)' for c in columns)}) AND ({where} OR id IN (SELECT value FROM json_each(:ids)))""",
                         {"who": player_id, "matches": matches or [], "ids": ids or []})
    return {r["id"]: {c: r[c] for c in columns if r[c] and player_id in r[c]} for r in found}


def _rename(conn: sqlite3.Connection, table: str, columns: list[str], old: str, new: str, ids: list[Any]) -> None:
    conn.execute(f"UPDATE {table} SET {', '.join(f'{c}=replace({c}, :old, :new)' for c in columns)} WHERE id IN (SELECT value FROM json_each(:ids))",
                 {"old": old, "new": new, "ids": ids})


def _shared(conn: sqlite3.Connection, kept: str, merged: str) -> dict[str, tuple[bool, bool]]:
    """Partidos en que consta alguna de las dos fichas: {partido: (la que se queda, la que se une)}. Lo rechazado no cuenta."""
    sql = """SELECT match_id FROM participations WHERE player_id=:p UNION SELECT id FROM matches WHERE main_player_id=:p
        UNION SELECT match_id FROM events WHERE review_status<>'rejected' AND (player_id=:p
            OR EXISTS (SELECT 1 FROM json_each(participants) WHERE json_extract(value,'$.player_id')=:p))
        UNION SELECT match_id FROM identity_links WHERE player_id=:p AND status<>'rejected'
        UNION SELECT match_id FROM control_intervals WHERE player_id=:p AND review_status<>'rejected'
        UNION SELECT match_id FROM review_coverage WHERE player_id=:p"""
    a, b = ({r["match_id"] for r in conn.execute(sql, {"p": p})} for p in (kept, merged))
    return {m: (m in a, m in b) for m in a | b}


def _pair(conn: sqlite3.Connection, kept_id: str, merged_id: str) -> tuple[db.Row, db.Row]:
    kept, merged = db.get(conn, "players", kept_id), db.get(conn, "players", merged_id)
    if kept_id == merged_id:
        raise AppError("misma_ficha", "Elige otra ficha distinta de esta.", status=422)
    if kept["project_id"] != merged["project_id"]:
        raise AppError("otro_proyecto", "Ese jugador es de otro proyecto.", status=422)
    return kept, merged


def _blocked(conn: sqlite3.Connection, shared: dict[str, tuple[bool, bool]]) -> str | None:
    both = [db.get(conn, "matches", m)["title"] for m, sides in shared.items() if all(sides)]
    if not both:
        return None
    where = f"«{both[0]}»" if len(both) == 1 else f"{len(both)} partidos, como «{both[0]}»"
    return (f"Las dos fichas están en {where}: pueden ser dos personas distintas. Si es la misma, deja una sola en "
            f"{'ese partido' if len(both) == 1 else 'esos partidos'} (sus jugadas, su sitio en la alineación "
            "y su identidad en el vídeo) y vuelve a intentarlo.")


def preview(conn: sqlite3.Connection, kept_id: str, merged_id: str) -> dict[str, Any]:
    """`MergePreview`: qué pasaría. No cambia nada ni dice si son la misma persona: eso lo sabe quien mira los partidos."""
    _pair(conn, kept_id, merged_id)
    shared = _shared(conn, kept_id, merged_id)
    affected = db.rows(conn, """SELECT m.id, m.title, m.date,
        (SELECT count(*) FROM events e WHERE e.match_id=m.id AND e.player_id=? AND e.review_status IN ('confirmed','corrected')) AS events
        FROM matches m WHERE m.id IN (SELECT value FROM json_each(?)) ORDER BY m.date IS NULL, m.date, m.created_at""",
                       (merged_id, [m for m, sides in shared.items() if sides[1]]))
    blocked = _blocked(conn, shared)
    tables = {"participations": "participations", "events": "events", "identity_links": "identity_links", "clips": "clips", "reports": "reports",
              "objectives": "objectives",
              "coverage": "review_coverage"}
    return {"kept": view(conn, kept_id), "merged": view(conn, merged_id), "can_merge": blocked is None, "blocked_reason": blocked,
            "matches": [{"match_id": m["id"], "title": m["title"], "date": m["date"], "events": m["events"], "in_both": shared[m["id"]][0]} for m in affected],
            "counts": {k: conn.execute(f"SELECT count(*) AS n FROM {t} WHERE player_id=?", (merged_id,)).fetchone()["n"] for k, t in tables.items()}}


def _view(row: db.Row) -> dict[str, Any]:
    """`PlayerMerge`: de lo movido, cuántos registros de cada tabla."""
    return {**{k: row[k] for k in ("id", "kept_player_id", "merged_player", "undone_at", "created_at")},
            "moved": {k: len(v) for k, v in row["moved"].items() if k not in ("originals", "blank")}}


def merges(conn: sqlite3.Connection, player_id: str) -> list[dict[str, Any]]:
    db.get(conn, "players", player_id)
    return [_view(r) for r in db.rows(conn, "SELECT * FROM player_merges WHERE kept_player_id=? ORDER BY created_at DESC, id DESC", (player_id,))]


def merge(conn: sqlite3.Connection, kept_id: str, merged_id: str) -> dict[str, Any]:
    """Junta dos fichas de la misma persona en una transacción. Todo lo que citaba a `merged_id` pasa a citar a `kept_id`, también lo guardado
    para deshacer, y la ficha que desaparece se conserva entera en `player_merges`."""
    with db.tx(conn):
        kept, merged = _pair(conn, kept_id, merged_id)
        shared = _shared(conn, kept_id, merged_id)
        if blocked := _blocked(conn, shared):
            raise Conflict("fichas_en_el_mismo_partido", blocked, {"match_ids": [m for m, sides in shared.items() if all(sides)]})
        keep_history(conn, merged)
        theirs = [m for m, sides in shared.items() if sides[1]]
        moved: dict[str, Any] = {"matches": theirs}
        # Lo que en sus partidos no constaba: si después se rellena con los datos de la otra ficha, al separarlas vuelve a no constar.
        blank = {p["id"]: [c for c in USUAL.values() if p[c] in (None, "")] for p in db.rows(conn, "SELECT * FROM participations WHERE player_id=?", (merged_id,))}
        originals: dict[str, dict[str, dict[str, str]]] = {}
        for table, (columns, own) in _tables(conn).items():
            found = _citing(conn, table, columns, merged_id)
            # Donde ya salía la ficha que se queda, al separarlas no se sabría qué era de cada una: se guarda como estaba.
            if apart := _citing(conn, table, columns, kept_id, where=own, matches=theirs, ids=list(found)):
                originals[table] = {str(i): {**found.get(i, {}), **cited} for i, cited in apart.items()}
            if found:
                moved[table] = list(dict.fromkeys([*moved.get(table, []), *found]))
                _rename(conn, table, columns, merged_id, kept_id, list(found))
        # Las fichas que ya había integrado se podrán separar de la que se queda.
        if earlier := [r["id"] for r in conn.execute("SELECT id FROM player_merges WHERE kept_player_id=?", (merged_id,))]:
            moved["player_merges"] = earlier
            _rename(conn, "player_merges", ["kept_player_id"], merged_id, kept_id, earlier)
        db.delete(conn, "players", merged_id)
        if merged["is_me"]:
            db.update(conn, "players", kept_id, {"is_me": True})
        row = db.insert(conn, "player_merges", {"project_id": kept["project_id"], "kept_player_id": kept_id, "merged_player": merged,
                                                "moved": {**moved, "originals": originals, "blank": blank}})
        for m in theirs:
            journal.bump(conn, m)
        return _view(row)


def forget_deleted(conn: sqlite3.Connection) -> None:
    """Tras borrar un partido: una unión guarda cómo estaban algunas filas suyas, y eso se va con ellas."""
    for row in db.rows(conn, "SELECT id, moved FROM player_merges WHERE undone_at IS NULL"):
        moved, kept = row["moved"], {}
        for table, saved in moved.get("originals", {}).items():
            alive = {str(r["id"]) for r in conn.execute(f"SELECT id FROM {table} WHERE id IN (SELECT value FROM json_each(?))", (list(saved),))}
            if left := {i: v for i, v in saved.items() if i in alive}:
                kept[table] = left
        matches = [r["id"] for r in conn.execute("SELECT id FROM matches WHERE id IN (SELECT value FROM json_each(?))", (moved.get("matches", []),))]
        if kept != moved.get("originals", {}) or len(matches) != len(moved.get("matches", [])):
            db.update(conn, "player_merges", row["id"], {"moved": {**moved, "matches": matches, "originals": kept}})


def delete(conn: sqlite3.Connection, player_id: str) -> None:
    """Borra una ficha. Sus acciones se quedan, sin protagonista y sin el nombre con que venían en un archivo."""
    used = db.rows(conn, """SELECT match_id FROM events WHERE player_id=:p UNION SELECT match_id FROM participations WHERE player_id=:p
        UNION SELECT match_id FROM identity_links WHERE player_id=:p""", {"p": player_id})
    # Como participante secundario solo consta dentro de una lista: se quita también de ahí.
    for e in db.rows(conn, "SELECT id, participants FROM events WHERE EXISTS (SELECT 1 FROM json_each(participants) WHERE json_extract(value,'$.player_id')=?)", (player_id,)):
        db.update(conn, "events", e["id"], {"participants": [x for x in e["participants"] if x["player_id"] != player_id]})
    said = "$.import.says.player"
    theirs = [r["id"] for r in conn.execute("""SELECT id FROM events WHERE player_id=:p AND json_extract(evidence, :said) IS NOT NULL UNION
        SELECT entity_id FROM changes WHERE entity='events' AND :p IN (json_extract(before, '$.player_id'), json_extract(after, '$.player_id'))
            AND coalesce(json_extract(before, :inside), json_extract(after, :inside)) IS NOT NULL""", {"p": player_id, "said": said, "inside": f"$.evidence{said[1:]}"})]
    conn.execute("UPDATE events SET evidence=json_remove(evidence, ?) WHERE id IN (SELECT value FROM json_each(?))", (said, theirs))
    for column in ("before", "after"):
        conn.execute(f"UPDATE changes SET {column}=json_remove({column}, ?) WHERE entity='events' AND entity_id IN (SELECT value FROM json_each(?)) AND {column} IS NOT NULL",
                     (f"$.evidence{said[1:]}", theirs))
    db.delete(conn, "players", player_id)
    for m in used:
        journal.bump(conn, m["match_id"])


def _blank_again(conn: sqlite3.Connection, merge_row: db.Row, theirs: list[str]) -> None:
    """En los partidos de quien se separa, quita lo que se rellenó solo con los datos de la otra ficha mientras fueron una. Lo que escribió la persona
    consta en el diario y se queda."""
    blank = merge_row["moved"].get("blank", {})
    for p in db.rows(conn, "SELECT * FROM participations WHERE player_id=? AND match_id IN (SELECT value FROM json_each(?))", (merge_row["kept_player_id"], theirs)):
        if p["id"] not in blank:
            if p["implied"]:
                db.delete(conn, "participations", p["id"])
            continue
        written = {c for ch in db.rows(conn, """SELECT c.before, c.after FROM changes c JOIN change_groups g ON g.id=c.group_id
            WHERE c.entity='participations' AND c.entity_id=? AND g.undone=0 AND g.created_at>=?""", (p["id"], merge_row["created_at"]))
                   for c in blank[p["id"]] if (ch["after"] or {}).get(c) != (ch["before"] or {}).get(c)}
        if back := {c: "" if c == "position_label" else None for c in blank[p["id"]] if c not in written and p[c] not in (None, "")}:
            db.update(conn, "participations", p["id"], back)


def separate(conn: sqlite3.Connection, merge_id: str) -> dict[str, Any]:
    """Devuelve la ficha integrada con lo suyo. En los partidos que trajo no estaba la otra, así que todo lo que haya en ellos es suyo, también
    lo añadido después de unirlas; los partidos nuevos se quedan con la ficha que se mantuvo."""
    with db.tx(conn):
        row = db.get(conn, "player_merges", merge_id)
        kept, merged = db.get(conn, "players", row["kept_player_id"]), row["merged_player"]
        if row["undone_at"] or db.find(conn, "players", merged["id"]):
            raise Conflict("ya_separadas", "Estas dos fichas ya están separadas.")
        moved = row["moved"]
        theirs = [m for m in moved["matches"] if db.find(conn, "matches", m)]
        _blank_again(conn, row, theirs)
        me = bool(merged["is_me"] and kept["is_me"])
        if me:
            db.update(conn, "players", kept["id"], {"is_me": False})
        db.insert(conn, "players", {**merged, "is_me": me, "team_id": merged["team_id"] if merged["team_id"] and db.find(conn, "teams",
                                                                                                                         merged["team_id"]) else None})
        for table, (columns, own) in _tables(conn).items():
            found, apart = _citing(conn, table, columns, kept["id"], where=own, matches=theirs, ids=moved.get(table)), moved["originals"].get(table, {})
            _rename(conn, table, columns, kept["id"], merged["id"], [i for i in found if str(i) not in apart])
            for id_ in (i for i in found if str(i) in apart):
                for column, text in apart[str(id_)].items():      # lo que ha cambiado desde entonces se queda como está
                    conn.execute(f"UPDATE {table} SET {column}=:old WHERE id=:id AND CAST({column} AS TEXT)=replace(:old, :merged, :kept)",
                                 {"old": text, "id": id_, "merged": merged["id"], "kept": kept["id"]})
        _rename(conn, "player_merges", ["kept_player_id"], kept["id"], merged["id"], moved.get("player_merges", []))
        # Ya no hace falta para nada: si después se borra a esa persona, aquí no puede quedar ni su nombre ni sus notas.
        db.update(conn, "player_merges", merge_id, {"undone_at": now_iso(), "merged_player": {"id": merged["id"]}, "moved": {"matches": []}})
        for m in theirs:
            journal.bump(conn, m)
        return view(conn, merged["id"])
