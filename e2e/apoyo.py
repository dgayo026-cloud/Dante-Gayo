"""Apoyo de los recorridos: crea los vídeos de prueba y lee el número de fotograma escrito en cada imagen.

    uv run python ../e2e/apoyo.py crear carpeta      # escribe los vídeos y datos.json con su verdad
    uv run python ../e2e/apoyo.py codigos clip.mp4   # números de fotograma de un MP4, en JSON
"""

import json
import sys
from pathlib import Path

from entrelineas.synth import coded
from entrelineas.synth.scenarios import build, short


def crear(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    out = {}
    for name, sc in (("partido", short("fijo", 24.0)), ("movil", short("movil", 12.0))):
        clip = build(sc, folder)
        path = folder / f"{name}.mp4"
        clip.path.replace(path)
        out[name] = {"ruta": str(path), "tiempos": clip.times, "duracion": sc.duration,
                     "eventos": [{"tipo": e.type, "t": e.t, "jugador": e.player} for e in clip.events]}
    (folder / "falso.mp4").write_text("esto no es un vídeo")
    (folder / "datos.json").write_text(json.dumps(out))


if __name__ == "__main__":
    if sys.argv[1] == "crear":
        crear(Path(sys.argv[2]))
    else:
        print(json.dumps([c for _, c in coded.decode_codes(Path(sys.argv[2]))]))
