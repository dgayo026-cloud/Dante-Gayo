"""Trabajos de visión: `cuts`, `tracking`, `proposals`, `calibration_motion` y `models` (descargar los detectores).

El seguimiento va en dos pasos. `observe` recorre el vídeo por trozos de unos 20 s y guarda lo que ve (detecciones, color y
movimiento de cámara): es casi todo el tiempo. `link` une después las detecciones de todo el rango, sin imágenes, así que ninguna
pista se parte por caer entre dos trozos.

Lo visto se conserva junto al vídeo y solo depende de él, del detector y del muestreo: cambiar las camisetas o pasar de diez minutos
a una parte entera no vuelve a mirar lo que ya se miró, y cancelar solo pierde el trozo en marcha.

Un análisis nuevo no sustituye al anterior hasta que termina bien, y nunca toca lo que la persona ha confirmado.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import sqlite3
import time
import zipfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .. import db, intervals, journal
from ..clocks import Timeline, fmt
from ..errors import AppError
from ..intervals import Interval
from ..jobs.core import Canceled, JobContext, job
from ..media import service
from . import cuts as shot_cuts
from . import profiles, teams
from . import samples as smp
from .detect import Detector
from .frames import FrameReader, source_path
from .motion import CameraMotion, Pair
from .track import CONFIGS, Tracker, TrackResult, track_ball

VERSION = 6              # súbelo si cambia el resultado con la misma configuración: invalida los análisis reutilizables
SEEN = 1                 # súbelo si cambia lo que da `observe`: obliga a mirar otra vez los vídeos
PLANTED_S, PLANTED_H = 2.0, .2     # quien en 2 s o más apenas avanza 0,2 de su altura por segundo no se mueve del sitio
CHUNK_S = 20.0
WARM_UP_S = 1.0          # al reanudar, el detector y la cámara vuelven a coger el hilo antes del trozo
_MIN_PIECE_S = .5


# ── Observar ─────────────────────────────────────────────────────────────────────────────────


@dataclass
class Observed:
    """Lo visto en un rango, fotograma a fotograma: todo lo que el seguimiento necesita saber de las imágenes."""

    t: np.ndarray            # (n,)
    shot: np.ndarray         # (n,) número de plano: si cambia entre dos fotogramas, no se pueden unir
    h: np.ndarray            # (n, 3, 3) paso desde el fotograma anterior
    quality: np.ndarray      # (n,) NaN si no hay fotograma anterior en el mismo plano
    count: np.ndarray        # (n,) detecciones de cada fotograma, seguidas en `dets` y `lab`
    dets: np.ndarray         # DETECTION
    lab: np.ndarray          # (m, 3) color de la camiseta; NaN si no se vio bien

    @classmethod
    def join(cls, parts: list[Observed]) -> Observed:
        return cls(*(np.concatenate([getattr(p, k) for p in parts]) for k in cls.__dataclass_fields__))


def observe(reader: FrameReader, detector: Detector, camera: CameraMotion, a: float, b: float, starts: np.ndarray, *,
            warm_up: bool = False, on_frame: Callable[[float], None] | None = None) -> Observed:
    """`starts`: instantes en que empieza otro plano. Con `warm_up`, mira antes un segundo del mismo plano sin guardarlo."""
    shot_of = lambda t: int(np.searchsorted(starts, t + 1e-6, side="right"))  # noqa: E731
    t0 = max(0.0, a - WARM_UP_S) if warm_up else a
    if warm_up:
        camera.reset()
        detector.reset()
    ts, shots, hs, qs, counts, dets, labs, last = [], [], [], [], [], [], [], None
    focus = getattr(detector, "focus", None)
    for f in reader.read(t0, b):
        shot = shot_of(f.t)
        if last is not None and shot != last:
            camera.reset()
            detector.reset()
        last = shot
        pair = camera.step(f.img)
        d = detector.detect(f.img)
        if focus:
            d = np.concatenate([d, focus.step(f.img, d, pair, f.t)])
        d["t"] = f.t
        people = d["cls"] != smp.BALL
        camera.mask(np.stack([d[k][people] for k in "xywh"], 1))
        if f.t < a - 1e-6:
            continue
        lab = np.full((len(d), 3), np.nan)
        lab[people] = teams.torso_colors(f.img, d[people], detector.grass)
        ts.append(f.t)
        shots.append(shot)
        hs.append(pair.h if pair else np.eye(3))
        qs.append(pair.quality if pair else np.nan)
        counts.append(len(d))
        dets.append(d)
        labs.append(lab)
        if on_frame:
            on_frame(f.t)
    return Observed(np.array(ts), np.array(shots, int), np.array(hs).reshape(-1, 3, 3), np.array(qs), np.array(counts, int),
                    np.concatenate(dets) if dets else smp.empty(smp.DETECTION), np.concatenate(labs) if labs else np.zeros((0, 3)))


def link(seen: Observed, tracker_name: str, aspect: float, *, ball: bool = True, on_progress: Callable[[float], None] | None = None) -> tuple[list[TrackResult], list[TrackResult]]:
    """(personas, balón). No necesita las imágenes: se puede repetir con otra configuración sobre lo ya observado."""
    tracker = Tracker(CONFIGS[tracker_name], aspect)
    ends = np.cumsum(seen.count)
    motions, balls, new_shot = [], [], set()
    for i, t in enumerate(seen.t):
        part = slice(ends[i] - seen.count[i], ends[i])
        d, lab = seen.dets[part], seen.lab[part]
        if i and seen.shot[i] != seen.shot[i - 1]:
            tracker.cut()
            new_shot.add(i)
        motion = Pair(seen.h[i], seen.quality[i]) if np.isfinite(seen.quality[i]) else None
        is_ball = d["cls"] == smp.BALL
        tracker.step(float(t), d[~is_ball], motion, lab[~is_ball])
        motions.append(motion)
        balls.append(d[is_ball])
        if on_progress:
            on_progress((i + 1) / len(seen.t))
    return tracker.finish(), track_ball(seen.t, balls, motions, new_shot, aspect) if ball and len(seen.t) else []


def label(seen: Observed, people: list[TrackResult], analysed_s: float, aspect: float = 16 / 9,
          kits: tuple[str | None, str | None] = (None, None)) -> tuple[list[teams.Label], list[dict[str, Any]]]:
    """Agrupa las pistas de personas por color de camiseta."""
    extreme, planted = _extremes(people), _planted(seen, people, aspect)
    info = []
    for i, p in enumerate(people):
        s = p.samples
        color = np.median(p.colors, axis=0) if len(p.colors) >= 3 else None
        info.append(teams.TrackColor(color, float(s["t"][-1] - s["t"][0]), extreme[i], bool(planted[i])))
    return teams.classify(info, analysed_s, kits)


def _planted(seen: Observed, people: list[TrackResult], aspect: float) -> np.ndarray:
    """Quién no se mueve del sitio en toda su pista, sin contar la cámara: banquillo y público, o un jugador antes del saque."""
    out = np.zeros(len(people), bool)
    n = max(1, round(1 / float(np.median(np.diff(seen.t))))) if len(seen.t) > 1 else 1      # fotogramas en un segundo
    if len(seen.t) <= n:
        return out
    # Paso de la cámara en ese segundo: de cada fotograma al que va n después.
    ok = np.isfinite(seen.quality) & np.r_[False, seen.shot[1:] == seen.shot[:-1]]
    step, fine = np.tile(np.eye(3), (len(seen.t) - n, 1, 1)), np.ones(len(seen.t) - n, bool)
    for k in range(1, n + 1):
        part = slice(k, len(seen.t) - n + k)
        step, fine = np.where(ok[part, None, None], seen.h[part], np.eye(3)) @ step, fine & ok[part]
    for i, p in enumerate(people):
        s = p.samples
        frame = np.searchsorted(seen.t, s["t"] - 1e-3)
        later = np.searchsorted(frame, frame + n)
        a = np.flatnonzero((later < len(s)) & (frame[np.minimum(later, len(s) - 1)] == frame + n))
        a = a[fine[frame[a]]]
        if len(a) < PLANTED_S * n:
            continue
        b, feet = later[a], np.c_[s["x"] + s["w"] / 2, s["y"] + s["h"]].astype(float)
        moved = np.einsum("nij,nj->ni", step[frame[a]], np.c_[feet[a], np.ones(len(a))])
        gone = np.hypot(*((feet[b] - moved[:, :2] / moved[:, 2:]) * (aspect, 1)).T) / float(np.median(s["h"]))
        out[i] = np.percentile(gone, 80) < PLANTED_H
    return out


def _extremes(people: list[TrackResult]) -> np.ndarray:
    """Fracción del tiempo que cada pista es la que está más a la izquierda o más a la derecha de la imagen."""
    if not people:
        return np.zeros(0)
    t = np.concatenate([np.round(p.samples["t"], 3) for p in people])
    x = np.concatenate([p.samples["x"] + p.samples["w"] / 2 for p in people])
    who = np.repeat(np.arange(len(people)), [len(p.samples) for p in people])
    order = np.lexsort((x, t))
    first = np.r_[True, np.diff(t[order]) > 0]
    edge = first | np.r_[first[1:], True]
    return np.bincount(who[order], edge, len(people)) / np.bincount(who, minlength=len(people))


# ── Seguimiento ──────────────────────────────────────────────────────────────────────────────


@job("tracking", lane="analysis")
def tracking(ctx: JobContext) -> dict[str, Any]:
    """payload: asset_id, profile, t_start?, t_end?, config?, replace_confirmed?"""
    conn, p = ctx.conn, ctx.payload
    asset = _ready_asset(conn, p["asset_id"])
    profile = p.get("profile") or profiles.default(ctx.settings)
    config = profiles.resolve(profile, p.get("config"))
    detector = profiles.build_detector(config, ctx.settings)     # antes que nada: si falta el modelo, no se deja nada a medias
    a, b = _range(asset, p.get("t_start"), p.get("t_end"))
    skipped = Timeline.load(conn, asset["match_id"]).blocked.get(asset["id"], [])
    ranges = intervals.subtract([(a, b)], skipped)
    if not ranges:
        raise AppError("nada_que_analizar", "Todo ese rato está marcado como descanso, repetición o excluido. Elige otro.", status=409)
    model = {k: v for k, v in detector.model.items() if k != "provider"}
    kits = teams.declared(conn, asset["match_id"])
    told = sorted(k.lower() for k in kits if k) if all(kits) else []     # deciden qué grupos son los equipos
    digest = _hash(asset["sha256"], model, config, ranges, told)
    run = _reusable(conn, asset["id"], digest)
    if run and run["status"] in ("done", "superseded"):
        ctx.measure(reused=True)
        _activate(conn, run, a, b)
        return {"run_id": run["id"], "reused": True, **_after_run(ctx, run["id"])}

    fields = {"status": "running", "t_start": a, "t_end": b, "model": detector.model}
    run = db.update(conn, "analysis_runs", run["id"], fields) if run else db.insert(conn, "analysis_runs", {
        **fields, "match_id": asset["match_id"], "asset_id": asset["id"], "kind": "tracking", "profile": profile, "config": config, "config_hash": digest})
    ctx.measure(video_s=round(intervals.total(ranges), 2), profile=profile, detector=model["name"], provider=detector.model.get("provider"),
                resolution=f"{asset['width']}x{asset['height']}", bytes_in=asset["size_bytes"])
    folder = _seen_folder(ctx, asset, model, config)
    try:
        seen, facts = _observe_all(ctx, asset, run, detector, ranges, folder)
        ctx.measure(reused=facts["resumed_chunks"] > 0)
        with ctx.stage("pistas", .9, .95, "Uniendo a cada jugador entre fotogramas"):
            people, balls = link(seen, config["tracker"], (asset["width"] or 16) / (asset["height"] or 9), ball=config["ball"], on_progress=ctx.progress)
            analysed = len(seen.t) / config["hz"]
            labels, groups = label(seen, people, analysed, (asset["width"] or 16) / (asset["height"] or 9), kits)
        with ctx.stage("guardar", .95, .99, "Guardando las pistas"):
            stats = {**facts, "ranges": [[*r] for r in ranges], "kits": told, "groups": groups, "analysed_s": round(analysed, 2), "video_s": round(intervals.total(ranges), 2),
                     **_summary(seen, people, balls, config["hz"])}
            _store_tracks(ctx, asset, run["id"], people, labels, balls)
            db.update(conn, "analysis_runs", run["id"], {"status": "done", "stats": stats})
    except Canceled:
        db.update(conn, "analysis_runs", run["id"], {"status": "canceled"})
        raise
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        db.update(conn, "analysis_runs", run["id"], {"status": "error"})
        raise
    _activate(conn, db.get(conn, "analysis_runs", run["id"]), a, b)
    for old in folder.parent.iterdir():     # una versión anterior guardaba aquí lo de cada análisis a medias
        if not old.name.startswith("visto-"):
            shutil.rmtree(old, ignore_errors=True)
    return {"run_id": run["id"], "reused": False, "tracks": len(people), "ball_tracks": len(balls), **_after_run(ctx, run["id"])}


def _ready_asset(conn: sqlite3.Connection, asset_id: str) -> db.Row:
    asset = db.get(conn, "video_assets", asset_id)
    if asset["status"] not in ("ready", "partial") or not asset["duration_s"]:
        raise AppError("video_no_preparado", "El vídeo todavía no está preparado. Espera a que termine la importación y vuelve a probar.", {"status": asset["status"]}, status=409)
    return asset


def _range(asset: db.Row, t_start: float | None, t_end: float | None) -> Interval:
    end = min(asset["duration_s"], asset["usable_until_s"] or asset["duration_s"])
    a, b = max(0.0, float(t_start or 0.0)), min(end, float(t_end if t_end is not None else end))
    if b - a < 1.0:
        raise AppError("rango_no_valido", "Elige al menos un segundo de vídeo dentro de su duración.", {"t_start": t_start, "t_end": t_end}, status=422)
    return a, b


def _hash(*parts: Any) -> str:
    return hashlib.sha256(json.dumps([VERSION, *parts], sort_keys=True).encode()).hexdigest()


def _seen_folder(ctx: JobContext, asset: db.Row, model: dict[str, Any], config: dict[str, Any]) -> Path:
    key = json.dumps([SEEN, asset["sha256"], model, {k: v for k, v in config.items() if k != "tracker"}], sort_keys=True)
    return service.home(ctx.settings, asset) / "analisis" / f"visto-{hashlib.sha256(key.encode()).hexdigest()[:16]}"


def _reusable(conn: sqlite3.Connection, asset_id: str, digest: str) -> db.Row | None:
    """Un análisis igual ya hecho, o a medias. Si parte de sus pistas pasó a otro posterior, vale ese mientras siga activo y se hiciera
    de la misma manera: con otro perfil o con otras camisetas en medio, ya no es lo que se pide y se rehace con lo que hay visto."""
    run = db.one(conn, """SELECT * FROM analysis_runs WHERE asset_id=? AND kind='tracking' AND config_hash=?
        ORDER BY is_active DESC, status IN ('done','superseded') DESC, created_at DESC LIMIT 1""", (asset_id, digest))
    if run is None or not run["stats"].get("absorbed_by"):
        return run
    made = lambda r: (r["config"], {k: v for k, v in r["model"].items() if k != "provider"}, r["stats"].get("kits"))  # noqa: E731
    how = made(run)
    while run and (heir := run["stats"].get("absorbed_by")):
        run = db.find(conn, "analysis_runs", heir)
        if run and made(run) != how:
            return None
    return run if run and run["is_active"] else None


def _observe_all(ctx: JobContext, asset: db.Row, run: db.Row, detector: Detector, ranges: list[Interval], folder: Path) -> tuple[Observed, dict[str, Any]]:
    """Recorre los trozos que falten. Cada uno se guarda al terminarlo, así que cancelar o un apagón solo pierde el actual."""
    config, path = run["config"], source_path(asset, ctx.settings)
    pieces = [piece for r in ranges for piece in _pieces(*r)]
    total, written = intervals.total(ranges), ctx.meter.data.get("bytes_out", 0)
    ctx.measure(bytes_out=written)
    ctx.meter.expect("deteccion", sum(b - a for a, b in pieces if not _piece_file(folder, a, b).exists()))
    with ctx.stage("planos", 0, .03, "Buscando cambios de plano"):
        found = _known_cuts(ctx, asset, run["t_start"], run["t_end"], path)
        starts = np.array(sorted({*found, *(r[0] for r in ranges)}))
        parts = [_load_piece(folder, a, b, starts) for a, b in pieces]
    folder.mkdir(parents=True, exist_ok=True)
    resumed, todo = sum(p is not None for p in parts), [(i, *pieces[i]) for i, p in enumerate(parts) if p is None]
    camera, follows, left = CameraMotion(), None, sum(b - a for _, a, b in todo)

    def tell(more: float, force: bool = False) -> None:
        seen_s = total - left + more
        ctx.progress(seen_s / total, f"Buscando jugadores y balón: {fmt(seen_s)} de {fmt(total)}", force)
    with ctx.stage("deteccion", .03, .9, "Buscando jugadores y balón"), \
            FrameReader(path, asset, hz=config["hz"], max_width=config["max_width"], check=ctx.check) as reader:
        if resumed:
            tell(0.0, force=True)       # lo ya visto cuenta como hecho antes de empezar: si contara al pasar por ello, parecería que se va muy deprisa
        for i, a, b in todo:
            began = time.monotonic()
            piece = observe(reader, detector, camera, a, b, starts, warm_up=follows != a, on_frame=lambda t, a=a: tell(t - a))
            parts[i] = piece, time.monotonic() - began
            written += _save_piece(folder, a, b, starts, *parts[i])
            follows, left = b, left - (b - a)
            ctx.meter.expect("deteccion", left)
            ctx.measure(bytes_out=written)
        errors = reader.errors
    seen = Observed.join([p for p, _ in parts])
    if not len(seen.t):
        raise AppError("video_ilegible", "No se ha podido leer ningún fotograma en ese rato del vídeo. Prueba con otro, o vuelve a importarlo.")
    return seen, {"cuts": [float(c) for c in found], "compute_s": round(sum(s for _, s in parts), 2), "decode_errors": errors, "resumed_chunks": resumed}


def _pieces(a: float, b: float) -> list[Interval]:
    """Los cortes caen en múltiplos de CHUNK_S del vídeo, para que dos rangos distintos compartan los trozos de dentro."""
    inner = [CHUNK_S * i for i in range(math.ceil(a / CHUNK_S), math.ceil(b / CHUNK_S)) if CHUNK_S * i - a > CHUNK_S / 4 and b - CHUNK_S * i > CHUNK_S / 4]
    edges = [a, *inner, b]
    return list(zip(edges, edges[1:], strict=False))


def _piece_file(folder: Path, a: float, b: float) -> Path:
    return folder / f"{round(a * 1000)}-{round(b * 1000)}.npz"


def _breaks(starts: np.ndarray, a: float, b: float) -> np.ndarray:
    """Dónde empieza otro plano dentro del trozo, también en su primer instante: ahí la cámara no se compara con lo anterior."""
    return starts[(starts > a - 1e-3) & (starts < b - 1e-3)]


def _save_piece(folder: Path, a: float, b: float, starts: np.ndarray, piece: Observed, spent: float) -> int:
    """Lo guarda y dice cuánto ocupa."""
    target = _piece_file(folder, a, b)
    part = target.with_suffix(".part.npz")
    np.savez_compressed(part, t=piece.t, h=piece.h, quality=piece.quality, count=piece.count, dets=piece.dets, lab=piece.lab.astype(np.float32),
                        breaks=_breaks(starts, a, b), spent=spent)
    os.replace(part, target)
    return target.stat().st_size


def _load_piece(folder: Path, a: float, b: float, starts: np.ndarray) -> tuple[Observed, float] | None:
    try:
        with np.load(_piece_file(folder, a, b)) as z:
            if not np.array_equal(z["breaks"], _breaks(starts, a, b)):
                return None     # se miró con otros planos, o era el principio de otro rango
            t = z["t"]
            return Observed(t, np.searchsorted(starts, t + 1e-6, side="right"), z["h"], z["quality"], z["count"], z["dets"], z["lab"].astype(float)), float(z["spent"])
    except (OSError, ValueError, KeyError, zipfile.BadZipFile):
        return None     # no está, o quedó a medias: se repite ese trozo


def _known_cuts(ctx: JobContext, asset: db.Row, a: float, b: float, path: Path) -> list[float]:
    run = db.one(ctx.conn, """SELECT stats FROM analysis_runs WHERE asset_id=? AND kind='cuts' AND status='done' AND is_active=1 AND t_start<=? AND t_end>=?
        AND json_extract(model, '$.version')=? ORDER BY created_at DESC LIMIT 1""", (asset["id"], a + 1e-3, b - 1e-3, str(VERSION)))
    found = run["stats"]["cuts"] if run else shot_cuts.analyze(path, asset, a, b, check=ctx.check, on_progress=ctx.progress).cuts
    return [c for c in found if a <= c < b]


def _summary(seen: Observed, people: list[TrackResult], balls: list[TrackResult], hz: float) -> dict[str, Any]:
    reasons: dict[str, int] = {}
    for p in people:
        reasons[p.end_reason] = reasons.get(p.end_reason, 0) + 1
    ball_s = sum(p.n_observed for p in balls) / hz
    return {"frames": len(seen.t), "detections": len(seen.dets), "tracks": len(people), "ball_tracks": len(balls), "end_reasons": reasons,
            "people_per_frame": round(sum(p.n_observed for p in people) / len(seen.t), 2), "ball_visible_share": round(min(1.0, ball_s * hz / len(seen.t)), 4)}


def _store_tracks(ctx: JobContext, asset: db.Row, run_id: str, people: list[TrackResult], labels: list[teams.Label], balls: list[TrackResult]) -> None:
    conn = ctx.conn
    conn.execute("DELETE FROM tracks WHERE run_id=?", (run_id,))     # restos de un intento que se cortó al guardar
    items = [*zip(people, labels, strict=True), *((b, teams.Label("ball", None, None, None)) for b in balls)]
    for i in range(0, len(items), 100):
        with db.tx(conn):    # por tandas: una sola transacción larga dejaría esperando a quien esté editando
            for track, lab in items[i:i + 100]:
                s = track.samples
                seen = s["flags"] & smp.INTERPOLATED == 0
                rgb = teams.lab_to_rgb(np.median(track.colors, axis=0)) if len(track.colors) >= 3 else None
                row = db.insert(conn, "tracks", {
                    "run_id": run_id, "match_id": asset["match_id"], "asset_id": asset["id"], "cls": lab.cls, "t_start": float(s["t"][0]), "t_end": float(s["t"][-1]),
                    "n": len(s), "mean_conf": round(float(s["conf"][seen].mean()), 3), "team_conf": lab.conf,
                    "color": {"rgb": rgb, "cluster": -1 if lab.cluster is None else lab.cluster} if rgb else None,
                    "start_reason": track.start_reason, "end_reason": track.end_reason})
                smp.write_track(conn, row["id"], s)
        ctx.progress(min(1.0, (i + 100) / len(items)))


def _activate(conn: sqlite3.Connection, run: db.Row, a: float, b: float) -> None:
    """Pone el análisis en servicio. Si el anterior cubría además otros ratos del vídeo, esas pistas pasan al nuevo."""
    with db.tx(conn):
        run = db.get(conn, "analysis_runs", run["id"])
        for old in db.rows(conn, "SELECT * FROM analysis_runs WHERE asset_id=? AND kind='tracking' AND is_active=1 AND id<>?", (run["asset_id"], run["id"])):
            shift = 1 + max((g["cluster"] for groups in teams.families(run["stats"]) for g in groups), default=-1)
            kept = _absorb(conn, old, run["id"], a, b, shift)
            patch: dict[str, Any] = {"is_active": False, "status": "superseded"}
            if kept:
                patch["stats"] = {**old["stats"], "absorbed_by": run["id"]}
                outside = intervals.subtract([tuple(r) for r in old["stats"].get("ranges", [[old["t_start"], old["t_end"]]])], [(a, b)])
                ranges = intervals.union([*outside, *(tuple(r) for r in run["stats"]["ranges"])])
                inherited = [*(run["stats"].get("inherited_groups") or []), *([{**g, "cluster": g["cluster"] + shift} for g in groups] for groups in teams.families(old["stats"]) if groups)]
                run = db.update(conn, "analysis_runs", run["id"], {"t_start": min(run["t_start"], old["t_start"]), "t_end": max(run["t_end"], old["t_end"]),
                                                                   "stats": {**run["stats"], "ranges": [[*r] for r in ranges], "inherited_groups": inherited}})
            db.update(conn, "analysis_runs", old["id"], patch)
        db.update(conn, "analysis_runs", run["id"], {"is_active": True, "status": "done"})
        journal.bump(conn, run["match_id"])


def _absorb(conn: sqlite3.Connection, old: db.Row, run_id: str, a: float, b: float, shift: int) -> int:
    """Pasa al análisis nuevo las pistas del anterior que quedan fuera de [a, b). Las que cruzan el borde se recortan, salvo que
    la persona las haya confirmado: esas se quedan enteras donde están y se siguen viendo.

    Su grupo de color se corre `shift` puestos: el grupo 0 de un análisis puede ser el equipo contrario al grupo 0 de otro."""
    n = 0
    confirmed = {r["track_id"] for r in db.rows(conn, "SELECT track_id FROM identity_links WHERE asset_id=? AND status='confirmed'", (old["asset_id"],))}
    for tr in db.rows(conn, "SELECT * FROM tracks WHERE run_id=? AND (t_start<? OR t_end>=?)", (old["id"], a, b)):
        color = tr["color"] and {**tr["color"], "cluster": tr["color"]["cluster"] + shift if tr["color"]["cluster"] >= 0 else -1}
        if tr["t_end"] < a or tr["t_start"] >= b:
            db.update(conn, "tracks", tr["id"], {"run_id": run_id, "color": color})
            n += 1
            continue
        if tr["id"] in confirmed:
            continue
        s = smp.read_track(conn, tr["id"])
        for piece, reasons in ((s[s["t"] < a], {"end_reason": "end"}), (s[s["t"] >= b], {"start_reason": "start"})):
            if len(piece) < 2 or piece["t"][-1] - piece["t"][0] < _MIN_PIECE_S:
                continue
            row = db.insert(conn, "tracks", {**{k: tr[k] for k in ("match_id", "asset_id", "cls", "mean_conf", "team_id", "team_conf", "start_reason", "end_reason", "excluded")},
                                             **reasons, "color": color, "run_id": run_id, "t_start": float(piece["t"][0]), "t_end": float(piece["t"][-1]), "n": len(piece)})
            smp.write_track(conn, row["id"], piece)
            n += 1
    return n


def _after_run(ctx: JobContext, run_id: str) -> dict[str, Any]:
    from ..domain import locations
    from . import identity
    conn = ctx.conn
    with ctx.stage("identidad", .99, 1, "Proponiendo quién es cada uno"):
        mapping = teams.remap(conn, run_id)
        identities = identity.propose_after_run(conn, run_id, replace_confirmed=bool(ctx.payload.get("replace_confirmed")))
        run = db.get(conn, "analysis_runs", run_id)
        located = locations.refresh(conn, run["match_id"], run["asset_id"])
        return {"teams_assigned": len(set(mapping.values())), "identity": identities, "events_located": located, "review_items": _rebuild_review(ctx)}


def _rebuild_review(ctx: JobContext) -> int:
    from . import review
    return review.rebuild(ctx.conn, db.get(ctx.conn, "video_assets", ctx.payload["asset_id"])["match_id"], check=ctx.check)


# ── Planos ───────────────────────────────────────────────────────────────────────────────────


@job("cuts", lane="cuts")
def cuts(ctx: JobContext) -> dict[str, Any]:
    """payload: asset_id, force?. Busca cortes y propone tramos en todo el vídeo."""
    conn = ctx.conn
    asset = _ready_asset(conn, ctx.payload["asset_id"])
    a, b = _range(asset, None, None)
    config = asdict(shot_cuts.CutConfig())
    digest = _hash(asset["sha256"], "cuts", config, [a, b])
    ctx.measure(video_s=round(b - a, 2), resolution=f"{asset['width']}x{asset['height']}", bytes_in=asset["size_bytes"])
    old = db.one(conn, "SELECT * FROM analysis_runs WHERE asset_id=? AND kind='cuts' AND config_hash=? AND status='done' AND is_active=1", (asset["id"], digest))
    if old and not ctx.payload.get("force"):
        ctx.measure(reused=True)
        return {"run_id": old["id"], "reused": True}
    with ctx.stage("planos", 0, .98, "Buscando cambios de plano y ratos sin campo"):
        began = time.monotonic()
        shots = shot_cuts.analyze(source_path(asset, ctx.settings), asset, a, b, check=ctx.check, on_progress=ctx.progress)
    with db.tx(conn):
        conn.execute("UPDATE analysis_runs SET is_active=0, status='superseded' WHERE asset_id=? AND kind='cuts' AND is_active=1", (asset["id"],))
        proposed = shot_cuts.store_segments(conn, asset, shots.segments, a, b)
        run = db.insert(conn, "analysis_runs", {
            "match_id": asset["match_id"], "asset_id": asset["id"], "kind": "cuts", "profile": "planos", "config": config, "config_hash": digest,
            "model": {"name": "Histograma y estructura (sin modelo)", "version": str(VERSION), "source": "Entre Líneas", "license": "La del proyecto"},
            "t_start": a, "t_end": b, "status": "done", "is_active": True,
            "stats": {"cuts": shots.cuts, "segments": proposed, "field_share": shots.field_share, "compute_s": round(time.monotonic() - began, 2), "video_s": round(b - a, 2)}})
        journal.bump(conn, asset["match_id"])
    _rebuild_review(ctx)
    return {"run_id": run["id"], "reused": False, "cuts": len(shots.cuts), "segments": proposed}


# ── Propuestas y calibración ─────────────────────────────────────────────────────────────────


@job("proposals", lane="analysis")
def proposals(ctx: JobContext) -> dict[str, Any]:
    """payload: asset_id, t_start?, t_end?"""
    from . import proposals as finder
    p = ctx.payload
    with ctx.stage("propuestas", 0, .95, "Buscando toques, pases y pérdidas"):
        out = finder.run(ctx.conn, p["asset_id"], t_start=p.get("t_start"), t_end=p.get("t_end"), check=ctx.check, on_progress=ctx.progress)
    with ctx.stage("revision", .95, 1, "Preparando la bandeja de revisión"):
        return {**out, "review_items": _rebuild_review(ctx)}


@job("calibration_motion", lane="analysis")
def calibration_motion(ctx: JobContext) -> dict[str, Any]:
    """payload: calibration_id"""
    from . import calibration
    with ctx.stage("camara", 0, 1, "Siguiendo el movimiento de la cámara"):
        return calibration.run_motion(ctx.conn, ctx.settings, ctx.payload["calibration_id"], check=ctx.check, on_progress=ctx.progress)


@job("models", lane="media")
def download_models(ctx: JobContext) -> dict[str, Any]:
    """Descarga y verifica los detectores que falten. Cancelar o fallar no deja archivos a medias."""
    from . import models
    missing = [m for m in models.MODELS.values() if not models.is_installed(m.id, ctx.settings)]
    total, done = sum(m.size_bytes for m in missing) or 1, 0
    for m in missing:
        with ctx.stage(m.id, done / total, (done + m.size_bytes) / total, f"Descargando {m.name}"):
            models.download(m.id, ctx.settings, on_progress=ctx.progress, check=ctx.check)
        done += m.size_bytes
    return {"installed": [m.id for m in missing]}
