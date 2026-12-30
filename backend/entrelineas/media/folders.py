"""Carpetas de este equipo desde las que se puede traer un vídeo por su ruta.

Las fijas vienen de la configuración. Las que la persona añade en Ajustes se guardan en un archivo suelto de la carpeta de
datos y no en la base: son de este equipo, y una copia restaurada en otro no tiene que abrirle carpetas que nadie ha elegido allí.
"""

from __future__ import annotations

import json
import os
import sys
import unicodedata
from pathlib import Path
from typing import Any

from ..config import Settings
from ..errors import AppError


def added(settings: Settings) -> list[Path]:
    try:
        saved = json.loads(settings.folders_path.read_text(encoding="utf-8"))
        return [Path(p) for p in saved if isinstance(p, str)]
    except (OSError, ValueError, TypeError):        # sin archivo, o estropeado: quedan las fijas y se pueden volver a añadir
        return []


def fixed(settings: Settings) -> list[Path]:
    return list(dict.fromkeys(d.resolve() for d in settings.import_dirs))


def listing(settings: Settings) -> dict[str, Any]:
    own = fixed(settings)
    return {"dirs": [{"path": str(p), "fixed": p in own, "exists": os.path.isdir(p)} for p in dict.fromkeys([*own, *added(settings)])]}


def save(settings: Settings, paths: list[str]) -> dict[str, Any]:
    """Deja añadidas justo esas, además de las fijas. Una que ya estaba se conserva aunque ahora no se vea: puede ser un disco sin enchufar."""
    known = {str(p): p for p in added(settings)}
    chosen = dict.fromkeys(known.get(text) or _folder(settings, text) for text in paths)
    part = settings.tmp_dir / f"{settings.folders_path.name}.part"
    part.write_text(json.dumps([str(p) for p in chosen if p not in fixed(settings)], ensure_ascii=False), encoding="utf-8")
    os.replace(part, settings.folders_path)
    return listing(settings)


HOW_TO_COPY = " Para no escribir la ruta: en el Finder, selecciona el vídeo, pulsa Opción + Comando + C y pégala aquí." if sys.platform == "darwin" else ""
# El Finder traduce estos nombres; en el disco están en inglés.
MAC_NAMES = {"Descargas": "Downloads", "Películas": "Movies", "Vídeos": "Movies", "Escritorio": "Desktop", "Documentos": "Documents"}


def _written(text: str) -> Path:
    """La ruta que ha escrito la persona. En Mac, `~/Descargas` es la carpeta que ve en el Finder, aunque en el disco se llame `Downloads`."""
    path = Path(clean(text)).expanduser()
    home = Path.home()
    if sys.platform == "darwin" and path != home and path.is_relative_to(home):
        first, *rest = path.relative_to(home).parts
        real = MAC_NAMES.get(unicodedata.normalize("NFC", first))
        if real and not os.path.exists(home / first):
            return home.joinpath(real, *rest)
    return path


def _folder(settings: Settings, text: str) -> Path:
    def bad(message: str) -> AppError:
        return AppError("carpeta_no_valida", message, {"path": text}, status=422)

    try:
        path = _written(text)
        real = path.resolve()
    except (RuntimeError, ValueError, OSError) as exc:
        raise bad("Esa ruta no es de ninguna carpeta de este equipo.") from exc
    if not path.is_absolute():
        raise bad("Escribe la ruta completa de la carpeta, desde el principio.")
    if real == Path(real.anchor):
        raise bad("No se puede añadir el disco entero. Elige la carpeta donde tienes los vídeos.")
    if real.is_relative_to(settings.data_dir.resolve()):
        raise bad("Esa es la carpeta donde la aplicación guarda sus datos. Elige la carpeta donde tienes los vídeos.")
    if not os.path.isdir(real):         # y no Path.is_dir, que falla con un nombre demasiado largo en vez de decir que no
        raise bad("Eso es un archivo. Elige la carpeta que lo contiene." if os.path.exists(real) else f"No hay ninguna carpeta en {real}. Revisa la ruta.")
    return real


def clean(text: str) -> str:
    """Una ruta pegada desde el explorador puede venir entre comillas."""
    return text.strip().strip("\"'")


def allowed(settings: Settings, text: str) -> Path:
    """Ruta real, siguiendo enlaces simbólicos, y solo si acaba dentro de una carpeta de importación."""
    missing = AppError("ruta_no_encontrada", "No hay ningún archivo de vídeo en esa ruta. Revisa el nombre y la extensión.", status=404)
    try:
        real = _written(text).resolve()
    except (RuntimeError, ValueError, OSError) as exc:      # «~alguien» que no existe, un byte nulo, un nombre demasiado largo
        raise missing from exc
    if real.is_relative_to(settings.data_dir.resolve()):    # aunque cuelgue de una permitida: un vídeo enlazado de ahí se borraría con el partido del que es
        raise AppError("ruta_no_permitida", "Ese archivo está en la carpeta donde la aplicación guarda sus datos. Cópialo a otra carpeta y tráelo desde allí.",
                       {"suggested": None}, status=403)
    if not any(real.is_relative_to(d) for d in (*fixed(settings), *added(settings))):
        suggested = _suggested(settings, real)
        if suggested is None and not os.path.isdir(real.parent):    # permitirla no serviría de nada: no está
            raise AppError("ruta_no_encontrada", f"No encuentro la carpeta {real.parent}. Si está en un disco externo, conéctalo.{HOW_TO_COPY}", {"suggested": None}, status=404)
        where = f"en {suggested}, y esa carpeta no está" if suggested else "en una carpeta que no está"
        raise AppError("ruta_no_permitida", f"El vídeo está {where} entre las que puedo usar. Añádela en Ajustes y vuelve a intentarlo, o sube el archivo.",
                       {"suggested": suggested}, status=403)
    if not os.path.isfile(real):
        raise missing
    return real


def _suggested(settings: Settings, real: Path) -> str | None:
    """Carpeta que habría que añadir para poder traer ese archivo, si se puede añadir."""
    try:
        return str(_folder(settings, str(real if os.path.isdir(real) else real.parent)))
    except AppError:
        return None
