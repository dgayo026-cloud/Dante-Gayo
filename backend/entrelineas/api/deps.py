"""Dependencias comunes de los endpoints."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request

from .. import db
from ..config import Settings


def settings_dep(request: Request) -> Settings:
    return request.app.state.settings


def conn_dep(request: Request) -> Iterator[sqlite3.Connection]:
    conn = db.connect(request.app.state.settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


def read_dep(request: Request) -> Iterator[sqlite3.Connection]:
    """Toda la petición lee el mismo estado de la base, aunque a la vez se borre un partido. Si intenta escribir, falla."""
    conn = db.connect(request.app.state.settings.db_path)
    try:
        conn.execute("PRAGMA query_only = ON")
        with db.snapshot(conn):
            yield conn
    finally:
        conn.close()


Conn = Annotated[sqlite3.Connection, Depends(conn_dep)]
Read = Annotated[sqlite3.Connection, Depends(read_dep)]
Cfg = Annotated[Settings, Depends(settings_dep)]
