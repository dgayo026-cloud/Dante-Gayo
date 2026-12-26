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


Conn = Annotated[sqlite3.Connection, Depends(conn_dep)]
Cfg = Annotated[Settings, Depends(settings_dep)]
