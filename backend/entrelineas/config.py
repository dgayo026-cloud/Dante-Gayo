"""Configuración por variables de entorno. Nada de secretos: la aplicación es local."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from .errors import AppError


def _load_dotenv() -> None:
    """Lee un .env sencillo en la raíz del repositorio sin pisar variables ya definidas."""
    for base in (Path.cwd(), Path(__file__).resolve().parents[2]):
        env = base / ".env"
        if not env.is_file():
            continue
        for line in env.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"'))
        return


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    host: str = "127.0.0.1"
    port: int = 8765
    import_dirs: tuple[Path, ...] = field(default_factory=tuple)
    max_upload_bytes: int = 60 * 1024**3
    worker_concurrency: int = 1
    frontend_dist: Path | None = None

    @property
    def db_path(self) -> Path:
        return self.data_dir / "entrelineas.sqlite"

    @property
    def media_dir(self) -> Path:
        """media/<match_id>/<asset_id>/{original.ext,proxy.mp4,index.f64,poster.jpg,sprite.jpg}"""
        return self.data_dir / "media"

    @property
    def exports_dir(self) -> Path:
        return self.data_dir / "exportaciones"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "modelos"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "copias"

    @property
    def folders_path(self) -> Path:
        """Carpetas de vídeos añadidas en Ajustes. Es de este equipo: no viaja en las copias (media/folders.py)."""
        return self.data_dir / "carpetas.json"

    @property
    def tmp_dir(self) -> Path:
        """Archivos a medio escribir. Se publican con os.replace al terminar y verificar."""
        return self.data_dir / "tmp"

    def ensure_dirs(self) -> None:
        try:
            self.data_dir.mkdir(mode=0o700, parents=True, exist_ok=True)    # vídeos y nombres: solo para quien usa la aplicación
            for d in (self.media_dir, self.exports_dir, self.models_dir, self.backups_dir, self.tmp_dir):
                d.mkdir(exist_ok=True)
        except (FileExistsError, NotADirectoryError) as exc:
            raise AppError("carpeta_no_valida", f"La carpeta de datos no puede ser {self.data_dir}: ahí hay un archivo. Elige otra en ENTRELINEAS_DATOS.") from exc
        except PermissionError as exc:
            raise AppError("carpeta_sin_permiso", f"No tengo permiso para escribir en {self.data_dir}. Revisa sus permisos o elige otra carpeta en ENTRELINEAS_DATOS.") from exc

    def resolve(self, relative: str) -> Path:
        """Ruta dentro de la carpeta de datos. Falla si intenta salir de ella."""
        path = (self.data_dir / relative).resolve()
        if not path.is_relative_to(self.data_dir.resolve()):
            raise ValueError("ruta fuera de la carpeta de datos")
        return path


def settings_from_env() -> Settings:
    _load_dotenv()
    env = os.environ
    dirs = env.get("ENTRELINEAS_CARPETAS_IMPORTACION", "~/Movies:~/Videos:~/Downloads")
    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    return Settings(
        data_dir=Path(env.get("ENTRELINEAS_DATOS", "~/EntreLineas")).expanduser().resolve(),
        host=env.get("ENTRELINEAS_HOST", "127.0.0.1"),
        port=int(env.get("ENTRELINEAS_PUERTO", "8765")),
        import_dirs=tuple(Path(d).expanduser().resolve() for d in dirs.split(":") if d.strip()),
        max_upload_bytes=int(float(env.get("ENTRELINEAS_MAX_GB", "60")) * 1024**3),
        worker_concurrency=max(1, int(env.get("ENTRELINEAS_TRABAJOS", "1"))),
        frontend_dist=dist if dist.is_dir() else None,
    )


def newest_code() -> float:
    """Fecha del archivo de programa más nuevo. Dice si lo que está abierto es lo que hay ahora en el disco."""
    here = Path(__file__).parent
    files = [p for p in here.rglob("*") if p.suffix in (".py", ".sql", ".json")]
    return max(p.stat().st_mtime for p in (*files, here.parent / "uv.lock") if p.is_file())


LOADED = newest_code()      # al arrancar


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return settings_from_env()
