"""Muestras de detecciones y pistas, empaquetadas en trozos por rango temporal.

Una muestra = un fotograma analizado. Las cajas van normalizadas 0..1 con (x, y) en la esquina superior izquierda, en la
orientación en que se ve el vídeo. `t` es tiempo de vídeo del original.

    write_track(conn, track_id, muestras)                       # array SAMPLE ordenado por t
    read_track(conn, track_id, t_from, t_to)                    # los límites son inclusivos
    read_tracks(conn, [track_id, …], t_from, t_to)              # {track_id: muestras}, para dibujar una ventana
"""

from __future__ import annotations

import sqlite3
import zlib
from collections.abc import Iterable, Sequence

import numpy as np

from .. import db

SAMPLE = np.dtype([("t", "<f8"), ("x", "<f4"), ("y", "<f4"), ("w", "<f4"), ("h", "<f4"), ("conf", "<f4"), ("flags", "u1")])
DETECTION = np.dtype([("t", "<f8"), ("cls", "u1"), ("x", "<f4"), ("y", "<f4"), ("w", "<f4"), ("h", "<f4"), ("conf", "<f4")])

# Marcas de una muestra (se pueden sumar).
INTERPOLATED, MANUAL, LOW_QUALITY = 1, 2, 4

# El índice es lo que se guarda en DETECTION.cls. Añadir al final; no reordenar.
CLASSES = ("person", "player", "goalkeeper", "referee", "ball")
PERSON, PLAYER, GOALKEEPER, REFEREE, BALL = range(5)

CHUNK_S = 20.0


def pack(samples: np.ndarray) -> bytes:
    if samples.dtype not in (SAMPLE, DETECTION):
        raise TypeError("se esperaba un array SAMPLE o DETECTION")
    return zlib.compress(samples.tobytes(), 6)


def unpack(data: bytes, dtype: np.dtype = SAMPLE) -> np.ndarray:
    return np.frombuffer(zlib.decompress(data), dtype=dtype).copy()


def empty(dtype: np.dtype = SAMPLE) -> np.ndarray:
    return np.zeros(0, dtype=dtype)


def make_samples(t: Sequence[float], boxes: Sequence[Sequence[float]], conf: Sequence[float] | float = 1.0, flags: Sequence[int] | int = 0) -> np.ndarray:
    """SAMPLE a partir de listas. `boxes`: filas x, y, w, h normalizadas."""
    out = np.zeros(len(t), SAMPLE)
    out["t"] = t
    if len(t):
        out["x"], out["y"], out["w"], out["h"] = np.asarray(boxes, dtype=float).reshape(-1, 4).T
    out["conf"], out["flags"] = conf, flags
    return out


def _chunks(samples: np.ndarray, chunk_s: float) -> Iterable[np.ndarray]:
    if not len(samples):
        return
    key = np.floor(samples["t"] / chunk_s).astype(np.int64)
    yield from np.split(samples, np.flatnonzero(np.diff(key)) + 1)


def write_track(conn: sqlite3.Connection, track_id: str, samples: np.ndarray, *, chunk_s: float = CHUNK_S) -> int:
    """Guarda (o sustituye) todas las muestras de una pista. Devuelve cuántas."""
    samples = samples[np.argsort(samples["t"], kind="stable")]
    with db.tx(conn):
        conn.execute("DELETE FROM track_chunks WHERE track_id=?", (track_id,))
        conn.executemany(
            "INSERT INTO track_chunks (track_id, t_start, t_end, n, data) VALUES (?,?,?,?,?)",
            [(track_id, float(c["t"][0]), float(c["t"][-1]), len(c), pack(c)) for c in _chunks(samples, chunk_s)])
    return len(samples)


def read_tracks(conn: sqlite3.Connection, track_ids: Sequence[str], t_from: float = -np.inf, t_to: float = np.inf) -> dict[str, np.ndarray]:
    """Muestras de varias pistas dentro de [t_from, t_to]. Las pistas sin muestras en el rango no aparecen."""
    parts: dict[str, list[np.ndarray]] = {}
    for i in range(0, len(track_ids), 500):  # por debajo del máximo de parámetros de SQLite
        ids = track_ids[i:i + 500]
        for r in db.rows(conn, f"""SELECT track_id, data FROM track_chunks WHERE track_id IN ({','.join('?' * len(ids))})
                AND t_end>=? AND t_start<=? ORDER BY track_id, t_start""", (*ids, float(t_from), float(t_to))):
            s = unpack(r["data"])
            s = s[(s["t"] >= t_from) & (s["t"] <= t_to)]
            if len(s):
                parts.setdefault(r["track_id"], []).append(s)
    return {k: np.concatenate(v) for k, v in parts.items()}


def read_track(conn: sqlite3.Connection, track_id: str, t_from: float = -np.inf, t_to: float = np.inf) -> np.ndarray:
    return read_tracks(conn, [track_id], t_from, t_to).get(track_id, empty())


def write_detections(conn: sqlite3.Connection, run_id: str, t_start: float, t_end: float, detections: np.ndarray) -> None:
    """Un trozo por tramo analizado, aunque esté vacío: que exista la fila acredita que ese rango se procesó."""
    conn.execute("INSERT OR REPLACE INTO detection_chunks (run_id, t_start, t_end, n, data) VALUES (?,?,?,?,?)",
                 (run_id, float(t_start), float(t_end), len(detections), pack(detections)))


def read_detections(conn: sqlite3.Connection, run_id: str, t_from: float = -np.inf, t_to: float = np.inf, cls: int | None = None) -> np.ndarray:
    parts = []
    for r in db.rows(conn, "SELECT data FROM detection_chunks WHERE run_id=? AND t_end>=? AND t_start<=? ORDER BY t_start", (run_id, float(t_from), float(t_to))):
        d = unpack(r["data"], DETECTION)
        keep = (d["t"] >= t_from) & (d["t"] <= t_to)
        parts.append(d[keep & (d["cls"] == cls)] if cls is not None else d[keep])
    return np.concatenate(parts) if parts else empty(DETECTION)
