"""Arranque local: migra, lanza los procesos de análisis y sirve la aplicación."""

from __future__ import annotations

import asyncio
import contextlib
import errno
import http.client
import json
import logging
import os
import re
import signal
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from collections.abc import Callable

import uvicorn

from . import db
from .config import LOADED, Settings, get_settings
from .errors import OPEN_AGAIN, AppError, command
from .jobs import core
from .jobs.core import LANES

log = logging.getLogger("entrelineas")


def prepare() -> list[str]:
    settings = get_settings()
    settings.ensure_dirs()
    conn = db.connect(settings.db_path)
    try:
        known = db.available_migrations()[-1][0]
        if db.schema_version(conn) > known:
            raise AppError("datos_mas_nuevos", "Estos datos se guardaron con una versión más nueva de Entre Líneas, y abrirlos con esta podría estropearlos. "
                                               "Actualiza la aplicación y vuelve a abrirla.")
        if settings.db_path.stat().st_size and 0 < db.schema_version(conn) < known:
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
        self.stop_event = core.Flag()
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
                time.sleep(1.5)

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

    def __init__(self, config: uvicorn.Config, stopping: core.Flag, on_ready: Callable[[], None]):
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
        other = command(f"serve --navegador --port {port + 1 if 0 < port < 65535 else 8766}")
        if getattr(exc, "errno", None) != errno.EADDRINUSE:
            raise AppError("direccion_no_valida", f"No se puede abrir la aplicación en {host}:{port}. Prueba con otro puerto: {other}") from exc
        if _health(host, port):
            raise AppError("ya_abierta", f"Entre Líneas ya está abierta en http://{host}:{port}. Ábrela en el navegador.") from exc
        raise AppError("puerto_ocupado", f"Otro programa está usando el puerto {port}. Abre Entre Líneas en otro: {other}") from exc


def _health(host: str, port: int) -> dict | None:
    """Lo que dice de sí misma la aplicación que atiende ahí. None si no hay nadie o no es Entre Líneas."""
    link = http.client.HTTPConnection(host, port, timeout=2)
    try:
        link.request("GET", "/api/health")
        said = json.loads(link.getresponse().read(100_000))
        return said if isinstance(said, dict) and "workers" in said else None
    except (OSError, ValueError, http.client.HTTPException):
        return None
    finally:
        link.close()


def _ours(settings: Settings) -> int | None:
    """PID de la aplicación que tiene esta carpeta de datos, responda o no. Lo dicen sus procesos. Un PID se reutiliza: se mira qué es."""
    for lane in LANES:
        try:
            pid = core.alive_file(settings, lane).read_text(encoding="ascii").rpartition("-")[2]
            found = re.search(rf"entrelineas.* --lane {lane} --parent-pid (\d+)", _command(int(pid)))
        except (OSError, ValueError):
            continue
        if found and re.search(r"entrelineas serve\b", _command(int(found[1]))):
            return int(found[1])
    return None


def _command(pid: int) -> str:
    try:
        return subprocess.run(["ps", "-ww", "-o", "command=", "-p", str(pid)], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def _close_open(settings: Settings, host: str, port: int) -> None:
    """Cierra la que ya estaba, como lo haría Ctrl C: lo que tuviera a medias vuelve a la cola y lo sigue la nueva."""
    pid = _ours(settings)
    if pid:
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGTERM)
            os.killpg(os.getpgid(pid), signal.SIGCONT)      # si la dejaron en pausa con Ctrl Z, lo están también sus procesos
        until = time.monotonic() + 15
        while time.monotonic() < until and ("entrelineas" in _command(pid) or core.running_lanes(settings)):
            time.sleep(.2)
        if _free(host, port):
            return
    raise AppError("sigue_abierta", "No he podido cerrar la Entre Líneas que ya estaba abierta. Cierra su ventana del Terminal (es esta misma si pulsaste Ctrl Z), "
                   f"abre otra y pega: {OPEN_AGAIN}")


def _browse(url: str) -> None:
    # `webbrowser` pasa en Mac por AppleScript, y si falla no lo dice. `open` es lo que usa el propio sistema.
    if sys.platform != "darwin" or subprocess.run(["/usr/bin/open", url], check=False).returncode:
        webbrowser.open(url)


def show(url: str) -> None:
    """Aparte: algún navegador no devuelve el control hasta que se cierra."""
    threading.Thread(target=_browse, args=(url,), daemon=True).start()


def _free(host: str, port: int) -> bool:
    try:
        check_port(host, port)
    except AppError as exc:
        if exc.code == "direccion_no_valida":
            raise
        return False
    return True


def serve(host: str | None = None, port: int | None = None, with_worker: bool = True, browser: bool = False) -> int:
    settings = get_settings()
    h, p = host or settings.host, port or settings.port
    if browser and not (settings.frontend_dist and (settings.frontend_dist / "index.html").is_file()):
        raise AppError("sin_interfaz", "La aplicación está a medio instalar: falta la interfaz. Ejecuta antes «make instalar» y mira que acabe sin errores.")
    if browser:     # quien la abre así no tiene por qué saber de puertos: si el suyo lo usa otro programa, vale uno de los siguientes
        ports = range(p, min(p + 10, 65536))
        for port_ in ports:
            open_ = _health(h, port_)
            if not open_ or open_.get("data_dir") != str(settings.data_dir):
                continue
            if open_.get("code") == LOADED:
                print(f"Entre Líneas ya estaba abierta en http://{h}:{port_}. La enseño en el navegador.", flush=True)
                _browse(f"http://{h}:{port_}")
                return 0
            print("Entre Líneas se ha actualizado y seguía abierta la versión anterior. La cierro y abro la nueva.", flush=True)
            _close_open(settings, h, port_)
            break
        else:
            if not _free(h, p) and _ours(settings):
                print("Entre Líneas ya estaba abierta, pero no responde. La cierro y la vuelvo a abrir.", flush=True)
                _close_open(settings, h, p)
        p = next((port_ for port_ in ports if _free(h, port_)), p)
    check_port(h, p)
    url = f"http://{h}:{p}"
    for name in prepare():
        log.info("migración aplicada: %s", name)
    workers = Workers() if with_worker else None
    if workers:
        workers.start()

    keys = " (Comando + N)" if sys.platform == "darwin" else ""

    def ready() -> None:
        print(f"\n  Entre Líneas está abierta. Entra con el navegador en  {url}\n\n  Deja esta ventana abierta mientras la uses. Para cerrar: Ctrl C.\n  Lo que pegues aquí no se ejecuta. Para otra orden, abre otra ventana{keys}.\n  Datos en {settings.data_dir}\n", flush=True)
        if browser:
            show(url)

    try:
        # Un vídeo abierto en el navegador mantiene su conexión: se le dan unos segundos y se cierra igual.
        config = uvicorn.Config("entrelineas.api.app:create_app", factory=True, host=h, port=p, log_level="warning", access_log=False, timeout_graceful_shutdown=3)
        logging.getLogger("uvicorn.error").addFilter(_HideCanceled())
        Server(config, workers.stop_event if workers else core.Flag(), ready).run()
    finally:
        if workers:
            workers.stop()
    return 0
