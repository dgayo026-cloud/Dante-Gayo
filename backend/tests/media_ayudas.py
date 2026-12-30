"""Utilidades de las pruebas de vídeo: importar por la misma vía que la aplicación y escuchar los pitidos."""

from __future__ import annotations

import re
import subprocess
import time
from pathlib import Path

import av
import numpy as np

from entrelineas import db
from entrelineas.jobs import core
from entrelineas.media import service
from entrelineas.synth.coded import decode_codes

TYPES = (Path(__file__).resolve().parents[2] / "frontend" / "src" / "api" / "types.ts").read_text(encoding="utf-8")


def fields(interface: str) -> set[str]:
    """Campos que promete types.ts para una interfaz, sin los heredados ni los de objetos anidados."""
    text = re.sub(r"/\*.*?\*/|//[^\n]*", "", TYPES, flags=re.S)
    text = text[re.search(rf"interface {interface}\b[^{{]*\{{", text).end():]
    depth, flat = 1, ""
    for c in text:
        depth += (c == "{") - (c == "}")
        if depth == 0:
            break
        flat += c if depth == 1 else ""
    return set(re.findall(r"(?:^|[;\n])\s*(\w+)\??:", flat))


def new_match(conn, title: str = "Local – Visitante", **kw) -> dict:
    project = db.one(conn, "SELECT * FROM projects LIMIT 1") or db.insert(conn, "projects", {"name": "Prueba"})
    return db.insert(conn, "matches", {"project_id": project["id"], "title": title, **kw})


def ingest(conn, settings, path: Path, match_id: str | None = None, *, expect: str = "done", **kw) -> dict:
    """Registra un vídeo, vacía la cola y devuelve la fila resultante."""
    match_id = match_id or new_match(conn)["id"]
    row = service.register_asset(conn, settings, match_id, path, **{"filename": path.name, "storage": "linked", **kw})
    job = next(j for j in core.run_pending(conn, settings) if j["kind"] == "ingest")
    assert job["status"] == expect, job["error"]
    return db.get(conn, "video_assets", row["id"])


def until(ready, seconds: float = 20) -> None:
    deadline = time.time() + seconds
    while not ready():
        assert time.time() < deadline, "no llega"
        time.sleep(.05)


def codes(path: Path) -> list[int | None]:
    return [c for _, c in decode_codes(path)]


def beeps(path: Path) -> list[float] | None:
    """Instantes en los que empieza el pitido de 1 kHz. None si no hay audio."""
    with av.open(str(path)) as c:
        if not c.streams.audio:
            return None
        resampler, parts, first = av.AudioResampler("flt", layout="mono", rate=48000), [], None
        for frame in c.decode(audio=0):
            first = frame.time if first is None else first
            parts += [f.to_ndarray()[0] for f in resampler.resample(frame)]
    signal = np.concatenate(parts)
    level = np.abs(signal[:len(signal) // 240 * 240]).reshape(-1, 240).max(axis=1) > 0.3  # ventanas de 5 ms
    return [float(first + i * 0.005) for i in np.flatnonzero(level & ~np.r_[False, level[:-1]])]


def flashes(path: Path, rotation: int = 0) -> list[float]:
    """Instantes en los que se enciende el destello blanco del cuarto inferior de la imagen."""
    out, before, start = [], False, None
    with av.open(str(path)) as c:
        for frame in c.decode(video=0):
            start = frame.time if start is None else start
            img = np.rot90(frame.to_ndarray(format="gray"), k=-rotation // 90)
            on = float(img[int(img.shape[0] * .85):].mean()) > 200
            if on and not before:
                out.append(frame.time)
            before = on
    return out


def ffmpeg(*args: str | Path) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)
