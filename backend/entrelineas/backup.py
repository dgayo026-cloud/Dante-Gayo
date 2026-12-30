"""Copias de seguridad y restauración. Ver docs/COPIAS.md.

Una copia es un .zip con una instantánea coherente y compactada de la base (`VACUUM INTO`), los archivos de
la carpeta de datos y un manifiesto con el tamaño y el sha256 de cada uno. Los vídeos enlazados viven fuera y no
van dentro. Restaurar nunca borra: los datos que hubiera se apartan en otra carpeta.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import tempfile
import time
import zipfile
import zlib
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any, BinaryIO

from . import __version__, db
from .config import Settings, get_settings
from .errors import AppError, Conflict
from .ids import now_iso
from .jobs import core
from .jobs.core import STALE_AFTER_S, Canceled, JobContext, job
from .media.service import EXTENSIONS as VIDEO

FORMAT, VERSION = "entrelineas-copia", 1
MANIFEST = "manifiesto.json"
ROOTS = ("media", "exportaciones")
CHUNK = 1024 * 1024
UNREADABLE = (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError)   # RuntimeError: cifrado o comprimido con algo que no se sabe abrir


def _stamp() -> str:
    return datetime.now().strftime("%Y%m%d-%H%M%S")


def _free(path: Path) -> Path:
    """La ruta, o una con sufijo si ya existe: una copia no pisa a otra."""
    n, candidate = 2, path
    while candidate.exists():
        candidate, n = path.with_name(f"{path.stem}-{n}{path.suffix}"), n + 1
    return candidate


def _require_space(folder: Path, needed: int) -> None:
    free = shutil.disk_usage(folder).free
    if free < needed * 1.05 + 50 * 1024**2:
        raise AppError("sin_espacio", f"No cabe: hacen falta unos {needed / 1024**3:.1f} GB y quedan {free / 1024**3:.1f} GB libres. Libera espacio o elige otro disco.",
                       {"needed": needed, "free": free}, status=507)


def _copy_db(source: Path, target: Path) -> None:
    """Instantánea coherente aunque la aplicación esté escribiendo. Se compacta: lo borrado no viaja en páginas libres."""
    try:
        with closing(sqlite3.connect(source, timeout=30)) as src:
            src.execute("VACUUM INTO ?", (str(target),))
        with closing(sqlite3.connect(target)) as dst:
            dst.execute("PRAGMA journal_mode = DELETE")  # un solo archivo, sin -wal
            state = dst.execute("PRAGMA integrity_check").fetchone()[0]
    except sqlite3.OperationalError:
        raise                               # disco lleno o base ocupada: no es que esté dañada
    except sqlite3.DatabaseError as exc:
        state = str(exc)
    if state != "ok":
        raise AppError("base_danada", "La base de datos tiene errores y la copia no sería fiable.", state, status=500)


def snapshot_db(motivo: str, *, settings: Settings | None = None) -> Path:
    """Copia solo la base, por ejemplo antes de migrar. Queda en la carpeta de copias."""
    settings = settings or get_settings()
    settings.backups_dir.mkdir(parents=True, exist_ok=True)
    target = _free(settings.backups_dir / f"base-{re.sub(r'[^a-z0-9-]+', '-', motivo.lower())}-{_stamp()}.sqlite")
    partial = target.with_name(target.name + ".parcial")
    partial.unlink(missing_ok=True)
    _copy_db(settings.db_path, partial)
    os.replace(partial, target)
    return target


# ── Crear ────────────────────────────────────────────────────────────────────────────────────


class _Meter:
    """Bytes ya tratados, traducidos a avance. `report` es también donde se cancela."""

    def __init__(self, total: int, report: Callable[[float, str], None] | None):
        self.total, self.report, self.done, self.message = max(1, total), report, 0, ""

    def add(self, n: int) -> None:
        self.done += n
        if self.report:
            self.report(min(1.0, self.done / self.total), self.message)


def _add(archive: zipfile.ZipFile, name: str, source: BinaryIO, compress: bool, meter: _Meter) -> dict[str, Any]:
    info = zipfile.ZipInfo(name, date_time=time.localtime()[:6])
    info.compress_type = zipfile.ZIP_DEFLATED if compress else zipfile.ZIP_STORED
    info.external_attr = (stat.S_IFREG | 0o600) << 16
    digest, size = hashlib.sha256(), 0
    with archive.open(info, "w", force_zip64=True) as out:
        while chunk := source.read(CHUNK):
            digest.update(chunk)
            size += len(chunk)
            out.write(chunk)
            meter.add(len(chunk))
    return {"path": name, "size": size, "sha256": digest.hexdigest()}


def _content(settings: Settings, matches: set[str], include_video: bool) -> list[Path]:
    """Archivos que acompañan a la base. Sin vídeo van los informes y tablas exportados, no lo que contenga imagen en movimiento."""
    roots = [settings.media_dir / m for m in sorted(matches)] if include_video else []
    found = []
    for root in [*roots, settings.exports_dir]:
        for folder, _, names in os.walk(root):
            found += [Path(folder) / n for n in sorted(names)]
    return [p for p in found if not p.is_symlink() and p.is_file() and (include_video or p.suffix.lower() not in VIDEO)]


def create(destino: Path | None = None, *, include_video: bool = True, settings: Settings | None = None,
           on_progress: Callable[[float, str], None] | None = None) -> Path:
    """Escribe la copia, la vuelve a leer entera para comprobarla y solo entonces le da su nombre definitivo."""
    settings = settings or get_settings()
    settings.ensure_dirs()
    if not settings.db_path.is_file():
        raise AppError("sin_datos", "Todavía no hay datos que copiar.")
    name = f"entrelineas-{_stamp()}{'' if include_video else '-sin-video'}.zip"
    target = Path(destino).expanduser() if destino else settings.backups_dir / name
    if target.is_dir():
        target = target / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target = _free(target)
    partial = target.with_name(target.name + ".parcial")
    with tempfile.TemporaryDirectory(dir=settings.tmp_dir, prefix="copia-") as tmp:
        base = Path(tmp) / settings.db_path.name
        _copy_db(settings.db_path, base)
        with closing(db.connect(base)) as conn:
            schema = db.schema_version(conn)
            matches = {r["id"] for r in db.rows(conn, "SELECT id FROM matches")}
            linked = db.rows(conn, "SELECT id, size_bytes, sha256 FROM video_assets WHERE storage='linked'")
            # Esta misma copia, si es un trabajo, no puede volver a lanzarse sola al restaurarla.
            conn.execute("DELETE FROM jobs WHERE kind='backup' AND status IN ('queued','running')")
            conn.execute("PRAGMA journal_mode = DELETE")
        files = _content(settings, matches, include_video)
        total = base.stat().st_size + sum(p.stat().st_size for p in files)
        _require_space(target.parent, total)
        meter = _Meter(2 * total, on_progress)      # una vez al escribirla y otra al comprobarla
        meter.message = "Escribiendo la copia"
        try:
            with zipfile.ZipFile(partial, "w", allowZip64=True) as archive:
                with base.open("rb") as f:
                    entries = [_add(archive, settings.db_path.name, f, True, meter)]
                for path in files:
                    try:
                        source = path.open("rb")
                    except FileNotFoundError:
                        continue  # se borró mientras copiábamos; la base de la copia es anterior y lo echará en falta
                    with source:
                        entries.append(_add(archive, path.relative_to(settings.data_dir).as_posix(), source, path.suffix.lower() not in VIDEO | {".jpg"}, meter))
                archive.writestr(MANIFEST, json.dumps({
                    "format": FORMAT, "version": VERSION, "app_version": __version__, "schema": schema, "created_at": now_iso(),
                    "includes_video": include_video, "files": entries, "linked_videos": linked}, ensure_ascii=False, indent=1))
            meter.message = "Comprobando la copia"
            with zipfile.ZipFile(partial) as archive:
                for entry in entries:
                    _extract(archive, entry, None, meter)
            os.replace(partial, target)
        finally:
            partial.unlink(missing_ok=True)
    return target


@job("backup", lane="media")
def run_job(ctx: JobContext) -> dict[str, Any]:
    """La copia pedida desde la aplicación. Cancelarla no deja nada: se escribe con otro nombre hasta que está comprobada, y si se
    cancela en el último momento, cuando ya tiene su nombre, se quita."""
    ctx.check(force=True)
    path = create(include_video=ctx.payload["include_video"], settings=ctx.settings, on_progress=ctx.progress)
    try:
        made = describe(path)
        ctx.check_canceled()
    except Canceled:
        path.unlink(missing_ok=True)
        raise
    return made


def enqueue(conn: sqlite3.Connection, *, include_video: bool) -> db.Row:
    """Encola una copia. Si ya hay una en marcha, devuelve esa."""
    return core.enqueue(conn, "backup", {"include_video": include_video}, dedupe_key="backup")


def listing(settings: Settings) -> list[dict[str, Any]]:
    """`Backup` de types.ts, de la más reciente a la más antigua. Un .zip que no sea una copia no aparece."""
    out = []
    for path in settings.backups_dir.glob("*.zip"):
        try:
            out.append(describe(path))
        except AppError:
            continue
    return sorted(out, key=lambda b: b["created_at"], reverse=True)


def describe(path: Path) -> dict[str, Any]:
    with _open(path) as archive:
        m = _manifest(archive)
    return {"name": path.name, "size_bytes": path.stat().st_size, "created_at": m["created_at"], "includes_video": m["includes_video"], "url": f"/api/backups/{path.name}"}


# ── Restaurar ────────────────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Restored:
    data_dir: Path
    previous: Path | None
    linked_videos: int
    includes_video: bool

    def __str__(self) -> str:
        lines = [f"Copia restaurada en {self.data_dir}."]
        if self.previous:
            lines.append(f"Los datos que había están en {self.previous}. Bórralos cuando compruebes que todo está bien.")
        if not self.includes_video:
            lines.append("La copia se hizo sin vídeos. Para volver a verlos, trae cada archivo a su partido: se reconoce y conserva tus etiquetas. "
                         "Si guardas la carpeta «media» de los datos de entonces, también puedes copiarla dentro de esta.")
        if self.linked_videos:
            lines.append(f"Vídeos enlazados: {self.linked_videos}. No van en la copia y tienen que seguir en su carpeta original.")
        return "\n".join(lines)


def _broken(message: str, detail: Any = None) -> AppError:
    return AppError("copia_no_valida", message, detail, status=422)


def _open(path: Path) -> zipfile.ZipFile:
    try:
        return zipfile.ZipFile(path)
    except FileNotFoundError as exc:
        raise AppError("copia_no_encontrada", f"No se encuentra «{path}».", status=404) from exc
    except (OSError, zipfile.BadZipFile) as exc:
        raise _broken(f"«{path.name}» no es una copia de Entre Líneas o no se puede leer.") from exc


def _find(archivo: Path, settings: Settings) -> Path:
    """La copia que se nombra: su ruta o, si ahí no hay nada, solo el nombre, que es lo que enseña la pantalla de copias."""
    path = Path(archivo).expanduser()
    if path.exists() or path.name != str(path):
        return path
    if not (kept := settings.backups_dir / path).exists():
        raise AppError("copia_no_encontrada", f"No hay ninguna copia «{path}» ni en esta carpeta ni en {settings.backups_dir}. Escribe su ruta completa.", status=404)
    return kept


def _manifest(archive: zipfile.ZipFile) -> dict[str, Any]:
    try:
        data = json.loads(archive.read(MANIFEST))
        known = (data["format"] == FORMAT and type(data["version"]) is int and type(data["schema"]) is int
                 and isinstance(data["created_at"], str) and isinstance(data["includes_video"], bool) and isinstance(data.get("linked_videos", []), list)
                 and all(isinstance(f["path"], str) and isinstance(f["size"], int) and isinstance(f["sha256"], str) for f in data["files"]))
    except (KeyError, ValueError, TypeError, *UNREADABLE) as exc:
        raise _broken("Ese archivo no es una copia de Entre Líneas: le falta el manifiesto o no se puede leer.") from exc
    if not known:
        raise _broken("Ese archivo no es una copia de Entre Líneas.")
    if data["version"] > VERSION or data["schema"] > db.available_migrations()[-1][0]:
        raise _broken("La copia se hizo con una versión más nueva de la aplicación. Actualízala antes de restaurar.")
    return data


def _check_names(archive: zipfile.ZipFile, manifest: dict[str, Any], db_name: str) -> None:
    """Solo se aceptan rutas relativas dentro de las carpetas conocidas: un zip manipulado no puede escribir fuera."""
    listed = [f["path"] for f in manifest["files"]]
    names = [i.filename for i in archive.infolist()]
    if len(set(names)) != len(names) or set(names) != {*listed, MANIFEST} or db_name not in listed:
        raise _broken("El contenido de la copia no coincide con su manifiesto.")
    for info in archive.infolist():
        parts = PurePosixPath(info.filename).parts
        unsafe = info.filename.startswith("/") or "\\" in info.filename or (os.name == "nt" and ":" in info.filename) or ".." in parts or stat.S_ISLNK(info.external_attr >> 16)
        if unsafe or (info.filename not in (db_name, MANIFEST) and (len(parts) < 2 or parts[0] not in ROOTS)):
            raise _broken("La copia contiene una ruta no permitida y no se ha restaurado nada.")


def _extract(archive: zipfile.ZipFile, entry: dict[str, Any], folder: Path | None, meter: _Meter | None = None) -> None:
    """Lee un archivo de la copia comprobando tamaño y huella. Con `folder`, además lo escribe."""
    digest, size = hashlib.sha256(), 0
    out = None
    if folder is not None:
        path = folder / entry["path"]
        path.parent.mkdir(parents=True, exist_ok=True)
        out = path.open("xb")
    try:
        with archive.open(entry["path"]) as source:
            while chunk := source.read(CHUNK):
                size += len(chunk)
                if size > entry["size"]:
                    break
                digest.update(chunk)
                if out:
                    out.write(chunk)
                if meter:
                    meter.add(len(chunk))
    except UNREADABLE as exc:
        raise _broken("La copia está dañada y no se puede usar.", {"archivo": entry["path"]}) from exc
    finally:
        if out:
            out.close()
    if size != entry["size"] or digest.hexdigest() != entry["sha256"]:
        raise _broken("La copia está dañada: un archivo no coincide con su huella.", {"archivo": entry["path"]})


def _in_use(settings: Settings) -> tuple[bool, bool]:
    """(hay datos que conservar, la aplicación está abierta)."""
    files = any(p.is_file() for root in (settings.media_dir, settings.exports_dir) for p in root.rglob("*"))
    if core.running_lanes(settings):    # aunque no trabaje: seguiría escribiendo en la base apartada
        return files, True
    if not settings.db_path.is_file():
        return files, False
    try:
        with closing(db.connect(settings.db_path)) as conn:
            if not db.schema_version(conn):
                return files, False
            rows = any(db.one(conn, f"SELECT 1 AS x FROM {t} LIMIT 1") for t in ("matches", "players", "teams"))
            beating = db.rows(conn, "SELECT worker_id FROM jobs WHERE status='running' AND heartbeat_at > ?", (time.time() - STALE_AFTER_S,))
    except sqlite3.DatabaseError:
        return True, False  # una base estropeada es justo cuando hace falta restaurar, pero se aparta igual
    return files or rows, any(not core.gone(r["worker_id"]) for r in beating)


def restore(archivo: Path, force: bool = False, *, settings: Settings | None = None) -> Restored:
    """Deja la carpeta de datos como estaba en la copia. Hasta el último paso no toca nada de lo que hay."""
    settings = settings or get_settings()
    data_dir, db_name = settings.data_dir, settings.db_path.name
    data_dir.parent.mkdir(parents=True, exist_ok=True)
    has_data, busy = _in_use(settings)
    if busy:
        raise Conflict("en_uso", "Entre Líneas está abierta. Ciérrala antes de restaurar y vuelve a intentarlo.")
    if has_data and not force:
        raise Conflict("ya_hay_datos", "Ya hay partidos en la carpeta de datos. Repite con --forzar: los actuales se apartan en otra carpeta, no se borran.")

    with _open(_find(archivo, settings)) as archive:
        manifest = _manifest(archive)
        _check_names(archive, manifest, db_name)
        _require_space(data_dir.parent, sum(f["size"] for f in manifest["files"]))
        staged = Path(tempfile.mkdtemp(dir=data_dir.parent, prefix=f".{data_dir.name}-restaurando-"))
        try:
            for entry in manifest["files"]:
                _extract(archive, entry, staged)
            _verify_and_migrate(staged / db_name)
        except BaseException:
            shutil.rmtree(staged, ignore_errors=True)
            raise
    return Restored(data_dir, _swap(settings, staged), len(manifest.get("linked_videos", [])), manifest["includes_video"])


def _verify_and_migrate(path: Path) -> None:
    try:
        with closing(db.connect(path)) as conn:
            if conn.execute("PRAGMA integrity_check").fetchone()["integrity_check"] != "ok" or conn.execute("PRAGMA foreign_key_check").fetchone():
                raise _broken("La base de datos de la copia está dañada.")
            db.migrate(conn)
            conn.execute("PRAGMA journal_mode = DELETE")  # deja un único archivo antes de moverlo
    except sqlite3.DatabaseError as exc:
        raise _broken("La base de datos de la copia está dañada.") from exc


def _swap(settings: Settings, staged: Path) -> Path | None:
    """Pone lo restaurado en su sitio y aparta lo anterior. Si algo falla a mitad, lo anterior vuelve."""
    data_dir, previous = settings.data_dir, None
    try:
        if data_dir.exists():
            aside = _free(data_dir.with_name(f"{data_dir.name}-anterior-{_stamp()}"))
            os.rename(data_dir, aside)
            previous = aside
        os.rename(staged, data_dir)
    except OSError as exc:
        if previous:
            os.rename(previous, data_dir)
        shutil.rmtree(staged, ignore_errors=True)
        raise AppError("no_se_pudo_apartar", "El sistema no dejó mover la carpeta de datos, así que todo sigue como estaba. "
                       "Cierra lo que la esté usando y comprueba los permisos de la carpeta que la contiene.", str(exc), status=500) from exc
    if previous:
        # Las copias, los modelos descargados y las carpetas de vídeos de este equipo no forman parte de los datos restaurados: siguen disponibles.
        for own in (settings.backups_dir, settings.models_dir, settings.folders_path):
            if (previous / own.name).exists():
                os.rename(previous / own.name, own)
        if not any(p.is_file() for p in previous.rglob("*")):
            shutil.rmtree(previous)
            previous = None
    settings.ensure_dirs()
    return previous
