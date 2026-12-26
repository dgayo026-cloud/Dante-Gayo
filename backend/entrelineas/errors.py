"""Errores de dominio. La API los convierte en {error: {code, message, detail}} con texto en español."""

from __future__ import annotations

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
