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
_LINKED: dict[str, list[tuple[str, str]]] = {"events": [("clips", "event_id")]}
LINK_ONLY = {"clips"}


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
            self._log(table, id_, before, after)
        return after

    def relink(self, table: str, id_: str, column: str, value: str | None) -> None:
        """Cambia solo el vínculo de una fila de LINK_ONLY."""
        before = db.get(self.conn, table, id_)[column]
        if before != value:
            self.conn.execute(f"UPDATE {table} SET {column}=? WHERE id=?", (value, id_))
            self._log(table, id_, {"id": id_, column: before}, {"id": id_, column: value})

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
    conn.execute("UPDATE matches SET revision=revision+1, updated_at=? WHERE id=?", (now_iso(), match_id))


def _apply(conn: sqlite3.Connection, table: str, id_: str, target: db.Row | None) -> None:
    exists = db.find(conn, table, id_) is not None
    if not exists and table in LINK_ONLY:
        return                  # el clip se ha borrado después: no hay vínculo que devolver
    if target is None:
        if exists:
            db.delete(conn, table, id_)
    elif exists:
        cols = [c for c in target if c != "id"]
        conn.execute(f"UPDATE {table} SET {','.join(f'{c}=?' for c in cols)} WHERE id=?",
                     (*(target[c] for c in cols), id_))
    else:
        conn.execute(f"INSERT INTO {table} ({','.join(target)}) VALUES ({','.join('?' * len(target))})",
                     tuple(target.values()))


def _replay(conn: sqlite3.Connection, group: db.Row, *, undo: bool) -> None:
    items = db.rows(conn, "SELECT * FROM changes WHERE group_id=? ORDER BY id " + ("DESC" if undo else "ASC"),
                    (group["id"],))
    conn.execute("PRAGMA defer_foreign_keys = ON")
    try:
        for c in items:
            _apply(conn, c["entity"], c["entity_id"], c["before"] if undo else c["after"])
    except sqlite3.IntegrityError as exc:
        raise Conflict("no_se_puede_deshacer", "Ese cambio depende de datos que ya no existen.", str(exc)) from exc
    conn.execute("UPDATE change_groups SET undone=? WHERE id=?", (1 if undo else 0, group["id"]))
    bump(conn, group["match_id"])


def undo(conn: sqlite3.Connection, match_id: str) -> db.Row | None:
    """Deshace la última acción. Devuelve el grupo, o None si no queda nada."""
    with db.tx(conn):
        group = db.one(conn, "SELECT * FROM change_groups WHERE match_id=? AND undone=0 ORDER BY seq DESC LIMIT 1", (match_id,))
        if group:
            _replay(conn, group, undo=True)
        return group


def redo(conn: sqlite3.Connection, match_id: str) -> db.Row | None:
    with db.tx(conn):
        group = db.one(conn, "SELECT * FROM change_groups WHERE match_id=? AND undone=1 ORDER BY seq ASC LIMIT 1", (match_id,))
        if group:
            _replay(conn, group, undo=False)
        return group


def history(conn: sqlite3.Connection, match_id: str, limit: int = 100) -> list[db.Row]:
    groups = db.rows(conn, "SELECT * FROM change_groups WHERE match_id=? ORDER BY seq DESC LIMIT ?", (match_id, limit))
    for g in groups:
        g["changes"] = db.rows(conn, "SELECT entity, entity_id, before, after FROM changes WHERE group_id=? ORDER BY id", (g["id"],))
    return groups
