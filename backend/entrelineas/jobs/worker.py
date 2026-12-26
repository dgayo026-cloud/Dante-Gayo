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


def _heartbeat(settings: Settings, job_id: str, stop: threading.Event) -> None:
    conn = db.connect(settings.db_path)
    try:
        while not stop.wait(core.HEARTBEAT_EVERY_S):
            conn.execute("UPDATE jobs SET heartbeat_at=? WHERE id=? AND status='running'", (time.time(), job_id))
    finally:
        conn.close()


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
            last_recover = time.monotonic()
        row = core.claim_next(conn, worker_id, core.LANES[lane])
        if row is None:
            stopping.wait(0.5)
            continue
        log.info("trabajo %s %s intento %s", row["id"], row["kind"], row["attempts"])
        stop = threading.Event()
        beat = threading.Thread(target=_heartbeat, args=(settings, row["id"], stop), daemon=True)
        beat.start()
        t0 = time.monotonic()
        try:
            done = core.run_claimed(conn, settings, row)
        finally:
            stop.set()
            beat.join(timeout=2)
        code = (done["error"] or {}).get("code", "")
        log.info("trabajo %s %s %s en %.1fs", row["id"], done["status"], code, time.monotonic() - t0)
    conn.close()
