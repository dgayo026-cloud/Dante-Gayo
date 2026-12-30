"""Errores de dominio. La API los convierte en {error: {code, message, detail}} con texto en español."""

from __future__ import annotations

import errno
import shlex
import sqlite3
import sys
from pathlib import Path
from typing import Any


class AppError(Exception):
    status = 400

    def __init__(self, code: str, message: str, detail: Any = None, status: int | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail
        if status is not None:
            self.status = status

    def as_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "detail": self.detail}


class NotFound(AppError):
    status = 404

    def __init__(self, what: str, id_: str):
        super().__init__("no_encontrado", f"No existe {what} con ese identificador.", {"id": id_})


class Conflict(AppError):
    status = 409


class Unavailable(AppError):
    """Falta algo del entorno (pesos, hardware, referencia). No es un fallo del programa."""

    status = 424


PROGRAM = Path(__file__).resolve().parents[2]
OPEN_AGAIN = f"cd {shlex.quote(str(PROGRAM))} && make abrir"


def command(args: str) -> str:
    """Orden lista para pegar en cualquier ventana del terminal, esté en la carpeta que esté."""
    return f"cd {shlex.quote(str(PROGRAM / 'backend'))} && uv run entrelineas {args}"


def from_system(exc: BaseException) -> AppError | None:
    """Disco lleno, base ocupada o carpeta protegida por macOS: no son fallos del programa y la persona puede resolverlos. None si es otra cosa."""
    text = str(exc) if isinstance(exc, sqlite3.OperationalError) else ""
    if "disk is full" in text or (isinstance(exc, OSError) and exc.errno in (errno.ENOSPC, errno.EDQUOT)):
        return AppError("sin_espacio", "No queda sitio en el disco y lo último que has hecho no se ha guardado. Libera espacio y vuelve a intentarlo.", status=507)
    if sys.platform == "darwin" and isinstance(exc, OSError) and exc.errno == errno.EPERM:     # EACCES son permisos normales: este consejo no valdría
        return AppError("sin_permiso_mac", "macOS no deja a Terminal leer esa carpeta. Actívalo en Ajustes del Sistema › Privacidad y seguridad › Archivos y carpetas › "
                        "Terminal, cierra Terminal del todo, vuelve a abrir Entre Líneas y repítelo.", status=403)
    if "locked" in text or "busy" in text:
        return AppError("ocupado", "La base de datos está ocupada con otra tarea y lo último que has hecho no se ha guardado. Espera unos segundos y repítelo.", status=503)
    return None
