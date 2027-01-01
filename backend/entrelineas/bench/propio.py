"""Medida con un vídeo propio contra una anotación humana: `entrelineas bench --video partido.mp4 --anotacion partido.json`.

Ni el vídeo ni la anotación ni los resultados van en el repositorio: se guardan en la carpeta privada (`real.folder()`).
Se analiza cada tramo por la misma vía que en la aplicación, sin corregir nada, y se compara solo dentro de lo observable:

* Jugadas: parejas uno a uno por clase que dejan el máximo de aciertos y, entre esas, el menor error de tiempo. Una propuesta de más
  junto a una acción ya emparejada es un duplicado, y también cuenta como falsa. Equipo, dorsal y resultado se miran después de
  emparejar, y solo donde los dos lados lo dicen.
* El dorsal no lo pone la aplicación hasta que alguien señala quién es cada uno. Se mide en una segunda pasada en la que las personas
  con dorsal de los fotogramas de referencia ya están señaladas.
* Identidad: solo en los fotogramas de referencia. Lo que pase entre dos de ellos y se deshaga antes del siguiente no se ve.
"""

from __future__ import annotations

import json
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from scipy.optimize import linear_sum_assignment

from .. import db, intervals
from ..config import get_settings
from ..errors import AppError
from ..intervals import EPS, Interval
from ..jobs import core
from ..media import probe, service
from ..vision import paths, profiles, proposals, summary
from ..vision import samples as smp
from ..vision.frames import FrameReader
from . import anotacion, real
from .anotacion import CLASSES, SIDES, Annotation, Pass, Play, Still, Stretch, clock
from .run import ROOT, Lab, hardware, table

TOLERANCE_S = 1.0
FEW = 5
NEAR_FRAME_S = .08            # los fotogramas de la plantilla son de los que se analizan; uno elegido a mano tiene otro a menos de esto
_FAR = 1e6


# ── Jugadas ──────────────────────────────────────────────────────────────────────────────────


def pair(a: list[float], b: list[float], tol: float) -> list[tuple[int, int]]:
    """Parejas uno a uno a menos de `tol`: cuantas más, y con el menor error total."""
    if not a or not b:
        return []
    gap = np.abs(np.subtract.outer(a, b))
    i, j = linear_sum_assignment(np.where(gap <= tol + EPS, gap, _FAR))
    return [(int(x), int(y)) for x, y in zip(i, j, strict=True) if gap[x, y] <= tol + EPS]


_Part = tuple[list[Play], list[Play], list[Interval]]       # propuestas, anotadas y lo observable de un tramo


def score_plays(parts: list[_Part], tol: float) -> list[dict[str, Any]]:
    """Una fila por clase, sumando los tramos, y otra con todas. Lo que se propone fuera de lo observable no cuenta."""
    rows, everything = [], _Count()
    for kind, name in CLASSES.items():
        one = _Count()
        for pred, truth, where in parts:
            p, q = ([e for e in plays if e.type == kind and intervals.contains(where, e.t)] for plays in (pred, truth))
            one.add(p, q, tol)
            everything.add(p, q, tol)
        rows.append({"acción": name, **one.row()})
    return [*rows, {"acción": "Todas", **everything.row()}]


class _Count:
    def __init__(self) -> None:
        self.true = self.proposed = self.hits = self.twins = 0
        self.errors: list[float] = []
        self.same = {"side": [0, 0], "number": [0, 0], "outcome": [0, 0]}

    def add(self, p: list[Play], q: list[Play], tol: float) -> None:
        pairs = pair([e.t for e in p], [e.t for e in q], tol)
        used = {i for i, _ in pairs}
        self.true, self.proposed, self.hits = self.true + len(q), self.proposed + len(p), self.hits + len(pairs)
        self.twins += sum(1 for i, e in enumerate(p) if i not in used and any(abs(e.t - q[j].t) <= tol + EPS for _, j in pairs))
        self.errors += [abs(p[i].t - q[j].t) for i, j in pairs]
        for key, count in self.same.items():
            for i, j in pairs:
                mine, real_one = getattr(p[i], key), getattr(q[j], key)
                # Un dorsal sin equipo no dice quién es: dos rivales pueden llevar el mismo.
                if mine is not None and real_one is not None and (key != "number" or (p[i].side and q[j].side)):
                    count[1] += 1
                    count[0] += mine == real_one and (key != "number" or p[i].side == q[j].side)

    def row(self) -> dict[str, Any]:
        n = self.hits
        return {"reales": self.true, "propuestas": self.proposed, "aciertos": n, "falsas": self.proposed - n, "sin proponer": self.true - n, "duplicadas": self.twins,
                "precisión": _ratio(n, self.proposed), "exhaustividad": _ratio(n, self.true), "F1": _ratio(2 * n, self.proposed + self.true),
                "error mediano s": round(float(np.median(self.errors)), 2) if n else None, "error p90 s": round(float(np.percentile(self.errors, 90)), 2) if n else None,
                "equipo": _of(*self.same["side"]), "dorsal": _of(*self.same["number"]), "resultado": _of(*self.same["outcome"]),
                "aviso": None if self.true >= FEW else f"menos de {FEW}: no saques conclusiones" if self.true else "no hay ninguna anotada"}


def _ratio(a: float, b: float) -> float | None:
    return round(a / b, 3) if b else None


def _of(k: int, n: int) -> str | None:
    return f"{k}/{n}" if n else None


# ── Identidad y balón ────────────────────────────────────────────────────────────────────────


def score_identity(stills: list[tuple[Still, list[str], np.ndarray]], where: list[Interval]) -> dict[str, Any]:
    """`stills`: cada fotograma de referencia con las pistas que hay en él y sus cajas (x0, y0, x1, y1 en píxeles)."""
    shared: dict[tuple[str, str], int] = {}
    n_true = n_pred = followed = jumps = breaks = 0
    owner: dict[str, str] = {}
    last: dict[str, str] = {}
    times = []
    for still, ids, boxes in sorted(stills, key=lambda s: s[0].t):
        known = [p for p in still.people if p.who]
        if not known:
            continue
        times.append(still.t)
        overlap = real._iou(np.array([p.box for p in still.people], float).reshape(-1, 4), boxes)
        r, c = linear_sum_assignment(-overlap)
        pairs = [(still.people[i].who, int(j)) for i, j in zip(r, c, strict=True) if overlap[i, j] >= real.IOU_OK]
        used = {j for _, j in pairs}
        aside = real._iou(boxes, np.array(still.aside, float).reshape(-1, 4)).max(1, initial=0.0) >= real.IOU_SAME
        # Una caja sobre alguien sin identificar, o sobre lo que se apartó, no suma ni resta.
        n_pred += sum(1 for who, _ in pairs if who) + sum(1 for j in range(len(boxes)) if j not in used and not aside[j])
        n_true += len(known)
        for who, j in pairs:
            if not who:
                continue
            track = ids[j]
            followed += 1
            shared[who, track] = shared.get((who, track), 0) + 1
            jumps += owner.get(track, who) != who
            breaks += last.get(who, track) != track
            owner[track], last[who] = who, track
    people, tracks = sorted({w for w, _ in shared}), sorted({t for _, t in shared})
    grid = np.array([[shared.get((w, t), 0) for t in tracks] for w in people], int).reshape(len(people), len(tracks))
    r, c = linear_sum_assignment(-grid)
    right = int(grid[r, c].sum())
    minutes = intervals.total(intervals.intersect(where, [(times[0], times[-1])])) / 60 if len(times) > 1 else 0
    return {"fotogramas con identidad": len(times), "apariciones": n_true, "seguidas": followed, "bien asociadas": right, "% bien asociado": _percent(right, n_true),
            "IDF1": _ratio(2 * right, n_true + n_pred), "saltos a otra persona": jumps if minutes else None, "saltos por min": round(jumps / minutes, 2) if minutes else None,
            "cortes de pista": breaks if minutes else None}


def _percent(a: float, b: float) -> float | None:
    return round(100 * a / b, 1) if b else None


# ── Analizar un tramo ────────────────────────────────────────────────────────────────────────


def facts(path: Path) -> dict[str, Any]:
    """Lo que hay que saber del archivo para leer su anotación."""
    if not path.is_file():
        raise AppError("video_no_encontrado", f"No encuentro el vídeo {path}.")
    info, stat = probe.inspect(path), path.stat()
    if not info["probe"]["declared_duration_s"]:
        raise AppError("video_sin_duracion", "El vídeo no dice cuánto dura. Conviértelo a MP4 y vuelve a probar.")
    return {**info, "duration_s": info["probe"]["declared_duration_s"], "sha256": service._fingerprint(path, stat.st_size, stat.st_mtime_ns)}


def variant(name: str) -> tuple[str, dict[str, bool]]:
    """`rapido+ventanas` → el perfil y lo que se prueba además."""
    profile, *extra = name.split("+")
    return profile, {profiles.TRIALS.get(x, x): True for x in extra}


class _Bench:
    """El tramo de un vídeo analizado con un perfil en una carpeta desechable. El original se lee donde está y no se copia."""

    def __init__(self, path: Path, info: dict[str, Any], note: Annotation, stretch: Stretch, profile: str):
        self.stretch, self.info, self.lab = stretch, info, Lab()
        self.players: dict[tuple[str, int], str] = {}
        try:
            self._analyse(path, note, profile)
        except BaseException:
            self.lab.close()
            raise

    def _analyse(self, path: Path, note: Annotation, profile: str) -> None:
        conn = self.conn = self.lab.conn
        self.teams = {side: db.insert(conn, "teams", {"project_id": self.lab.project, "name": note.teams[side][0], "color_primary": note.teams[side][1], "is_own": side == "local"})["id"] for side in SIDES}
        self.match = db.insert(conn, "matches", {"project_id": self.lab.project, "title": "medida", "home_team_id": self.teams["local"], "away_team_id": self.teams["visitante"], "own_side": "home"})["id"]
        asset = service.register_asset(conn, self.lab.settings, self.match, path, filename=f"video{path.suffix}", storage="linked")
        # Para analizar basta el original: la copia de reproducción de un partido entero tardaría más que la medida.
        conn.execute("DELETE FROM jobs WHERE asset_id=?", (asset["id"],))
        self.asset = db.update(conn, "video_assets", asset["id"], {"status": "ready", "sha256": self.info["sha256"], "duration_s": self.info["duration_s"]})
        began = time.perf_counter()
        profile, trials = variant(profile)
        self._job("tracking", profile=profile, config=trials, t_start=self.stretch.a, t_end=self.stretch.b)
        self.run = paths.active_run(conn, self.asset["id"])
        self._job("proposals", t_start=self.stretch.a, t_end=self.stretch.b)
        self.compute_s = time.perf_counter() - began

    def __enter__(self) -> _Bench:
        return self

    def __exit__(self, *_: object) -> None:
        self.lab.close()

    def _job(self, kind: str, **payload: Any) -> None:
        core.enqueue(self.conn, kind, {"asset_id": self.asset["id"], **payload}, match_id=self.match, asset_id=self.asset["id"])
        try:
            self.lab.run("analysis")
        except RuntimeError as exc:
            raise AppError("analisis_fallido", f"El tramo «{self.stretch.name}» no se ha podido analizar: {exc}") from exc

    def plays(self) -> list[Play]:
        side = {v: k for k, v in self.teams.items()}
        number = {v: k[1] for k, v in self.players.items()}
        return [Play(e["type"], e["t"], e["outcome"], side.get(e["team_id"]), number.get(e["player_id"]))
                for e in db.rows(self.conn, "SELECT type, t, outcome, team_id, player_id FROM events WHERE source='auto' ORDER BY t")]

    def seen(self, still: Still) -> tuple[Still, list[str], np.ndarray]:
        """Las personas seguidas en el fotograma analizado más cercano al anotado."""
        ids, boxes = self._at(still.t, "cls<>'ball'")
        return still, ids, boxes

    def _at(self, t: float, which: str) -> tuple[list[str], np.ndarray]:
        found = [r["id"] for r in db.rows(self.conn, f"SELECT id FROM tracks WHERE run_id=? AND excluded=0 AND {which} AND t_start<=? AND t_end>=?", (self.run["id"], t + NEAR_FRAME_S, t - NEAR_FRAME_S))]
        ids, boxes = [], []
        for id_, s in smp.read_tracks(self.conn, found, t - NEAR_FRAME_S, t + NEAR_FRAME_S).items():
            q = s[np.abs(s["t"] - t).argmin()]
            if q["flags"] & smp.INTERPOLATED and which == "cls='ball'":
                continue
            ids.append(id_)
            boxes.append((q["x"], q["y"], q["x"] + q["w"], q["y"] + q["h"]))
        return ids, np.array(boxes, float).reshape(-1, 4) * np.tile((self.info["width"], self.info["height"]), 2)

    def ball(self, stills: list[Still], where: list[Interval]) -> dict[str, Any]:
        """Cuánto rato se ve un balón y, en los fotogramas de referencia, si es el balón."""
        gap = paths.limits(self.conn, self.match)["track_max_gap_s"]
        followed, observable = intervals.total(intervals.intersect(summary.ball_seen(self.conn, self.run["id"], gap), where)), intervals.total(where)
        right = shown = invented = absent = 0
        for still in stills:
            if still.ball == "dudoso":
                continue
            boxes = self._at(still.t, "cls='ball'")[1]
            if still.ball_xy:
                centres = (boxes[:, :2] + boxes[:, 2:]) / 2
                shown += 1
                right += bool((np.hypot(*(centres - still.ball_xy).T) <= real.BALL_PX * self.info["width"] / 1920).any())
            else:
                absent += 1
                invented += bool(len(boxes))
        return {"balón seguido s": round(followed, 1), "% del tiempo": _percent(followed, observable), "balón bien situado": _of(right, shown), "balón inventado": _of(invented, absent)}

    def point_out(self, stills: list[Still]) -> int:
        """Señala quién es cada persona con dorsal de los fotogramas de referencia, como se haría en la aplicación, y vuelve a proponer. Devuelve cuántas pistas."""
        hits: dict[str, list[tuple[float, tuple[str, int]]]] = {}
        for still in stills:
            _, ids, boxes = self.seen(still)
            overlap = real._iou(np.array([p.box for p in still.people], float).reshape(-1, 4), boxes)
            for i, j in zip(*linear_sum_assignment(-overlap), strict=True):
                p = still.people[i]
                if overlap[i, j] >= real.IOU_OK and p.side in SIDES and p.number is not None:
                    hits.setdefault(ids[j], []).append((still.t, (p.side, p.number)))
        for track_id, found in hits.items():
            tr = db.get(self.conn, "tracks", track_id)
            edges = [tr["t_start"], *((a[0] + b[0]) / 2 for a, b in zip(found, found[1:], strict=False)), tr["t_end"]]     # si es otro en el siguiente fotograma, cambia a mitad de camino
            for (_, who), a, b in zip(found, edges[:-1], edges[1:], strict=True):
                if b > a:
                    db.insert(self.conn, "identity_links", {"match_id": self.match, "track_id": track_id, "asset_id": self.asset["id"], "player_id": self._player(*who),
                                                            "t_start": a, "t_end": b, "status": "confirmed", "source": "user"})
        if hits:
            self.conn.execute("DELETE FROM events WHERE source='auto'")
            self._job("proposals", t_start=self.stretch.a, t_end=self.stretch.b)
        return len(hits)

    def _player(self, side: str, number: int) -> str:
        if (side, number) not in self.players:
            player = db.insert(self.conn, "players", {"project_id": self.lab.project, "team_id": self.teams[side], "name": f"{side} {number}"})["id"]
            db.insert(self.conn, "participations", {"match_id": self.match, "player_id": player, "team_id": self.teams[side], "number": number})
            self.players[side, number] = player
        return self.players[side, number]


# ── Medir ────────────────────────────────────────────────────────────────────────────────────


def measure(path: Path, note: Annotation, info: dict[str, Any], names: list[str], tol: float) -> dict[str, Any]:
    out: dict[str, list[dict[str, Any]]] = {"deteccion": [], "seguimiento": [], "jugadas": []}
    for name in names:
        if variant(name)[0] not in {variant(x)[0] for x in names[:names.index(name)]}:      # en un fotograma suelto no hay rastro que seguir: es la misma cuenta
            out["deteccion"] += _detection(path, note, info, variant(name)[0])
        plain: list[_Part] = []
        named: list[_Part] = []
        for s in note.stretches:
            print(f"· {s.name}, con el perfil {name}…", flush=True)
            where, stills, truth = note.observable(s), [f for f in note.stills if note.holds(s, f.t)], [e for e in note.plays if note.holds(s, e.t)]
            place = {"tramo": s.name, "perfil": name}
            with _Bench(path, info, note, s, name) as b:
                seen_by_hand = [t for t, profile in note.jumps if profile == name and note.holds(s, t)]
                out["seguimiento"].append({**place, "observable s": round(intervals.total(where), 1), **b.ball(stills, where), **score_identity([b.seen(f) for f in stills], where),
                                           "saltos vistos a mano": len(seen_by_hand) or None, "min de cálculo por minuto": round(b.compute_s / (s.b - s.a), 2)})
                plain.append(([e for e in b.plays() if note.holds(s, e.t)], truth, where))
                b.point_out(stills)
                named.append(([e for e in b.plays() if note.holds(s, e.t)], truth, where))
            out["jugadas"] += [{**place, **row} for row in _with_numbers(plain[-1:], named[-1:], tol)]
        if len(plain) > 1:
            out["jugadas"] += [{"tramo": "Todos los tramos", "perfil": name, **row} for row in _with_numbers(plain, named, tol)]
    return out


def _with_numbers(plain: list[_Part], named: list[_Part], tol: float) -> list[dict[str, Any]]:
    """Las cifras de lo que se propone sin ayuda, con los dorsales de la pasada en que ya se ha señalado a la gente."""
    return [{**row, "dorsal": again["dorsal"]} for row, again in zip(score_plays(plain, tol), score_plays(named, tol), strict=True)]


def _detection(path: Path, note: Annotation, info: dict[str, Any], name: str) -> list[dict[str, Any]]:
    if not note.stills:
        return []
    total: dict[str, int] = {}
    found = real._detect(path, [f.t for f in note.stills], name, info)
    for still, dets in zip(note.stills, found, strict=True):
        for k, v in real.score_frame(still.note(), dets, info["width"], info["height"]).items():
            total[k] = total.get(k, 0) + v
    seen, people, others = total["vistas"], total["personas"], total["otras"]
    return [{"perfil": name, "fotogramas": len(note.stills), "personas": people, "vistas": seen, "otras cajas": others, "precisión": _ratio(seen, seen + others), "exhaustividad": _ratio(seen, people),
             "balón visto": _of(total["balon_visto"], total["balon"]), "balones falsos por fotograma": round(total["balon_falso"] / total["balon_claro"], 1) if total["balon_claro"] else None}]


# ── A mano frente a asistido ─────────────────────────────────────────────────────────────────


def compare_work(note: Annotation, tol: float) -> tuple[list[dict[str, Any]], list[str]]:
    """Una fila por pasada, con lo que quedó bien etiquetado, y qué se puede decir de cada tramo. Más rápido con menos acciones no es un ahorro."""
    rows, said = [], []
    scored: dict[str, dict[str, list[tuple[Pass, dict[str, Any]]]]] = {}
    for w in sorted(note.passes, key=lambda w: (w.stretch.a, w.order or 0, w.mode)):
        done, truth = ([e for e in plays if note.holds(w.stretch, e.t)] for plays in (w.plays or [], note.plays))
        got = score_plays([(done, truth, note.observable(w.stretch))], tol)[-1]
        rows.append({"tramo": w.stretch.name, "modo": w.mode, "orden": w.order, "minutos de trabajo": w.minutes, "clics": w.clicks, "minutos de cálculo": w.compute_min, "acciones de referencia": got["reales"],
                     "válidas": got["aciertos"], "sin etiquetar": got["sin proponer"], "de más": got["falsas"], "equipo": got["equipo"], "dorsal": got["dorsal"],
                     "válidas por minuto": round(got["aciertos"] / w.minutes, 2)})
        scored.setdefault(w.stretch.name, {}).setdefault(w.mode, []).append((w, got))
    first = set()
    for name, modes in scored.items():
        if len(modes) < 2:
            said.append(f"{name}: solo hay pasadas en modo {next(iter(modes))}. Falta la otra para comparar.")
            continue
        if any(len(v) > 1 for v in modes.values()):
            said.append(f"{name}: hay varias pasadas del mismo modo. Se compara la primera de cada uno; las demás ya conocían el tramo.")
        (hand, by_hand), (helped, assisted) = modes["manual"][0], modes["asistido"][0]
        if not by_hand["reales"]:
            said.append(f"{name}: no hay acciones de referencia en «eventos», así que no se sabe cuántas de cada pasada son válidas.")
            continue
        said.append(f"{name}: " + _verdict(hand, by_hand, helped, assisted))
        if hand.order is None or helped.order is None or hand.order == helped.order:
            said.append(f"{name}: sin «orden» no se sabe qué pasada conocía ya el vídeo.")
        else:
            first.add("manual" if hand.order < helped.order else "asistido")
    if len(first) == 1:
        said.append(f"En todos los tramos se hizo antes la pasada en modo {next(iter(first))}: la segunda ya conocía el vídeo. Alterna el orden en otro tramo antes de sacar conclusiones.")
    return rows, said


def _verdict(hand: Pass, by_hand: dict[str, Any], helped: Pass, assisted: dict[str, Any]) -> str:
    saved, fewer, extra = hand.minutes - helped.minutes, by_hand["aciertos"] - assisted["aciertos"], assisted["falsas"] - by_hand["falsas"]
    much = f"{_es(abs(saved))} min de trabajo ({_es(100 * abs(saved) / hand.minutes, 0)} %)"
    change = f"asistido tarda {much} menos" if saved > 0 else f"asistido tarda {much} más" if saved < 0 else "las dos pasadas tardan lo mismo"
    losses = [t for n, t in ((fewer, f"deja {fewer} acciones válidas menos"), (extra, f"deja {extra} de más que no lo son")) if n > 0]
    if losses:
        return f"{change}, pero {' y '.join(losses)}. No es la misma calidad" + (": no cuenta como ahorro." if saved > 0 else ".")
    return f"{change}, con al menos las mismas acciones válidas ({assisted['aciertos']} frente a {by_hand['aciertos']})."


def _es(value: float, digits: int = 1) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


# ── Informe ──────────────────────────────────────────────────────────────────────────────────

TITLES = {"deteccion": "Detección en los fotogramas de referencia", "seguimiento": "Balón e identidad", "jugadas": "Jugadas propuestas"}


def report(data: dict[str, Any]) -> str:
    video, sample = data["video"], data["muestra"]
    out = [f"# Medida con vídeo propio: {data['id']}", "", f"Hecha el {data['fecha']} con {data['equipo']['sistema']}, {data['equipo']['nucleos']} núcleos. No la subas al repositorio.", ""]
    if data["reparto"] == "desarrollo":
        out += ["**Resultado de desarrollo.** Este vídeo se ha usado para ajustar o depurar: no dice cómo irá en un partido nuevo.", ""]
    else:
        out += ["Vídeo reservado: no se ha usado para ajustar. Si a partir de hoy se usa para depurar, cambia su «reparto» a desarrollo.", ""]
    out += [f"- Vídeo: {video['archivo']}, huella `{(video['sha256'] or 'sin calcular')[:16]}`", f"- Muestra: {sample['tramos']} tramos, {_es(sample['observable_min'])} min observables, "
            f"{sample['jugadas']} jugadas y {sample['fotogramas']} fotogramas anotados" + (f" ({sample['fotogramas_sin_anotar']} sin anotar)" if sample["fotogramas_sin_anotar"] else ""),
            f"- Tolerancia: {_es(data['tolerancia_s'])} s", *(f"- {n}" for n in data["avisos"]), ""]
    for key, title in TITLES.items():
        if rows := data.get(key):
            out += [f"## {title}", "", table(rows), ""]
    if data.get("jugadas"):
        never = [name for kind, name in CLASSES.items() if kind not in proposals.CLASSES]
        out += [*([f"La aplicación no propone {' ni '.join(never)}: ahí la exhaustividad es cero mientras no lo haga.", ""] if never else []),
                "«Dorsal» se mide en una segunda pasada con la gente de los fotogramas de referencia ya señalada; sin señalar a nadie, la aplicación no pone jugador.", ""]
    if data.get("trabajo"):
        out += ["## A mano frente a asistido", "", table(data["trabajo"]), "", *(f"- {c}" for c in data["conclusiones"]), ""]
    return "\n".join(out).rstrip() + "\n"


def private(path: Path) -> Path:
    """Ruta donde se puede escribir lo de un vídeo propio: nunca dentro del repositorio, que es público."""
    path = path.expanduser().resolve()
    data = get_settings().data_dir.resolve()
    ours = any(data.is_relative_to(ROOT / x) for x in ("datos", "data"))       # las dos que git ya ignora
    if path.is_relative_to(ROOT) and not (ours and path.is_relative_to(data)):
        raise AppError("dentro_del_repositorio", f"{path} está dentro del repositorio, que es público. Elige otra carpeta; por defecto se usa {real.folder()}.")
    return path


def main(video: Path | None, annotation: Path, names: list[str] | None = None, tol: float | None = None, output: Path | None = None) -> int:
    """Con vídeo, mide. Sin él, comprueba la anotación y compara las pasadas de trabajo."""
    tol = TOLERANCE_S if tol is None else tol
    if not 0 < tol <= 10:
        raise AppError("tolerancia_no_valida", "La tolerancia tiene que estar entre 0 y 10 segundos.")
    folder = private(output or real.folder() / "resultados")
    ready = {p["id"]: p for p in profiles.available()}
    for name in names or []:
        profile, trials = variant(name)
        if profile not in ready or not ready[profile]["available"]:
            raise AppError("perfil_no_disponible", ready[profile]["unavailable_reason"] if profile in ready else f"No existe el perfil «{profile}». Hay {', '.join(ready)}.")
        profiles.resolve(profile, trials)
    info = facts(video) if video else None
    note = anotacion.load(annotation, info)
    data: dict[str, Any] = {
        "id": note.id, "fecha": time.strftime("%Y-%m-%d %H:%M"), "equipo": hardware(), "video": note.video, "reparto": note.split, "tolerancia_s": tol, "avisos": note.notes,
        "muestra": {"tramos": len(note.stretches), "observable_min": round(sum(intervals.total(note.observable(s)) for s in note.stretches) / 60, 2), "jugadas": len(note.plays),
                    "fotogramas": len(note.stills), "fotogramas_sin_anotar": note.blank_stills}}
    if video and info:
        data |= measure(video, note, info, names or [profiles.default()], tol)
    if note.passes:
        data["trabajo"], data["conclusiones"] = compare_work(note, tol)
    text = report(data)
    print(text)
    if not video:
        print("La anotación es correcta. Para medir, añade --video.")
    if video or note.passes:
        folder.mkdir(parents=True, exist_ok=True)
        stem = folder / f"{note.id}-{time.strftime('%Y%m%d-%H%M%S')}"
        stem.with_suffix(".json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        stem.with_suffix(".md").write_text(text, encoding="utf-8")
        print(f"Guardado en {stem}.md y .json")
    return 0


# ── Plantilla ────────────────────────────────────────────────────────────────────────────────


def template(video: Path, target: Path, stretches: list[str], stills: int = 4) -> int:
    """Crea la anotación vacía y, al lado, las imágenes de los fotogramas de referencia. Un nombre sin carpeta va a la carpeta privada."""
    if not stretches:
        raise AppError("faltan_tramos", "Di al menos un tramo: --tramo \"Salida desde atrás=12:00-17:00\".")
    if not 0 <= stills <= 100:
        raise AppError("fotogramas_no_validos", "Entre 0 y 100 fotogramas de referencia por tramo.")
    target = private(target if target.parent != Path() else real.folder() / target).with_suffix(".json")
    if target.exists():
        raise AppError("ya_existe", f"{target} ya existe y no se ha tocado. Elige otro nombre.")
    info = facts(video)
    data = anotacion.blank(video.name, info, [anotacion.stretch_of(s) for s in stretches], stills)
    target.parent.mkdir(parents=True, exist_ok=True)
    if frames := data["fotogramas"]:
        folder = target.with_name(f"{target.stem}-fotogramas")
        folder.mkdir(exist_ok=True)
        for item, (t, img) in zip(frames, _images(video, info, [f["t"] for f in frames]), strict=True):
            item["t"], item["imagen"] = t, f"{folder.name}/{clock(t).replace(':', 'm').replace(',', '_')}.jpg"
            cv2.imwrite(str(target.parent / item["imagen"]), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    target.write_text(anotacion.dumps(data), encoding="utf-8")
    print(f"Plantilla en {target}" + (f", con {len(frames)} imágenes en {target.stem}-fotogramas" if frames else ""))
    print("Rellena «reparto», los colores de los equipos, los eventos y los fotogramas que quieras. Qué va en cada campo: docs/BENCHMARK.md")
    return 0


def _images(video: Path, info: dict[str, Any], times: Iterable[float]) -> Iterable[tuple[float, np.ndarray]]:
    """Cada imagen con su instante exacto: anotar cajas sobre un fotograma y compararlas con otro mediría el movimiento."""
    with FrameReader(video, info) as reader:
        for t in times:
            frame = next(iter(reader.read(t)), None)
            if frame is None:
                raise AppError("fotograma_ilegible", f"No se puede leer el vídeo en {clock(t)}. Mueve ese tramo o usa menos fotogramas.")
            yield round(frame.t, 3), frame.img
