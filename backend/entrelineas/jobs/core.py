"""Cola de trabajos persistida en SQLite.

    @job("ingest", lane="media")
    def ingest(ctx: JobContext) -> dict: ...

* Un trabajo activo por `dedupe_key` (índice único parcial): pulsar dos veces no duplica.
* `heartbeat_at` permite recuperar trabajos de un proceso muerto: vuelven a la cola y repiten solo
  las etapas que no estén en `stages_done`.
* Cancelar marca `cancel_requested`; el trabajo lo ve en `ctx.check()` y lanza `Canceled`.
* Los resultados se escriben en `ctx.tmp()` y se publican con `os.replace` después de verificarlos.
"""

from __future__ import annotations

import contextlib
import importlib
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .. import db
from ..config import Settings
from ..errors import AppError, from_system
from ..ids import new_id, now_iso
from .meter import Meter

STALE_AFTER_S = 45.0
HEARTBEAT_EVERY_S = 5.0
QUIET_S = 300.0         # sin escribir en este tiempo, un archivo a medias es de alguien que ya no está


class Canceled(Exception):
    pass


class Closing(BaseException):
    """La aplicación se cierra. No hereda de Exception: ningún trabajo debe tomarlo por un fallo suyo y marcar el vídeo como estropeado."""


class Flag:
    """Como `threading.Event`, pero sin cerrojo: la activa un manejador de señales, y dos señales seguidas se bloquearían entre sí."""

    def __init__(self) -> None:
        self.on = False

    def set(self) -> None:
        self.on = True

    def clear(self) -> None:
        self.on = False

    def is_set(self) -> bool:
        return self.on


closing = Flag()        # lo activa el proceso de trabajo cuando le piden cerrar


@dataclass(frozen=True)
class JobSpec:
    kind: str
    lane: str
    func: Callable[[JobContext], dict | None]


_REGISTRY: dict[str, JobSpec] = {}
# Módulos que registran trabajos al importarse. Se cargan perezosamente para que la API no arrastre OpenCV.
JOB_MODULES = [
    "entrelineas.media.jobs",       # ingest
    "entrelineas.media.export_jobs",  # export_clip, export_montage
    "entrelineas.vision.jobs",      # cuts, tracking, proposals, calibration_motion, models
    "entrelineas.vision.shirts",    # shirts
    "entrelineas.backup",           # backup
]
# Un proceso por carril. Dentro de uno se espera turno, así que lo que se pide y se quiere ya (exportar) no va con lo que dura lo que
# un partido, y buscar planos, que empieza solo al importar, tampoco retrasa el siguiente vídeo ni una calibración.
LANES = {
    "export": ("export_clip", "export_montage"),
    "media": ("ingest", "backup", "models"),
    "cuts": ("cuts",),
    "analysis": ("tracking", "proposals", "calibration_motion", "shirts"),
}


def job(kind: str, lane: str) -> Callable:
    def deco(func: Callable) -> Callable:
        _REGISTRY[kind] = JobSpec(kind, lane, func)
        return func
    return deco


def load_registry() -> dict[str, JobSpec]:
    for name in JOB_MODULES:
        try:
            importlib.import_module(name)
        except ModuleNotFoundError as exc:
            if exc.name != name:
                raise
    return _REGISTRY


class JobContext:
    def __init__(self, conn: sqlite3.Connection, settings: Settings, row: db.Row):
        self.conn, self.settings, self.job = conn, settings, row
        self.meter = Meter(conn, row)
        self.payload: dict[str, Any] = row["payload"]
        self._last_write = 0.0
        self._last_check = 0.0
        self._span = (0.0, 1.0)

    @property
    def id(self) -> str:
        return self.job["id"]

    def tmp(self) -> Path:
        """Carpeta temporal propia. Se conserva entre reintentos y se borra al terminar bien."""
        path = self.settings.tmp_dir / self.id
        path.mkdir(parents=True, exist_ok=True)
        return path

    def check(self, force: bool = False) -> None:
        """Llamar con frecuencia dentro de los bucles. Lanza Canceled si la persona ha cancelado, y Closing si se cierra la aplicación."""
        if closing.is_set():
            raise Closing()
        now = time.monotonic()
        if not force and now - self._last_check < 0.4:
            return
        self._last_check = now
        self.check_canceled()

    def check_canceled(self) -> None:
        """Solo si lo han cancelado. Con el resultado ya publicado, cerrar la aplicación no es motivo para repetirlo."""
        r = db.one(self.conn, "SELECT cancel_requested FROM jobs WHERE id=?", (self.id,))
        if r is None or r["cancel_requested"]:
            raise Canceled()

    def measure(self, **facts: Any) -> None:
        """Con qué se ha hecho y sobre cuánto vídeo (`JobMetrics` de types.ts). Cuanto antes, mejor: de ahí sale lo que falta."""
        self.meter.note(**facts)

    def progress(self, fraction: float, message: str | None = None, force: bool = False) -> None:
        """Avance de la etapa actual, 0..1. Se traduce al tramo global reservado para la etapa."""
        self.check()
        now = time.monotonic()
        if not force and now - self._last_write < 0.4:
            return
        self._last_write = now
        self.meter.pace(fraction)
        a, b = self._span
        value = a + (b - a) * min(1.0, max(0.0, fraction))
        if message is None:
            self.conn.execute("UPDATE jobs SET progress=?, updated_at=? WHERE id=?", (value, now_iso(), self.id))
        else:
            self.conn.execute("UPDATE jobs SET progress=?, message=?, updated_at=? WHERE id=?", (value, message, now_iso(), self.id))

    @contextmanager
    def stage(self, name: str, start: float, end: float, message: str = "") -> Iterator[bool]:
        """Etapa con su tramo de progreso. Da True si ya se completó en un intento anterior.

            with ctx.stage("proxy", .2, .8, "Creando copia de reproducción") as done:
                if not (done and proxy_ok()):
                    ...
        """
        self._span = (start, end)
        self.conn.execute("UPDATE jobs SET stage=?, message=?, progress=?, updated_at=? WHERE id=?",
                          (name, message, start, now_iso(), self.id))
        self.check(force=True)
        done = list(db.get(self.conn, "jobs", self.id)["stages_done"])
        self.meter.begin(name, start, end)
        began = time.monotonic()
        try:
            yield name in done
        except BaseException:       # lo gastado cuenta; se escribe al cerrar, cuando la base ya no tenga nada a medias
            self.meter.add(name, time.monotonic() - began, name in done)
            raise
        self.meter.add(name, time.monotonic() - began, name in done)
        self.meter.save()
        if name not in done:
            self.conn.execute("UPDATE jobs SET stages_done=?, progress=? WHERE id=?", ([*done, name], end, self.id))


# ── Encolar, cancelar, reintentar ────────────────────────────────────────────────────────────


def enqueue(conn: sqlite3.Connection, kind: str, payload: dict[str, Any] | None = None, *,
            project_id: str | None = None, match_id: str | None = None, asset_id: str | None = None,
            dedupe_key: str | None = None, priority: int = 0, depends_on: str | None = None) -> db.Row:
    """Encola, o devuelve el trabajo activo con la misma clave."""
    with db.tx(conn):
        if dedupe_key:
            active = db.one(conn, "SELECT * FROM jobs WHERE dedupe_key=? AND status IN ('queued','running')", (dedupe_key,))
            if active:
                return active
        if match_id and not project_id:
            project_id = db.get(conn, "matches", match_id)["project_id"]
        return db.insert(conn, "jobs", {
            "id": new_id("jobs"), "kind": kind, "payload": payload or {}, "project_id": project_id,
            "match_id": match_id, "asset_id": asset_id, "dedupe_key": dedupe_key, "priority": priority,
            "depends_on": depends_on,
        })


def cancel(conn: sqlite3.Connection, job_id: str) -> db.Row:
    with db.tx(conn):
        row = db.get(conn, "jobs", job_id)
        if row["status"] == "queued":
            conn.execute("UPDATE jobs SET status='canceled', cancel_requested=1, message='Cancelado', finished_at=?, updated_at=? WHERE id=?",
                         (now_iso(), now_iso(), job_id))
        elif row["status"] == "running":
            conn.execute("UPDATE jobs SET cancel_requested=1, message='Cancelando…', updated_at=? WHERE id=?", (now_iso(), job_id))
        return db.get(conn, "jobs", job_id)


def retry(conn: sqlite3.Connection, job_id: str) -> db.Row:
    """Vuelve a encolar un trabajo con error o cancelado, conservando las etapas completadas."""
    with db.tx(conn):
        row = db.get(conn, "jobs", job_id)
        if row["status"] in ("error", "canceled"):
            if row["dedupe_key"]:
                active = db.one(conn, "SELECT * FROM jobs WHERE dedupe_key=? AND status IN ('queued','running')", (row["dedupe_key"],))
                if active:
                    return active
            conn.execute("UPDATE jobs SET status='queued', cancel_requested=0, error=NULL, attempts=0, message='En cola', finished_at=NULL, updated_at=? WHERE id=?",
                         (now_iso(), job_id))
        return db.get(conn, "jobs", job_id)


# ── Proceso de trabajo ───────────────────────────────────────────────────────────────────────


def gone(worker_id: str | None) -> bool:
    """¿Sabemos con certeza que el proceso ya no existe? `worker_id` acaba en su PID."""
    pid = (worker_id or "").rpartition("-")[2]
    if not pid.isdigit():
        return False
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return True
    except OSError:
        pass
    return False


def recover_stale(conn: sqlite3.Connection, now: float | None = None) -> int:
    """Trabajos cuyo proceso murió o dejó de latir: vuelven a la cola, o a error si agotaron los intentos."""
    limit = (now or time.time()) - STALE_AFTER_S
    n = 0
    with db.tx(conn):
        for r in db.rows(conn, "SELECT * FROM jobs WHERE status='running'"):
            if (r["heartbeat_at"] or 0) >= limit and not gone(r["worker_id"]):
                continue
            n += 1
            if r["cancel_requested"]:
                conn.execute("UPDATE jobs SET status='canceled', message='Cancelado', finished_at=?, updated_at=? WHERE id=?", (now_iso(), now_iso(), r["id"]))
            elif r["attempts"] >= r["max_attempts"]:
                err = {"code": "proceso_interrumpido", "message": "El análisis se interrumpió varias veces. Puedes reintentarlo.", "detail": None}
                conn.execute("UPDATE jobs SET status='error', error=?, message=?, finished_at=?, updated_at=? WHERE id=?",
                             (err, err["message"], now_iso(), now_iso(), r["id"]))
                if r["kind"] == "ingest" and r["asset_id"]:   # sin esto el vídeo se quedaría «preparándose» para siempre
                    conn.execute("UPDATE video_assets SET status='error', error=? WHERE id=? AND status='processing'", (err, r["asset_id"]))
            else:
                conn.execute("UPDATE jobs SET status='queued', worker_id=NULL, message='Recuperado tras una interrupción', updated_at=? WHERE id=?",
                             (now_iso(), r["id"]))
    return n


def claim_next(conn: sqlite3.Connection, worker_id: str, kinds: tuple[str, ...]) -> db.Row | None:
    marks = ",".join("?" * len(kinds))
    with db.tx(conn):
        # Una dependencia fallida o cancelada no deja el trabajo colgado para siempre.
        for r in db.rows(conn, "SELECT j.id AS id FROM jobs j JOIN jobs d ON d.id=j.depends_on WHERE j.status='queued' AND d.status IN ('error','canceled')"):
            err = {"code": "dependencia", "message": "El trabajo previo no terminó.", "detail": None}
            conn.execute("UPDATE jobs SET status='error', error=?, message=?, finished_at=?, updated_at=? WHERE id=?", (err, err["message"], now_iso(), now_iso(), r["id"]))
        row = db.one(conn, f"""SELECT j.* FROM jobs j LEFT JOIN jobs d ON d.id=j.depends_on
            WHERE j.status='queued' AND j.kind IN ({marks}) AND (j.depends_on IS NULL OR d.id IS NULL OR d.status='done')
            ORDER BY j.priority DESC, j.created_at, j.rowid LIMIT 1""", kinds)
        if row is None:
            return None
        conn.execute("UPDATE jobs SET status='running', worker_id=?, heartbeat_at=?, attempts=attempts+1, started_at=coalesce(started_at,?), message='En marcha', updated_at=? WHERE id=?",
                     (worker_id, time.time(), now_iso(), now_iso(), row["id"]))
        return db.get(conn, "jobs", row["id"])


@contextmanager
def heartbeat(settings: Settings, job_id: str, look: Callable[[], None] = lambda: None) -> Iterator[None]:
    """Late mientras dura el trabajo, desde otro hilo: un cálculo largo sin `progress` no parece un proceso muerto."""
    stop = threading.Event()

    def beat() -> None:
        conn = db.connect(settings.db_path)
        try:
            while not stop.wait(HEARTBEAT_EVERY_S):
                conn.execute("UPDATE jobs SET heartbeat_at=? WHERE id=? AND status='running'", (time.time(), job_id))
                look()
        finally:
            conn.close()

    thread = threading.Thread(target=beat, daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join(timeout=2)


@contextmanager
def awake() -> Iterator[None]:
    """Un Mac se duerme por inactividad aunque esté calculando, y el análisis de horas se quedaría a medias. Con la tapa cerrada se duerme igual."""
    keeper = None
    if sys.platform == "darwin":
        with contextlib.suppress(OSError):
            keeper = subprocess.Popen(["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())], stdin=subprocess.DEVNULL)
    try:
        yield
    finally:
        if keeper:
            keeper.terminate()
            keeper.wait()


def alive_file(settings: Settings, lane: str) -> Path:
    """Señal de vida de un proceso, también cuando no tiene trabajo."""
    return settings.tmp_dir / f"proceso-{lane}.vivo"


def sign_of_life(settings: Settings, lane: str) -> None:
    alive_file(settings, lane).write_text(f"{lane}-{os.getpid()}", encoding="ascii")


def running_lanes(settings: Settings) -> list[str]:
    """Carriles con un proceso abierto sobre esta carpeta de datos, trabaje o no."""
    out = []
    for lane in LANES:
        try:
            path = alive_file(settings, lane)
            if time.time() - path.stat().st_mtime < STALE_AFTER_S and not gone(path.read_text(encoding="ascii")):
                out.append(lane)
        except (OSError, ValueError):       # sin archivo, o borrado mientras se miraba
            continue
    return out


def sweep(conn: sqlite3.Connection, settings: Settings) -> None:
    """Al arrancar: archivos a medias de procesos que murieron. Se respeta lo que alguien pueda estar escribiendo ahora mismo."""
    alive = {r["id"] for r in db.rows(conn, "SELECT id FROM jobs WHERE status IN ('queued','running')")}
    old = time.time() - QUIET_S
    for path in [*settings.tmp_dir.iterdir(), *settings.backups_dir.glob("*.parcial")]:
        try:
            abandoned = path.name not in alive if path.name.startswith("job_") else path.stat().st_mtime < old
            if abandoned:
                shutil.rmtree(path) if path.is_dir() else path.unlink()
        except OSError:         # otro proceso se ha adelantado, o no hay permiso: no es motivo para no abrir
            continue


def run_claimed(conn: sqlite3.Connection, settings: Settings, row: db.Row) -> db.Row:
    """Ejecuta un trabajo ya reclamado y deja su estado final. No propaga errores del trabajo."""
    ctx = JobContext(conn, settings, row)
    with awake(), heartbeat(settings, row["id"], ctx.meter.look):
        return _run_claimed(conn, settings, row, ctx)


def _run_claimed(conn: sqlite3.Connection, settings: Settings, row: db.Row, ctx: JobContext) -> db.Row:
    spec = load_registry().get(row["kind"])
    status, error, result, message = "done", None, None, "Terminado"
    try:
        if spec is None:
            raise AppError("tipo_desconocido", f"No hay código para el trabajo «{row['kind']}».")
        result = spec.func(ctx) or {}
        ctx.check_canceled()
    except Closing:     # vuelve a la cola con sus etapas hechas y sin gastar un intento
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        ctx.meter.close()
        conn.execute("UPDATE jobs SET status='queued', worker_id=NULL, attempts=max(0, attempts-1), message='En cola', updated_at=? WHERE id=? AND status='running'",
                     (now_iso(), row["id"]))
        return db.find(conn, "jobs", row["id"]) or {**row, "status": "queued"}
    except Canceled:
        status, message = "canceled", "Cancelado"
    except AppError as exc:
        status, error, message = "error", exc.as_dict(), exc.message
    except Exception as exc:  # noqa: BLE001 - se registra y se muestra; el proceso sigue vivo
        status, known = "error", from_system(exc)
        message = known.message if known else "El trabajo falló por un error inesperado."
        error = {"code": known.code if known else "inesperado", "message": message, "detail": f"{type(exc).__name__}: {exc}",
                 "trace": traceback.format_exc()[-4000:]}
    if conn.in_transaction:
        conn.execute("ROLLBACK")
    ctx.meter.close()
    conn.execute(
        "UPDATE jobs SET status=?, error=?, result=?, message=?, progress=CASE WHEN ?='done' THEN 1.0 ELSE progress END, finished_at=?, updated_at=? WHERE id=?",
        (status, error, result, message, status, now_iso(), now_iso(), row["id"]))
    if status in ("done", "canceled"):
        shutil.rmtree(settings.tmp_dir / row["id"], ignore_errors=True)
    # Si han borrado el partido mientras corría, la fila ya no existe: no es un fallo del proceso.
    return db.find(conn, "jobs", row["id"]) or {**row, "status": status, "error": error, "result": result, "message": message}


def run_pending(conn: sqlite3.Connection, settings: Settings, lane: str | None = None, limit: int = 100) -> list[db.Row]:
    """Vacía la cola en este mismo proceso. Para pruebas y para `entrelineas demo`."""
    kinds = LANES[lane] if lane else tuple(k for ks in LANES.values() for k in ks)
    out = []
    while len(out) < limit and (row := claim_next(conn, f"inline-{os.getpid()}", kinds)):
        out.append(run_claimed(conn, settings, row))
    return out


def finish_match(conn: sqlite3.Connection, settings: Settings, match_id: str) -> None:
    """Espera a que acaben los trabajos de un partido. Con la aplicación abierta los hacen sus procesos; los de un carril sin proceso, este."""
    while True:
        attended = running_lanes(settings)
        if not attended:
            recover_stale(conn)
        for lane in LANES:
            if lane not in attended:
                run_pending(conn, settings, lane)
        if not db.one(conn, "SELECT 1 AS x FROM jobs WHERE match_id=? AND status IN ('queued','running')", (match_id,)):
            return
        time.sleep(.5)
