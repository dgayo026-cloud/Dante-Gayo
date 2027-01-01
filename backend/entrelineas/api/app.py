"""Aplicación FastAPI. Local por defecto, sin acceso desde otras webs."""

from __future__ import annotations

import importlib
import logging
import sqlite3
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException

from .. import __version__
from ..config import Settings, get_settings
from ..errors import AppError, from_system

log = logging.getLogger("entrelineas.api")
ROUTERS = ["system", "library", "media", "timeline", "events", "vision", "metrics", "clips", "reports", "assistant", "catalog", "season", "lineup"]
LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1", "testserver"}


# Motivos de pydantic en español. Lo que no esté aquí se dice con una frase general y el código, nunca en inglés.
REASONS = {
    "missing": "Falta este dato.", "extra_forbidden": "Este campo no existe.", "json_invalid": "El contenido no es JSON válido.",
    "string_type": "Tiene que ser un texto.", "string_too_short": "Es demasiado corto.", "string_too_long": "Es demasiado largo.",
    "string_pattern_mismatch": "No tiene el formato esperado.", "int_type": "Tiene que ser un número entero.", "int_parsing": "Tiene que ser un número entero.",
    "int_from_float": "Tiene que ser un número entero.", "float_type": "Tiene que ser un número.", "float_parsing": "Tiene que ser un número.",
    "finite_number": "Tiene que ser un número finito.", "string_unicode": "Lleva un carácter roto que no se puede guardar.", "bool_type": "Tiene que ser sí o no.", "bool_parsing": "Tiene que ser sí o no.",
    "list_type": "Tiene que ser una lista.", "dict_type": "Tiene que ser un objeto.", "model_attributes_type": "Tiene que ser un objeto.",
    "model_type": "Tiene que ser un objeto.", "greater_than": "Tiene que ser mayor que {gt}.", "greater_than_equal": "Tiene que ser {ge} o más.",
    "less_than": "Tiene que ser menor que {lt}.", "less_than_equal": "Tiene que ser {le} o menos.", "too_short": "Hacen falta al menos {min_length} elementos.",
    "too_long": "No puede haber más de {max_length} elementos.", "date_from_datetime_parsing": "Tiene que ser una fecha AAAA-MM-DD.",
    "date_parsing": "Tiene que ser una fecha AAAA-MM-DD.", "date_type": "Tiene que ser una fecha AAAA-MM-DD.",
}


def _reason(e: dict) -> str:
    ctx = e.get("ctx") or {}
    if e["type"] in ("literal_error", "enum"):
        return f"Tiene que ser uno de estos valores: {str(ctx.get('expected', '')).replace(' or ', ' o ')}."
    if e["type"] == "value_error" and "error" in ctx:
        return str(ctx["error"])        # mensajes de nuestros propios validadores, ya en español
    try:
        return REASONS.get(e["type"], f"El valor no es válido ({e['type']}).").format(**ctx)
    except (KeyError, IndexError):
        return "El valor no es válido."


def _error(status: int, code: str, message: str, detail=None) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "detail": detail}}, status_code=status)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    # Sin página de documentación: la de FastAPI pide sus archivos a internet, y esta aplicación no sale de la máquina.
    app = FastAPI(title="Entre Líneas", version=__version__, docs_url=None, openapi_url="/api/openapi.json", redoc_url=None)
    app.state.settings = settings
    allowed = LOCAL_HOSTS | {settings.host}

    @app.middleware("http")
    async def only_local(request: Request, call_next):
        """Frena DNS rebinding y peticiones de otras webs contra la API local."""
        host = (request.headers.get("host") or "").rsplit(":", 1)[0] if not (request.headers.get("host") or "").endswith("]") else request.headers["host"]
        if host not in allowed:
            return _error(403, "host_no_permitido", "Esta aplicación solo atiende en esta máquina.")
        origin = request.headers.get("origin")
        if origin and origin != "null" and (urlsplit(origin).hostname or "") not in allowed:
            return _error(403, "origen_no_permitido", "Petición bloqueada: viene de otra web.")
        if origin == "null" and request.method not in ("GET", "HEAD"):
            return _error(403, "origen_no_permitido", "Petición bloqueada: origen desconocido.")
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        return response

    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        return _error(exc.status, exc.code, exc.message, exc.detail)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        detail = [{"campo": ".".join(str(x) for x in e["loc"][1:]), "motivo": _reason(e)} for e in exc.errors()]
        return _error(422, "datos_no_validos", "Hay campos con valores no válidos.", detail)

    @app.exception_handler(HTTPException)
    async def _http(_: Request, exc: HTTPException):
        return _error(exc.status_code, f"http_{exc.status_code}", str(exc.detail))

    @app.exception_handler(sqlite3.OperationalError)
    @app.exception_handler(OSError)
    async def _system(request: Request, exc: Exception):
        known = from_system(exc)
        return _error(known.status, known.code, known.message) if known else await _unexpected(request, exc)

    @app.exception_handler(UnicodeEncodeError)
    async def _broken_text(_: Request, exc: UnicodeEncodeError):
        return _error(422, "texto_no_valido", "El texto lleva un carácter roto que no se puede guardar. Bórralo y vuelve a escribirlo.")

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, exc: Exception):
        log.exception("error en %s %s", request.method, request.url.path)
        return _error(500, "inesperado", "Error inesperado de la aplicación. Mira el registro de la consola.", type(exc).__name__)

    for name in ROUTERS:
        app.include_router(importlib.import_module(f"entrelineas.api.{name}").router, prefix="/api")

    dist = settings.frontend_dist
    if dist and (dist / "index.html").is_file():
        root = dist.resolve()

        @app.get("/{path:path}", include_in_schema=False)
        async def spa(path: str):
            if path.startswith("api/"):
                return _error(404, "no_encontrado", "Esa ruta no existe.")
            try:
                target = (root / path).resolve()
            except ValueError:      # un byte nulo no puede ser parte de una ruta
                return _error(404, "no_encontrado", "Esa ruta no existe.")
            if path and target.is_relative_to(root) and target.is_file():
                return FileResponse(target, headers={"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else None)
            return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})

    return app
