"""Errores de dominio. La API los convierte en {error: {code, message, detail}} con texto en español."""

from __future__ import annotations

import errno
import sqlite3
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


def from_system(exc: BaseException) -> AppError | None:
    """Disco lleno o base ocupada: no son fallos del programa y la persona puede resolverlos. None si es otra cosa."""
    text = str(exc) if isinstance(exc, sqlite3.OperationalError) else ""
    if "disk is full" in text or (isinstance(exc, OSError) and exc.errno in (errno.ENOSPC, errno.EDQUOT)):
        return AppError("sin_espacio", "No queda sitio en el disco y lo último que has hecho no se ha guardado. Libera espacio y vuelve a intentarlo.", status=507)
    if "locked" in text or "busy" in text:
        return AppError("ocupado", "La base de datos está ocupada con otra tarea y lo último que has hecho no se ha guardado. Espera unos segundos y repítelo.", status=503)
    return None
