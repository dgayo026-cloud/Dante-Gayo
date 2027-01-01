"""Lo que cuesta cada trabajo y, con eso, lo que le falta al siguiente.

`jobs.metrics` guarda por trabajo los segundos de cada etapa, el total, el vídeo que recorrió, con qué y dónde. Sumar dura entre
reintentos: cerrar la aplicación a medias no hace que un análisis parezca más barato.

`remaining` solo responde si en este mismo equipo ha acabado antes un trabajo parecido. Sin eso no hay estimación, y se dice.
"""

from __future__ import annotations

import os
import platform
import sqlite3
import subprocess
import threading
import time
from functools import cache
from statistics import median
from typing import Any

from .. import db

COMPARABLE = 5          # trabajos parecidos, los últimos, de los que sale el ritmo
OWN_PACE = .1           # parte de lo que faltaba en una etapa a partir de la que manda su propio ritmo


@cache
def hardware() -> str:
    name = ""
    try:
        if platform.system() == "Darwin":
            name = subprocess.run(["/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True, timeout=5).stdout.strip()
        else:
            with open("/proc/cpuinfo", encoding="utf-8") as f:
                name = next((line.partition(":")[2].strip() for line in f if line.startswith("model name")), "")
    except (OSError, subprocess.SubprocessError):
        pass
    return " · ".join(x for x in (f"{platform.system()} {platform.machine()}", name, f"{os.cpu_count() or 1} núcleos") if x)


def memory_mb(pid: int | None = None) -> float | None:
    """Memoria ahora mismo del proceso y de los programas que ha lanzado (FFmpeg)."""
    try:
        out = subprocess.run(["ps", "-axo", "pid=,ppid=,rss="], capture_output=True, text=True, timeout=5).stdout
        table = {int(p): (int(parent), int(rss)) for p, parent, rss in (line.split() for line in out.splitlines())}
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    family, grown = {pid or os.getpid()}, True
    while grown:
        more = {p for p, (parent, _) in table.items() if parent in family} - family
        family, grown = family | more, bool(more)
    return round(sum(table[p][1] for p in family if p in table) / 1024, 1) or None


class Meter:
    """Medidas de un trabajo mientras corre. Escribe en su fila al cambiar de etapa y al acabar."""

    def __init__(self, conn: sqlite3.Connection, row: db.Row):
        self.conn, self.id = conn, row["id"]
        self.data: dict[str, Any] = {"stages": [], "wall_s": 0.0, **(row["metrics"] or {}), "hardware": hardware()}
        self.todo: dict[str, float] = (self.data.pop("now", None) or {}).get("todo", {})
        self._began, self._before = time.monotonic(), self.data["wall_s"]
        self._lock = threading.Lock()
        self.look()

    def look(self) -> None:
        """Mira la memoria. Se llama cada pocos segundos: el máximo es el de esas miradas, no el instantáneo."""
        now = memory_mb()
        if now is not None:
            with self._lock:
                self.data["peak_rss_mb"] = max(now, self.data.get("peak_rss_mb") or 0)

    def note(self, **facts: Any) -> None:
        self.data |= {k: v for k, v in facts.items() if v is not None}
        self.save()

    def expect(self, name: str, seconds: float) -> None:
        """Vídeo que le queda por mirar a una etapa cuando no es todo el del trabajo, porque algo ya estaba hecho. Se escribe con lo siguiente."""
        self.todo[name] = round(seconds, 2)

    def begin(self, name: str, a: float, b: float) -> None:
        self.data["now"] = {"stage": name, "from": a, "to": b, "todo": self.todo}
        self.save()

    def pace(self, fraction: float) -> None:
        """El primer avance de una etapa: desde aquí se mide a qué ritmo va. Al reanudar no empieza en cero."""
        now = self.data.get("now")
        if now is not None and "t0" not in now:
            now |= {"t0": time.time(), "f0": round(fraction, 5)}
            self.save()

    def add(self, name: str, seconds: float, reused: bool) -> None:
        old = next((s for s in self.data["stages"] if s["name"] == name), None)
        if old is None:
            self.data["stages"].append({"name": name, "s": round(seconds, 3), "reused": reused})
        else:
            old["s"] = round(old["s"] + seconds, 3)
        self.data.pop("now", None)

    def save(self) -> None:
        self.data["wall_s"] = round(self._before + time.monotonic() - self._began, 3)
        with self._lock:
            self.conn.execute("UPDATE jobs SET metrics=? WHERE id=?", (dict(self.data), self.id))

    def close(self) -> None:
        self.look()
        self.data.pop("now", None)
        if any(self.todo.values()):     # a medias: si se reanuda, en la cola ya se sabe lo que falta
            self.data["now"] = {"todo": self.todo}
        self.save()


# ── Cuánto falta ─────────────────────────────────────────────────────────────────────────────


def _video_s(conn: sqlite3.Connection, row: db.Row) -> float | None:
    """Vídeo que recorrerá un trabajo. Antes de empezar, lo que se le ha pedido."""
    known = (row["metrics"] or {}).get("video_s")
    if known or not row["asset_id"]:
        return known
    asset = db.find(conn, "video_assets", row["asset_id"])
    whole = asset and asset["duration_s"]
    if not whole:
        return None
    a, b = row["payload"].get("t_start"), row["payload"].get("t_end")
    return max(0.0, min(whole, whole if b is None else b) - (a or 0.0)) or None


def _rates(conn: sqlite3.Connection, row: db.Row) -> dict[str, float]:
    """Segundos de cálculo por segundo de vídeo en cada etapa, de trabajos parecidos acabados en este equipo sin reaprovechar nada."""
    mine = row["metrics"] or {}
    past = db.rows(conn, """SELECT metrics FROM jobs WHERE kind=? AND status='done' AND id<>? AND attempts<=1 AND json_extract(metrics, '$.hardware')=?
        AND json_extract(metrics, '$.video_s')>0 AND coalesce(json_extract(metrics, '$.reused'), 0)=0 AND (? IS NULL OR json_extract(metrics, '$.profile')=?)
        ORDER BY finished_at DESC LIMIT 20""", (row["kind"], row["id"], hardware(), *[mine.get("profile") or row["payload"].get("profile")] * 2))
    found = [p["metrics"] for p in past if not any(s["reused"] for s in p["metrics"]["stages"])]
    # Con otra aceleradora el ritmo es otro: esos no valen. La resolución se prefiere, pero no se exige.
    if mine.get("provider"):
        found = [m for m in found if m.get("provider") == mine["provider"]]
    same = [m for m in found if mine.get("resolution") and m.get("resolution") == mine["resolution"]]
    chosen = (same or found)[:COMPARABLE]
    names = dict.fromkeys(s["name"] for m in chosen for s in m["stages"])
    return {n: median(next((s["s"] for s in m["stages"] if s["name"] == n), 0.0) / m["video_s"] for m in chosen) for n in names}


def _own(conn: sqlite3.Connection, row: db.Row) -> float | None:
    """Lo que le falta a un trabajo, sin contar los que tiene delante."""
    video, rates = _video_s(conn, row), _rates(conn, row)
    if not video or not rates:
        return None
    now = (row["metrics"] or {}).get("now") or {}
    todo, left = now.get("todo", {}), 0.0
    for name, rate in rates.items():
        if name in row["stages_done"]:
            continue
        cost = rate * todo.get(name, video)
        if row["status"] == "running" and name == now.get("stage"):
            width, f0 = now["to"] - now["from"], now.get("f0", 0.0)
            done = min(1.0, max(0.0, (row["progress"] - now["from"]) / width)) if width > 0 else 0.0
            advanced = done - f0
            cost = (time.time() - now["t0"]) / advanced * (1 - done) if "t0" in now and advanced >= OWN_PACE * (1 - f0) > 0 else rate * video * (1 - done)
        left += cost
    return left


def remaining(conn: sqlite3.Connection, row: db.Row) -> float | None:
    """Segundos que faltan, contando los que esperan delante en su carril. None si no hay con qué comparar."""
    from .core import LANES
    if row["status"] not in ("queued", "running") or row["cancel_requested"]:
        return None
    left = _own(conn, row)
    if left is None or row["status"] == "running":
        return left and round(left)
    kinds = next((k for k in LANES.values() if row["kind"] in k), (row["kind"],))
    ahead = db.rows(conn, f"""SELECT * FROM jobs WHERE kind IN ({",".join("?" * len(kinds))}) AND id<>? AND cancel_requested=0 AND
        (status='running' OR (status='queued' AND (priority>? OR (priority=? AND created_at<?))))""",
                    (*kinds, row["id"], row["priority"], row["priority"], row["created_at"]))
    others = [_own(conn, r) for r in ahead]
    return None if None in others else round(left + sum(others))


# ── Informe ──────────────────────────────────────────────────────────────────────────────────


def report(conn: sqlite3.Connection, limit: int = 30) -> str:
    """Lo que tardó cada trabajo de este equipo, para copiarlo en un documento. No dice de qué partido es."""
    done = [r for r in db.rows(conn, "SELECT * FROM jobs WHERE status='done' ORDER BY finished_at DESC LIMIT ?", (limit,)) if r["metrics"].get("video_s")]
    if not done:
        return "Todavía no hay ningún trabajo medido. Importa y analiza un vídeo, y vuelve a pedirlo."
    lines = [f"Equipo: {hardware()}", "", "| trabajo | perfil | proveedor | resolución | min de vídeo | tardó | s por minuto | memoria MB | escrito MB | etapas |", "|" + "---|" * 10]
    for r in reversed(done):
        m = r["metrics"]
        size = f"{m['bytes_out'] / 1e6:.0f}" if m.get("bytes_out") else "—"
        steps = ", ".join(f"{x['name']} {_clock(x['s'])}" for x in m["stages"])
        lines.append(f"| {r['kind']}{' (reaprovecha)' if m.get('reused') else ''} | {m.get('profile') or '—'} | {m.get('provider') or '—'} | {m.get('resolution') or '—'} | {m['video_s'] / 60:.1f} | "
                     f"{_clock(m['wall_s'])} | {60 * m['wall_s'] / m['video_s']:.1f} | {m.get('peak_rss_mb') or 0:.0f} | {size} | {steps} |")
    return "\n".join(lines).replace(".", ",")


def _clock(s: float) -> str:
    return f"{s:.1f} s" if s < 60 else f"{int(s // 60)} min {int(s % 60)} s" if s < 3600 else f"{int(s // 3600)} h {int(s % 3600 // 60)} min"
