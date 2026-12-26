"""Línea de comandos: `entrelineas serve | worker | migrate | demo | copia | restaurar | modelos | bench`."""

from __future__ import annotations

import argparse
import logging
import sqlite3
import sys
from pathlib import Path

from .errors import AppError, from_system
from .jobs.core import LANES


def main(argv: list[str] | None = None) -> int:
    try:
        return _run(argv)
    except AppError as exc:
        print(exc.message, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    except (sqlite3.DatabaseError, OSError) as exc:
        message = from_system(exc).message if from_system(exc) else DAMAGED if type(exc) is sqlite3.DatabaseError else None
        if message is None:
            raise
        print(message, file=sys.stderr)
        return 1


DAMAGED = """La base de datos está dañada o no es de Entre Líneas, así que no se ha abierto ni cambiado nada.
Para volver a una copia: uv run entrelineas restaurar <nombre de la copia>.zip --forzar
Lo que hay ahora se aparta en otra carpeta, no se borra. Las copias están en la carpeta «copias» de los datos."""


def _run(argv: list[str] | None) -> int:
    p = argparse.ArgumentParser(prog="entrelineas", description="Análisis de vídeo de fútbol en local")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="Abre la aplicación (API, interfaz y procesos de análisis)")
    s.add_argument("--host")
    s.add_argument("--port", type=int)
    s.add_argument("--sin-worker", action="store_true", help="No lanza los procesos de análisis")
    w = sub.add_parser("worker", help="Proceso de análisis de un carril")
    w.add_argument("--lane", choices=list(LANES), required=True)
    w.add_argument("--parent-pid", type=int)
    sub.add_parser("migrate", help="Crea o actualiza la base de datos")
    sub.add_parser("demo", help="Genera un partido sintético etiquetado y lo importa")
    c = sub.add_parser("copia", help="Copia de seguridad en un archivo .zip")
    c.add_argument("destino", nargs="?", type=Path)
    c.add_argument("--sin-video", action="store_true", help="Solo base de datos e informes")
    r = sub.add_parser("restaurar", help="Restaura una copia en una carpeta de datos vacía")
    r.add_argument("archivo", type=Path, help="Ruta de la copia, o solo su nombre si está en la carpeta «copias» de los datos")
    r.add_argument("--forzar", action="store_true", help="Aparta los datos actuales y restaura encima")
    m = sub.add_parser("modelos", help="Descarga y verifica los pesos del detector")
    m.add_argument("accion", choices=["descargar", "estado"], nargs="?", default="estado")
    b = sub.add_parser("bench", help="Ejecuta el benchmark reproducible")
    b.add_argument("--caso", action="append", help="Limita a uno o varios casos")
    b.add_argument("--salida", type=Path)
    b.add_argument("--rapido", action="store_true")
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")

    # Importaciones perezosas: arrancar un proceso no debe cargar lo que no usa.
    if a.cmd == "serve":
        from .server import serve
        return serve(host=a.host, port=a.port, with_worker=not a.sin_worker)
    if a.cmd == "worker":
        from .jobs.worker import run_forever
        run_forever(a.lane, parent_pid=a.parent_pid)
        return 0
    if a.cmd == "migrate":
        from .server import prepare
        print("\n".join(prepare()) or "La base de datos ya está al día.")
        return 0
    if a.cmd == "demo":
        from .synth.demo import create_demo
        return create_demo()
    if a.cmd in ("copia", "restaurar"):
        from . import backup
        if a.cmd == "copia":
            print(backup.create(a.destino, include_video=not a.sin_video))
        else:
            print(backup.restore(a.archivo, force=a.forzar))
        return 0
    if a.cmd == "modelos":
        from .vision import models
        return models.cli(a.accion)
    if a.cmd == "bench":
        from .bench.run import main as bench_main
        return bench_main(cases=a.caso, output=a.salida, quick=a.rapido)
    return 2


if __name__ == "__main__":
    sys.exit(main())
