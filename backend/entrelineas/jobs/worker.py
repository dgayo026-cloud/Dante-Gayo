"""Proceso de trabajo. Uno por carril, para que exportar un clip no espere a un seguimiento de una hora."""

from __future__ import annotations

import logging
import os
import signal
import threading
import time

from .. import db
from ..config import Settings, get_settings
from . import core

log = logging.getLogger("entrelineas.worker")


def run_forever(lane: str, settings: Settings | None = None, parent_pid: int | None = None) -> None:
    settings = settings or get_settings()
    settings.ensure_dirs()
    worker_id = f"{lane}-{os.getpid()}"
    stopping = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stopping.set())
    conn = db.connect(settings.db_path)
    core.load_registry()
    log.info("proceso %s listo", worker_id)
    last_recover = 0.0
    while not stopping.is_set():
        if parent_pid and os.getppid() != parent_pid:
            break  # la API que nos lanzó ya no existe
        if time.monotonic() - last_recover > 10:
            core.recover_stale(conn)
            core.alive_file(settings, lane).touch()
            last_recover = time.monotonic()
        row = core.claim_next(conn, worker_id, core.LANES[lane])
        if row is None:
            stopping.wait(0.5)
            continue
        log.info("trabajo %s %s intento %s", row["id"], row["kind"], row["attempts"])
        t0 = time.monotonic()
        done = core.run_claimed(conn, settings, row)
        code = (done["error"] or {}).get("code", "")
        log.info("trabajo %s %s %s en %.1fs", row["id"], done["status"], code, time.monotonic() - t0)
    core.alive_file(settings, lane).unlink(missing_ok=True)
    conn.close()
