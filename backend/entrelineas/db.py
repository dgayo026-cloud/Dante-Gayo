"""Acceso a SQLite: conexiones, migraciones y utilidades de fila.

Las columnas declaradas JSON y BOOLEAN se convierten solas al leer (`SELECT *` o columna directa;
las expresiones no llevan tipo). Las filas se devuelven como dict.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from functools import cache
from importlib import resources
from pathlib import Path
from typing import Any

from .errors import NotFound
from .ids import new_id, now_iso

Row = dict[str, Any]

sqlite3.register_converter("JSON", lambda b: json.loads(b))
sqlite3.register_converter("BOOLEAN", lambda b: bool(int(b)))
sqlite3.register_adapter(dict, lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":")))
sqlite3.register_adapter(list, lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":")))


def _dict_row(cursor: sqlite3.Cursor, row: tuple) -> Row:
    return {d[0]: v for d, v in zip(cursor.description, row, strict=True)}


def connect(path: Path | str) -> sqlite3.Connection:
    conn = sqlite3.connect(
        str(path), detect_types=sqlite3.PARSE_DECLTYPES, isolation_level=None,
        check_same_thread=False, timeout=30,
    )
    conn.row_factory = _dict_row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA secure_delete = ON")   # borrar un nombre o una nota es borrarlo también del archivo
    return conn


@contextmanager
def tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Transacción de escritura. Anidada, se integra en la exterior."""
    if conn.in_transaction:
        yield conn
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:     # con el disco lleno, SQLite ya la ha deshecho por su cuenta
            conn.execute("ROLLBACK")
        raise


@contextmanager
def snapshot(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Varias consultas sobre el mismo estado: lo que otro escriba o borre entre una y otra no se ve. Solo para leer."""
    if conn.in_transaction:
        yield conn
        return
    conn.execute("BEGIN")
    try:
        yield conn
    finally:
        if conn.in_transaction:
            conn.execute("COMMIT")


# ── Migraciones ──────────────────────────────────────────────────────────────────────────────


def available_migrations() -> list[tuple[int, str, str]]:
    out = []
    for f in resources.files("entrelineas.migrations").iterdir():
        if f.name.endswith(".sql"):
            out.append((int(f.name.split("_", 1)[0]), f.name, f.read_text(encoding="utf-8")))
    return sorted(out)


def schema_version(conn: sqlite3.Connection) -> int:
    conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)")
    row = conn.execute("SELECT max(version) AS v FROM schema_migrations").fetchone()
    return row["v"] or 0


def migrate(conn: sqlite3.Connection, up_to: int | None = None) -> list[str]:
    """Aplica las migraciones pendientes, cada una en su propia transacción."""
    applied: list[str] = []
    for version, name, sql in available_migrations():
        if version <= schema_version(conn) or (up_to is not None and version > up_to):
            continue
        # Recrear tablas exige claves foráneas apagadas; se comprueban antes de confirmar.
        conn.execute("PRAGMA foreign_keys = OFF")
        try:
            conn.execute("BEGIN IMMEDIATE")
            for statement in split_sql(sql):
                conn.execute(statement)
            broken = conn.execute("PRAGMA foreign_key_check").fetchall()
            if broken:
                raise RuntimeError(f"la migración {name} deja referencias rotas: {broken[:3]}")
            conn.execute("INSERT INTO schema_migrations VALUES (?,?,?)", (version, name, now_iso()))
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.execute("PRAGMA foreign_keys = ON")
        applied.append(name)
    table_columns.cache_clear()
    return applied


def split_sql(sql: str) -> list[str]:
    statements, buffer = [], ""
    for line in sql.splitlines(keepends=True):
        buffer += line
        if sqlite3.complete_statement(buffer):
            if buffer.strip():
                statements.append(buffer)
            buffer = ""
    if buffer.strip() and not all(x.strip().startswith("--") or not x.strip() for x in buffer.splitlines()):
        statements.append(buffer)
    return statements


# ── Filas ────────────────────────────────────────────────────────────────────────────────────


@cache
def table_columns(db_path: str, table: str) -> tuple[str, ...]:
    conn = connect(db_path)
    try:
        return tuple(r["name"] for r in conn.execute(f"PRAGMA table_info({table})"))
    finally:
        conn.close()


def _columns(conn: sqlite3.Connection, table: str) -> tuple[str, ...]:
    path = conn.execute("PRAGMA database_list").fetchone()["file"]
    if not path:  # base en memoria
        return tuple(r["name"] for r in conn.execute(f"PRAGMA table_info({table})"))
    return table_columns(path, table)


def insert(conn: sqlite3.Connection, table: str, row: Row) -> Row:
    """Inserta rellenando id, created_at y updated_at si la tabla los tiene. Ignora claves ajenas a la tabla."""
    cols = _columns(conn, table)
    data = {k: v for k, v in row.items() if k in cols}
    if "id" in cols and not data.get("id"):
        data["id"] = new_id(table)
    stamp = now_iso()
    for c in ("created_at", "updated_at"):
        if c in cols and not data.get(c):
            data[c] = stamp
    names = ",".join(data)
    conn.execute(f"INSERT INTO {table} ({names}) VALUES ({','.join('?' * len(data))})", tuple(data.values()))
    return get(conn, table, data["id"]) if "id" in cols else data


def update(conn: sqlite3.Connection, table: str, id_: str, patch: Row) -> Row:
    cols = _columns(conn, table)
    data = {k: v for k, v in patch.items() if k in cols and k not in ("id", "created_at")}
    if data:
        if "updated_at" in cols:
            data["updated_at"] = patch.get("updated_at") or now_iso()
        sets = ",".join(f"{k}=?" for k in data)
        conn.execute(f"UPDATE {table} SET {sets} WHERE id=?", (*data.values(), id_))
    return get(conn, table, id_)


def delete(conn: sqlite3.Connection, table: str, id_: str) -> None:
    conn.execute(f"DELETE FROM {table} WHERE id=?", (id_,))


_NAMES = {
    "projects": "el proyecto", "teams": "el equipo", "players": "el jugador", "matches": "el partido",
    "video_assets": "el vídeo", "events": "el evento", "segments": "el tramo", "periods": "el periodo",
    "clips": "el clip", "collections": "la colección", "reports": "el informe", "exports": "la exportación",
    "jobs": "el trabajo", "tracks": "la pista", "calibrations": "la calibración", "sequences": "la secuencia",
    "annotations": "el dibujo", "review_coverage": "el rango revisado", "control_intervals": "el intervalo de posesión",
    "identity_links": "la asociación", "review_items": "el asunto", "participations": "la participación",
    "taxonomies": "el vocabulario", "analysis_runs": "el análisis", "objectives": "el objetivo", "rival_patterns": "el patrón",
    "event_links": "el enlace", "collection_items": "el clip de la colección", "change_groups": "el cambio",
    "catalog_sources": "la fuente del calendario", "catalog_groups": "el grupo", "catalog_entries": "el equipo de la competición",
    "catalog_fixtures": "el encuentro", "player_merges": "la unión de fichas",
}


def find(conn: sqlite3.Connection, table: str, id_: str) -> Row | None:
    return conn.execute(f"SELECT * FROM {table} WHERE id=?", (id_,)).fetchone()


def get(conn: sqlite3.Connection, table: str, id_: str) -> Row:
    row = find(conn, table, id_)
    if row is None:
        raise NotFound(_NAMES.get(table, "el elemento"), id_)
    return row


def rows(conn: sqlite3.Connection, sql: str, params: Iterable[Any] | dict = ()) -> list[Row]:
    return conn.execute(sql, params if isinstance(params, dict) else tuple(params)).fetchall()


def one(conn: sqlite3.Connection, sql: str, params: Iterable[Any] | dict = ()) -> Row | None:
    return conn.execute(sql, params if isinstance(params, dict) else tuple(params)).fetchone()
