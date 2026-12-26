"""Pistas y eventos verdaderos de la simulación, sembrados en la base sin dibujar vídeo ni pasar por el detector.

Así se prueba el razonamiento (identidad, posesión, calibración) aparte de los errores de detección. Las cajas salen de la
misma cámara que usa `synth.render`.
"""

from __future__ import annotations

from types import SimpleNamespace

import numpy as np

from entrelineas import db
from entrelineas.synth.render import PLAYER_H, Camera, Renderer
from entrelineas.synth.world import World, simulate
from entrelineas.vision import samples as smp


class View:
    """Cámara y mundo: homografía y cajas verdaderas en cualquier instante."""

    def __init__(self, world: World, cam: Camera):
        self.world, self.cam, self.r = world, cam, Renderer(world, cam)
        self.norm = np.diag([1 / cam.width_px, 1 / cam.height_px, 1.0])

    def h(self, t: float) -> np.ndarray:
        """Metros → imagen normalizada."""
        return self.norm @ self.r.matrix(t)[:, [0, 1, 3]]

    def boxes(self, t: float) -> tuple[np.ndarray, np.ndarray]:
        """(2n, 4) x, y, w, h normalizados y si está entero en cuadro."""
        P = self.r.matrix(t)
        pts = self.world.at(t)[0][:2 * self.world.n]
        feet = np.c_[pts, np.zeros(len(pts)), np.ones(len(pts))] @ P.T
        heads = np.c_[pts, np.full(len(pts), PLAYER_H), np.ones(len(pts))] @ P.T
        f, hd = feet[:, :2] / feet[:, 2:], heads[:, :2] / heads[:, 2:]
        h = f[:, 1] - hd[:, 1]
        w = .42 * h
        box = np.c_[f[:, 0] - w / 2, f[:, 1] - h, w, h] / np.tile([self.cam.width_px, self.cam.height_px], 2)
        return box, (box[:, 0] > 0) & (box[:, 0] + box[:, 2] < 1) & (box[:, 1] > 0) & (box[:, 1] + box[:, 3] < 1)

    def ball(self, t: float) -> np.ndarray:
        P = self.r.matrix(t)
        b = self.world.at(t)[1]
        q = P @ np.array([*b, 1.0])
        x, y = q[0] / q[2] / self.cam.width_px, q[1] / q[2] / self.cam.height_px
        return np.array([x - .003, y - .005, .006, .010])

    def points(self, t: float, refs: list[dict], names: list[str] | None = None, noise_px: float = 0.0, checks: int = 2, seed: int = 0) -> list[dict]:
        """Referencias visibles como las marcaría una persona con `noise_px` de error; las últimas `checks`, de comprobación."""
        rng, out = np.random.default_rng(seed), []
        for r in refs:
            if names and r["name"] not in names:
                continue
            q = self.h(t) @ np.array([*r["field"], 1.0])
            x, y = q[:2] / q[2]
            if q[2] > 0 and 0 < x < 1 and 0 < y < 1:
                out.append({"name": r["name"], "field": r["field"], "use": "fit",
                            "img": [x + rng.normal(0, noise_px) / self.cam.width_px, y + rng.normal(0, noise_px) / self.cam.height_px]})
        for p in out[len(out) - checks:] if checks else []:
            p["use"] = "check"
        return out


def make_view(duration: float = 30.0, seed: int = 7, **cam) -> View:
    return View(simulate(duration, seed=seed), Camera(**{"pan": "fixed", "hfov_deg": 88, "behind_m": 26, "height_m": 16, "zoom_swing": 0, **cam}))


def seed_run(conn, m, view: View, *, hz: float = 12.5, active: bool = True, only: list[int] | None = None, ball: bool = True, t0: float = 0.0,
             t1: float | None = None, holes: dict[int, list[tuple[float, float]]] | None = None, ball_seen=None, profile: str = "verdad") -> SimpleNamespace:
    """Un análisis cuyas pistas son la verdad. `holes`: jugador → ratos sin verlo; cada rato visto es una pista distinta."""
    mid, aid = m.match["id"], m.asset["id"]
    t1 = t1 if t1 is not None else view.world.duration - .1
    if active:
        conn.execute("UPDATE analysis_runs SET is_active=0 WHERE asset_id=? AND kind='tracking'", (aid,))
    run = db.insert(conn, "analysis_runs", {"match_id": mid, "asset_id": aid, "kind": "tracking", "profile": profile, "config_hash": "x",
                                            "t_start": t0, "t_end": t1, "status": "done", "is_active": active})
    times = np.arange(t0, t1, 1 / hz)
    n = view.world.n
    frames = [view.boxes(t) for t in times]
    tracks: dict[int, list[dict]] = {}

    def add(k: int, t: np.ndarray, boxes: np.ndarray, end_reason: str) -> None:
        row = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": mid, "asset_id": aid, "cls": "ball" if k < 0 else "player", "t_start": float(t[0]), "t_end": float(t[-1]),
                                         "n": len(t), "mean_conf": .9, "team_id": None if k < 0 else (m.home if k < n else m.away)["id"], "team_conf": None if k < 0 else .95,
                                         "color": None if k < 0 else {"rgb": [205, 60, 40] if k < n else [225, 225, 225], "cluster": int(k >= n)}, "end_reason": end_reason})
        smp.write_track(conn, row["id"], smp.make_samples(t, boxes, .9))
        tracks.setdefault(k, []).append(row)

    for k in only if only is not None else range(2 * n):
        seen = np.array([ok[k] for _, ok in frames])
        lost = np.zeros(len(times), bool)
        for a, b in (holes or {}).get(k, []):
            lost |= (times >= a) & (times < b)
        idx = np.flatnonzero(seen & ~lost)
        for part in np.split(idx, np.flatnonzero(np.diff(idx) > 1) + 1):
            if len(part) > 1:
                last = part[-1] + 1
                reason = "end" if last >= len(times) else "occlusion" if lost[last] else "exit"
                add(k, times[part], np.array([frames[i][0][k] for i in part]), reason)
    if ball:
        boxes = np.array([view.ball(t) for t in times])
        seen = np.array([view.world.at(t)[2] for t in times]) & (boxes[:, 0] > 0) & (boxes[:, 0] < 1) & (boxes[:, 1] > 0) & (boxes[:, 1] < 1)
        if ball_seen is not None:
            seen &= ball_seen(times)
        idx = np.flatnonzero(seen)
        for part in np.split(idx, np.flatnonzero(np.diff(times[idx]) > .6) + 1):
            if len(part) > 1:
                add(-1, times[part], boxes[part], "lost")
    return SimpleNamespace(run=run, tracks=tracks)


def seed_players(conn, make, m, n: int = 11) -> list[str]:
    ids = []
    for team in (m.home, m.away):
        for i in range(n):
            p = make.player(m.project_id, f"{team['name']} {i + 1}", team_id=team["id"], default_number=i + 1)
            db.insert(conn, "participations", {"match_id": m.match["id"], "player_id": p["id"], "team_id": team["id"], "number": i + 1})
            ids.append(p["id"])
    return ids
