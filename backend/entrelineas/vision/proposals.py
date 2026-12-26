"""Propuestas de recepciones, pases, pérdidas y recuperaciones a partir de las pistas y del balón.

1. Solo se mira donde el balón se ve, dentro del juego marcado, con huecos de hasta `ball_max_gap_s`: pegado a una bota se pierde
   a menudo, y lo normal es verlo irse de los pies de uno y aparecer en los de otro. Lo deducido a través de un hueco de más de
   `BLIND_S` lleva menos confianza y lo dice; la posesión de esos segundos se queda sin saber.
2. Cada instante tiene un controlador posible: el jugador más cercano, a menos de `control_distance` alturas y con el balón
   moviéndose con él (`control_speed`). La distancia se mide en la imagen, en alturas de ese jugador.
3. Un **control** dura al menos `control_min_s`. Lo que dura menos solo es un **toque** si el balón cambia de velocidad en ese
   instante; si no, pasaba por ahí.
4. La posesión solo cambia cuando el otro equipo logra un control. De control a control:
   - mismo equipo, con recorrido del balón → pase con éxito y recepción enlazada;
   - equipo contrario, con recorrido → pase interceptado, pérdida y recuperación;
   - equipo contrario, sin recorrido → pérdida en duelo y recuperación, pero solo si se la lleva de verdad: mientras el
     primero siga pegado al balón, el rato es disputado y la posesión no cambia;
   - equipo contrario que solo toca y sigue el primero → pase desviado, sin cambio de posesión;
   - el balón cruza la línea en el campo calibrado → pase fuera.
   Si falta el equipo de alguno, o no se ve el final, no se propone nada: no hay eventos «por si acaso».

`confidence` es la media geométrica de los factores que se guardan en `evidence.factors`. Es la del cálculo: no dice si la
persona lo ha revisado ni es una probabilidad calibrada con vídeo real. No se proponen tiros, faltas ni saques.
"""

from __future__ import annotations

import hashlib
import json
import math
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from typing import Any

import numpy as np

from .. import db, intervals, journal
from ..clocks import Timeline
from ..intervals import EPS, Interval
from . import identity, paths
from . import samples as smp

METHOD = "control-3"
THRESHOLDS = ("control_distance", "control_speed", "control_min_s", "contested_margin", "ball_max_gap_s", "proposal_tolerance_s")
PLAYER_M = 1.8              # altura media: la unidad «altura de jugador» son 1,8 m
DEPTH = 2.0                 # en la imagen, el fondo del campo está comprimido: una distancia vertical vale al menos el doble
SPEED_WINDOW_S = 0.2
JOIN_S = 0.6                # un control que se suelta y se recupera antes de esto es el mismo (balón por delante al conducir)
FLIGHT_H = 1.4              # menos recorrido que esto (unos 2,5 m) no se distingue de un balón dividido
APART_H = 1.0               # con los dos a la vista y más separados que esto, un pase corto sí es un pase
TOUCH_KICK = 1.25           # cambio de velocidad del balón, en alturas/s, que delata un toque (unos 2 m/s)
FLIGHT_S = 5.0              # ni un saque de portero está más tiempo en el aire: si tarda más, alguien la tuvo entre medias y no se vio
OUT_M = 0.5
BLIND_S = 0.5               # más tiempo sin ver el balón ya no es un parpadeo del detector
MIN_TEAM_CONF = 0.3
CHUNK_S, MARGIN_S = 120.0, 15.0     # un rato largo se calcula por trozos con margen, para no cargar una parte entera de golpe


@dataclass
class Touch:
    """Un jugador con el balón entre t0 y t1. `kind`: control, touch o unclear (alguien lo tuvo, no se sabe quién)."""

    kind: str
    k: int                          # columna en `people`
    t0: float
    t1: float
    distance: float                 # mediana, en alturas de jugador
    margin: float                   # ventaja sobre el siguiente más cercano, en alturas
    disputed: bool = False          # en algún momento hubo un rival igual de cerca o más


@dataclass
class Scene:
    """Un rato con el balón a la vista: n instantes y m personas."""

    t: np.ndarray                   # (n,)
    ball: np.ndarray                # (n, 2) base del balón, en la imagen
    seen: np.ndarray                # (n,) muestra observada, no interpolada
    ball_track: list[str]
    people: list[dict[str, Any]]    # pistas
    dist: np.ndarray                # (n, m) distancia balón–pies en alturas; inf si no se ve
    speed: np.ndarray               # (n, m) velocidad relativa en alturas/s
    ball_v: np.ndarray              # (n, 2) velocidad del balón en alturas/s, sin el movimiento de cámara
    step: np.ndarray                # (n,) recorrido acumulado del balón en alturas, sin el movimiento de cámara
    on_field: np.ndarray            # (n, 2) balón en metros, NaN sin calibración
    feet: np.ndarray                # (n, m, 2) pies en la imagen


@dataclass
class Found:
    events: list[dict[str, Any]] = field(default_factory=list)
    links: list[tuple[int, int]] = field(default_factory=list)       # (recepción, pase): índices en `events`
    control: list[dict[str, Any]] = field(default_factory=list)


# ── Del vídeo a distancias ───────────────────────────────────────────────────────────────────


def _ball_stretches(ball: np.ndarray, max_gap: float, allowed: list[Interval]) -> list[np.ndarray]:
    out = []
    for a, b in allowed:
        part = ball[(ball["t"] >= a - EPS) & (ball["t"] <= b + EPS)]
        out += [p for p in np.split(part, np.flatnonzero(np.diff(part["t"]) > max_gap + EPS) + 1) if len(p) >= 4]
    return out


def _windows(part: np.ndarray) -> list[tuple[np.ndarray, Interval]]:
    """Trozos (muestras con margen, intervalo propio). Cada jugada sale solo del trozo en que empieza."""
    a, b = float(part["t"][0]), float(part["t"][-1])
    n = max(1, round((b - a) / CHUNK_S))
    edges = [-math.inf, *np.linspace(a, b, n + 1)[1:-1].tolist(), math.inf]
    return [(part[(part["t"] >= lo - MARGIN_S) & (part["t"] < hi + MARGIN_S)], (lo, hi)) for lo, hi in zip(edges[:-1], edges[1:], strict=True)]


def _smooth_velocity(t: np.ndarray, xy: np.ndarray) -> np.ndarray:
    """Velocidad en una ventana centrada de `SPEED_WINDOW_S`. xy: (n, …, 2)."""
    n = len(t)
    lo = np.searchsorted(t, t - SPEED_WINDOW_S / 2 - EPS)
    hi = np.minimum(np.searchsorted(t, t + SPEED_WINDOW_S / 2 + EPS) - 1, n - 1)
    lo, hi = np.where(hi > lo, lo, np.maximum(lo - 1, 0)), np.where(hi > lo, hi, np.minimum(hi + 1, n - 1))
    dt = np.maximum(t[hi] - t[lo], 1e-6)
    return (xy[hi] - xy[lo]) / dt.reshape(-1, *[1] * (xy.ndim - 1))


def build_scene(ball: np.ndarray, tracks: list[dict[str, Any]], aspect: float, field_map: Any, ball_ids: list[str]) -> Scene:
    t = ball["t"].astype(float)
    b = np.c_[ball["x"].astype(float) + ball["w"] / 2, ball["y"].astype(float) + ball["h"]]
    n, m = len(t), len(tracks)
    feet, height = np.full((n, m, 2), np.nan), np.full((n, m), np.nan)
    for k, tr in enumerate(tracks):
        box = paths.boxes_at(tr["samples"], t)
        feet[:, k] = np.c_[box[:, 0] + box[:, 2] / 2, box[:, 1] + box[:, 3]]
        height[:, k] = box[:, 3]
    scale = np.array([aspect, DEPTH])
    with np.errstate(invalid="ignore"):
        rel = (b[:, None] - feet) * scale / height[..., None]
        local = np.nan_to_num(np.nanmedian(height, axis=1), nan=.1) if m else np.full(n, .1)
    # También con calibración se mide en la imagen: un píxel de error en la base del balón son decenas de centímetros al
    # proyectarlo al fondo del campo (medido: empeora). El campo solo decide si el balón ha salido.
    ground = field_map.project(t, b)[0] if field_map else np.full((n, 2), np.nan)
    dist = np.linalg.norm(rel, axis=2)
    speed = np.linalg.norm(_smooth_velocity(t, rel), axis=2) if m else np.zeros((n, 0))
    dist[~np.isfinite(dist)] = np.inf
    speed[~np.isfinite(speed)] = np.inf
    # El movimiento de cámara se estima con el desplazamiento mediano de las personas y se resta al del balón.
    steps = np.diff(b, axis=0)
    if m:
        moves = np.diff(feet, axis=0)
        enough = np.isfinite(moves[..., 0]).sum(1) >= 3
        with np.errstate(all="ignore"):
            cam = np.nanmedian(np.where(enough[:, None, None], moves, 0.0), axis=1)
        steps = steps - np.nan_to_num(cam)
    steps = steps * scale / local[1:, None]
    path = np.vstack([[0.0, 0.0], np.cumsum(steps, axis=0)])
    seen = (ball["flags"] & (smp.INTERPOLATED | smp.LOW_QUALITY)) == 0
    return Scene(t, b, seen, ball_ids, tracks, dist, speed, _smooth_velocity(t, path), path, ground, feet)


# ── Quién tiene el balón ─────────────────────────────────────────────────────────────────────


def find_touches(s: Scene, lim: dict[str, Any], same: Callable[[int, int, float], bool]) -> list[Touch]:
    """Controles y toques en orden. `same(k, j, t)`: las dos columnas son la misma persona."""
    n, m = s.dist.shape
    if not m:
        return []
    near, slow, margin = lim["control_distance"], lim["control_speed"], lim["contested_margin"]
    holder = np.full(n, -1)
    now = -1
    for i in range(n):
        ok = (s.dist[i] <= near) & (s.speed[i] <= slow)
        best = int(np.argmin(np.where(ok, s.dist[i], np.inf))) if ok.any() else -1
        # Quien ya lo tiene lo conserva mientras siga a su alcance y nadie esté claramente más cerca.
        if now >= 0 and s.dist[i, now] <= near * 1.25 and s.speed[i, now] <= slow * 1.25 and (best < 0 or s.dist[i, best] > s.dist[i, now] - margin):
            best = now
        holder[i] = now = best
    runs = [r for r in np.split(np.arange(n), np.flatnonzero(np.diff(holder)) + 1) if holder[r[0]] >= 0]
    merged: list[tuple[int, int, int]] = []                       # (columna, primer índice, último)
    for r in runs:
        k, a, b = int(holder[r[0]]), int(r[0]), int(r[-1])
        if merged and s.t[a] - s.t[merged[-1][2]] <= JOIN_S and (merged[-1][0] == k or same(merged[-1][0], k, float(s.t[a]))):
            merged[-1] = (k, merged[-1][1], b)
        else:
            merged.append((k, a, b))
    out = []
    for k, a, b in merged:
        long = s.t[b] - s.t[a] >= lim["control_min_s"] - EPS
        if not long and not _kicked(s, a, b):
            continue
        d = np.min(np.stack([s.dist[a:b + 1, j] for j in range(m) if j == k or same(j, k, float(s.t[a]))]), axis=0)
        others = np.delete(s.dist[a:b + 1], k, axis=1)
        gap = others.min(1) - d if others.shape[1] else np.full(b - a + 1, np.inf)
        out.append(Touch("control" if long else "touch", k, float(s.t[a]), float(s.t[b]), float(np.median(d)), float(np.median(gap))))
    out += _quick_touches(s, near, [(x.t0, x.t1) for x in out])
    return sorted(out, key=lambda x: x.t0)


def _kicked(s: Scene, a: int, b: int) -> bool:
    before, after = s.t < s.t[a] - .04, s.t > s.t[b] + .04
    before &= s.t > s.t[a] - .35
    after &= s.t < s.t[b] + .35
    if before.sum() < 2 or after.sum() < 2:
        return False
    return float(np.linalg.norm(np.median(s.ball_v[after], axis=0) - np.median(s.ball_v[before], axis=0))) >= TOUCH_KICK


def _quick_touches(s: Scene, near: float, taken: list[Interval]) -> list[Touch]:
    """Toques sin control: el balón cambia de rumbo justo al pasar por los pies de alguien."""
    close = s.dist.min(1)
    out: list[Touch] = []
    for i in np.flatnonzero(close <= near):
        lo, hi = max(0, i - 2), min(len(close), i + 3)
        if close[i] > close[lo:hi].min() or any(a - .3 <= s.t[i] <= b + .3 for a, b in taken) or (out and s.t[i] - out[-1].t1 < .3):
            continue
        if _kicked(s, int(i), int(i)):
            k = int(np.argmin(s.dist[i]))
            others = np.delete(s.dist[i], k)
            out.append(Touch("touch", k, float(s.t[i]), float(s.t[i]), float(close[i]), float(others.min() - close[i]) if len(others) else math.inf))
    return out


# ── De controles a jugadas ───────────────────────────────────────────────────────────────────


class _Teller:
    """Convierte una lista de controles en propuestas, con su evidencia."""

    def __init__(self, s: Scene, lim: dict[str, Any], who: Callable[[str | None, float], str | None], teams: dict[str, str], dims: tuple[float, float] | None):
        self.s, self.lim, self.who, self.teams, self.dims = s, lim, who, teams, dims
        self.fights: list[Interval] = []    # ratos con el balón disputado
        self.out = Found()

    def player(self, x: Touch, t: float) -> str | None:
        return self.who(self.s.people[x.k]["id"], t)

    def team(self, x: Touch) -> tuple[str | None, float]:
        tr = self.s.people[x.k]
        known = self.teams.get(self.player(x, x.t0) or self.player(x, x.t1) or "")
        if known:
            return known, 1.0
        conf = tr["team_conf"] if tr["team_conf"] is not None else 0.0
        return (tr["team_id"], conf) if tr["team_id"] and conf >= MIN_TEAM_CONF else (None, 0.0)

    def flight(self, a: float, b: float) -> tuple[float, float]:
        """Recorrido del balón (alturas) y parte de muestras observadas entre dos instantes."""
        i, j = np.searchsorted(self.s.t, [a - EPS, b + EPS])
        j = max(i, j - 1)
        return float(np.linalg.norm(self.s.step[j] - self.s.step[i])), float(self.s.seen[max(0, i - 3):j + 4].mean())

    def apart(self, a: Touch, b: Touch) -> float:
        """Alturas que separan a los dos cuando el balón cambia de uno a otro. Cero si no se ve a los dos a la vez: podrían ser el mismo."""
        i, j = np.searchsorted(self.s.t, [a.t1 - EPS, b.t0 - EPS])
        gap = min(self.s.dist[i, b.k], self.s.dist[j, a.k])
        return float(gap) if np.isfinite(gap) else 0.0

    def blind(self, a: float, b: float) -> float:
        """Segundos seguidos sin ver el balón, como mucho, entre dos instantes."""
        i, j = np.searchsorted(self.s.t, [a - EPS, b + EPS])
        return float(np.diff(self.s.t[i:j]).max(initial=0.0))

    def add(self, kind: str, x: Touch, t: float, factors: dict[str, float], reasons: list[str], other: Touch | None = None, role: str = "",
            other_t: float = 0.0, t_end: float | None = None, outcome: str | None = None, attrs: dict[str, Any] | None = None) -> int:
        s = self.s
        i = int(np.argmin(np.abs(s.t - t)))
        foot = s.feet[i, x.k]
        inside = np.isfinite(foot).all() and (foot >= 0).all() and (foot <= 1).all()
        player, mate = self.player(x, t), self.player(other, other_t) if other else None
        ev = {"method": METHOD, "track_id": s.people[x.k]["id"], "ball_track_ids": s.ball_track, "distance_h": round(x.distance, 2),
              "control_s": round(x.t1 - x.t0, 2),
              "factors": {k: round(v, 2) for k, v in factors.items()}, "reasons": reasons}
        if other:
            ev.update(other_track_id=s.people[other.k]["id"], other_t=round(other_t, 3), other_role=role)
        value = math.exp(sum(math.log(max(.02, min(1.0, f))) for f in factors.values()) / len(factors))
        self.out.events.append({
            "type": kind, "t": round(t, 3), "t_end": None if t_end is None else round(t_end, 3), "player_id": player, "team_id": self.team(x)[0], "outcome": outcome,
            "participants": [{"player_id": mate, "role": role}] if mate and mate != player and role else [], "attrs": attrs or {},
            "img_x": round(float(foot[0]), 5) if inside else None, "img_y": round(float(foot[1]), 5) if inside else None,
            "confidence": round(value, 3), "evidence": ev, "_starts": other_t if kind in ("reception", "recovery") else t, "_end_foot": None if other is None or t_end is None else s.feet[int(np.argmin(np.abs(s.t - other_t))), other.k]})
        return len(self.out.events) - 1

    def settle(self, touches: list[Touch]) -> list[Touch]:
        """Decide los ratos en que un rival está sobre el balón pero alguien del equipo que lo tenía también.

        No hay cambio de posesión sin un control en solitario. Si no lo hubo, decide lo que pasa después: si el siguiente
        control claro es del mismo equipo, nunca lo perdió; si es del rival, sí. Sin continuación, el rato queda sin aclarar.
        """
        out: list[Touch] = []
        for i, x in enumerate(touches):
            a = out[-1] if out and out[-1].kind == "control" else None
            if a is not None and a.k == x.k and x.t0 - a.t1 <= JOIN_S:
                out[-1] = replace(a, t1=x.t1, disputed=a.disputed or x.disputed)
                continue
            owner = self._still_there(a, x) if a is not None and x.kind == "control" else None
            if a is None or owner is None:
                out.append(x)
                continue
            side = self.team(a)[0]
            after = next((self.team(y)[0] for y in touches[i + 1:] if y.kind == "control" and y.k not in (a.k, x.k, owner)), None)
            self.fights.append((x.t0, x.t1))
            if after is not None and after != side:
                out.append(replace(x, disputed=True))
            elif owner == a.k:
                out[-1] = replace(a, t1=x.t1, disputed=True)
            else:
                during = (self.s.t >= x.t0 - EPS) & (self.s.t <= x.t1 + EPS)
                d = float(np.median(self.s.dist[during, owner]))
                out.append(Touch("control" if after else "unclear", owner, x.t0, x.t1, min(d, self.lim["control_distance"]), x.distance - d, True))
        return out

    def _still_there(self, a: Touch, x: Touch) -> int | None:
        """Jugador del equipo de `a` que sigue al alcance del balón mientras lo tiene el rival `x`. None si `x` lo controla solo."""
        side, rival = self.team(a)[0], self.team(x)[0]
        if side is None or rival is None or side == rival:
            return None
        during = (self.s.t >= x.t0 - EPS) & (self.s.t <= x.t1 + EPS)
        mates = [k for k in range(len(self.s.people)) if self.team(replace(x, k=k))[0] == side]
        near = self.s.dist[np.ix_(during, mates)] <= self.lim["control_distance"] * 1.25
        if (1 - near.any(1).mean()) * (x.t1 - x.t0) >= self.lim["control_min_s"]:
            return None
        if a.k in mates and near[:, mates.index(a.k)].mean() >= .5 and self.flight(a.t1, x.t0)[0] < FLIGHT_H:
            return a.k
        return mates[int(near.sum(0).argmax())]

    def quality(self, x: Touch) -> dict[str, float]:
        """Factores de un control: qué cerca, cuánto dura y cuánta ventaja lleva al siguiente jugador."""
        near, least, margin = self.lim["control_distance"], self.lim["control_min_s"], max(self.lim["contested_margin"], .05)
        return {"distancia": 1 - .5 * min(1.0, x.distance / near), "duracion": min(1.0, .5 + .5 * (x.t1 - x.t0) / (2 * least)) if x.kind == "control" else .45,
                "ventaja": float(np.clip(.6 + .4 * x.margin / margin, .3, 1.0)) * (.7 if x.disputed else 1.0)}

    def between(self, a: Touch, b: Touch, deflected: Touch | None) -> None:
        """Lo que pasó entre dos jugadores seguidos que tuvieron el balón."""
        (ta, ca), (tb, cb) = self.team(a), self.team(b)
        if ta is None or tb is None:
            return
        travel, seen = self.flight(a.t1, b.t0)
        dt = b.t0 - a.t1
        if dt > FLIGHT_S:
            return
        qa, qb = self.quality(a), self.quality(b)
        base = {"balon": seen, "equipos": min(ca, cb), **{f"{k}_origen": v for k, v in qa.items()}, **{f"{k}_destino": v for k, v in qb.items()}}
        metres = _num(travel * PLAYER_M)
        way = f"El balón recorre unos {metres} m en {_num(dt)} s"
        if (lost := self.blind(a.t1, b.t0)) > BLIND_S:
            base["sin_ver_el_balon"] = max(.1, .5 - .2 * lost)      # en ese rato pudo tocarla alguien más
            way += f", {_num(lost)} s de ellos sin verse"
        got = f"Control de {_num(b.t1 - b.t0)} s a {_num(b.distance * PLAYER_M)} m" if b.kind == "control" else "Un solo toque, sin control"
        if ta == tb:
            if travel < FLIGHT_H and self.apart(a, b) < APART_H:
                return                      # demasiado cerca: puede ser el mismo jugador con otra pista, o un balón dividido
            p = self.add("pass", a, a.t1, base, [way, got], b, "receiver", b.t0, t_end=b.t0, outcome="success", attrs={"deflected": True} if deflected else None)
            r = self.add("reception", b, b.t0, base, [way, got], a, "", a.t1, outcome="success", attrs={"first_touch": "one_touch"} if b.kind == "touch" else None)
            self.out.links.append((r, p))
            return
        if b.kind == "touch":
            return                          # un rival que solo la toca no tiene la posesión
        if travel >= FLIGHT_H and dt >= .2:
            self.add("pass", a, a.t1, base, [way, "La controla el otro equipo"], b, "", b.t0, t_end=b.t0, outcome="intercepted")
            self.add("loss", a, a.t1, base, [way, "La controla el otro equipo"], b, "", b.t0, attrs={"loss_context": "pass"})
            self.add("recovery", b, b.t0, base, [way, got], a, "", a.t1)
        else:
            close = {**base, "disputa": .7}     # a corta distancia cuesta más saber quién la tiene
            self.add("loss", a, a.t1, close, ["El rival se la queda sin que el balón se aleje", got], b, "", b.t0, attrs={"loss_context": "duel"})
            self.add("recovery", b, b.t0, close, ["Se la quita a un rival cercano", got], a, "", a.t1)

    def leaves(self, a: Touch) -> float | None:
        """Instante en que el balón cruza la línea después de `a`, si el campo está calibrado."""
        if self.dims is None:
            return None
        s = self.s
        with np.errstate(invalid="ignore"):
            out = ((s.on_field < -OUT_M) | (s.on_field > np.array(self.dims) + OUT_M)).any(1) & (s.t > a.t1)
        idx = np.flatnonzero(out)
        # Dos muestras seguidas y ninguna vuelta al campo después: una parábola proyectada en el suelo sale y vuelve a entrar.
        return float(s.t[idx[0]]) if len(idx) >= 2 and out[idx[0]:].all() else None

    def tell(self, touches: list[Touch]) -> Found:
        touches = self.settle(touches)
        last: Touch | None = None
        deflected: Touch | None = None
        for i, x in enumerate(touches):
            if x.kind == "unclear":
                last = deflected = None
                continue
            if last is None:
                # Tras empezar a ver el balón no se sabe de dónde venía: hace falta un control para tener punto de partida.
                last = x if x.kind == "control" else None
                continue
            if x.kind == "touch":
                (mine, _), (his, _) = self.team(last), self.team(x)
                if mine is None or his is None or mine != his:
                    deflected = x if deflected is None else deflected
                    continue
                if i + 1 == len(touches):   # toque final sin saber qué pasó después
                    continue
            self.between(last, x, deflected)
            last, deflected = x, None
        if last is not None and deflected is None:
            gone = self.leaves(last)
            team, conf = self.team(last)
            if gone is not None and team is not None:
                travel, seen = self.flight(last.t1, gone)
                if travel >= FLIGHT_H:
                    q = {f"{k}_origen": v for k, v in self.quality(last).items()}
                    self.add("pass", last, last.t1, {"balon": seen, "equipos": conf, "linea": .6, **q},
                             [f"El balón cruza la línea {_num(gone - last.t1)} s después"], t_end=gone, outcome="out")
        self._intervals(touches)
        return self.out

    def _intervals(self, touches: list[Touch]) -> None:
        """Quién tiene el balón en cada momento. El equipo lo conserva mientras vuela, hasta que lo controla otro."""
        s = self.s
        start, end = float(s.t[0]), float(s.t[-1])
        controls = [x for x in touches if x.kind != "touch"]
        marks: list[tuple[float, float, str, str | None, Touch | None]] = []
        now = start
        for i, x in enumerate(controls):
            if x.t0 > now + EPS:
                marks.append((now, x.t0, "unknown", None, None))
            stop = controls[i + 1].t0 if i + 1 < len(controls) else x.t1
            team = self.team(x)[0] if x.kind == "control" else None
            gone = self.leaves(x) if i + 1 == len(controls) else None
            if gone is not None:
                stop = gone
            marks.append((x.t0, stop, "team" if team else "unknown", team, x if team else None))
            now = stop
            if gone is not None:
                marks.append((gone, end, "out", None, None))
                now = end
        if now < end - EPS:
            marks.append((now, end, "unknown", None, None))
        fights = intervals.union([*self.fights, *self._level()])
        for a, b, state, team, x in marks:
            for c, d in intervals.subtract([(a, b)], fights if state == "team" else []):
                self.out.control.append({"t_start": c, "t_end": d, "state": state, "team_id": team, "player_id": self.player(x, x.t0) if x else None,
                                         "confidence": round(float(np.prod(list(self.quality(x).values())) ** (1 / 3)), 3) if x else None})
        owned = [(a, b) for a, b, state, *_ in marks if state == "team"]
        self.out.control += [{"t_start": a, "t_end": b, "state": "contested", "team_id": None, "player_id": None, "confidence": None} for a, b in intervals.intersect(fights, owned)]

    def _level(self) -> list[Interval]:
        """Ratos en que dos rivales están igual de cerca del balón, sin que ninguno mande."""
        s, near = self.s, self.lim["control_distance"]
        side = [self.team(Touch("control", k, float(s.t[0]), float(s.t[-1]), 0, 0))[0] for k in range(len(s.people))]
        names = sorted({x for x in side if x})
        if len(names) != 2:
            return []
        d = np.stack([s.dist[:, [k for k, x in enumerate(side) if x == name]].min(1) for name in names], 1)
        both = (d <= near).all(1) & (np.abs(d[:, 0] - d[:, 1]) <= self.lim["contested_margin"])
        return [(a, b) for a, b in paths._runs(s.t, both[:-1] & both[1:]) if b - a >= self.lim["control_min_s"]]


def _num(v: float) -> str:
    return f"{v:.1f}".replace(".", ",")


# ── Ejecutar y guardar ───────────────────────────────────────────────────────────────────────


def run(conn: sqlite3.Connection, asset_id: str, *, t_start: float | None = None, t_end: float | None = None,
        check: Callable[[], None] | None = None, on_progress: Callable[[float], None] | None = None) -> dict[str, Any]:
    """Calcula y guarda las propuestas del análisis activo. Se puede repetir: no duplica ni resucita lo ya revisado."""
    from .calibration import FieldMap
    asset = db.get(conn, "video_assets", asset_id)
    match_id, match = asset["match_id"], db.get(conn, "matches", asset["match_id"])
    active = paths.active_run(conn, asset_id)
    lim = paths.limits(conn, match_id)
    used = {k: lim[k] for k in THRESHOLDS}
    whole: Interval = (t_start if t_start is not None else active["t_start"] if active else 0.0,
             t_end if t_end is not None else active["t_end"] if active else asset["duration_s"] or 0.0)
    timeline = Timeline.load(conn, match_id)
    play = [(s["t_start"], s["t_end"]) for s in timeline.play if s["asset_id"] == asset_id]
    allowed = intervals.subtract(intervals.intersect([whole], play) if play else [whole], timeline.blocked.get(asset_id, []))
    who, teams = identity.players_at(conn, asset_id), paths.player_teams(conn, match_id)
    field_map = FieldMap.load(conn, asset_id)
    dims = (field_map.length, field_map.width) if field_map else None
    aspect = (asset["width"] or 16) / (asset["height"] or 9)

    balls = paths.window_tracks(conn, asset_id, *whole, classes=("ball",)) if active else []
    joined = np.sort(np.concatenate([b["samples"] for b in balls]), order="t") if balls else smp.empty()
    joined = joined[np.r_[True, np.diff(joined["t"]) > EPS]] if len(joined) else joined
    stretches = _ball_stretches(joined, lim["ball_max_gap_s"], allowed)
    found = Found()
    windows = [w for part in stretches for w in _windows(part)]
    for i, (part, own) in enumerate(windows):
        if check:
            check()
        a, b = float(part["t"][0]), float(part["t"][-1])
        people = paths.window_tracks(conn, asset_id, a - .5, b + .5, classes=paths.PEOPLE)
        scene = build_scene(part, people, aspect, field_map, [x["id"] for x in balls if x["t_start"] <= b and x["t_end"] >= a])

        def same(j: int, k: int, t: float, tracks: list[dict[str, Any]] = people) -> bool:
            p = who(tracks[j]["id"], t) or who(tracks[j]["id"], tracks[j]["t_end"])
            return j == k or (p is not None and p == (who(tracks[k]["id"], t) or who(tracks[k]["id"], tracks[k]["t_start"])))
        got = _Teller(scene, lim, who, teams, dims).tell(find_touches(scene, lim, same))
        place = {j: len(found.events) + n for n, j in enumerate(j for j, e in enumerate(got.events) if own[0] <= e["_starts"] < own[1])}
        found.events += [got.events[j] for j in place]
        found.links += [(place[r], place[p]) for r, p in got.links if r in place and p in place]
        found.control += [{**c, "t_start": max(c["t_start"], own[0]), "t_end": min(c["t_end"], own[1])} for c in got.control if c["t_start"] < own[1] and c["t_end"] > own[0]]
        if on_progress:
            on_progress((i + 1) / len(windows))
    seen = intervals.union((float(p["t"][0]), float(p["t"][-1])) for p in _ball_stretches(joined, min(BLIND_S, lim["ball_max_gap_s"]), allowed))
    found.control = [{**c, "t_start": a, "t_end": b} for c in found.control for a, b in intervals.intersect([(c["t_start"], c["t_end"])], seen)]
    found.control += [{"t_start": a, "t_end": b, "state": "unknown", "team_id": None, "player_id": None, "confidence": None} for a, b in intervals.subtract(allowed, seen)]
    stats = {"analysed_s": round(intervals.total(allowed), 1), "ball_visible_s": round(intervals.total(seen), 1), "found": len(found.events)}
    with db.tx(conn):
        conn.execute("UPDATE analysis_runs SET is_active=0, status='superseded' WHERE asset_id=? AND kind='proposals' AND is_active=1", (asset_id,))
        digest = hashlib.sha256(json.dumps([METHOD, used, whole, active and active["id"]], sort_keys=True).encode()).hexdigest()
        row = db.insert(conn, "analysis_runs", {"match_id": match_id, "asset_id": asset_id, "kind": "proposals", "profile": METHOD, "config": {**used, "tracking_run_id": active and active["id"]},
                                                "config_hash": digest, "t_start": whole[0], "t_end": max(whole), "status": "done", "is_active": True})
        stats |= _store(conn, match, row["id"], asset_id, whole, found, field_map, lim["proposal_tolerance_s"])
        db.update(conn, "analysis_runs", row["id"], {"stats": stats})
        journal.bump(conn, match_id)
    return {"run_id": row["id"], **stats}


def _same_play(new: dict[str, Any], old: dict[str, Any], tol: float) -> bool:
    """Si dos eventos cuentan lo mismo: tipo, instante y ningún dato que los contradiga."""
    if new["type"] != old["type"] or abs(new["t"] - old["t"]) > tol + EPS:
        return False
    if new["evidence"].get("track_id") == old["evidence"].get("track_id", ""):
        return True
    if new["player_id"] and old["player_id"]:
        return new["player_id"] == old["player_id"]
    return not (new["team_id"] and old["team_id"] and new["team_id"] != old["team_id"])


def _pair(new: list[dict], old: list[dict], tol: float) -> dict[int, int]:
    """Parejas uno a uno, de la más cercana en el tiempo a la más lejana."""
    pairs = sorted((abs(a["t"] - b["t"]), i, j) for i, a in enumerate(new) for j, b in enumerate(old) if abs(a["t"] - b["t"]) <= tol + EPS and _same_play(a, b, tol))
    out: dict[int, int] = {}
    taken: set[int] = set()
    for _, i, j in pairs:
        if i not in out and j not in taken:
            out[i] = j
            taken.add(j)
    return out


def _store(conn: sqlite3.Connection, match: dict[str, Any], run_id: str, asset_id: str, whole: Interval, found: Found, field_map: Any, tol: float) -> dict[str, Any]:
    from ..domain import events as domain
    old = db.rows(conn, "SELECT * FROM events WHERE asset_id=? AND t>=? AND t<=? ORDER BY t", (asset_id, whole[0] - tol, whole[1] + tol))
    is_open = lambda e: e["source"] == "auto" and e["review_status"] == "proposed"  # noqa: E731
    settled, pending = [e for e in old if not is_open(e)], [e for e in old if is_open(e)]
    known = _pair(found.events, settled, tol)
    fresh = [i for i in range(len(found.events)) if i not in known]
    again = {fresh[i]: pending[j] for i, j in _pair([found.events[i] for i in fresh], pending, tol).items()}
    ctx = domain.MatchContext(conn, match["id"])
    ids: dict[int, str] = {i: settled[j]["id"] for i, j in known.items()}
    added = 0
    for i in fresh:
        e = {**found.events[i], "asset_id": asset_id, "source": "auto", "review_status": "proposed", "run_id": run_id}
        foot = e["_end_foot"]
        row, problems = domain.prepare(ctx, e)
        if problems:
            raise ValueError(f"Propuesta mal formada: {problems[0].message}")
        domain.place_on_field(ctx, row)
        if foot is not None and field_map and row["field_x"] is not None:
            end, _ = field_map.project(np.array([e["t_end"]]), foot[None])
            if np.isfinite(end).all():
                row.update(field_end_x=round(float(end[0, 0]), 2), field_end_y=round(float(end[0, 1]), 2))
        if i in again:
            # Se conserva el identificador, y con él las notas, los clips y las anotaciones que ya lo usen.
            kept = {k: again[i][k] for k in ("notes", "tags", "clip_start", "clip_end")}
            ids[i] = db.update(conn, "events", again[i]["id"], {**row, **kept})["id"]
        else:
            ids[i] = db.insert(conn, "events", {**row, "match_id": match["id"], "created_by": "auto", "updated_by": "auto"})["id"]
            added += 1
    kept_ids = {again[i]["id"] for i in again}
    stale = [e for e in pending if e["id"] not in kept_ids and not e["notes"] and not e["tags"]
             and not db.one(conn, "SELECT 1 FROM clips WHERE event_id=:e UNION SELECT 1 FROM annotations WHERE event_id=:e", {"e": e["id"]})]
    for e in stale:
        db.delete(conn, "events", e["id"])
    for r, p in found.links:
        if any(i in known and settled[known[i]]["review_status"] == "rejected" for i in (r, p)):
            continue
        if db.one(conn, "SELECT 1 FROM event_links WHERE kind='reception_of_pass' AND (from_id=? OR to_id=?)", (ids[r], ids[p])):
            continue
        db.insert(conn, "event_links", {"match_id": match["id"], "from_id": ids[r], "to_id": ids[p], "kind": "reception_of_pass"})
    _store_control(conn, match["id"], run_id, asset_id, whole, found.control)
    return {"proposed": len(fresh), "new": added, "already_reviewed": len(known), "withdrawn": len(stale)}


def _store_control(conn: sqlite3.Connection, match_id: str, run_id: str, asset_id: str, whole: Interval, control: list[dict[str, Any]]) -> None:
    """Cambia los intervalos propuestos por los nuevos. Donde la persona ya dijo quién tenía el balón no se propone nada."""
    conn.execute("DELETE FROM control_intervals WHERE asset_id=? AND source='auto' AND review_status='proposed' AND t_start<? AND t_end>?", (asset_id, whole[1], whole[0]))
    settled = [(r["t_start"], r["t_end"]) for r in db.rows(conn, "SELECT t_start, t_end FROM control_intervals WHERE asset_id=?", (asset_id,))]
    for c in control:
        for a, b in intervals.subtract([(c["t_start"], c["t_end"])], settled):
            if b - a > .02:
                db.insert(conn, "control_intervals", {**c, "t_start": round(a, 3), "t_end": round(b, 3), "match_id": match_id, "asset_id": asset_id, "source": "auto", "run_id": run_id, "review_status": "proposed"})


# ── Medir ────────────────────────────────────────────────────────────────────────────────────

CLASSES = ("reception", "pass", "loss", "recovery")


def evaluate(pred: list[dict[str, Any]], truth: list[dict[str, Any]], tol_s: float) -> dict[str, Any]:
    """Compara propuestas con la verdad: parejas uno a uno por clase, a menos de `tol_s`, empezando por las más cercanas.

    Una propuesta sin pareja que cae a menos de `tol_s` de un evento ya emparejado es un duplicado: cuenta como error, pero se
    enseña aparte. Las clases que esta versión no propone van en `sin_propuesta`, para que nadie lea una F1 sobre lo que falta.
    `autor` es la parte de los aciertos con el jugador correcto, cuando los dos lados lo indican.
    """
    out: dict[str, Any] = {}
    sums = {"tp": 0, "fp": 0, "fn": 0, "dup": 0, "named": 0, "right": 0}
    errors: list[float] = []
    for cls in CLASSES:
        p, q = [e for e in pred if e["type"] == cls], [e for e in truth if e["type"] == cls]
        pairs = sorted((abs(a["t"] - b["t"]), i, j) for i, a in enumerate(p) for j, b in enumerate(q) if abs(a["t"] - b["t"]) <= tol_s + EPS and _agree(a, b))
        used_p: dict[int, int] = {}
        used_q: set[int] = set()
        for _, i, j in pairs:
            if i not in used_p and j not in used_q:
                used_p[i] = j
                used_q.add(j)
        dup = sum(1 for i in range(len(p)) if i not in used_p and any(i == a and j in used_q for _, a, j in pairs))
        tp = len(used_p)
        errors += [p[i]["t"] - q[j]["t"] for i, j in used_p.items()]
        named = [(p[i]["player_id"], q[j]["player_id"]) for i, j in used_p.items() if p[i].get("player_id") and q[j].get("player_id")]
        for k, v in (("tp", tp), ("fp", len(p) - tp), ("fn", len(q) - tp), ("dup", dup), ("named", len(named)), ("right", sum(a == b for a, b in named))):
            sums[k] += v
        out[f"f1_{cls}"] = _f1(tp, len(p), len(q))
        out[f"{cls} (acierto/propuesto/real)"] = f"{tp}/{len(p)}/{len(q)}"
    n_pred, n_true = sums["tp"] + sums["fp"], sums["tp"] + sums["fn"]
    return {"precision": _ratio(sums["tp"], n_pred), "recall": _ratio(sums["tp"], n_true), "f1": _f1(sums["tp"], n_pred, n_true), "duplicados": sums["dup"],
            "autor": _ratio(sums["right"], sums["named"]), "error_medio_s": round(float(np.mean(np.abs(errors))), 3) if errors else None, **out,
            "sin_propuesta": ", ".join(sorted({e["type"] for e in truth} - set(CLASSES))) or None}


def _agree(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return not (a.get("team_id") and b.get("team_id") and a["team_id"] != b["team_id"])


def _ratio(a: int, b: int) -> float | None:
    return round(a / b, 3) if b else None


def _f1(tp: int, n_pred: int, n_true: int) -> float | None:
    return round(2 * tp / (n_pred + n_true), 3) if n_pred + n_true else None
