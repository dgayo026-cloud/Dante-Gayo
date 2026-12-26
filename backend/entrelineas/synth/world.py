"""Simulación de un partido con verdad conocida: posiciones, balón, eventos y control.

No pretende imitar buen fútbol. Pretende que cada pase, recepción, pérdida y recuperación tenga un instante y
un autor exactos, para medir después lo que el programa detecta. Reproducible por semilla.

Coordenadas de campo: x de 0 a `length` (derecha de la cámara), y de 0 (banda lejana) a `width` (banda de la cámara).
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

HZ = 50.0

# Posiciones base atacando hacia x = largo, en fracción del campo. El índice 0 es el portero.
FORMATIONS = {
    "433": [(.05, .5), (.22, .15), (.18, .38), (.18, .62), (.22, .85), (.38, .5), (.47, .30), (.47, .70), (.66, .14), (.70, .5), (.66, .86)],
    "442": [(.05, .5), (.22, .15), (.18, .38), (.18, .62), (.22, .85), (.45, .14), (.40, .38), (.40, .62), (.45, .86), (.64, .40), (.64, .60)],
    "321": [(.05, .5), (.25, .2), (.22, .5), (.25, .8), (.48, .33), (.48, .67), (.68, .5)],
}


@dataclass
class TruthEvent:
    type: str            # pass|reception|carry|loss|recovery|interception|shot
    t: float
    team: int            # 0 = local, 1 = visitante
    player: int          # índice global: 0..n-1 local, n..2n-1 visitante
    outcome: str | None = None
    other: int | None = None
    x: float = 0.0
    y: float = 0.0
    end_x: float | None = None
    end_y: float | None = None
    t_end: float | None = None
    attrs: dict = field(default_factory=dict)


@dataclass
class World:
    """Trayectorias muestreadas a HZ. pos: (T, 2n+1, 2) con el árbitro al final. ball: (T, 3) con altura."""

    length: float
    width: float
    n: int
    home_attacks_right: bool
    pos: np.ndarray
    ball: np.ndarray
    ball_visible: np.ndarray
    events: list[TruthEvent]
    control: list[tuple[float, float, str, int | None, int | None]]  # (t0, t1, estado, equipo, jugador)

    @property
    def duration(self) -> float:
        return (len(self.pos) - 1) / HZ

    def at(self, t: float) -> tuple[np.ndarray, np.ndarray, bool]:
        i = min(max(t, 0.0) * HZ, len(self.pos) - 1.001)
        k, f = int(i), i - int(i)
        return (self.pos[k] * (1 - f) + self.pos[k + 1] * f, self.ball[k] * (1 - f) + self.ball[k + 1] * f, bool(self.ball_visible[k]))


def simulate(duration: float, *, seed: int = 7, n: int = 11, length: float = 105.0, width: float = 68.0,
             home_attacks_right: bool = True, focus: int | None = 5, focus_weight: float = 3.0,
             formations: tuple[str, str] | None = None) -> World:
    """`focus` es el jugador local que recibe más balones (el mediocentro de la demo)."""
    rng = np.random.default_rng(seed)
    dt, steps = 1 / HZ, int(duration * HZ) + 2
    forms = formations or (("433", "442") if n == 11 else ("321", "321"))
    base = np.zeros((2 * n, 2))
    sign = np.array([1 if home_attacks_right else -1, -1 if home_attacks_right else 1])
    for team in (0, 1):
        for i, (fx, fy) in enumerate(FORMATIONS[forms[team]][:n]):
            x, y = fx * length, fy * width
            base[team * n + i] = (x, y) if sign[team] > 0 else (length - x, width - y)
    team_of = np.repeat([0, 1], n)
    keepers = np.array([0, n])

    pos = base + rng.normal(0, 1.0, base.shape)
    vel = np.zeros_like(pos)
    phase, freq = rng.uniform(0, 6.28, (2 * n, 2)), rng.uniform(.10, .28, (2 * n, 2))
    ref, holder = np.array([length / 2, width / 2 + 6]), (focus if focus is not None else n // 2)
    ball = np.array([*pos[holder], 0.11])
    P, B, V = np.zeros((steps, 2 * n + 1, 2)), np.zeros((steps, 3)), np.ones(steps, bool)
    events: list[TruthEvent] = []
    control: list[tuple[float, float, str, int | None, int | None]] = []

    state, t_state, t_ctrl = "held", 0.0, 0.0
    hold_until = 1.2
    carry_dir = np.array([sign[0], 0.0])
    flight: dict = {}
    restart: dict = {}

    def close_control(t: float, st: str, player: int | None) -> None:
        nonlocal t_ctrl
        if t - t_ctrl > 1e-6:
            control.append((t_ctrl, t, st, None if player is None else int(team_of[player]), player))
        t_ctrl = t

    def nearest_rival(p: np.ndarray, team: int) -> tuple[int, float]:
        idx = np.where((team_of != team) & ~np.isin(np.arange(2 * n), keepers))[0]
        d = np.linalg.norm(pos[idx] - p, axis=1)
        return int(idx[d.argmin()]), float(d.min())

    def receive(t: float, player: int, via: str) -> None:
        nonlocal state, holder, hold_until, t_state, carry_dir
        _, d = nearest_rival(pos[player], team_of[player])
        pressure = "tight" if d < 2 else "near" if d < 4.5 else "none"
        if via == "pass":
            events.append(TruthEvent("reception", t, int(team_of[player]), player, "success", flight.get("from"),
                                     *pos[player], attrs={"pressure": pressure, "rival_m": round(d, 2)}))
        state, holder, t_state = "held", player, t
        hold_until = t + float(rng.uniform(.7, 2.4))
        ang = rng.normal(0, .6)
        carry_dir = np.array([sign[team_of[player]] * np.cos(ang), np.sin(ang)])

    for k in range(steps):
        t = k * dt
        # ── Balón y decisiones ──
        if state == "held":
            team = int(team_of[holder])
            goal = np.array([length if sign[team] > 0 else 0.0, width / 2])
            ball[:2] = pos[holder] + carry_dir * (0.55 + 0.25 * abs(np.sin(t * 7)))
            ball[2] = 0.11
            rival, d_rival = nearest_rival(pos[holder], team)
            if holder not in keepers and d_rival < 1.0 and t - t_state > .7 and rng.random() < dt * .8:
                close_control(t, "team", holder)
                events.append(TruthEvent("loss", t, team, holder, None, rival, *pos[holder], attrs={"loss_context": "duel"}))
                events.append(TruthEvent("recovery", t + .15, 1 - team, rival, None, holder, *pos[rival]))
                receive(t, rival, "duel")
            elif t >= hold_until:
                close_control(t, "team", holder)
                if t - t_state > 1.2:
                    events.append(TruthEvent("carry", t_state, team, holder, "success", None, *P[max(0, int(t_state * HZ)), holder], *pos[holder], t_end=t))
                d_goal = np.linalg.norm(goal - pos[holder])
                if d_goal < 20 and holder not in keepers:
                    r = rng.random()
                    outcome = "goal" if r < .15 else "saved" if r < .5 else "off_target"
                    target = goal + np.array([0, rng.uniform(-3, 3) if outcome != "off_target" else rng.choice([-1, 1]) * rng.uniform(4.5, 8)])
                    events.append(TruthEvent("shot", t, team, holder, outcome, None, *pos[holder], *target))
                    flight = {"from": holder, "p0": ball[:2].copy(), "p1": target, "t0": t, "t1": t + d_goal / 22, "kind": "shot", "h": .8, "to": None}
                else:
                    mates = [i for i in range(team * n, team * n + n) if i != holder]
                    w = []
                    for i in mates:
                        dist = np.linalg.norm(pos[i] - pos[holder])
                        fwd = (pos[i][0] - pos[holder][0]) * sign[team]
                        v = np.exp(-((dist - 14) / 9) ** 2) * (1 + .03 * np.clip(fwd, -15, 25)) + 1e-4
                        w.append(v * (focus_weight if i == focus else 1) * (.25 if i in keepers else 1))
                    target_i = int(rng.choice(mates, p=np.array(w) / np.sum(w)))
                    dist = float(np.linalg.norm(pos[target_i] - pos[holder]))
                    tof = max(.35, dist / float(rng.uniform(12, 17)))
                    dest = np.clip(pos[target_i] + vel[target_i] * tof * .7, [1, 1], [length - 1, width - 1])
                    r, outcome, to = rng.random(), "success", target_i
                    line = dest - pos[holder]
                    rivals = np.where(team_of != team)[0]
                    u = np.clip(((pos[rivals] - pos[holder]) @ line) / max(1e-6, line @ line), 0, 1)
                    off = np.linalg.norm(pos[holder] + u[:, None] * line - pos[rivals], axis=1)
                    j = int(np.argmin(np.where((u > .25) & (u < .95), off, 99)))
                    if off[j] < 3.5 and .25 < u[j] < .95 and r < .45:
                        outcome, to = "intercepted", int(rivals[j])
                        dest = pos[holder] + u[j] * line
                        tof = max(.3, tof * float(u[j]))
                    elif r > .95:
                        outcome, to = "out", None
                        side = 0.0 if dest[1] < width / 2 else width
                        dest = np.array([np.clip(dest[0], 5, length - 5), side + (-1.5 if side == 0 else 1.5)])
                        tof = max(.4, float(np.linalg.norm(dest - pos[holder])) / 14)
                    events.append(TruthEvent("pass", t, team, holder, outcome, to, *pos[holder], *dest, t_end=t + tof))
                    flight = {"from": holder, "p0": ball[:2].copy(), "p1": dest, "t0": t, "t1": t + tof, "kind": "pass", "outcome": outcome, "to": to,
                              "h": 0.0 if dist < 18 else dist / 9}
                state = "flight"
        elif state == "flight":
            f = min(1.0, (t - flight["t0"]) / (flight["t1"] - flight["t0"]))
            ball[:2] = flight["p0"] + (flight["p1"] - flight["p0"]) * (1.15 * f - .15 * f * f)
            ball[2] = .11 + 4 * flight["h"] * f * (1 - f)
            if f >= 1:
                team = int(team_of[flight["from"]])
                if flight["kind"] == "pass" and flight["outcome"] == "success":
                    close_control(t, "team", flight["from"])
                    receive(t, flight["to"], "pass")
                elif flight["kind"] == "pass" and flight["outcome"] == "intercepted":
                    close_control(t, "team", flight["from"])
                    events.append(TruthEvent("loss", flight["t0"], team, flight["from"], None, flight["to"], *flight["p0"], attrs={"loss_context": "pass"}))
                    events.append(TruthEvent("recovery", t, 1 - team, flight["to"], None, flight["from"], *flight["p1"], attrs={"by": "interception"}))
                    receive(t, flight["to"], "interception")
                else:  # fuera o tiro: saca el otro equipo
                    close_control(t, "team", flight["from"])
                    other = 1 - team
                    if flight["kind"] == "pass":
                        cand = [i for i in range(other * n + 1, other * n + n)]
                        taker = min(cand, key=lambda i: np.linalg.norm(pos[i] - flight["p1"]))
                        spot = np.clip(flight["p1"], [0, 0], [length, width])
                    else:
                        taker, spot = int(keepers[other]), base[keepers[other]].copy()
                    restart = {"player": taker, "spot": spot, "t": t + float(rng.uniform(3, 4.5))}
                    state = "dead"
        elif state == "dead":
            ball[:2] += (restart["spot"] - ball[:2]) * min(1, dt * 3)
            ball[2] = .11
            if t >= restart["t"] and np.linalg.norm(pos[restart["player"]] - restart["spot"]) < 1.5:
                close_control(t, "out", None)
                receive(t, restart["player"], "restart")
                hold_until = t + .8

        # ── Movimiento ──
        shift = (ball[:2] - [length / 2, width / 2]) * [.42, .30]
        wander = np.c_[np.sin(6.28 * freq[:, 0] * t + phase[:, 0]), np.sin(6.28 * freq[:, 1] * t + phase[:, 1])] * [2.8, 2.4]
        target = base + shift + wander
        target[keepers] = base[keepers] + (ball[:2] - base[keepers]) * [.04, .10]
        speed = np.full(2 * n, 4.2)
        owner = holder if state == "held" else flight.get("to") if state == "flight" else None
        if state == "held":
            target[holder] = pos[holder] + carry_dir * 6
            speed[holder] = 3.4
        elif state == "flight" and owner is not None:
            target[owner], speed[owner] = flight["p1"], 7.5
        elif state == "dead":
            target[restart["player"]], speed[restart["player"]] = restart["spot"], 6.5
        if state != "dead":
            defending = 1 - int(team_of[holder if state == "held" else flight["from"]])
            idx = np.array([i for i in range(defending * n + 1, defending * n + n) if i != owner])
            order = idx[np.argsort(np.linalg.norm(pos[idx] - ball[:2], axis=1))]
            for rank, i in enumerate(order[:2]):
                goal_side = np.array([-sign[defending] * (0.7 + 2.5 * rank), 0.0])
                target[i], speed[i] = ball[:2] + goal_side, 5.6 - rank
        target = np.clip(target, [.5, .5], [length - .5, width - .5])
        delta = target - pos
        dist = np.linalg.norm(delta, axis=1, keepdims=True)
        want = delta / np.maximum(dist, 1e-6) * np.minimum(speed[:, None], dist * 1.6)
        acc = np.clip(want - vel, -4.5 * dt, 4.5 * dt)
        vel += acc
        sep = pos[:, None] - pos[None]
        gap = np.linalg.norm(sep, axis=2) + np.eye(2 * n) * 9
        push = (sep / gap[..., None] * np.clip(.8 - gap, 0, 1)[..., None]).sum(1)
        pos = pos + vel * dt + push * dt * 3
        ref = ref + np.clip((ball[:2] + [-7, 8] - ref) * .8, -4.5, 4.5) * dt
        P[k, :2 * n], P[k, 2 * n] = pos, np.clip(ref, [2, 2], [length - 2, width - 2])
        B[k] = ball
        V[k] = state != "dead"
    close_control((steps - 1) * dt, "out" if state == "dead" else "team", None if state == "dead" else holder)
    end = duration
    events = sorted((e for e in events if e.t < end), key=lambda e: e.t)
    control = [(a, min(b, end), s, tm, p) for a, b, s, tm, p in control if a < end]
    return World(length, width, n, home_attacks_right, P, B, V, events, control)
