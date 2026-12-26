"""Ruta de un jugador en el vídeo y en el campo, a partir de sus asociaciones confirmadas.

* Una ruta es la unión de sus asociaciones `confirmed` de cualquier análisis, recortada al rango de cada una. Si dos
  se pisan (dos análisis del mismo tramo), en cada instante vale la confirmada más tarde y nada se cuenta dos veces.
* Tres tiempos, cada uno contenido en el anterior:
    - visible: identificado y seguido, con muestras separadas menos de `track_max_gap_s`, fuera de repeticiones y cortes;
    - fiable: visible, sin muestras interpoladas ni de baja calidad en ninguno de los dos extremos;
    - calibrado: fiable y con una calibración válida en ese instante.
* Lo propuesto se enseña en `spans`, pero no suma en ningún tiempo.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable
from typing import Any

import numpy as np

from .. import db, intervals
from ..clocks import Timeline
from ..intervals import EPS, Interval
from ..metrics.criteria import CriteriaDef, for_project
from . import samples as smp

PEOPLE = ("person", "player", "goalkeeper")
MIN_GAP_S = 0.2                 # por debajo es la junta entre dos tramos, no una pérdida
FEET_LIMIT = 0.995              # una caja que toca el borde inferior tiene los pies fuera de cuadro
FIELD_MARGIN_M = 5.0            # más lejos de la línea que esto es un error de proyección, no un jugador
SAME_BOX_IOU = 0.5

_VISION = "Visión y calibración"
# Umbrales de la capa de visión. `limits` usa los del proyecto cuando `metrics/criteria.py` los conoce.
CRITERIA: dict[str, CriteriaDef] = {
    "calib_check_max_m": CriteriaDef("Error máximo de una calibración válida", "m", _VISION, 1.5, "Error medio en los puntos de comprobación. Por encima, la calibración no da posiciones de campo.", 0.2, 5),
    "calib_reject_m": CriteriaDef("Error que descarta una calibración", "m", _VISION, 5.0, "Con un error mayor se marca como no válida: casi siempre hay una referencia mal puesta.", 1, 20),
    "calib_drift_max_m": CriteriaDef("Deriva máxima al seguir la cámara", "m", _VISION, 2.0, "Error medido en otro fotograma calibrado del mismo tramo. Donde se supera, la calibración deja de usarse.", 0.5, 10),
    "identity_gap_s": CriteriaDef("Hueco máximo para enlazar tramos", "s", _VISION, 4.0, "Tiempo sin ver al jugador a partir del cual ya no se propone una continuación por posición.", 0.5, 20),
    "identity_min_score": CriteriaDef("Parecido mínimo para proponer una identidad", "0–1", _VISION, 0.55, "Por debajo no se propone nada: se pide que lo señales.", 0.3, 0.95),
    "identity_margin": CriteriaDef("Ventaja sobre la segunda opción", "0–1", _VISION, 0.2, "Si dos candidatos quedan más cerca que esto, decides tú en la bandeja.", 0.05, 0.6),
    "identity_max_ahead_s": CriteriaDef("Propagación máxima de una identidad propuesta", "s", _VISION, 60.0, "Segundos que se puede proponer sin que confirmes nada por el camino.", 5, 600),
    "control_distance": CriteriaDef("Distancia de control", "× altura del jugador", _VISION, 0.6, "Balón a los pies: distancia en la imagen dividida entre la altura de la caja. 0,6 es algo más de un metro.", 0.2, 1.5),
    "control_speed": CriteriaDef("Velocidad relativa de control", "alturas/s", _VISION, 2.2, "Por encima, el balón pasa cerca del jugador pero no lo controla. 2,2 alturas por segundo son unos 4 m/s.", 0.5, 8),
    "control_min_s": CriteriaDef("Duración mínima de control", "s", _VISION, 0.35, "Menos tiempo se considera un toque: no cambia la posesión.", 0.1, 2),
    "contested_margin": CriteriaDef("Margen de balón disputado", "× altura del jugador", _VISION, 0.15, "Si un rival está casi igual de cerca del balón, el estado es disputado.", 0.0, 0.6),
    "ball_max_gap_s": CriteriaDef("Hueco máximo del balón", "s", _VISION, 0.5, "Si el balón deja de verse durante más tiempo, no se propone nada a través de ese hueco.", 0.1, 2),
    "proposal_tolerance_s": CriteriaDef("Tolerancia para no repetir una jugada", "s", _VISION, 1.0, "Una propuesta más cercana que esto a un evento del mismo tipo ya revisado no se vuelve a proponer.", 0.2, 5),
}


def limits(conn: sqlite3.Connection, match_id: str) -> dict[str, Any]:
    project_id = db.get(conn, "matches", match_id)["project_id"]
    return {**{k: d.default for k, d in CRITERIA.items()}, **for_project(conn, project_id)}


# ── Asociaciones y muestras ──────────────────────────────────────────────────────────────────


def links_of(conn: sqlite3.Connection, asset_id: str, player_id: str | None = None,
             status: Iterable[str] = ("confirmed",)) -> list[dict[str, Any]]:
    """Asociaciones sobre pistas no excluidas, con los límites y motivos de su pista. La más reciente, primero."""
    status = tuple(status)
    return db.rows(conn, f"""SELECT l.*, tr.t_start AS track_t0, tr.t_end AS track_t1, tr.end_reason AS end_reason, tr.run_id AS run_id
        FROM identity_links l JOIN tracks tr ON tr.id=l.track_id
        WHERE l.asset_id=? AND l.status IN ({','.join('?' * len(status))}) AND tr.excluded=0 {'AND l.player_id=?' if player_id else ''}
        ORDER BY l.updated_at DESC, l.id""", (asset_id, *status, *([player_id] if player_id else [])))


def spans_of(links: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Reparto sin solapes entre las asociaciones de un jugador (en orden de prioridad), ordenado por tiempo."""
    taken: list[Interval] = []
    out: list[dict[str, Any]] = []
    for ln in links:
        a, b = max(ln["t_start"], ln["track_t0"]), min(ln["t_end"], max(ln["track_t1"], ln["t_start"]))
        for x, y in intervals.subtract([(a, b)], taken):
            out.append({"track_id": ln["track_id"], "link_id": ln["id"], "t_start": x, "t_end": y, "status": ln["status"],
                        "whole_end": y >= ln["track_t1"] - 1e-3, "end_reason": ln["end_reason"]})
        taken = intervals.union([*taken, (a, b)])
    out.sort(key=lambda s: s["t_start"])
    joined: list[dict[str, Any]] = []
    for s in out:  # una asociación dividida sin cambiar de jugador sigue siendo un solo tramo
        prev = joined[-1] if joined else None
        if prev and prev["track_id"] == s["track_id"] and prev["status"] == s["status"] and s["t_start"] - prev["t_end"] <= EPS:
            prev.update(t_end=s["t_end"], whole_end=s["whole_end"])
        else:
            joined.append(s)
    return joined


def cut(samples: np.ndarray, t_start: float, t_end: float, closed: bool) -> np.ndarray:
    """Muestras de [t_start, t_end), o con el extremo incluido si ahí termina la pista."""
    t = samples["t"]
    return samples[(t >= t_start - EPS) & ((t <= t_end + EPS) if closed else (t < t_end - EPS))]


def feet(samples: np.ndarray) -> np.ndarray:
    return np.c_[samples["x"].astype(float) + samples["w"] / 2, samples["y"].astype(float) + samples["h"]]


def usable_feet(samples: np.ndarray) -> np.ndarray:
    """Muestras cuyo punto de apoyo se ve: ni baja calidad ni cortadas por el borde inferior."""
    return ((samples["flags"] & smp.LOW_QUALITY) == 0) & (samples["y"] + samples["h"] < FEET_LIMIT)


def _runs(t: np.ndarray, link_ok: np.ndarray) -> list[Interval]:
    """Intervalos cubiertos por pasos consecutivos marcados como buenos."""
    if not link_ok.any():
        return []
    idx = np.flatnonzero(np.diff(np.r_[0, link_ok.astype(np.int8), 0]))
    return [(float(t[a]), float(t[b])) for a, b in zip(idx[::2], idx[1::2], strict=True)]


# ── Ruta en el vídeo ─────────────────────────────────────────────────────────────────────────


def player_paths(conn: sqlite3.Connection, match_id: str, player_id: str, asset_id: str | None = None) -> list[dict[str, Any]]:
    """PlayerPath por vídeo en el que hay asociaciones. Añade `samples` y los intervalos `visible`, `reliable` y `calibrated`."""
    from .calibration import FieldMap
    timeline = Timeline.load(conn, match_id)
    gap = limits(conn, match_id)["track_max_gap_s"]
    out = []
    for aid in [asset_id] if asset_id else list(timeline.assets):
        confirmed = spans_of(links_of(conn, aid, player_id))
        proposed = spans_of(links_of(conn, aid, player_id, ("proposed",)))
        covered = [(s["t_start"], s["t_end"]) for s in confirmed]
        proposed = [{**p, "t_start": a, "t_end": b} for p in proposed for a, b in intervals.subtract([(p["t_start"], p["t_end"])], covered) if b - a > MIN_GAP_S]
        if not confirmed and not proposed:
            continue
        data = smp.read_tracks(conn, sorted({s["track_id"] for s in confirmed}))
        parts, visible, reliable = [], [], []
        for s in confirmed:
            part = cut(data.get(s["track_id"], smp.empty()), s["t_start"], s["t_end"], s["whole_end"])
            parts.append(part)
            near = np.diff(part["t"]) <= gap + EPS
            good = (part["flags"] & (smp.INTERPOLATED | smp.LOW_QUALITY)) == 0
            visible += _runs(part["t"], near)
            reliable += _runs(part["t"], near & good[:-1] & good[1:])
        blocked = timeline.blocked.get(aid, [])
        visible, reliable = intervals.subtract(visible, blocked), intervals.subtract(reliable, blocked)
        calibrated = intervals.intersect(reliable, FieldMap.load(conn, aid).intervals())
        keys = ("track_id", "t_start", "t_end", "status")
        out.append({
            "player_id": player_id, "asset_id": aid,
            "spans": sorted(({k: s[k] for k in keys} for s in [*confirmed, *proposed]), key=lambda s: s["t_start"]),
            "gaps": _gaps(conn, timeline, aid, confirmed, visible),
            "visible_s": round(intervals.total(visible), 3), "reliable_s": round(intervals.total(reliable), 3),
            "calibrated_s": round(intervals.total(calibrated), 3),
            "samples": np.concatenate(parts) if parts else smp.empty(),
            "visible": visible, "reliable": reliable, "calibrated": calibrated,
        })
    return out


def _gaps(conn: sqlite3.Connection, timeline: Timeline, asset_id: str, spans: list[dict], visible: list[Interval]) -> list[dict[str, Any]]:
    """Tiempo de juego grabado sin ver al jugador, con su motivo.

    Motivos: el tipo de tramo que lo tapa (replay, closeup, no_field, excluded, break), `not_analysed` (no hay análisis ahí),
    el final de la pista anterior (exit, cut, occlusion, lost) o `unlinked` (hay análisis, pero nadie ha dicho quién es).
    """
    play = intervals.union((s["t_start"], s["t_end"]) for s in timeline.play if s["asset_id"] == asset_id)
    if not play:
        if not spans:
            return []
        play = [(spans[0]["t_start"], max(s["t_end"] for s in spans))]
    out = []
    covers = [(s["t_start"], s["t_end"], s["kind"]) for s in timeline.segments
              if s["asset_id"] == asset_id and s["kind"] in ("replay", "closeup", "no_field", "excluded", "break")]
    missing = intervals.subtract(play, visible)
    for kind in dict.fromkeys(k for *_, k in covers):
        hidden = [(a, b) for a, b, k in covers if k == kind]
        out += [(a, b, kind) for a, b in intervals.intersect(missing, hidden)]
        missing = intervals.subtract(missing, hidden)
    analysed = analysed_ranges(conn, asset_id)
    out += [(a, b, "not_analysed") for a, b in intervals.subtract(missing, analysed)]
    for a, b in intervals.intersect(missing, analysed):
        before = [s for s in spans if s["t_start"] < a + MIN_GAP_S]
        reason = "unlinked"
        if before:
            last = max(before, key=lambda s: s["t_start"])
            if last["t_end"] > a + MIN_GAP_S:
                reason = "occlusion"            # la misma pista sigue después del hueco
            elif last["whole_end"] and last["end_reason"] in ("exit", "cut", "occlusion", "lost"):
                reason = last["end_reason"]
        out.append((a, b, reason))
    return [{"t_start": round(a, 3), "t_end": round(b, 3), "reason": r} for a, b, r in sorted(out) if b - a > MIN_GAP_S]


def analysed_ranges(conn: sqlite3.Connection, asset_id: str) -> list[Interval]:
    """Dónde ha pasado un seguimiento. Las marcas manuales analizan solo lo que cubren sus pistas."""
    runs = db.rows(conn, "SELECT t_start, t_end, stats FROM analysis_runs WHERE asset_id=? AND kind='tracking' AND profile<>'manual' AND status IN ('done','superseded')", (asset_id,))
    ranges = [tuple(x) for r in runs for x in r["stats"].get("ranges") or [(r["t_start"], r["t_end"])]]
    ranges += [(r["t_start"], r["t_end"]) for r in db.rows(
        conn, "SELECT t.t_start, t.t_end FROM tracks t JOIN analysis_runs r ON r.id=t.run_id WHERE t.asset_id=? AND r.profile='manual'", (asset_id,))]
    return intervals.union(ranges)


# ── Pistas que se ven en una ventana ─────────────────────────────────────────────────────────


def active_run(conn: sqlite3.Connection, asset_id: str) -> dict[str, Any] | None:
    return db.one(conn, "SELECT * FROM analysis_runs WHERE asset_id=? AND kind='tracking' AND is_active=1 ORDER BY created_at DESC LIMIT 1", (asset_id,))


def window_tracks(conn: sqlite3.Connection, asset_id: str, t_from: float, t_to: float, *, classes: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
    """Pistas del análisis activo más las de asociaciones confirmadas de otros, con `samples` solo del rango pedido.

    Tras repetir un análisis, la persona confirmada en el anterior tiene también una pista nueva encima. Mientras duran a la
    vez se conserva la confirmada: si no, se dibujaría dos veces a la misma persona.
    """
    run = active_run(conn, asset_id)
    rows = db.rows(conn, """SELECT * FROM tracks WHERE asset_id=? AND excluded=0 AND t_start<=? AND t_end>=? AND (run_id=? OR id IN
        (SELECT track_id FROM identity_links WHERE asset_id=? AND status='confirmed' AND t_start<=? AND t_end>=?)) ORDER BY t_start, id""",
        (asset_id, t_to, t_from, run["id"] if run else "", asset_id, t_to, t_from))
    if classes:
        rows = [r for r in rows if r["cls"] in classes]
    data = smp.read_tracks(conn, [r["id"] for r in rows], t_from, t_to)
    rows = [{**r, "samples": data[r["id"]]} for r in rows if r["id"] in data]
    older = [r for r in rows if not run or r["run_id"] != run["id"]]
    if older:
        kept_links = links_by_track(conn, [r["id"] for r in older])
        for old in older:  # de un análisis anterior solo interesa lo que está confirmado
            mask = np.zeros(len(old["samples"]), bool)
            for ln in kept_links.get(old["id"], []):
                if ln["status"] == "confirmed":
                    mask |= (old["samples"]["t"] >= ln["t_start"] - EPS) & (old["samples"]["t"] <= ln["t_end"] + EPS)
            old["samples"] = old["samples"][mask]
        for new in (r for r in rows if run and r["run_id"] == run["id"] and r["cls"] != "ball"):
            for old in older:
                new["samples"] = new["samples"][~shadowed(new["samples"], old["samples"])]
    return [r for r in rows if len(r["samples"])]


def links_by_track(conn: sqlite3.Connection, track_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    for i in range(0, len(track_ids), 500):
        ids = track_ids[i:i + 500]
        for ln in db.rows(conn, f"""SELECT l.*, p.name AS player_name FROM identity_links l JOIN players p ON p.id=l.player_id
                WHERE l.track_id IN ({','.join('?' * len(ids))}) ORDER BY l.t_start""", ids):
            out.setdefault(ln["track_id"], []).append(ln)
    return out


def boxes_at(samples: np.ndarray, t: np.ndarray, max_gap: float = 0.6) -> np.ndarray:
    """Cajas (n, 4) interpoladas en los instantes `t`. NaN donde no hay muestra a menos de `max_gap`."""
    t = np.atleast_1d(np.asarray(t, float))
    out = np.full((len(t), 4), np.nan)
    if not len(samples):
        return out
    st = samples["t"]
    i = np.clip(np.searchsorted(st, t, side="right"), 1, max(1, len(st) - 1)) if len(st) > 1 else np.zeros(len(t), int)
    lo, hi = (i - 1, i) if len(st) > 1 else (i, i)
    span = st[hi] - st[lo]
    ok = (t >= st[lo] - 0.05) & (t <= st[hi] + 0.05) & (span <= max_gap + EPS)
    f = np.clip(np.divide(t - st[lo], span, out=np.zeros(len(t)), where=span > 0), 0, 1)
    for k, name in enumerate("xywh"):
        v = samples[name].astype(float)
        out[ok, k] = (v[lo] * (1 - f) + v[hi] * f)[ok]
    return out


def iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """IoU fila a fila de cajas x, y, w, h. NaN cuenta como 0."""
    x0, y0 = np.maximum(a[:, 0], b[:, 0]), np.maximum(a[:, 1], b[:, 1])
    x1, y1 = np.minimum(a[:, 0] + a[:, 2], b[:, 0] + b[:, 2]), np.minimum(a[:, 1] + a[:, 3], b[:, 1] + b[:, 3])
    inter = np.clip(x1 - x0, 0, None) * np.clip(y1 - y0, 0, None)
    return np.nan_to_num(inter / (a[:, 2] * a[:, 3] + b[:, 2] * b[:, 3] - inter + 1e-12))


def overlap(new: np.ndarray, old: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """IoU de cada muestra de `new` con la otra pista en ese instante, y si las dos existen a la vez."""
    if not len(new) or not len(old) or new["t"][0] > old["t"][-1] + EPS or old["t"][0] > new["t"][-1] + EPS:
        return np.zeros(len(new)), np.zeros(len(new), bool)
    other = boxes_at(old, new["t"])
    boxes = np.stack([new[k].astype(float) for k in "xywh"], 1)
    return iou(boxes, other), np.isfinite(other[:, 0])


def same_person(new: np.ndarray, old: np.ndarray) -> list[tuple[float, float, float]]:
    """Ratos (inicio, fin, IoU mediano) en que las dos pistas son la misma persona, no un cruce.

    Un cruce dura poco y es una parte pequeña del tiempo que las dos pistas existen a la vez: se exige coincidir 2 s seguidos
    o la mayor parte de ese tiempo.
    """
    score, both = overlap(new, old)
    t, hit = new["t"], np.flatnonzero(both & (score >= .3))
    if len(hit) < 3:
        return []
    common = t[both][-1] - t[both][0]
    out = []
    for run in np.split(hit, np.flatnonzero(np.diff(t[hit]) > .5) + 1):
        a, b, value = float(t[run[0]]), float(t[run[-1]]), float(np.median(score[run]))
        if len(run) >= 3 and value >= SAME_BOX_IOU and (b - a >= 2.0 or b - a >= .6 * common):
            out.append((a, b, value))
    return out


def shadowed(new: np.ndarray, old: np.ndarray) -> np.ndarray:
    """Muestras de `new` que repiten a la persona de `old`."""
    mask = np.zeros(len(new), bool)
    for a, b, _ in same_person(new, old):
        mask |= (new["t"] >= a) & (new["t"] <= b)
    return mask


# ── Posiciones en el campo ───────────────────────────────────────────────────────────────────


def _thin(t: np.ndarray, hz: float | None) -> np.ndarray:
    """Índices de una muestra por casilla de 1/hz. La rejilla es fija: dos ventanas contiguas no repiten ni saltan instantes."""
    if not hz or len(t) < 2:
        return np.arange(len(t))
    slot = np.floor(t * hz + 1e-6)
    return np.flatnonzero(np.r_[True, np.diff(slot) > 0])


def _drawable(t: np.ndarray, hz: float | None) -> np.ndarray:
    """Como `_thin`, pero conserva el principio, el final y los bordes de cada hueco: ahí es donde la pista aparece y desaparece."""
    keep = _thin(t, hz)
    if len(keep) == len(t):
        return keep
    step = np.diff(t)
    holes = np.flatnonzero(step > 1.5 * np.median(step))
    return np.unique(np.r_[keep, 0, holes, holes + 1, len(t) - 1])


def track_window(conn: sqlite3.Connection, asset_id: str, t_from: float, t_to: float, max_hz: float | None = None) -> dict[str, Any]:
    """TrackWindow: lo necesario para dibujar [t_from, t_to). Una pista que cambia de identidad sale una vez por identidad."""
    match_id = db.get(conn, "video_assets", asset_id)["match_id"]
    tracks = window_tracks(conn, asset_id, t_from, t_to)
    links, teams = links_by_track(conn, [tr["id"] for tr in tracks]), player_teams(conn, match_id)
    people = {r["id"]: r for r in db.rows(conn, """SELECT p.id, p.name, coalesce(pa.number, p.default_number) AS number FROM players p
        LEFT JOIN participations pa ON pa.player_id=p.id AND pa.match_id=? WHERE p.project_id=(SELECT project_id FROM matches WHERE id=?)""", (match_id, match_id))}
    out = []
    for tr in tracks:
        samples = tr["samples"][tr["samples"]["t"] < t_to - EPS]
        # Lo confirmado manda sobre lo propuesto; lo rechazado y lo aplazado no se dibuja.
        named = sorted((ln for ln in links.get(tr["id"], []) if ln["status"] in ("proposed", "confirmed")), key=lambda ln: ln["status"] == "confirmed")
        owner = np.full(len(samples), -1)
        for i, ln in enumerate(named):
            owner[(samples["t"] >= ln["t_start"] - EPS) & (samples["t"] <= ln["t_end"] + EPS)] = i
        for i in np.unique(owner):
            part = samples[owner == i]
            part = part[_drawable(part["t"], max_hz)]
            who, status = (people[named[i]["player_id"]], named[i]["status"]) if i >= 0 else (None, None)
            out.append({
                "id": tr["id"], "cls": tr["cls"], "team_id": (teams.get(who["id"]) if status == "confirmed" else None) or tr["team_id"],
                "rgb": (tr["color"] or {}).get("rgb"), "player_id": who and who["id"], "player_name": who and who["name"], "number": who and who["number"], "identity": status,
                "t": np.round(part["t"], 4).tolist(), "conf": np.round(part["conf"].astype(float), 3).tolist(), "flags": part["flags"].tolist(),
                **{k: np.round(part[k].astype(float), 5).tolist() for k in "xywh"}})
    gaps = [g for g in _all_gaps(conn, match_id, asset_id) if g["t_start"] < t_to and g["t_end"] > t_from]
    return {"t_from": t_from, "t_to": t_to, "tracks": out, "gaps": gaps}


_GAPS: dict[tuple[str, str], tuple[tuple, list[dict[str, Any]]]] = {}


def _all_gaps(conn: sqlite3.Connection, match_id: str, asset_id: str) -> list[dict[str, Any]]:
    """Huecos de todos los jugadores señalados en el vídeo. Exigen leer sus rutas enteras y la ventana se pide sin parar
    durante la reproducción, así que se guardan mientras el partido no cambie."""
    run = active_run(conn, asset_id)
    stamp = (db.get(conn, "matches", match_id)["revision"], run and run["id"])
    key = (conn.execute("PRAGMA database_list").fetchone()["file"], asset_id)
    if _GAPS.get(key, (None,))[0] != stamp:
        players = sorted({ln["player_id"] for ln in links_of(conn, asset_id)})
        _GAPS[key] = (stamp, [{"player_id": pid, **g} for pid in players for path in player_paths(conn, match_id, pid, asset_id) for g in path["gaps"]])
    return _GAPS[key][1]


def _inside(xy: np.ndarray, length: float, width: float) -> np.ndarray:
    with np.errstate(invalid="ignore"):
        return ((xy >= -FIELD_MARGIN_M) & (xy <= [length + FIELD_MARGIN_M, width + FIELD_MARGIN_M])).all(1)


def positions(conn: sqlite3.Connection, match_id: str, asset_id: str, t_from: float, t_to: float,
              player_id: str | None = None, hz: float | None = None) -> list[dict[str, Any]]:
    """FieldPosition de los jugadores en [t_from, t_to), solo donde hay calibración válida y se ven los pies."""
    from .calibration import FieldMap
    field = FieldMap.load(conn, asset_id)
    if not field:
        return []
    timeline = Timeline.load(conn, match_id)
    blocked = timeline.blocked.get(asset_id, [])
    teams = player_teams(conn, match_id)
    items: list[tuple[dict[str, Any], np.ndarray, list[dict]]] = []
    if player_id:
        spans = [s for s in spans_of(links_of(conn, asset_id, player_id)) if s["t_start"] < t_to and s["t_end"] >= t_from]
        data = smp.read_tracks(conn, sorted({s["track_id"] for s in spans}), t_from, t_to)
        for s in spans:
            part = cut(data.get(s["track_id"], smp.empty()), s["t_start"], s["t_end"], s["whole_end"])
            items.append(({"id": s["track_id"], "team_id": None}, part, [{"player_id": player_id, "t_start": s["t_start"], "t_end": s["t_end"], "status": "confirmed"}]))
    else:
        tracks = window_tracks(conn, asset_id, t_from, t_to, classes=PEOPLE)
        named = links_by_track(conn, [t["id"] for t in tracks])
        items = [(t, t["samples"], [ln for ln in named.get(t["id"], []) if ln["status"] == "confirmed"]) for t in tracks]
    out = []
    for track, samples, links in items:
        samples = samples[(samples["t"] < t_to - EPS) & usable_feet(samples)]
        samples = samples[_thin(samples["t"], hz)]
        if not len(samples):
            continue
        xy, _ = field.project(samples["t"], feet(samples))
        ok = _inside(xy, field.length, field.width)
        for s, (x, y) in zip(samples[ok], xy[ok], strict=True):
            t = float(s["t"])
            if intervals.contains(blocked, t):
                continue
            who = next((ln["player_id"] for ln in links if ln["t_start"] - EPS <= t <= ln["t_end"] + EPS), None)
            out.append({"t": round(t, 4), "x": round(float(x), 2), "y": round(float(y), 2), "player_id": who,
                        "team_id": teams.get(who) or track["team_id"], "track_id": track["id"], "interpolated": bool(s["flags"] & smp.INTERPOLATED)})
    return sorted(out, key=lambda p: p["t"])


def player_track_metric(conn: sqlite3.Connection, match_id: str, player_id: str) -> list[dict[str, Any]]:
    """Tramos continuos en metros, aptos para distancia y velocidad.

    Un tramo se corta en huecos, cambios de pista o de calibración, tramos excluidos y saltos que exigirían ir más rápido que
    `max_speed_ms` (con `jump_tolerance_m` de margen). Las posiciones van sin suavizar: el filtro es de quien calcula.
    """
    from .calibration import FieldMap
    timeline, lim = Timeline.load(conn, match_id), limits(conn, match_id)
    out = []
    for aid in timeline.assets:
        field = FieldMap.load(conn, aid)
        spans = spans_of(links_of(conn, aid, player_id)) if field else []
        data = smp.read_tracks(conn, sorted({s["track_id"] for s in spans}))
        blocked = intervals.union(timeline.blocked.get(aid, []))
        for s in spans:
            part = cut(data.get(s["track_id"], smp.empty()), s["t_start"], s["t_end"], s["whole_end"])
            part = part[usable_feet(part)]
            if len(part) < 2:
                continue
            t = part["t"]
            xy, key = field.project(t, feet(part))
            ok = _inside(xy, field.length, field.width) & ~np.array([intervals.contains(blocked, x) for x in t])
            t, xy, key, part = t[ok], xy[ok], key[ok], part[ok]
            for a, b in _continuous(t, xy, key, lim["track_max_gap_s"], lim["max_speed_ms"], lim["jump_tolerance_m"]):
                out.append({"asset_id": aid, "t": t[a:b].copy(), "x": xy[a:b, 0].copy(), "y": xy[a:b, 1].copy(),
                            "interpolated": (part["flags"][a:b] & smp.INTERPOLATED) > 0})
    return sorted(out, key=lambda s: (s["asset_id"], s["t"][0]))


def _continuous(t: np.ndarray, xy: np.ndarray, key: np.ndarray, max_gap: float, max_speed: float, tolerance: float) -> list[tuple[int, int]]:
    if len(t) < 2:
        return []
    dt, step = np.diff(t), np.linalg.norm(np.diff(xy, axis=0), axis=1)
    broken = (dt > max_gap + EPS) | (np.diff(key) != 0) | (step > max_speed * dt + tolerance)
    edges = np.r_[0, np.flatnonzero(broken) + 1, len(t)]
    return [(int(a), int(b)) for a, b in zip(edges[:-1], edges[1:], strict=True) if b - a >= 2]


def player_teams(conn: sqlite3.Connection, match_id: str) -> dict[str, str]:
    """Equipo de cada jugador en este partido: el de su participación o, si no la tiene, el de su ficha."""
    rows = db.rows(conn, """SELECT p.id AS id, coalesce(pa.team_id, p.team_id) AS team_id FROM players p
        LEFT JOIN participations pa ON pa.player_id=p.id AND pa.match_id=?
        WHERE p.project_id=(SELECT project_id FROM matches WHERE id=?)""", (match_id, match_id))
    return {r["id"]: r["team_id"] for r in rows if r["team_id"]}
