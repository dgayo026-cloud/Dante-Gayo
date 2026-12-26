"""Arranque local: migra, lanza los procesos de análisis y sirve la aplicación."""

from __future__ import annotations

import logging
import os
import subprocess
import sys
import threading

import uvicorn

from . import db
from .config import get_settings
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
        return db.migrate(conn)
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


def serve(host: str | None = None, port: int | None = None, with_worker: bool = True) -> int:
    settings = get_settings()
    for name in prepare():
        log.info("migración aplicada: %s", name)
    workers = Workers() if with_worker else None
    if workers:
        workers.start()
    h, p = host or settings.host, port or settings.port
    print(f"\n  Entre Líneas · http://{h}:{p}\n  Datos en {settings.data_dir}\n", flush=True)
    try:
        uvicorn.run("entrelineas.api.app:create_app", factory=True, host=h, port=p, log_level="warning", access_log=False)
    finally:
        if workers:
            workers.stop()
    return 0
