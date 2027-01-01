"""Resumen de revisión: qué no pudo ver el análisis o no tiene claro, en un partido entero y por intervalos.

Todo sale de lo que ya está guardado. Se mira dentro de lo analizado y, si las partes están marcadas, dentro del juego observado: un
descanso o una repetición no son un balón perdido. Un dato que no se guardó vale null, con su motivo; cero es «se miró y no hay».

* `no_ball`: ratos sin balón visto (las posiciones interpoladas no cuentan como visto).
* `player_lost`: ratos en que el jugador elegido no está señalado o su pista se pierde, sale de la imagen o queda tapada.
* `shirt_change`: identidades confirmadas cuya pista lleva la camiseta del otro equipo, o cambia de grupo de color de una pista a la
  siguiente. Un cambio dentro de una misma pista no se guarda.
* `zoom`: el encuadre crece o encoge un 20 % en dos segundos o menos, según el movimiento de cámara que guardó el análisis.
* `cut`: cambios de plano (cuántos) y ratos de repetición, primer plano o sin campo (cuánto).
"""

from __future__ import annotations

import math
import sqlite3
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np

from .. import db, intervals
from ..config import Settings
from ..errors import AppError
from ..intervals import EPS, Interval
from . import motion, paths, review
from . import samples as smp

MAX_GAPS = 80           # por asunto: más no se revisan de una sentada. Se quedan los más largos
MIN_S = {"no_ball": 2.0, "player_lost": 1.0}      # en la lista; los segundos del total los cuentan todos
ZOOM_WINDOW_S, ZOOM_FACTOR = 2.0, 1.2
NOT_LOST = ("replay", "closeup", "no_field", "excluded", "break", "not_analysed")     # ahí no se busca a nadie
LOST = {"exit": "sale de la imagen", "cut": "hay un corte", "occlusion": "le tapan", "lost": "el seguimiento lo pierde", "unlinked": "nadie ha dicho cuál es"}
SHOTS = {"replay": "Repetición", "closeup": "Primer plano", "no_field": "No se ve el campo"}

_Gap = dict[str, Any]


def summary(conn: sqlite3.Connection, settings: Settings, match_id: str, player_id: str | None = None) -> dict[str, Any]:
    """`ReviewSummary` de types.ts."""
    ground = paths.Ground(conn, match_id)
    review.refresh(conn, match_id)
    items = db.rows(conn, "SELECT id, kind, asset_id, t_start, t_end, status, payload FROM review_items WHERE match_id=? AND status IN ('open','deferred')", (match_id,))
    seen = {}
    for asset_id, asset in ground.timeline.assets.items():
        if run := paths.active_run(conn, asset_id):
            seen[asset_id] = _Seen(conn, ground, asset, run)
    analysed = sum(s.seconds for s in seen.values())
    player = _player(conn, ground, player_id)
    parts = {
        "no_ball": _no_ball(conn, seen),
        "player_lost": _player_lost(conn, ground, seen, player),
        "shirt_change": _shirt_change(conn, ground, seen),
        "zoom": _zoom(settings, seen),
        "cut": _cuts(conn, ground),
    }
    totals, gaps, left_out = [], [], 0
    for kind, (seconds, n, reason, found) in parts.items():
        totals.append({"kind": kind, "seconds": None if seconds is None else round(seconds, 1), "n": n,
                       "ratio": round(seconds / analysed, 4) if seconds is not None and analysed and kind != "cut" else None, "reason": reason})
        kept = sorted(found, key=lambda g: g["t_start"] - g["t_end"])[:MAX_GAPS]
        left_out += len(found) - len(kept)
        gaps += [{"kind": kind, **g, "item_id": _covered(items, kind, g)} for g in kept]
    order = {a: i for i, a in enumerate(ground.timeline.assets)}
    gaps.sort(key=lambda g: (order[g["asset_id"]], g["t_start"]))
    counted: dict[str, int] = {}
    for i in items:
        if i["status"] == "open":
            counted[i["kind"]] = counted.get(i["kind"], 0) + 1
    return {
        "totals": totals, "analysed_s": round(analysed, 1),
        "gaps": [{"kind": g["kind"], "asset_id": g["asset_id"], "t_start": round(g["t_start"], 3), "t_end": round(g["t_end"], 3),
                  "clock": ground.timeline.locate(g["asset_id"], g["t_start"]).as_dict(), "detail": g["detail"], "item_id": g["item_id"]} for g in gaps],
        "gaps_left_out": left_out, "open_by_kind": counted,
    }


class _Seen:
    """Dónde ha mirado el análisis activo de un vídeo, dentro del juego que se observa."""

    def __init__(self, conn: sqlite3.Connection, ground: paths.Ground, asset: db.Row, run: db.Row):
        self.asset, self.run = asset, run
        self.max_gap = paths.limits(conn, asset["match_id"])["track_max_gap_s"]
        ranges = [(a, b) for a, b in run["stats"].get("ranges") or [(run["t_start"], run["t_end"])]]
        timeline = ground.timeline
        play = timeline.observed_video(asset["id"])
        self.ranges = intervals.intersect(ranges, play) if play else intervals.subtract(ranges, timeline.blocked.get(asset["id"], []))
        self.seconds = intervals.total(self.ranges)


_Part = tuple[float | None, int | None, str | None, list[_Gap]]       # segundos, cuántos, motivo e intervalos
NOTHING = "Este partido no tiene ningún análisis terminado."


def _gap(asset_id: str, a: float, b: float, detail: str, **extra: Any) -> _Gap:
    return {"asset_id": asset_id, "t_start": a, "t_end": b, "detail": detail, **extra}


def ball_seen(conn: sqlite3.Connection, run_id: str, max_gap: float) -> list[Interval]:
    """Ratos en que un análisis ve el balón. Un parpadeo de hasta `max_gap` no los corta; lo interpolado no cuenta."""
    ids = [r["id"] for r in db.rows(conn, "SELECT id FROM tracks WHERE run_id=? AND cls='ball' AND excluded=0", (run_id,))]
    visible: list[Interval] = []
    for samples in smp.read_tracks(conn, ids).values():
        t = samples["t"][(samples["flags"] & smp.INTERPOLATED) == 0]
        visible += [(float(p[0]), float(p[-1])) for p in np.split(t, np.flatnonzero(np.diff(t) > max_gap + EPS) + 1) if len(p)]
    return intervals.union(visible, max_gap + EPS)


def _no_ball(conn: sqlite3.Connection, seen: dict[str, _Seen]) -> _Part:
    if not seen:
        return None, None, NOTHING, []
    looked = {a: s for a, s in seen.items() if s.run["config"].get("ball", True)}
    if not looked:
        return None, None, "El análisis se hizo sin buscar el balón.", []
    total, out = 0.0, []
    for asset_id, s in looked.items():
        missing = intervals.subtract(s.ranges, ball_seen(conn, s.run["id"], s.max_gap))
        total += intervals.total(missing)
        out += [_gap(asset_id, a, b, f"{review._dur(b - a)} sin ver el balón.") for a, b in missing if b - a >= MIN_S["no_ball"]]
    return total, len(out), None, out


def _player(conn: sqlite3.Connection, ground: paths.Ground, player_id: str | None) -> db.Row | None:
    """El que se pide, el principal del partido o, si no hay, quien usa la aplicación si juega."""
    match = ground.timeline.match
    if player_id:
        player = db.get(conn, "players", player_id)
        if player["project_id"] != match["project_id"]:
            raise AppError("jugador_de_otro_proyecto", "Ese jugador es de otro proyecto.", {"player_id": player_id}, status=422)
        return player
    if match["main_player_id"]:
        return db.find(conn, "players", match["main_player_id"])
    return db.one(conn, "SELECT p.* FROM players p JOIN participations pa ON pa.player_id=p.id WHERE pa.match_id=? AND p.is_me=1 ORDER BY p.id LIMIT 1", (match["id"],))


def _player_lost(conn: sqlite3.Connection, ground: paths.Ground, seen: dict[str, _Seen], player: db.Row | None) -> _Part:
    if not seen:
        return None, None, NOTHING, []
    if player is None:
        return None, None, "No hay un jugador elegido ni un jugador principal en este partido.", []
    name, total, out, followed = player["name"], 0.0, [], False
    for asset_id, s in seen.items():
        if not ground.spans(asset_id, player["id"]):
            continue
        followed = True
        path = paths.player_paths(conn, ground.match_id, player["id"], asset_id, ground)[0]
        for g in path["gaps"]:
            if g["reason"] in NOT_LOST:
                continue
            for a, b in intervals.intersect([(g["t_start"], g["t_end"])], s.ranges):
                total += b - a
                if b - a >= MIN_S["player_lost"]:
                    out.append(_gap(asset_id, a, b, f"{review._dur(b - a)} sin {name}: {LOST[g['reason']]}.", player_id=player["id"]))
    if not followed:
        return None, None, f"Nadie ha señalado todavía a {name} en el vídeo.", []
    return total, len(out), None, out


def _shirt_change(conn: sqlite3.Connection, ground: paths.Ground, seen: dict[str, _Seen]) -> _Part:
    if not seen:
        return None, None, NOTHING, []
    names = {r["id"]: r["name"] for t in ("players", "teams") for r in db.rows(conn, f"SELECT id, name FROM {t} WHERE project_id=?", (ground.timeline.match["project_id"],))}
    out, compared = [], 0
    for asset_id in seen:
        links = db.rows(conn, """SELECT l.player_id, l.t_start, l.t_end, t.team_id, t.color, t.run_id, t.cls FROM identity_links l JOIN tracks t ON t.id=l.track_id
            WHERE l.asset_id=? AND l.status='confirmed' AND t.excluded=0 ORDER BY l.player_id, l.t_start""", (asset_id,))
        last: dict[str, Any] | None = None
        for ln in links:
            who, own = names[ln["player_id"]], ground.teams.get(ln["player_id"])
            same = last if last and last["player_id"] == ln["player_id"] else None
            group = (ln["color"] or {}).get("cluster")
            compared += bool(ln["team_id"] and own) or bool(same)
            if ln["team_id"] and own and ln["team_id"] != own:
                out.append(_gap(asset_id, ln["t_start"], ln["t_end"], f"La pista de {who} lleva la camiseta de «{names.get(ln['team_id'], 'otro equipo')}».", player_id=ln["player_id"]))
            elif same and same["run_id"] == ln["run_id"] and None not in (group, (same["color"] or {}).get("cluster")) and group != same["color"]["cluster"]:
                out.append(_gap(asset_id, min(same["t_end"], ln["t_start"]), max(same["t_end"], ln["t_start"]),
                                f"{who} pasa de una pista a otra con distinto color de camiseta.", player_id=ln["player_id"]))
            last = ln
    if not compared:
        return None, None, "Sin jugadores señalados no se puede saber si una pista cambia de camiseta. Dentro de una misma pista no se guarda.", []
    return sum(g["t_end"] - g["t_start"] for g in out), len(out), None, out


# ── Zoom ─────────────────────────────────────────────────────────────────────────────────────


def _zoom(settings: Settings, seen: dict[str, _Seen]) -> _Part:
    if not seen:
        return None, None, NOTHING, []
    out, total, covered = [], 0.0, 0.0
    for asset_id, s in seen.items():
        steps = _camera(settings, s)
        for a, b, factor in steps.zooms:
            for x, y in intervals.intersect([(a, b)], s.ranges):
                total += y - x
                out.append(_gap(asset_id, x, y, f"La cámara {'se acerca' if factor > 1 else 'se aleja'}: el encuadre cambia ×{max(factor, 1 / factor):.1f}.".replace(".", ",", 1)))
        covered += intervals.total(intervals.intersect(steps.covered, s.ranges))
    analysed = sum(s.seconds for s in seen.values())
    if covered < .5 * analysed or not covered:
        return None, None, "Este análisis no conserva el movimiento de la cámara. Se sabrá al repetirlo.", []
    note = None if covered > .95 * analysed else f"Solo en {review._dur(covered)} de {review._dur(analysed)}: del resto no se conserva el movimiento de la cámara."
    return total, len(out), note, out


_ZOOMS: dict[tuple[str, int], SimpleNamespace] = {}


def _camera(settings: Settings, s: _Seen) -> SimpleNamespace:
    """Zooms y ratos con movimiento de cámara conservado en los trozos que guarda el análisis (`jobs.observe`)."""
    from . import jobs
    model = {k: v for k, v in s.run["model"].items() if k != "provider"}
    folder = jobs._seen_folder(SimpleNamespace(settings=settings), s.asset, model, s.run["config"])
    files = sorted((*(int(x) / 1000 for x in f.stem.split("-")), f) for f in folder.glob("*-*.npz") if f.stem.replace("-", "").isdigit())
    key = (str(folder), hash(tuple((f.name, f.stat().st_mtime_ns) for *_, f in files)))
    if key not in _ZOOMS:
        covered, times, scales = [], [], []
        for a, b, file in files:
            if covered and b <= covered[-1][1] + EPS:
                continue        # otro análisis, con otro principio, miró también este rato
            if read := _steps(file):
                t, scale = read
                fresh = t > (times[-1][-1] if times else -math.inf)
                covered.append((a, b))
                times.append(t[fresh])
                scales.append(scale[fresh])
                if not len(times[-1]):
                    times.pop()
                    scales.pop()
        if len(_ZOOMS) > 64:
            _ZOOMS.clear()
        found = find_zooms(np.concatenate(times), np.concatenate(scales)) if times else []
        _ZOOMS[key] = SimpleNamespace(covered=intervals.union(covered), zooms=found)
    return _ZOOMS[key]


def _steps(file: Path) -> tuple[np.ndarray, np.ndarray] | None:
    """Instantes y logaritmo de cuánto crece la imagen en cada paso; NaN donde no se pudo medir."""
    try:
        with np.load(file) as z:
            t, h, quality = z["t"], z["h"], z["quality"]
    except (OSError, ValueError, KeyError, zipfile.BadZipFile):
        return None
    if not len(t):
        return None
    # Escala en el centro de la imagen: raíz del determinante del jacobiano de la homografía en (0,5, 0,5).
    w = h[:, 2] @ [.5, .5, 1.0]
    with np.errstate(invalid="ignore", divide="ignore"):
        area = np.abs(np.linalg.det(h)) / np.abs(w) ** 3
        scale = np.where((quality >= motion.MIN_QUALITY) & (area > 0), .5 * np.log(area), np.nan)
    return t, scale


def find_zooms(t: np.ndarray, scale: np.ndarray) -> list[tuple[float, float, float]]:
    """(inicio, fin, factor) de cada cambio de encuadre de ZOOM_FACTOR o más en ZOOM_WINDOW_S. Un paso sin medir corta la cuenta."""
    out: list[tuple[float, float, float]] = []
    breaks = np.flatnonzero(~np.isfinite(scale))
    for part in np.split(np.arange(len(t)), breaks):
        if len(part) < 2:
            continue
        total = np.r_[0.0, np.cumsum(scale[part[1:]])]        # el primer paso de cada trozo viene de fuera de él
        at = t[part]
        first = np.searchsorted(at, at - ZOOM_WINDOW_S - EPS)
        change = total - total[first]
        for way in (1, -1):
            hits = np.flatnonzero(way * change >= math.log(ZOOM_FACTOR))
            for a, b in intervals.union((float(at[first[i]]), float(at[i])) for i in hits):
                i, j = np.searchsorted(at, [a - EPS, b - EPS])
                done = (total[i:j + 1] - total[i]) / (total[j] - total[i])      # la ventana sobra por los dos lados: se deja donde cambia
                lo = int(np.flatnonzero(done <= .05)[-1])
                hi = lo + int(np.argmax(done[lo:] >= .95))
                out.append((float(at[i + lo]), float(at[i + hi]), math.exp(total[j] - total[i])))
    return sorted(out)


# ── Planos ───────────────────────────────────────────────────────────────────────────────────


def _cuts(conn: sqlite3.Connection, ground: paths.Ground) -> _Part:
    runs = {r["asset_id"]: r for r in db.rows(conn, "SELECT asset_id, stats FROM analysis_runs WHERE match_id=? AND kind='cuts' AND is_active=1", (ground.match_id,))}
    if not runs:
        return None, None, "Los cambios de plano de este partido no se han buscado.", []
    found = db.rows(conn, f"""SELECT id, asset_id, kind, t_start, t_end, review_status FROM segments WHERE match_id=? AND review_status<>'rejected'
        AND kind IN ({','.join('?' * len(SHOTS))}) ORDER BY asset_id, t_start""", (ground.match_id, *SHOTS))
    out = [_gap(s["asset_id"], s["t_start"], s["t_end"], f"{SHOTS[s['kind']]}{' por confirmar' if s['review_status'] == 'proposed' else ''}.", segment_id=s["id"]) for s in found]
    n = 0
    for asset_id, run in runs.items():
        shots = [(s["t_start"], s["t_end"]) for s in found if s["asset_id"] == asset_id]
        times = run["stats"].get("cuts") or []
        n += len(times)
        # El corte con que empieza o acaba uno de esos ratos ya está en la lista.
        out += [_gap(asset_id, t, t, "Cambio de plano.") for t in times if not any(abs(t - x) < .5 for span in shots for x in span)]
    seconds = sum(intervals.total(intervals.union((s["t_start"], s["t_end"]) for s in found if s["asset_id"] == a)) for a in ground.timeline.assets)
    note = None if len(runs) == len(ground.timeline.assets) else "Falta buscar los cambios de plano en alguno de los vídeos."
    return seconds, n, note, out


# ── Asuntos de la bandeja ────────────────────────────────────────────────────────────────────


def _covered(items: list[db.Row], kind: str, gap: _Gap) -> str | None:
    """El asunto de la bandeja que pregunta por ese rato."""
    if kind == "cut":
        return next((i["id"] for i in items if gap.get("segment_id") and i["payload"].get("segment_id") == gap["segment_id"]), None)
    best, chosen = 0.0, None
    for i in items if kind in ("player_lost", "shirt_change") else ():
        if i["kind"] in review.IDENTITY and i["asset_id"] == gap["asset_id"] and i["payload"].get("player_id") == gap["player_id"]:
            a, b = i["payload"].get("gap") or (i["t_start"], i["t_end"])
            common = min(b, gap["t_end"]) - max(a, gap["t_start"])
            if common > best:
                best, chosen = common, i["id"]
    return chosen
