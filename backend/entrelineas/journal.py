"""Diario de cambios de un partido: toda edición humana pasa por aquí para poder deshacerla.

    with journal.change(conn, match_id, "Corregir recepción") as ch:
        ch.update("events", event_id, {"outcome": "success"})

Un grupo = una acción de la persona = un paso de deshacer. Cada grupo sube matches.revision.
Los borrados en cascada (p. ej. enlaces de un evento) se registran también, para restaurarlos.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager

from . import db
from .errors import Conflict
from .ids import new_id, now_iso

# Tablas cuyas filas pertenecen a un partido y se pueden deshacer.
JOURNALED = {
    "events", "event_links", "event_sightings", "segments", "periods", "review_coverage",
    "control_intervals", "sequences", "identity_links", "calibrations", "annotations",
    "participations", "tracks",
}

# Dependencias que SQLite borraría o anularía en silencio al eliminar la fila padre.
_CASCADE: dict[str, list[tuple[str, str]]] = {
    "events": [("event_links", "from_id"), ("event_links", "to_id"), ("event_sightings", "event_id"),
               ("annotations", "event_id")],
    "periods": [("segments", "period_id")],
}
_NULLIFY: dict[str, list[tuple[str, str]]] = {"periods": [("events", "period_id")]}

# Filas que no se deshacen enteras, pero cuyo vínculo con algo que sí se deshace hay que poder devolver. De ellas solo se
# apunta esa columna: deshacer no pisa un título de clip cambiado después.
_LINKED: dict[str, list[tuple[str, str]]] = {"events": [("clips", "event_id")], "sequences": [("clips", "sequence_id")]}
LINK_ONLY = {"clips"}

# Lo etiquetado en un partido lleva el equipo, no el lado. Al cambiar quién juega pasa en bloque de un equipo a otro (`team_moves`).
SIDES = ("home_team_id", "away_team_id")
TEAM_TABLES = ("participations", "events", "control_intervals", "sequences", "review_coverage", "tracks")


class Change:
    def __init__(self, conn: sqlite3.Connection, match_id: str, group_id: str):
        self.conn, self.match_id, self.group_id = conn, match_id, group_id
        self.touched: list[tuple[str, str]] = []

    def _log(self, table: str, id_: str, before: db.Row | None, after: db.Row | None) -> None:
        self.conn.execute(
            "INSERT INTO changes (group_id, entity, entity_id, before, after) VALUES (?,?,?,?,?)",
            (self.group_id, table, id_, before, after),
        )
        self.touched.append((table, id_))

    def _check(self, table: str) -> None:
        if table not in JOURNALED:
            raise ValueError(f"{table} no admite diario de cambios")

    def insert(self, table: str, row: db.Row) -> db.Row:
        self._check(table)
        new = db.insert(self.conn, table, {**row, "match_id": self.match_id})
        self._log(table, new["id"], None, new)
        return new

    def update(self, table: str, id_: str, patch: db.Row) -> db.Row:
        self._check(table)
        before = db.get(self.conn, table, id_)
        after = db.update(self.conn, table, id_, patch)
        if {k: v for k, v in before.items() if k != "updated_at"} != {k: v for k, v in after.items() if k != "updated_at"}:
            if after.get("implied"):       # lo que la aplicación apuntó sola pasa a ser de quien lo cambia
                after = db.update(self.conn, table, id_, {"implied": False})
            self._log(table, id_, before, after)
        return after

    def relink(self, table: str, id_: str, column: str, value: str | None) -> None:
        """Cambia solo el vínculo de una fila de LINK_ONLY."""
        before = db.get(self.conn, table, id_)[column]
        if before != value:
            self.conn.execute(f"UPDATE {table} SET {column}=? WHERE id=?", (value, id_))
            self._log(table, id_, {"id": id_, column: before}, {"id": id_, column: value})

    def change_teams(self, patch: db.Row) -> None:
        """Cambia quién juega, con las demás columnas del partido que van con ello. De la fila solo se apuntan esas; lo etiquetado se
        mueve en bloque y en bloque vuelve al deshacer, también lo que un análisis haya añadido entretanto."""
        before = db.get(self.conn, "matches", self.match_id)
        after = {**before, **patch}
        self.conn.execute(f"UPDATE matches SET {','.join(f'{c}=?' for c in patch)} WHERE id=?", (*patch.values(), self.match_id))
        _move_teams(self.conn, self.match_id, before, after)
        self._log("matches", self.match_id, *({k: row[k] for k in ("id", *dict.fromkeys((*SIDES, *patch)))} for row in (before, after)))

    def delete(self, table: str, id_: str) -> None:
        self._check(table)
        before = db.get(self.conn, table, id_)
        for child, column in _LINKED.get(table, []):
            for r in db.rows(self.conn, f"SELECT id FROM {child} WHERE {column}=?", (id_,)):
                self.relink(child, r["id"], column, None)
        for child, column in _CASCADE.get(table, []):
            for r in db.rows(self.conn, f"SELECT id FROM {child} WHERE {column}=?", (id_,)):
                self.delete(child, r["id"])
        for child, column in _NULLIFY.get(table, []):
            for r in db.rows(self.conn, f"SELECT id FROM {child} WHERE {column}=?", (id_,)):
                self.update(child, r["id"], {column: None})
        db.delete(self.conn, table, id_)
        self._log(table, id_, before, None)


@contextmanager
def change(conn: sqlite3.Connection, match_id: str, label: str, author: str = "local") -> Iterator[Change]:
    with db.tx(conn):
        db.get(conn, "matches", match_id)
        # Un cambio nuevo descarta lo que quedaba por rehacer.
        conn.execute("DELETE FROM change_groups WHERE match_id=? AND undone=1", (match_id,))
        seq = (db.one(conn, "SELECT max(seq) AS s FROM change_groups WHERE match_id=?", (match_id,))["s"] or 0) + 1
        gid = new_id("change_groups")
        conn.execute("INSERT INTO change_groups (id, match_id, seq, label, author, created_at) VALUES (?,?,?,?,?,?)",
                     (gid, match_id, seq, label, author, now_iso()))
        ch = Change(conn, match_id, gid)
        yield ch
        if ch.touched:
            bump(conn, match_id)
        else:
            conn.execute("DELETE FROM change_groups WHERE id=?", (gid,))


def bump(conn: sqlite3.Connection, match_id: str) -> None:
    """Algo del partido ha cambiado. A quien la aplicación apuntó sola porque tenía una acción, lo quita si ya no tiene ninguna."""
    conn.execute("""DELETE FROM participations WHERE match_id=:m AND implied=1 AND player_id IS NOT (SELECT main_player_id FROM matches WHERE id=:m)
        AND NOT EXISTS (SELECT 1 FROM events e WHERE e.match_id=:m AND e.player_id=participations.player_id AND e.review_status IN ('confirmed','corrected'))
        AND NOT EXISTS (SELECT 1 FROM identity_links l WHERE l.match_id=:m AND l.player_id=participations.player_id AND l.status='confirmed')""", {"m": match_id})
    conn.execute("UPDATE matches SET revision=revision+1, updated_at=? WHERE id=?", (now_iso(), match_id))


def team_moves(old: db.Row, new: db.Row) -> dict[str, str]:
    """A qué equipo pasa lo de cada uno al cambiar los del partido. Quien sigue jugando se queda con lo suyo aunque cambie de lado; lo de
    quien se va es de quien entra en su lugar. Nunca lleva dos equipos al mismo, así que al revés deshace el cambio."""
    came = [new[s] for s in SIDES if new[s] and new[s] not in (old[SIDES[0]], old[SIDES[1]])]
    moves = {old[s]: old[s] for s in SIDES if old[s] and old[s] in (new[SIDES[0]], new[SIDES[1]])}
    for same_side in (True, False):
        for s in SIDES:
            to = new[s] if same_side else came[0] if came else None
            if old[s] and old[s] not in moves and to in came:
                moves[old[s]] = to
                came.remove(to)
    return moves


def _move_teams(conn: sqlite3.Connection, match_id: str, old: db.Row, new: db.Row) -> None:
    for a, b in team_moves(old, new).items():
        if a != b:
            for table in TEAM_TABLES:
                conn.execute(f"UPDATE {table} SET team_id=? WHERE match_id=? AND team_id=?", (b, match_id, a))


class _Gone(Exception):
    """El paso cita algo que se ha borrado después de la biblioteca."""


def _present(conn: sqlite3.Connection, table: str, id_: str | None) -> bool:
    return id_ is None or conn.execute(f"SELECT 1 FROM {table} WHERE id=?", (id_,)).fetchone() is not None


def _restore(conn: sqlite3.Connection, table: str, id_: str, now: db.Row | None, target: db.Row | None) -> bool:
    """Lleva una fila del lado `now` del cambio al lado `target`. Devuelve False si ya no hay nada que tocar."""
    exists = db.find(conn, table, id_) is not None
    if target is None:
        if exists:
            db.delete(conn, table, id_)
        return exists
    row = dict(target)
    if "participants" in row:       # a quien se ha borrado de la biblioteca no se le devuelve a la lista
        row["participants"] = [p for p in row["participants"] if _present(conn, "players", p["player_id"])]
    parents = [(f["from"], f["table"], f["on_delete"]) for f in conn.execute(f"PRAGMA foreign_key_list({table})")]
    if now is not None:
        if not exists:              # se fue con su vídeo, su jugador o su clip: no hay a quién devolverle el dato
            return False
        # Solo lo que cambió ese paso: lo que otros hayan escrito después en la misma fila (el equipo corregido del partido,
        # el análisis al que pertenece una pista) no es suyo y se queda como está.
        row = {k: v for k, v in row.items() if k != "id" and v != now.get(k)}
        if any(column in row and not _present(conn, parent, row[column]) for column, parent, _ in parents):
            raise _Gone
        if row:
            conn.execute(f"UPDATE {table} SET {','.join(f'{c}=?' for c in row)} WHERE id=?", (*row.values(), id_))
        if table == "matches":
            _move_teams(conn, id_, now, target)
        return True
    for column, parent, rule in parents:
        if not _present(conn, parent, row.get(column)):
            if rule != "SET NULL":
                return False
            row[column] = None      # lo mismo que habría pasado si la fila hubiera seguido ahí al borrar lo otro
    conn.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", tuple(row.values()))
    return True


def _keep_links(conn: sqlite3.Connection, group_id: str, table: str, id_: str, known: set[tuple[str, str]], undo: bool) -> None:
    """Lo que se va a quitar puede tener ya vínculos que el paso no conocía, como un clip hecho después: se apuntan en él para que, al
    recorrerlo en el otro sentido, vuelvan."""
    for child, column in _LINKED.get(table, []):
        for r in db.rows(conn, f"SELECT id FROM {child} WHERE {column}=?", (id_,)):
            if (child, r["id"]) not in known:
                linked, loose = ({"id": r["id"], column: x} for x in (id_, None))
                conn.execute("INSERT INTO changes (group_id, entity, entity_id, before, after) VALUES (?,?,?,?,?)",
                             (group_id, child, r["id"], *((loose, linked) if undo else (linked, loose))))


def _replay(conn: sqlite3.Connection, group: db.Row, *, undo: bool, keep: bool) -> bool:
    """Aplica el paso entero o nada; sin `keep`, solo lo prueba. Devuelve False si ya no se puede."""
    items = db.rows(conn, "SELECT * FROM changes WHERE group_id=? ORDER BY id " + ("DESC" if undo else "ASC"), (group["id"],))
    items.sort(key=lambda c: c["entity"] in LINK_ONLY)      # un vínculo solo se puede devolver cuando ya está aquello a lo que apunta
    known = {(c["entity"], c["entity_id"]) for c in items}
    conn.execute("SAVEPOINT paso")
    try:
        done = []
        for c in items:
            now, target = (c["after"], c["before"]) if undo else (c["before"], c["after"])
            if target is None:
                _keep_links(conn, group["id"], c["entity"], c["entity_id"], known, undo)
            done.append(_restore(conn, c["entity"], c["entity_id"], now, target))
        possible = any(done) or not items      # aplazar un asunto es un paso sin datos que cambiar
    except (_Gone, sqlite3.IntegrityError):
        possible = False
    if not (possible and keep):
        conn.execute("ROLLBACK TO paso")
    conn.execute("RELEASE paso")
    return possible


def _step(conn: sqlite3.Connection, match_id: str, expected: str | None, *, undo: bool) -> db.Row | None:
    """Un paso atrás o adelante.

    `expected` es el paso que la persona ve en el botón. Si entretanto otro cambio se ha puesto delante, no se toca nada: se
    desharía algo que no ha pedido.

    Un paso puede haber quedado sin sentido porque lo que citaba (un jugador, un equipo, un vídeo) ya no está en la biblioteca.
    Entonces se aparta y se dice; no se deshace otro en su lugar, porque no es el que la persona ha pedido, pero la próxima
    vez se sigue por el siguiente que sí se puede.
    """
    pending = f"SELECT * FROM change_groups WHERE match_id=? AND undone={0 if undo else 1} AND stuck=0 ORDER BY seq {'DESC' if undo else 'ASC'} LIMIT 1"
    lost: list[str] = []
    with db.tx(conn):
        group = db.one(conn, pending, (match_id,))
        if expected and (group is None or group["id"] != expected):
            raise _moved(group, undo)
        while group:
            possible = _replay(conn, group, undo=undo, keep=not lost)
            if possible and not lost:
                conn.execute("UPDATE change_groups SET undone=? WHERE id=?", (undo, group["id"]))
                bump(conn, match_id)
                return group
            if possible:
                break
            conn.execute("UPDATE change_groups SET stuck=1 WHERE id=?", (group["id"],))
            _forget_teams(conn, group, undo)
            lost.append(group["label"])
            group = db.one(conn, pending, (match_id,))
    if not lost:
        return None
    verb = "deshacer" if undo else "rehacer"
    what = f"«{lost[0]}» ya no se puede {verb}: depende" if len(lost) == 1 else f"Los {len(lost)} últimos pasos ya no se pueden {verb}: dependen"
    rest = f"Vuelve a pulsar para {verb} lo {'anterior' if undo else 'siguiente'}: «{group['label']}»." if group else f"No queda nada más que {verb}."
    raise Conflict("no_se_puede_deshacer", f"{what} de algo que has borrado, como un jugador, un equipo o un vídeo. {rest}", {"steps": lost})


def _moved(group: db.Row | None, undo: bool) -> Conflict:
    verb = "deshacer" if undo else "rehacer"
    now = f"Lo que tocaría {verb} es «{group['label']}». Si es lo que quieres, vuelve a pulsar." if group else f"Ya no queda nada que {verb}."
    return Conflict("paso_cambiado", f"Ha habido otro cambio en este partido y no se ha tocado nada. {now}",
                    {"group_id": group and group["id"], "label": group and group["label"]})


def undo(conn: sqlite3.Connection, match_id: str, expected: str | None = None) -> db.Row | None:
    """Deshace la última acción. Devuelve el grupo, o None si no queda nada."""
    return _step(conn, match_id, expected, undo=True)


def redo(conn: sqlite3.Connection, match_id: str, expected: str | None = None) -> db.Row | None:
    return _step(conn, match_id, expected, undo=False)


def next_steps(conn: sqlite3.Connection, match_id: str) -> tuple[str | None, str | None]:
    """Nombre de lo que se desharía y de lo que se reharía, o None si no hay nada."""
    undo = db.one(conn, "SELECT label FROM change_groups WHERE match_id=? AND undone=0 AND stuck=0 ORDER BY seq DESC LIMIT 1", (match_id,))
    redo = db.one(conn, "SELECT label FROM change_groups WHERE match_id=? AND undone=1 AND stuck=0 ORDER BY seq LIMIT 1", (match_id,))
    return undo and undo["label"], redo and redo["label"]


def merge_team(conn: sqlite3.Connection, match_id: str, gone: str, here: str) -> None:
    """Un equipo que se creó solo desaparece a favor del que elige la persona: en el diario pasa a ser el suyo, y cambiar uno por otro deja de ser un paso."""
    conn.execute(
        """UPDATE changes SET before=replace(before, :gone, :here), after=replace(after, :gone, :here)
            WHERE group_id IN (SELECT id FROM change_groups WHERE match_id=:match)""",
        {"gone": gone, "here": here, "match": match_id},
    )
    conn.execute("DELETE FROM changes WHERE before=after AND group_id IN (SELECT id FROM change_groups WHERE match_id=?)", (match_id,))
    conn.execute("DELETE FROM change_groups WHERE match_id=? AND NOT EXISTS (SELECT 1 FROM changes WHERE group_id=change_groups.id)", (match_id,))


def _forget_teams(conn: sqlite3.Connection, group: db.Row, undo: bool) -> None:
    """Un cambio de equipos que ya no tiene vuelta, porque el de antes se ha borrado: lo que se recupere de los demás pasos vuelve con el que hay."""
    for c in db.rows(conn, "SELECT before, after FROM changes WHERE group_id=? AND entity='matches'", (group["id"],)):
        now, target = (c["after"], c["before"]) if undo else (c["before"], c["after"])
        for gone, here in team_moves(target, now).items():
            if not _present(conn, "teams", gone):
                conn.execute("""UPDATE changes SET before=replace(before, :gone, :here), after=replace(after, :gone, :here)
                    WHERE group_id IN (SELECT id FROM change_groups WHERE match_id=:match)""", {"gone": gone, "here": here, "match": group["match_id"]})


def history(conn: sqlite3.Connection, match_id: str, limit: int = 100) -> list[db.Row]:
    groups = db.rows(conn, "SELECT * FROM change_groups WHERE match_id=? ORDER BY seq DESC LIMIT ?", (match_id, limit))
    for g in groups:
        g["changes"] = db.rows(conn, "SELECT entity, entity_id, before, after FROM changes WHERE group_id=? ORDER BY id", (g["id"],))
    return groups
