"""Seguimiento: une detecciones en pistas, sin inventar lo que no se vio.

Dos configuraciones comparables (`bench/vision_eval.py` las mide sobre los mismos datos):

* `sort`     Una etapa: Kalman + solape de cajas. La base simple.
* `dos_etapas`  Primero las detecciones seguras y luego las dudosas, con la posición corregida por el movimiento de cámara y el
             color del torso como pista. La idea de las dos etapas es la de ByteTrack; el código es propio.

Una pista solo rellena huecos de hasta `max_gap_s` y marca cada muestra interpolada. Si el hueco es mayor, la pista se cierra
con su motivo (`exit`, `occlusion`, `lost`, `cut`) y lo que venga después es otra pista: decidir si es la misma persona es
trabajo de la identidad, no de este módulo. Un corte de plano cierra todas.

El balón va aparte (`track_ball`): elige la cadena de candidatos más creíble y deja en blanco lo que no se ve.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment

from .. import geometry
from .motion import Pair
from .samples import INTERPOLATED, LOW_QUALITY, SAMPLE, make_samples

# Las distancias se miden en alturas de imagen (x se multiplica por el formato) y las tolerancias en alturas del propio jugador,
# que a cualquier zoom son unos 1,8 m. Así los parámetros valen igual para un jugador lejano que para uno cercano.


@dataclass(frozen=True)
class TrackConfig:
    name: str = "dos_etapas"
    high_conf: float = .2             # empiezan pista y se asocian primero
    low_conf: float = .15             # solo continúan pistas ya abiertas
    two_stage: bool = True
    camera_motion: bool = True
    color_weight: float = .7          # 0 = sin color
    color_scale: float = 60.0         # diferencia de color (Lab) que ya cuenta como distinto del todo
    color_gate: float | None = 35.0   # con más diferencia no se une: es otra camiseta, por cerca que esté
    box_margin: float = .4            # ensancha las cajas al comparar: con 10 Hz un esprín apenas se solapa consigo mismo
    max_cost: float = .85
    max_gap_s: float = .6             # hueco máximo que se interpola; ver docs/MODELOS.md para la medida
    min_hits: int = 4
    confirm_s: float = .5             # tiempo para reunir esos aciertos
    accel: float = 2.0                # aceleración típica, en alturas de jugador por s²
    measure: float = .05              # error de medida, en alturas de jugador


CONFIGS = {
    "sort": TrackConfig("sort", high_conf=.15, low_conf=.15, two_stage=False, camera_motion=False, color_weight=0, box_margin=0, max_cost=.8),
    "dos_etapas": TrackConfig(),
    "sin_barrera": TrackConfig("sin_barrera", color_gate=None),     # para medir qué aporta `color_gate`
}


@dataclass
class TrackResult:
    samples: np.ndarray               # SAMPLE, con las interpoladas marcadas
    start_reason: str                 # start|enter|cut|reappear
    end_reason: str                   # end|exit|cut|occlusion|lost
    colors: np.ndarray = field(default_factory=lambda: np.zeros((0, 3)))   # Lab de torso por detección válida

    @property
    def n_observed(self) -> int:
        return int((self.samples["flags"] & INTERPOLATED == 0).sum())


class _Kalman:
    """Velocidad constante con el dt real. Tres ejes independientes: x del centro, fila de los pies y altura."""

    def __init__(self, z: np.ndarray, cfg: TrackConfig):
        self.cfg = cfg
        self.x = np.stack([z, np.zeros(3)], 1)                     # (3, 2): posición y velocidad
        h = z[2]
        self.p = np.zeros((3, 2, 2))
        self.p[:, 0, 0], self.p[:, 1, 1] = (2 * cfg.measure * h) ** 2, (3.0 * h) ** 2   # hasta ~5 m/s sin sorpresa
        self.p[2, 1, 1] = (.5 * h) ** 2

    def predict(self, dt: float) -> None:
        f = np.array([[1.0, dt], [0.0, 1.0]])
        q = np.array([[dt**4 / 4, dt**3 / 2], [dt**3 / 2, dt**2]]) * (self.cfg.accel * self.x[2, 0]) ** 2
        self.x = self.x @ f.T
        self.p = f @ self.p @ f.T + q * np.array([1.0, 1.0, .05])[:, None, None]

    def warp(self, h: np.ndarray, aspect: float) -> None:
        """Lleva el estado al encuadre nuevo cuando la cámara se ha movido."""
        x, foot, height = self.x[:, 0]
        eps = max(height * .5, 1e-3)
        base = np.array([[x, foot], [x + eps, foot], [x, foot + eps]]) / (aspect, 1)
        moved = geometry.apply_h(h, base) * (aspect, 1)
        if not np.isfinite(moved).all():
            return
        jac = np.stack([moved[1] - moved[0], moved[2] - moved[0]], 1) / eps
        self.x[:2, 0], self.x[:2, 1] = moved[0], jac @ self.x[:2, 1]
        self.x[2] *= np.sqrt(abs(np.linalg.det(jac)))

    def update(self, z: np.ndarray) -> None:
        r = (self.cfg.measure * max(z[2], 1e-3)) ** 2 * np.array([1.0, 1.0, 2.0])
        s = self.p[:, 0, 0] + r
        k = self.p[:, :, 0] / s[:, None]
        self.x = self.x + k * (z - self.x[:, 0])[:, None]
        self.p = self.p - k[:, :, None] * self.p[:, None, 0, :]


class _Track:
    def __init__(self, t: float, z: np.ndarray, width: float, raw: tuple, color: np.ndarray | None, reason: str, cfg: TrackConfig):
        self.kf, self.width, self.start_reason = _Kalman(z, cfg), width, reason
        self.rows, self.last_t, self.color, self.colors = [raw], t, None, []
        self.missed_since: float | None = None
        self.covered = False          # al dejar de verse, ¿había alguien delante?
        self._see_color(color)

    def _see_color(self, color: np.ndarray | None) -> None:
        if color is not None and np.isfinite(color).all():
            self.colors.append(color)
            self.color = color if self.color is None else .85 * self.color + .15 * color

    def hit(self, t: float, z: np.ndarray, width: float, raw: tuple, color: np.ndarray | None) -> None:
        self.kf.update(z)
        self.width = .7 * self.width + .3 * width
        self.rows.append(raw)
        self.last_t, self.missed_since = t, None
        self._see_color(color)

    def box(self) -> np.ndarray:
        x, foot, h = self.kf.x[:, 0]
        return np.array([x - self.width / 2, foot - h, x + self.width / 2, foot])


def _iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    lt, rb = np.maximum(a[:, None, :2], b[None, :, :2]), np.minimum(a[:, None, 2:], b[None, :, 2:])
    inter = np.prod(np.clip(rb - lt, 0, None), -1)
    size = lambda q: np.prod(q[:, 2:] - q[:, :2], -1)  # noqa: E731
    return inter / np.maximum(size(a)[:, None] + size(b)[None] - inter, 1e-12)


def _grow(boxes: np.ndarray, margin: float) -> np.ndarray:
    pad = margin * (boxes[:, 3:4] - boxes[:, 1:2])
    return np.c_[boxes[:, :2] - pad, boxes[:, 2:] + pad]


class Tracker:
    """Personas. Se le da cada fotograma en orden y al final se piden las pistas."""

    def __init__(self, config: TrackConfig, aspect: float):
        self.cfg, self.aspect = config, aspect
        self.active: list[_Track] = []
        self.closed: list[TrackResult] = []
        self.t: float | None = None
        self.times: list[float] = []
        self.steps: list[Pair | None] = []
        self._fresh = "start"         # motivo de las pistas que nacen en este fotograma

    def step(self, t: float, detections: np.ndarray, motion: Pair | None = None, colors: np.ndarray | None = None) -> None:
        cfg = self.cfg
        self.times.append(t)
        self.steps.append(motion)
        if self.t is not None:
            for tr in self.active:
                tr.kf.predict(t - self.t)
                if cfg.camera_motion and motion is not None and motion.ok:
                    tr.kf.warp(motion.h, self.aspect)
        d = detections[detections["conf"] >= cfg.low_conf]
        lab = colors[detections["conf"] >= cfg.low_conf] if colors is not None else np.full((len(d), 3), np.nan)
        a = self.aspect
        boxes = np.c_[d["x"] * a, d["y"], (d["x"] + d["w"]) * a, d["y"] + d["h"]].astype(float)
        z = np.c_[(boxes[:, 0] + boxes[:, 2]) / 2, boxes[:, 3], boxes[:, 3] - boxes[:, 1]]
        strong = d["conf"] >= cfg.high_conf

        free_tracks, free_dets = list(range(len(self.active))), np.ones(len(d), bool)
        rounds = [strong, ~strong] if cfg.two_stage else [np.ones(len(d), bool)]
        for k, pool in enumerate(rounds):
            # Lo dudoso solo continúa pistas que se veían en el fotograma anterior; no resucita las perdidas.
            tracks = [i for i in free_tracks if k == 0 or self.active[i].missed_since is None]
            dets = np.flatnonzero(pool & free_dets)
            for i, j in self._assign(tracks, dets, boxes, lab):
                raw = (t, d["x"][j], d["y"][j], d["w"][j], d["h"][j], d["conf"][j], 0 if strong[j] or not cfg.two_stage else LOW_QUALITY)
                self.active[i].hit(t, z[j], boxes[j, 2] - boxes[j, 0], raw, lab[j])
                free_tracks.remove(i)
                free_dets[j] = False

        seen = [tr.box() for i, tr in enumerate(self.active) if i not in free_tracks]
        for tr in (self.active[i] for i in free_tracks):
            if tr.missed_since is None:
                tr.missed_since = t
                tr.covered = bool(seen) and _iou(_grow(tr.box()[None], .15), _grow(np.stack(seen), .15)).max() > .15
        self._close_missing(t)
        for j in np.flatnonzero(free_dets & strong):
            raw = (t, d["x"][j], d["y"][j], d["w"][j], d["h"][j], d["conf"][j], 0)
            reason = self._fresh if self._fresh != "reappear" else "enter" if self._at_edge(boxes[j]) else "reappear"
            self.active.append(_Track(t, z[j], boxes[j, 2] - boxes[j, 0], raw, lab[j], reason, cfg))
        self.t, self._fresh = t, "reappear"

    def _assign(self, tracks: list[int], dets: np.ndarray, boxes: np.ndarray, lab: np.ndarray) -> list[tuple[int, int]]:
        if not tracks or not len(dets):
            return []
        cfg = self.cfg
        mine = np.stack([self.active[i].box() for i in tracks])
        cost = 1 - _iou(_grow(mine, cfg.box_margin), _grow(boxes[dets], cfg.box_margin))
        blocked = cost > cfg.max_cost
        if cfg.color_weight:
            known = np.stack([c if (c := self.active[i].color) is not None else np.full(3, np.nan) for i in tracks])
            gap = np.linalg.norm(known[:, None] - lab[dets][None], axis=-1)
            if cfg.color_gate is not None:
                blocked |= np.nan_to_num(gap, nan=0.0) > cfg.color_gate
            cost = cost + cfg.color_weight * np.nan_to_num(np.minimum(gap / cfg.color_scale, 1.0), nan=.4)
        rows, cols = linear_sum_assignment(np.where(blocked, 1e6, cost))
        return [(tracks[r], int(dets[c])) for r, c in zip(rows, cols, strict=True) if not blocked[r, c]]

    def _at_edge(self, box: np.ndarray) -> bool:
        m = .25 * (box[3] - box[1])
        return bool(box[0] < m or box[2] > self.aspect - m or box[1] < m * .2 or box[3] > 1 - m * .2)

    def _close_missing(self, t: float) -> None:
        keep = []
        for tr in self.active:
            waiting = tr.missed_since is not None
            tentative = len(tr.rows) < self.cfg.min_hits
            if waiting and (t - tr.last_t > self.cfg.max_gap_s or self._out(tr.box())) or tentative and t - tr.rows[0][0] > self.cfg.confirm_s:
                self._close(tr, self._why(tr))
            else:
                keep.append(tr)
        self.active = keep

    def _out(self, box: np.ndarray) -> bool:
        cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        return not (0 <= cx <= self.aspect and 0 <= cy <= 1)

    def _why(self, tr: _Track) -> str:
        """Motivo de la pérdida: se le esperaba fuera de cuadro, desapareció detrás de otro, o ni una cosa ni la otra."""
        box = tr.box()
        if self._out(box) or self._at_edge(box):
            return "exit"
        return "occlusion" if tr.covered else "lost"

    def _close(self, tr: _Track, reason: str) -> None:
        if len(tr.rows) >= self.cfg.min_hits:
            rows = np.array(tr.rows, dtype=SAMPLE)
            self.closed.append(TrackResult(fill_gaps(rows, np.array(self.times), self.cfg.max_gap_s, self.steps if self.cfg.camera_motion else None), tr.start_reason, reason, np.array(tr.colors).reshape(-1, 3)))

    def cut(self) -> None:
        """Cambio de plano: lo de antes y lo de después no se pueden unir por posición."""
        for tr in self.active:
            self._close(tr, "cut")
        self.active, self.t, self._fresh = [], None, "cut"

    def finish(self) -> list[TrackResult]:
        for tr in self.active:
            self._close(tr, "end" if tr.missed_since is None else self._why(tr))
        self.active = []
        return sorted(self.closed, key=lambda r: r.samples["t"][0])


def fill_gaps(samples: np.ndarray, times: np.ndarray, max_gap_s: float, steps: list[Pair | None] | None = None) -> np.ndarray:
    """Rellena, y marca, los fotogramas analizados (`times`) que faltan en huecos de hasta `max_gap_s`.

    La persona va en línea recta sobre el campo, no sobre la imagen: con `steps` (paso de cámara de cada fotograma) los dos
    extremos se llevan al encuadre de cada instante antes de promediarlos."""
    parts = [samples]
    for a, b in zip(samples, samples[1:], strict=False):
        lo, hi = np.searchsorted(times, (a["t"] + 1e-6, b["t"] - 1e-6))
        if hi <= lo or b["t"] - a["t"] > max_gap_s + 1e-6:
            continue
        t = times[lo:hi]
        f = ((t - a["t"]) / (b["t"] - a["t"]))[:, None]
        size = np.array([a["w"], a["h"]]) * (1 - f) + np.array([b["w"], b["h"]]) * f
        from_a, from_b = _carry(a, b, steps[lo:hi + 1] if steps else [None] * (hi - lo + 1))
        foot = from_a * (1 - f) + from_b * f
        parts.append(make_samples(t, np.c_[foot - size * (.5, 1), size], min(a["conf"], b["conf"]), INTERPOLATED))
    out = np.concatenate(parts)
    return out[np.argsort(out["t"], kind="stable")]


def _carry(a: np.void, b: np.void, steps: list[Pair | None]) -> tuple[np.ndarray, np.ndarray]:
    """Pies de `a` y de `b` vistos desde cada fotograma intermedio. El último paso es el que llega a `b`."""
    feet = [np.array([[q["x"] + q["w"] / 2, q["y"] + q["h"]]], float) for q in (a, b)]
    hs = [s.h if s is not None and s.ok else np.eye(3) for s in steps]
    forward, back, acc = [], [], np.eye(3)
    for h in hs[:-1]:
        acc = h @ acc
        forward.append(geometry.apply_h(acc, feet[0])[0])
    acc = np.eye(3)
    for h in hs[:0:-1]:
        acc = acc @ h
        back.append(geometry.apply_h(np.linalg.inv(acc), feet[1])[0])
    return np.array(forward), np.array(back[::-1])


# ── Balón ────────────────────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class BallConfig:
    max_speed: float = 1.6            # tope en alturas de imagen por segundo, descontado el movimiento de cámara
    max_speed_diameters: float = 110  # y en diámetros del propio balón por segundo (unos 25 m/s): de lejos corre menos píxeles
    max_gap_s: float = .6             # hueco máximo que se rellena; lo interpolado va marcado
    chain_gap_s: float = .6           # hueco máximo entre dos detecciones de la misma cadena
    min_hits: int = 4
    static_s: float = 1.5             # quieto más que esto respecto al campo: punto de penalti, trozo de línea, hoja, balón de repuesto
    smooth: float = .2               # desvío admitido frente a la trayectoria prevista, como fracción de lo que podría correr
    piece_hits: int = 3               # detecciones mínimas de un trozo entre dos golpeos
    doubt: float = .15                # seguridad que tiene que superar una detección para sumar
    sure: float = .12                 # por debajo, una detección solo alarga un rastro que ya venía hacia ahí; ni lo abre ni suma
    weak_reach: float = .2            # cuánto puede apartarse de lo previsto, como fracción de lo que correría en `weak_s`
    weak_s: float = .15               # el margen no crece con el hueco: tras medio segundo cualquier mancha caería dentro
    piece_cost: float = .5            # lo que cuesta dar por bueno un trozo
    link_s: float = 2.0               # más allá de esto, dos trozos no se apoyan ni se estorban
    link_bonus: float = .4            # el balón puede haber ido de uno a otro
    jump_cost: float = 2.0            # no puede: uno de los dos no es el balón


@dataclass
class _Chain:
    rows: list[tuple]
    world: list[np.ndarray]           # posiciones en el encuadre de su primer fotograma: sin movimiento de cámara
    to_first: np.ndarray = field(default_factory=lambda: np.eye(3))
    velocity: np.ndarray = field(default_factory=lambda: np.zeros(2))
    misfit: list[float] = field(default_factory=list)      # desvío de cada paso desde el tercero, 0..1
    frames: list[int] = field(default_factory=list)        # índice del fotograma de cada detección

    @property
    def size(self) -> float:
        return float(np.median([r[4] for r in self.rows]))

    @property
    def travel(self) -> float:
        """Recorrido respecto al campo, en diámetros del balón."""
        return float(np.linalg.norm(np.ptp(np.stack(self.world), axis=0))) / self.size


def track_ball(times: np.ndarray, candidates: list[np.ndarray], motions: list[Pair | None], cuts: set[int], aspect: float,
               config: BallConfig | None = None) -> list[TrackResult]:
    """El recorrido más creíble del único balón en juego.

    `candidates[i]`: DETECTION de balón del fotograma i. `motions[i]`: paso de i-1 a i. `cuts`: índices donde empieza otro plano.

    1. Los candidatos se unen en cadenas, y cada cadena se parte donde da un tirón: un golpeo, o un salto a otra mancha.
    2. De todos los trozos se elige la sucesión sin solapes que más suma: detecciones seguras, que se mueven, y donde el balón pudo ir
       de un trozo al siguiente. Un tirón a otra mancha deja un trozo suelto que no se sostiene.
    3. Lo que nunca se mueve respecto al campo (una hoja, una marca, un balón de repuesto) no es el balón, por bien que se vea.
    Donde ninguna sucesión convence no hay pista."""
    cfg = config or BallConfig()
    chains: list[_Chain] = []
    active: list[_Chain] = []
    for i, t in enumerate(times):
        m, c = motions[i], candidates[i]
        if i in cuts or m is not None and not m.ok:
            active = []
        elif m is not None:
            back = np.linalg.inv(m.h)
            for ch in active:
                ch.to_first = ch.to_first @ back
                ch.to_first /= ch.to_first[2, 2]
        active = [ch for ch in active if t - ch.rows[-1][0] <= cfg.chain_gap_s + 1e-6]
        centers = np.c_[c["x"] + c["w"] / 2, c["y"] + c["h"] / 2].astype(float)
        taken = _extend(active, i, t, c, centers, aspect, cfg) if active and len(c) else set()
        for k in range(len(c)):
            if k not in taken and c["conf"][k] >= cfg.sure:
                ch = _Chain([_row(t, c, k)], [centers[k] * (aspect, 1)], frames=[i])
                chains.append(ch)
                active.append(ch)
    pieces = [p for ch in chains for p in _pieces(ch, cfg)]
    link = _Links(motions, cuts, aspect, cfg)
    while True:
        groups = _groups(_best_path(pieces, link, cfg), link)
        still = {id(p) for g in groups if _still(g, link, cfg) for p in g}
        if not still:
            break
        pieces = [p for p in pieces if id(p) not in still]
    cut_times = [times[i] for i in sorted(cuts) if 0 < i < len(times)]
    out = []
    for rows in (r for g in groups for r in _runs(g, cfg)):
        s = fill_gaps(np.array(rows, dtype=SAMPLE), times, cfg.max_gap_s, motions)
        a, b = s["t"][0], s["t"][-1]
        edge = [bool(q["x"] < .01 or q["x"] + q["w"] > .99 or q["y"] < .01 or q["y"] + q["h"] > .99) for q in (s[0], s[-1])]
        start = "start" if a == times[0] else "cut" if a in cut_times else "enter" if edge[0] else "reappear"
        end = "end" if b == times[-1] else "cut" if any(b < c <= b + cfg.max_gap_s for c in cut_times) else "exit" if edge[1] else "lost"
        out.append(TrackResult(s, start, end))
    return out


def _row(t: float, c: np.ndarray, k: int) -> tuple:
    return (t, *(c[f][k] for f in ("x", "y", "w", "h", "conf")), 0)


def _extend(active: list[_Chain], i: int, t: float, c: np.ndarray, centers: np.ndarray, aspect: float, cfg: BallConfig) -> set[int]:
    """Alarga las cadenas activas con los candidatos de este fotograma. Devuelve los usados."""
    world = np.stack([geometry.apply_h(ch.to_first, centers) * (aspect, 1) for ch in active])          # (cadenas, candidatos, 2)
    last = np.stack([ch.world[-1] for ch in active])
    dt = np.array([t - ch.rows[-1][0] for ch in active])[:, None]
    guess = last + np.stack([ch.velocity for ch in active]) * dt
    size = np.array([ch.rows[-1][4] for ch in active], float)[:, None]
    reach = np.minimum(cfg.max_speed, cfg.max_speed_diameters * size) * dt + size
    jump = np.nan_to_num(np.linalg.norm(last[:, None] - world, axis=2), nan=1e6)
    off = np.linalg.norm(guess[:, None] - world, axis=2) / reach
    cost = off + .5 * (1 - c["conf"][None])
    going = np.array([len(ch.rows) > 1 for ch in active])[:, None]
    near = cfg.weak_reach * (np.minimum(cfg.max_speed, cfg.max_speed_diameters * size) * np.minimum(dt, cfg.weak_s) + size)
    jump = np.where((c["conf"][None] < cfg.sure) & ~(going & (off * reach <= near)), np.inf, jump)
    taken = set()
    for r, k in zip(*linear_sum_assignment(np.where(jump <= reach, cost, 1e6)), strict=True):
        if jump[r, k] > reach[r, 0]:
            continue
        ch, v = active[r], (world[r, k] - last[r]) / dt[r, 0]
        if len(ch.rows) > 1:
            ch.misfit.append(float(off[r, k]))
        ch.velocity = v if len(ch.rows) == 1 else .5 * (ch.velocity + v)
        ch.rows.append(_row(t, c, k))
        ch.world.append(world[r, k])
        ch.frames.append(i)
        taken.add(int(k))
    return taken


def _pieces(ch: _Chain, cfg: BallConfig) -> list[_Chain]:
    """Trozos sin tirones. `misfit[k]` es el desvío al llegar a la detección k + 2."""
    edges = [0, *(k + 2 for k, m in enumerate(ch.misfit) if m > cfg.smooth), len(ch.rows)]
    return [_Chain(ch.rows[a:b], ch.world[a:b], frames=ch.frames[a:b]) for a, b in zip(edges, edges[1:], strict=False) if b - a >= cfg.piece_hits]


@dataclass
class _Links:
    """Si el balón pudo ir del final de un trozo al principio de otro."""

    motions: list[Pair | None]
    cuts: set[int]
    aspect: float
    cfg: BallConfig
    known: dict[tuple[int, int], tuple[bool, float]] = field(default_factory=dict)

    def __call__(self, a: _Chain, b: _Chain) -> tuple[bool, float]:
        """(es posible, distancia entre los dos en diámetros, descontada la cámara)."""
        key = (id(a), id(b))
        if key not in self.known:
            self.known[key] = self._measure(a, b)
        return self.known[key]

    def _measure(self, a: _Chain, b: _Chain) -> tuple[bool, float]:
        h = np.eye(3)
        for i in range(a.frames[-1] + 1, b.frames[0] + 1):
            m = self.motions[i]
            if i in self.cuts or m is not None and not m.ok:
                return False, np.inf
            if m is not None:
                h = m.h @ h
        end, start = (np.array([[r[1] + r[3] / 2, r[2] + r[4] / 2]], float) for r in (a.rows[-1], b.rows[0]))
        size = max(a.size, b.size)
        far = float(np.linalg.norm((geometry.apply_h(h, end) - start) * (self.aspect, 1)))
        return bool(far <= min(self.cfg.max_speed, self.cfg.max_speed_diameters * size) * _gap(a, b) + size), far / size


def _gap(a: _Chain, b: _Chain) -> float:
    return float(b.rows[0][0] - a.rows[-1][0])


def _worth(p: _Chain, cfg: BallConfig) -> float:
    seconds = p.rows[-1][0] - p.rows[0][0]
    moves = .05 if seconds > cfg.static_s and p.travel < 2.5 else min(1.0, .3 + p.travel / 12)
    return moves * sum(r[5] - cfg.doubt for r in p.rows if r[5] >= cfg.sure) - cfg.piece_cost


def _best_path(pieces: list[_Chain], link: _Links, cfg: BallConfig) -> list[_Chain]:
    """Sucesión de trozos sin solape con la mayor suma (programación dinámica sobre intervalos)."""
    pieces = sorted(pieces, key=lambda p: p.rows[-1][0])
    ends = np.array([p.rows[-1][0] for p in pieces])
    total, before = np.zeros(len(pieces)), np.full(len(pieces), -1)
    top = np.full(len(pieces) + 1, -1)              # top[n]: el mejor final entre los n primeros
    for i, p in enumerate(pieces):
        far, near = (int(np.searchsorted(ends[:i], p.rows[0][0] - s, side="left")) for s in (cfg.link_s, 0.0))
        best, who = (total[top[far]], top[far]) if top[far] >= 0 and total[top[far]] > 0 else (0.0, -1)
        for j in range(far, near):
            score = total[j] + (cfg.link_bonus if link(pieces[j], p)[0] else -cfg.jump_cost)
            if score > best:
                best, who = score, j
        total[i], before[i] = best + _worth(p, cfg), who
        top[i + 1] = i if top[i] < 0 or total[i] > total[top[i]] else top[i]
    out, i = [], int(top[-1]) if len(pieces) and total[top[-1]] > 0 else -1
    while i >= 0:
        out.append(pieces[i])
        i = int(before[i])
    return out[::-1]


def _groups(path: list[_Chain], link: _Links) -> list[list[_Chain]]:
    out: list[list[_Chain]] = []
    for p in path:
        if out and _gap(out[-1][-1], p) <= link.cfg.link_s and link(out[-1][-1], p)[0]:
            out[-1].append(p)
        else:
            out.append([p])
    return out


def _still(group: list[_Chain], link: _Links, cfg: BallConfig) -> bool:
    if group[-1].rows[-1][0] - group[0].rows[0][0] <= cfg.static_s:
        return False
    return all(p.travel < 2.5 for p in group) and all(link(a, b)[1] < 2.5 for a, b in zip(group, group[1:], strict=False))


def _runs(group: list[_Chain], cfg: BallConfig) -> list[list[tuple]]:
    """Detecciones seguidas de un grupo, partidas donde el hueco es demasiado largo para rellenarlo."""
    rows = [r for p in group for r in p.rows]
    if len(rows) < cfg.min_hits:
        return []
    edges = [0, *(k + 1 for k, (a, b) in enumerate(zip(rows, rows[1:], strict=False)) if b[0] - a[0] > cfg.max_gap_s + 1e-6), len(rows)]
    return [rows[a:b] for a, b in zip(edges, edges[1:], strict=False) if b - a >= 2]
