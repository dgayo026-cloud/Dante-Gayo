"""Proceso de trabajo. Uno por carril, para que exportar un clip no espere a un seguimiento de una hora."""

from __future__ import annotations

import logging
import os
import signal
import time

from .. import db
from ..config import Settings, get_settings
from . import core

log = logging.getLogger("entrelineas.worker")


class Slept:
    """¿Se ha dormido el equipo desde la última vez? Entonces la hora avanza y el reloj del sistema no."""

    def __init__(self) -> None:
        self.last = time.time() - time.monotonic()

    def __call__(self) -> bool:
        before, self.last = self.last, time.time() - time.monotonic()
        return self.last - before > core.HEARTBEAT_EVERY_S


def run_forever(lane: str, settings: Settings | None = None, parent_pid: int | None = None) -> None:
    settings = settings or get_settings()
    settings.ensure_dirs()
    worker_id = f"{lane}-{os.getpid()}"
    stopping = core.closing
    # SIGHUP: han cerrado la ventana del terminal.
    for sig in (signal.SIGTERM, signal.SIGINT, *([signal.SIGHUP] if hasattr(signal, "SIGHUP") else [])):
        signal.signal(sig, lambda *_: stopping.set())
    conn = db.connect(settings.db_path)
    core.load_registry()
    log.info("proceso %s listo", worker_id)
    last_recover, slept = 0.0, Slept()
    while not stopping.is_set():
        if parent_pid and os.getppid() != parent_pid:
            break  # la API que nos lanzó ya no existe
        if slept():     # los demás aún no han podido volver a latir, y no están muertos: se les da otra vuelta
            core.sign_of_life(settings, lane)
            last_recover = time.monotonic()
        elif time.monotonic() - last_recover > 10:
            core.recover_stale(conn)
            core.sign_of_life(settings, lane)
            last_recover = time.monotonic()
        row = core.claim_next(conn, worker_id, core.LANES[lane])
        if row is None:
            time.sleep(0.5)
            continue
        log.info("trabajo %s %s intento %s", row["id"], row["kind"], row["attempts"])
        t0 = time.monotonic()
        done = core.run_claimed(conn, settings, row)
        code = (done["error"] or {}).get("code", "")
        log.info("trabajo %s %s %s en %.1fs", row["id"], done["status"], code, time.monotonic() - t0)
    core.alive_file(settings, lane).unlink(missing_ok=True)
    conn.close()
