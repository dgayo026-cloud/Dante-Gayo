"""Línea de comandos: `entrelineas serve | worker | migrate | demo | copia | restaurar | modelos | medidas | bench`."""

from __future__ import annotations

import argparse
import importlib
import logging
import os
import shlex
import sqlite3
import sys
import tempfile
from pathlib import Path

from .errors import AppError, command, from_system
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
        message = from_system(exc).message if from_system(exc) else damaged() if type(exc) is sqlite3.DatabaseError else None
        if message is None:
            raise
        print(message, file=sys.stderr)
        return 1


def damaged() -> str:
    from . import backup
    from .config import get_settings
    copies = get_settings().backups_dir
    text = "La base de datos está dañada o no es de Entre Líneas, así que no se ha abierto ni cambiado nada.\n"
    if found := backup.listing(get_settings()):
        text += "Para volver a la última copia, pega: " + command(f"restaurar --forzar {shlex.quote(found[0]['name'])}") + f"\nLas copias están en {copies}."
    else:
        text += f"No hay ninguna copia en {copies}. Si guardaste una en otro sitio, escribe esto, deja un espacio y arrastra el archivo .zip a esta ventana: "
        text += command("restaurar --forzar")
    return text + "\nLo que hay ahora se aparta en otra carpeta, no se borra."


def _run(argv: list[str] | None) -> int:
    p = argparse.ArgumentParser(prog="entrelineas", description="Análisis de vídeo de fútbol en local")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="Abre la aplicación (API, interfaz y procesos de análisis)")
    s.add_argument("--host")
    s.add_argument("--port", type=int)
    s.add_argument("--sin-worker", action="store_true", help="No lanza los procesos de análisis")
    s.add_argument("--navegador", action="store_true", help="Abre el navegador en cuanto responde")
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
    sub.add_parser("medidas", help="Lo que han tardado los trabajos en este ordenador")
    b = sub.add_parser("bench", help="Ejecuta el benchmark reproducible")
    b.add_argument("--caso", action="append", help="Limita a uno o varios casos")
    b.add_argument("--salida", type=Path)
    b.add_argument("--rapido", action="store_true")
    own = b.add_argument_group("con un vídeo propio", "Se explica en docs/BENCHMARK.md. Nada de esto se guarda en el repositorio.")
    own.add_argument("--video", type=Path, help="El vídeo que se mide o para el que se crea la plantilla")
    own.add_argument("--anotacion", type=Path, help="Lo que ha anotado una persona. Sin --video, solo se comprueba y se compara el trabajo a mano con el asistido")
    own.add_argument("--perfil", action="append", help="Perfil de análisis; se puede repetir")
    own.add_argument("--tolerancia", type=float, metavar="S", help="Segundos entre lo propuesto y lo anotado para darlo por bueno (1)")
    own.add_argument("--plantilla", type=Path, help="Crea una anotación vacía en este archivo")
    own.add_argument("--tramo", action="append", metavar="NOMBRE=MIN:S-MIN:S", help="Tramo de la plantilla; se puede repetir")
    own.add_argument("--fotogramas", type=int, default=4, help="Fotogramas de referencia por tramo de la plantilla (4)")
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")

    # Importaciones perezosas: arrancar un proceso no debe cargar lo que no usa.
    if sys.platform == "darwin" and a.cmd in ("serve", "worker", "demo", "bench"):
        load_video_libraries()
    if a.cmd == "serve":
        from .server import serve
        return serve(host=a.host, port=a.port, with_worker=not a.sin_worker, browser=a.navegador)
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
    if a.cmd == "medidas":
        from . import db
        from .config import get_settings
        from .jobs import meter
        path = get_settings().db_path
        conn = db.connect(path) if path.is_file() else None
        ready = conn is not None and db.schema_version(conn) == db.available_migrations()[-1][0]
        print(meter.report(conn) if ready else "Todavía no hay medidas. Abre la aplicación, importa y analiza un vídeo, y vuelve a pedirlo.")
        return 0
    if a.cmd == "bench":
        if a.plantilla or a.anotacion or a.video:
            from .bench import propio
            if a.plantilla and a.video and not a.anotacion:
                return propio.template(a.video, a.plantilla, a.tramo or [], a.fotogramas)
            if a.plantilla or not a.anotacion or a.caso:
                p.error("Con un vídeo propio usa --video y --plantilla para empezar, o --anotacion con o sin --video para medir. Sin --caso.")
            return propio.main(a.video, a.anotacion, a.perfil, a.tolerancia, a.salida)
        from .bench.run import main as bench_main
        return bench_main(cases=a.caso, output=a.salida, quick=a.rapido)
    return 2


def load_video_libraries() -> None:
    """PyAV y OpenCV traen cada uno su FFmpeg, y macOS avisa en cada proceso de que dos clases (AVF…Receiver) están repetidas.

    Son las de grabar con la cámara y el micrófono, que aquí no se usan. Se calla ese aviso y nada más: lo demás se imprime igual."""
    sys.stderr.flush()
    shown = os.dup(2)
    with tempfile.TemporaryFile() as held:
        os.dup2(held.fileno(), 2)
        try:
            for name in ("av", "cv2"):
                importlib.import_module(name)
        finally:
            sys.stderr.flush()
            os.dup2(shown, 2)
            os.close(shown)
            held.seek(0)
            for line in held:
                if not (line.startswith(b"objc[") and b"Class AVF" in line and b"is implemented in both" in line):
                    os.write(2, line)


if __name__ == "__main__":
    sys.exit(main())
