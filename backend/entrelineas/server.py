"""Arranque local: migra, lanza los procesos de análisis y sirve la aplicación."""

from __future__ import annotations

import asyncio
import errno
import http.client
import json
import logging
import os
import socket
import subprocess
import sys
import threading
import webbrowser
from collections.abc import Callable

import uvicorn

from . import db
from .config import get_settings
from .errors import AppError
from .jobs import core
from .jobs.core import LANES

log = logging.getLogger("entrelineas")


def prepare() -> list[str]:
    settings = get_settings()
    settings.ensure_dirs()
    conn = db.connect(settings.db_path)
    try:
        if settings.db_path.stat().st_size and 0 < db.schema_version(conn) < db.available_migrations()[-1][0]:
            from . import backup
            log.info("copia previa a la migración: %s", backup.snapshot_db("antes-de-migrar"))
        applied = db.migrate(conn)
        core.sweep(conn, settings)
        return applied
    finally:
        conn.close()


class Workers:
    """Supervisa un proceso por carril y lo relanza si cae."""

    def __init__(self) -> None:
        self.stop_event = threading.Event()
        self.procs: dict[str, subprocess.Popen] = {}
        self.threads = [threading.Thread(target=self._watch, args=(lane,), daemon=True) for lane in LANES]

    def start(self) -> None:
        for t in self.threads:
            t.start()

    def _watch(self, lane: str) -> None:
        cmd = [sys.executable, "-m", "entrelineas.cli", "worker", "--lane", lane, "--parent-pid", str(os.getpid())]
        while not self.stop_event.is_set():
            self.procs[lane] = proc = subprocess.Popen(cmd)
            code = proc.wait()
            if not self.stop_event.is_set():
                log.warning("el proceso %s terminó con código %s; se relanza", lane, code)
                self.stop_event.wait(1.5)

    def stop(self) -> None:
        self.stop_event.set()
        for proc in self.procs.values():
            proc.terminate()
        for proc in self.procs.values():
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()


class Server(uvicorn.Server):
    """Avisa cuando ya responde. Y avisa a los procesos en cuanto se pide cerrar: Ctrl+C les llega a la vez, y que acaben entonces no es que se hayan caído."""

    def __init__(self, config: uvicorn.Config, stopping: threading.Event, on_ready: Callable[[], None]):
        super().__init__(config)
        self.stopping, self.on_ready = stopping, on_ready

    async def startup(self, *args, **kwargs) -> None:
        await super().startup(*args, **kwargs)
        if self.started:
            self.on_ready()

    def handle_exit(self, sig, frame) -> None:
        self.stopping.set()
        super().handle_exit(sig, frame)


class _HideCanceled(logging.Filter):
    """Cerrar con el navegador abierto corta sus peticiones: no es un error que haya que contar."""

    def filter(self, record: logging.LogRecord) -> bool:
        text = record.getMessage()
        canceled = record.exc_info and isinstance(record.exc_info[1], asyncio.CancelledError)
        return not (canceled or "CancelledError" in text or "timeout graceful shutdown exceeded" in text)


def check_port(host: str, port: int) -> None:
    """Se mira antes de migrar y de lanzar procesos: abrirla dos veces no puede tocar nada."""
    try:
        family, kind, proto, _, address = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)[0]
        with socket.socket(family, kind, proto) as s:
            if os.name == "posix":
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(address)
    except (OSError, OverflowError) as exc:
        if getattr(exc, "errno", None) != errno.EADDRINUSE:
            raise AppError("direccion_no_valida", f"No se puede abrir la aplicación en {host}:{port}. Prueba con otro puerto: uv run entrelineas serve --port 8766") from exc
        if _is_us(host, port):
            raise AppError("ya_abierta", f"Entre Líneas ya está abierta en http://{host}:{port}. Ábrela en el navegador.") from exc
        raise AppError("puerto_ocupado", f"Otro programa está usando el puerto {port}. Abre Entre Líneas en otro: uv run entrelineas serve --port {port + 1}") from exc


def _is_us(host: str, port: int) -> bool:
    link = http.client.HTTPConnection(host, port, timeout=2)
    try:
        link.request("GET", "/api/health")
        return "workers" in json.loads(link.getresponse().read(100_000))
    except (OSError, ValueError, TypeError, http.client.HTTPException):
        return False
    finally:
        link.close()


def show(url: str) -> None:
    """Aparte: algún navegador no devuelve el control hasta que se cierra."""
    threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()


def serve(host: str | None = None, port: int | None = None, with_worker: bool = True, browser: bool = False) -> int:
    settings = get_settings()
    h, p = host or settings.host, port or settings.port
    url = f"http://{h}:{p}"
    if browser and not (settings.frontend_dist and (settings.frontend_dist / "index.html").is_file()):
        raise AppError("sin_interfaz", "La aplicación está a medio instalar: falta la interfaz. Ejecuta antes «make instalar» y mira que acabe sin errores.")
    try:
        check_port(h, p)
    except AppError as exc:
        if not browser or exc.code != "ya_abierta":
            raise
        print(f"Entre Líneas ya estaba abierta en {url}. La enseño en el navegador.", flush=True)
        webbrowser.open(url)
        return 0
    for name in prepare():
        log.info("migración aplicada: %s", name)
    workers = Workers() if with_worker else None
    if workers:
        workers.start()

    def ready() -> None:
        print(f"\n  Entre Líneas está abierta. Entra con el navegador en  {url}\n\n  Deja esta ventana abierta mientras la uses. Para cerrar: Ctrl C.\n  Datos en {settings.data_dir}\n", flush=True)
        if browser:
            show(url)

    try:
        # Un vídeo abierto en el navegador mantiene su conexión: se le dan unos segundos y se cierra igual.
        config = uvicorn.Config("entrelineas.api.app:create_app", factory=True, host=h, port=p, log_level="warning", access_log=False, timeout_graceful_shutdown=3)
        logging.getLogger("uvicorn.error").addFilter(_HideCanceled())
        Server(config, workers.stop_event if workers else threading.Event(), ready).run()
    finally:
        if workers:
            workers.stop()
    return 0
