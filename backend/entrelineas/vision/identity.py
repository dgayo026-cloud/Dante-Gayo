"""Quién es cada pista: asociar, dividir, excluir y proponer, siempre por rangos de tiempo.

Lo que decide la persona (`confirmed`, `rejected`) pasa por el diario y manda sobre cualquier análisis. Lo que propone el
programa (`proposed`) se regenera entero a partir de lo confirmado: nunca se confirma solo, nunca cubre más de
`identity_max_ahead_s` sin que la persona lo apoye y se detiene en cuanto hay dos opciones parecidas.

Una propuesta puntúa entre 0 y 1: posición esperada × equipo × color × tamaño × tiempo sin verlo. No hay lectura de dorsales:
el dorsal solo se enseña si la persona lo ha escrito en la participación.
"""

from __future__ import annotations

import hashlib
import json
import math
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

import numpy as np

from .. import db, intervals, journal
from ..clocks import Timeline
from ..errors import AppError
from ..intervals import EPS, Interval
from . import paths
from . import samples as smp

MIN_LINK_S = 0.03               # restos más cortos que un fotograma no son una asociación
MANUAL_GAP_S = 2.0              # entre marcas de la persona más separadas no se inventa el camino
MANUAL_HZ = 10.0
PLAYER_M = 1.8                  # altura media: convierte alturas de caja en metros cuando no hay calibración
CROSS_IOU, CROSS_MIN_S = 0.4, 0.25
MIN_ISSUE_GAP_S = 1.0
OVERLAP_START_S = 0.5           # el detector puede abrir la pista nueva un poco antes de cerrar la vieja

LINK_KEYS = ("id", "match_id", "asset_id", "track_id", "player_id", "t_start", "t_end", "status", "source", "score", "reason", "player_name")
TRACK_KEYS = ("id", "run_id", "asset_id", "cls", "t_start", "t_end", "n", "mean_conf", "team_id", "team_conf", "color", "start_reason", "end_reason", "excluded")


# ── Lectura ──────────────────────────────────────────────────────────────────────────────────


def link_view(conn: sqlite3.Connection, link: dict[str, Any]) -> dict[str, Any]:
    if "player_name" not in link:
        link = {**link, "player_name": db.get(conn, "players", link["player_id"])["name"]}
    return {k: link[k] for k in LINK_KEYS}


def track_views(conn: sqlite3.Connection, tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    links = paths.links_by_track(conn, [t["id"] for t in tracks])
    return [{**{k: t[k] for k in TRACK_KEYS}, "links": [link_view(conn, ln) for ln in links.get(t["id"], [])]} for t in tracks]


def list_tracks(conn: sqlite3.Connection, asset_id: str, t_from: float | None = None, t_to: float | None = None, cls: str | None = None) -> list[dict[str, Any]]:
    """Pistas del análisis activo (también las excluidas, para poder recuperarlas) y las asociadas de análisis anteriores."""
    db.get(conn, "video_assets", asset_id)
    run = paths.active_run(conn, asset_id)
    rows = db.rows(conn, f"""SELECT * FROM tracks WHERE asset_id=? AND t_end>=? AND t_start<=? {'AND cls=?' if cls else ''}
        AND (run_id=? OR id IN (SELECT track_id FROM identity_links WHERE asset_id=? AND status='confirmed')) ORDER BY t_start, id""",
        (asset_id, -math.inf if t_from is None else t_from, math.inf if t_to is None else t_to, *([cls] if cls else []), run["id"] if run else "", asset_id))
    return track_views(conn, rows)


def pick(conn: sqlite3.Connection, asset_id: str, t: float, x: float, y: float) -> dict[str, Any]:
    """Pista bajo un clic. Entre personas superpuestas gana la que tiene el clic más centrado; a igualdad, la más cercana a cámara."""
    asset = db.get(conn, "video_assets", asset_id)
    aspect = (asset["width"] or 16) / (asset["height"] or 9)
    best: tuple[float, dict, np.ndarray] | None = None
    for tr in paths.window_tracks(conn, asset_id, t - 0.6, t + 0.6):
        box = paths.boxes_at(tr["samples"], np.array([t]))[0]
        if not np.isfinite(box[0]):
            continue
        bx, by, bw, bh = box
        # Los jugadores lejanos ocupan pocos píxeles: el margen es fijo en pantalla, no proporcional.
        dx, dy = abs(x - bx - bw / 2) / (bw / 2 + .008), abs(y - by - bh / 2) / (bh / 2 + .008 * aspect)
        if max(dx, dy) > 1:
            continue
        score = math.hypot(dx, dy) - .5 * (by + bh) + (10 if tr["cls"] == "ball" else 0)
        if best is None or score < best[0]:
            best = (score, tr, box)
    if best is None:
        return {"track": None, "box": None}
    return {"track": track_views(conn, [best[1]])[0], "box": {k: round(float(v), 5) for k, v in zip("xywh", best[2], strict=True)}}


# ── Vista previa ─────────────────────────────────────────────────────────────────────────────


def _track_of(conn: sqlite3.Connection, asset_id: str, track_id: str) -> dict[str, Any]:
    track = db.get(conn, "tracks", track_id)
    if track["asset_id"] != asset_id:
        raise AppError("pista_de_otro_video", "Esa pista es de otro vídeo.", {"track_id": track_id}, status=422)
    if track["cls"] == "ball":
        raise AppError("pista_del_balon", "Esa pista es del balón. Señala a un jugador.", {"track_id": track_id}, status=422)
    return track


def _player_of(conn: sqlite3.Connection, match_id: str, player_id: str) -> dict[str, Any]:
    player = db.get(conn, "players", player_id)
    if player["project_id"] != db.get(conn, "matches", match_id)["project_id"]:
        raise AppError("jugador_de_otro_proyecto", "Ese jugador es de otro proyecto.", {"player_id": player_id}, status=422)
    return player


def _range(track: dict[str, Any], t_start: float | None, t_end: float | None) -> Interval:
    a = track["t_start"] if t_start is None else max(float(t_start), track["t_start"])
    b = track["t_end"] if t_end is None else min(float(t_end), track["t_end"])
    if b - a < EPS:
        raise AppError("rango_vacio", "Ese rango queda fuera de la pista. Elige un tramo en el que se vea al jugador.", {"t_start": track["t_start"], "t_end": track["t_end"]}, status=422)
    return a, b


def _overlapping(conn: sqlite3.Connection, asset_id: str, a: float, b: float, status: tuple[str, ...] = ("confirmed",)) -> list[dict[str, Any]]:
    return [ln for ln in db.rows(conn, f"""SELECT l.*, p.name AS player_name FROM identity_links l JOIN players p ON p.id=l.player_id JOIN tracks t ON t.id=l.track_id
        WHERE l.asset_id=? AND l.status IN ({','.join('?' * len(status))}) AND l.t_start<? AND l.t_end>? AND t.excluded=0 ORDER BY l.t_start""",
        (asset_id, *status, b, a)) if min(b, ln["t_end"]) - max(a, ln["t_start"]) > MIN_LINK_S]


def conflicts(conn: sqlite3.Connection, asset_id: str, track_id: str, player_id: str, a: float, b: float) -> list[dict[str, Any]]:
    """Otro jugador confirmado en esa pista, o este mismo confirmado a la vez en otra."""
    return [ln for ln in _overlapping(conn, asset_id, a, b) if (ln["track_id"] == track_id) != (ln["player_id"] == player_id)]


def _dependent_events(conn: sqlite3.Connection, asset_id: str, track_ids: list[str], a: float, b: float) -> list[dict[str, Any]]:
    """Propuestas automáticas cuyo jugador o receptor sale de esas pistas en ese rango, o muy cerca: un pase se da antes de que lo reciba nadie."""
    marks = ",".join("?" * len(track_ids))
    return db.rows(conn, f"""SELECT * FROM events WHERE asset_id=? AND source='auto' AND review_status<>'rejected' AND t>=? AND t<=?
        AND (json_extract(evidence,'$.track_id') IN ({marks}) OR json_extract(evidence,'$.other_track_id') IN ({marks}))""",
        (asset_id, a - 6.0, b + 6.0, *track_ids, *track_ids))


def preview(conn: sqlite3.Connection, asset_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Intervalo que cambiaría, choques con lo ya confirmado y jugadas que cambiarían de autor o de receptor al guardarlo con `link`.

    Con `t` y sin rango, se limita al trozo de la pista que rodea al clic y que nadie ha confirmado ya.
    """
    track, status = _track_of(conn, asset_id, body["track_id"]), body.get("status") or "confirmed"
    _player_of(conn, track["match_id"], body["player_id"])
    a, b = _range(track, body.get("t_start"), body.get("t_end"))
    t = body.get("t")
    if t is not None and body.get("t_start") is None and body.get("t_end") is None:
        clash = conflicts(conn, asset_id, track["id"], body["player_id"], a, b)
        # Un clic nuevo no se lleva por delante lo que ya confirmaste de este jugador, salvo que sea justo lo que corrige.
        for avoid in (clash, [ln for ln in clash if ln["track_id"] == track["id"]]):
            free = [s for s in intervals.subtract([(a, b)], [(ln["t_start"], ln["t_end"]) for ln in avoid]) if s[0] - EPS <= t <= s[1] + EPS]
            if free:
                a, b = free[0]
                break
    gone = _giving_way(conn, track, body["player_id"], a, b, status)
    after = _links_after(conn, track, body["player_id"], a, b, status, {ln["id"] for ln in gone})
    changed = [e["id"] for e, _ in _new_authors(conn, track["match_id"], asset_id, _touched(track, gone), a, b, _lookup(after))]
    return {"t_start": a, "t_end": b, "seconds": round(b - a, 3), "affected_events": len(changed), "affected_ids": changed,
            "conflicts": [link_view(conn, ln) for ln in conflicts(conn, asset_id, track["id"], body["player_id"], a, b)]}


def _links_after(conn: sqlite3.Connection, track: dict[str, Any], player_id: str, a: float, b: float, status: str, gone: set[str]) -> list[dict[str, Any]]:
    """Asociaciones confirmadas del vídeo como las dejaría `_assign`, sin escribir nada."""
    out = []
    for ln in _confirmed(conn, track["asset_id"]):
        if ln["id"] in gone:
            out += [{**ln, "t_start": s, "t_end": e} for s, e in ((ln["t_start"], a), (b, ln["t_end"])) if e - s > MIN_LINK_S]
        else:
            out.append(ln)
    return [*out, {"track_id": track["id"], "player_id": player_id, "t_start": a, "t_end": b}] if status == "confirmed" else out


# ── Cambios de la persona ────────────────────────────────────────────────────────────────────


@contextmanager
def _within(conn: sqlite3.Connection, match_id: str, label: str, author: str, change: journal.Change | None) -> Iterator[journal.Change]:
    if change is not None:
        yield change
    else:
        with journal.change(conn, match_id, label, author) as ch:
            yield ch


def _carve(ch: journal.Change, link: dict[str, Any], a: float, b: float) -> None:
    """Quita [a, b) de una asociación: la acorta, la parte en dos o la borra."""
    left, right = a - link["t_start"] > MIN_LINK_S, link["t_end"] - b > MIN_LINK_S
    if left:
        ch.update("identity_links", link["id"], {"t_end": a})
    if right:
        if left:
            ch.insert("identity_links", {k: link[k] for k in ("asset_id", "track_id", "player_id", "t_end", "status", "source", "score", "reason")} | {"t_start": b})
        else:
            ch.update("identity_links", link["id"], {"t_start": b})
    if not left and not right:
        ch.delete("identity_links", link["id"])


def _giving_way(conn: sqlite3.Connection, track: dict[str, Any], player_id: str, a: float, b: float, status: str) -> list[dict[str, Any]]:
    """Asociaciones que se retiran de [a, b) al decir que esa pista es (o no es) ese jugador."""
    def contradicts(ln: dict[str, Any]) -> bool:
        same_track, same_player = ln["track_id"] == track["id"], ln["player_id"] == player_id
        # Un rechazo solo habla de este jugador en esta pista. Una confirmación desplaza además al otro jugador de la
        # pista y a este mismo jugador de cualquier otra pista simultánea: nadie está en dos sitios a la vez.
        return (same_track and same_player) or (status == "confirmed" and ln["status"] != "rejected" and (same_track or same_player))
    return [ln for ln in _overlapping(conn, track["asset_id"], a, b, ("confirmed", "proposed", "deferred", "rejected")) if contradicts(ln)]


def _touched(track: dict[str, Any], gone: list[dict[str, Any]]) -> list[str]:
    return sorted({track["id"], *(ln["track_id"] for ln in gone)})


def _assign(ch: journal.Change, track: dict[str, Any], player_id: str, a: float, b: float, status: str, *, source: str = "user",
            score: float | None = None, reason: dict[str, Any] | None = None, reuse: str | None = None) -> dict[str, Any]:
    """Escribe «esta pista es (o no es) este jugador» en [a, b), retirando lo que lo contradiga. `reuse`: fila que se convierte."""
    gone = [ln for ln in _giving_way(ch.conn, track, player_id, a, b, status) if ln["id"] != reuse]
    for ln in gone:
        _carve(ch, ln, a, b)
    data = {"player_id": player_id, "t_start": a, "t_end": b, "status": status, "source": source, "score": score, "reason": reason or {}}
    row = ch.update("identity_links", reuse, data) if reuse else ch.insert("identity_links", {"asset_id": track["asset_id"], "track_id": track["id"], **data})
    _sync_events(ch, track["asset_id"], _touched(track, gone), a, b)
    return row


def _sync_events(ch: journal.Change, asset_id: str, track_ids: list[str], a: float, b: float) -> None:
    """Pone al día el autor de las jugadas propuestas que dependen de esas pistas."""
    for e, patch in _new_authors(ch.conn, ch.match_id, asset_id, track_ids, a, b, players_at(ch.conn, asset_id)):
        ch.update("events", e["id"], patch)


def _new_authors(conn: sqlite3.Connection, match_id: str, asset_id: str, track_ids: list[str], a: float, b: float,
                 who: Callable[[str | None, float], str | None]) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """(jugada, lo que cambia en ella) si cada pista es de quien dice `who`. Lo que la persona ya revisó no se toca, salvo para
    rellenar un jugador que estaba sin saber."""
    out, teams = [], paths.player_teams(conn, match_id)
    for e in _dependent_events(conn, asset_id, track_ids, a, b):
        ev, patch, open_ = e["evidence"], {}, e["review_status"] in ("proposed", "deferred")     # dejarla para luego no es revisarla
        main = who(ev.get("track_id"), e["t"])
        if main != e["player_id"] and (open_ or e["player_id"] is None):
            patch["player_id"] = main
            if main in teams:
                patch["team_id"] = teams[main]
        if ev.get("other_track_id") and open_:
            other = who(ev["other_track_id"], ev.get("other_t", e["t"]))
            people = [{"player_id": other, "role": ev.get("other_role", "receiver")}] if other and other != patch.get("player_id", e["player_id"]) else []
            if people != e["participants"]:
                patch["participants"] = people
        if patch:
            out.append((e, patch))
    return out


def _confirmed(conn: sqlite3.Connection, asset_id: str) -> list[dict[str, Any]]:
    return db.rows(conn, "SELECT id, track_id, player_id, t_start, t_end FROM identity_links WHERE asset_id=? AND status='confirmed'", (asset_id,))


def players_at(conn: sqlite3.Connection, asset_id: str) -> Callable[[str | None, float], str | None]:
    """Función (pista, instante) → jugador confirmado, o None."""
    return _lookup(_confirmed(conn, asset_id))


def _lookup(links: list[dict[str, Any]]) -> Callable[[str | None, float], str | None]:
    table: dict[str, list[tuple[float, float, str]]] = {}
    for ln in links:
        table.setdefault(ln["track_id"], []).append((ln["t_start"], ln["t_end"], ln["player_id"]))

    def lookup(track_id: str | None, t: float) -> str | None:
        return next((p for a, b, p in table.get(track_id or "", []) if a - EPS <= t <= b + EPS), None)
    return lookup


def link(conn: sqlite3.Connection, asset_id: str, body: dict[str, Any], *, author: str = "local", change: journal.Change | None = None) -> dict[str, Any]:
    """Asocia (o, con status `rejected`, descarta) una pista a un jugador en un rango. Por defecto, toda la pista."""
    status = body.get("status") or "confirmed"
    if status not in ("confirmed", "rejected"):
        raise AppError("estado_no_valido", "Una asociación hecha a mano se confirma o se rechaza.", {"status": status}, status=422)
    track = _track_of(conn, asset_id, body["track_id"])
    player = _player_of(conn, track["match_id"], body["player_id"])
    a, b = _range(track, body.get("t_start"), body.get("t_end"))
    label = f"Identificar a {player['name']}" if status == "confirmed" else f"Descartar a {player['name']} en un tramo"
    with _within(conn, track["match_id"], label, author, change) as ch:
        row = _assign(ch, track, player["id"], a, b, status)
    return link_view(conn, row)


def split(conn: sqlite3.Connection, link_id: str, t: float, keep: str = "before", *, author: str = "local", change: journal.Change | None = None) -> list[dict[str, Any]]:
    """Divide una asociación en `t`. Lo que no se conserva queda marcado como «no es él»: no se le vuelve a proponer.

    `before`: se conserva [inicio, t); `after`: [t, fin); `both`: las dos partes, para poder tratarlas por separado.
    Devuelve las partes que siguen confirmadas.
    """
    ln = db.get(conn, "identity_links", link_id)
    if not ln["t_start"] + MIN_LINK_S < t < ln["t_end"] - MIN_LINK_S:
        raise AppError("corte_fuera", "El punto de corte tiene que estar dentro del tramo asociado.", {"t_start": ln["t_start"], "t_end": ln["t_end"]}, status=422)
    if keep not in ("before", "after", "both"):
        raise AppError("corte_no_valido", "Indica si conservas la parte anterior, la posterior o las dos.", {"keep": keep}, status=422)
    track = db.get(conn, "tracks", ln["track_id"])
    with _within(conn, ln["match_id"], "Dividir una pista", author, change) as ch:
        if keep == "both":
            first = ch.update("identity_links", link_id, {"t_end": t})
            rest = ch.insert("identity_links", {**{k: ln[k] for k in ("asset_id", "track_id", "player_id", "t_end", "status", "source", "score", "reason")}, "t_start": t})
            return [link_view(conn, first), link_view(conn, rest)]
        lost = (t, ln["t_end"]) if keep == "before" else (ln["t_start"], t)
        _assign(ch, track, ln["player_id"], *lost, "rejected", reason={"split_from": link_id})
    return [link_view(conn, r) for r in db.rows(conn, "SELECT * FROM identity_links WHERE track_id=? AND player_id=? AND status=? AND t_start>=? AND t_end<=? ORDER BY t_start",
                                                (ln["track_id"], ln["player_id"], ln["status"], ln["t_start"] - EPS, ln["t_end"] + EPS))]


def update_link(conn: sqlite3.Connection, link_id: str, patch: dict[str, Any], *, author: str = "local", change: journal.Change | None = None) -> dict[str, Any]:
    """Cambia jugador, rango o estado de una asociación con las mismas reglas que al crearla."""
    ln = db.get(conn, "identity_links", link_id)
    track = _track_of(conn, ln["asset_id"], ln["track_id"])
    status = patch.get("status") or ln["status"]
    if status not in ("confirmed", "rejected", "deferred", "proposed"):
        raise AppError("estado_no_valido", "Ese estado no existe.", {"status": status}, status=422)
    player = _player_of(conn, ln["match_id"], patch.get("player_id") or ln["player_id"])
    a, b = _range(track, patch.get("t_start", ln["t_start"]), patch.get("t_end", ln["t_end"]))
    label = {"confirmed": f"Confirmar a {player['name']}", "rejected": f"Descartar a {player['name']} en un tramo"}.get(status, "Cambiar una asociación")
    with _within(conn, ln["match_id"], label, author, change) as ch:
        # Lo que se suelta al encoger el rango también cambia de autor en las jugadas propuestas.
        row = _assign(ch, track, player["id"], a, b, status, source=ln["source"], score=ln["score"], reason=ln["reason"], reuse=link_id)
        _sync_events(ch, ln["asset_id"], [track["id"]], min(a, ln["t_start"]), max(b, ln["t_end"]))
    return link_view(conn, row)


def unlink(conn: sqlite3.Connection, link_id: str, *, author: str = "local") -> None:
    ln = db.get(conn, "identity_links", link_id)
    with journal.change(conn, ln["match_id"], "Quitar una asociación", author) as ch:
        ch.delete("identity_links", link_id)
        _sync_events(ch, ln["asset_id"], [ln["track_id"]], ln["t_start"], ln["t_end"])


def update_track(conn: sqlite3.Connection, track_id: str, patch: dict[str, Any], *, author: str = "local") -> dict[str, Any]:
    track = db.get(conn, "tracks", track_id)
    data = {k: patch[k] for k in ("cls", "team_id", "excluded") if k in patch}
    if data.get("cls") not in (None, *smp.CLASSES):
        raise AppError("clase_no_valida", "Esa clase de pista no existe.", {"cls": data["cls"]}, status=422)
    if "team_id" in data:
        if data["team_id"] is not None:
            match = db.get(conn, "matches", track["match_id"])
            if data["team_id"] not in (match["home_team_id"], match["away_team_id"]):
                raise AppError("equipo_no_valido", "Ese equipo no juega este partido.", {"team_id": data["team_id"]}, status=422)
        data["team_conf"] = None if data["team_id"] is None else 1.0   # lo ha dicho la persona
    label = "Excluir una pista" if data.get("excluded") else "Cambiar una pista"
    with journal.change(conn, track["match_id"], label, author) as ch:
        track = ch.update("tracks", track_id, data)
    return track_views(conn, [track])[0]


# ── Marcas manuales ──────────────────────────────────────────────────────────────────────────


def manual_track(conn: sqlite3.Connection, asset_id: str, player_id: str, boxes: list[dict[str, float]], *, author: str = "local") -> dict[str, Any]:
    """Seguimiento hecho por la persona, para cuando no hay detector o el detector no lo ve.

    Se interpola solo entre marcas a menos de `MANUAL_GAP_S`; más lejos quedan como tramos separados. Las marcas anteriores
    del mismo jugador que estén cerca se unen a las nuevas. Los fotogramas intermedios llevan `MANUAL | INTERPOLATED`.
    """
    asset = db.get(conn, "video_assets", asset_id)
    match_id = asset["match_id"]
    player = _player_of(conn, match_id, player_id)
    if not boxes:
        raise AppError("sin_marcas", "Marca al jugador en al menos un fotograma.", status=422)
    for b in boxes:
        ok = all(math.isfinite(float(b[k])) for k in "txywh") and b["w"] > 0 and b["h"] > 0 and b["x"] < 1 and b["y"] < 1 and b["x"] + b["w"] > 0 and b["y"] + b["h"] > 0
        if not ok or b["t"] < 0 or (asset["duration_s"] and b["t"] > asset["duration_s"] + EPS):
            raise AppError("marca_no_valida", "Una de las cajas queda fuera de la imagen o del vídeo. Márcala otra vez.", {"t": b.get("t")}, status=422)
    frame = 1.0 / (asset["fps_avg"] or 25.0)
    marks = {round(float(b["t"]), 4): [float(b[k]) for k in "xywh"] for b in boxes}
    for old in db.rows(conn, """SELECT DISTINCT t.id FROM tracks t JOIN analysis_runs r ON r.id=t.run_id JOIN identity_links l ON l.track_id=t.id
            WHERE t.asset_id=? AND r.profile='manual' AND l.player_id=? AND l.status='confirmed' AND t.t_start<=? AND t.t_end>=?""",
            (asset_id, player_id, max(marks) + MANUAL_GAP_S, min(marks) - MANUAL_GAP_S)):
        s = smp.read_track(conn, old["id"])
        for r in s[(s["flags"] & smp.INTERPOLATED) == 0]:
            marks.setdefault(round(float(r["t"]), 4), [float(r[k]) for k in "xywh"])
    times = np.array(sorted(marks))
    groups = np.split(times, np.flatnonzero(np.diff(times) > MANUAL_GAP_S + EPS) + 1)
    wanted = float(boxes[-1]["t"])
    chosen: dict[str, Any] | None = None
    with journal.change(conn, match_id, f"Marcar a mano a {player['name']}", author) as ch:
        run = _manual_run(conn, asset)
        for group in groups:
            samples = _interpolate(group, np.array([marks[t] for t in group.tolist()]))
            # La pista no entra en el diario porque sus muestras tampoco: al deshacer desaparece la asociación, que es lo que cuenta.
            track = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": match_id, "asset_id": asset_id, "cls": "player", "t_start": float(group[0]),
                                               "t_end": float(max(group[-1], group[0] + frame)), "n": len(samples), "mean_conf": 1.0, "start_reason": "start", "end_reason": "end",
                                               "team_id": paths.player_teams(conn, match_id).get(player_id), "team_conf": 1.0})
            smp.write_track(conn, track["id"], samples)
            _assign(ch, track, player_id, track["t_start"], track["t_end"], "confirmed", reason={"manual_marks": len(group)})
            if chosen is None or group[0] - EPS <= wanted <= group[-1] + EPS:
                chosen = track
        conn.execute("UPDATE analysis_runs SET t_start=min(t_start,?), t_end=max(t_end,?) WHERE id=?", (float(times[0]), float(times[-1]) + frame, run["id"]))
    return track_views(conn, [chosen])[0]


def _interpolate(t: np.ndarray, boxes: np.ndarray) -> np.ndarray:
    grid = [t] + [np.linspace(a, b, max(2, math.ceil((b - a) * MANUAL_HZ) + 1))[1:-1] for a, b in zip(t[:-1], t[1:], strict=True)]
    every = np.unique(np.concatenate(grid))
    filled = np.stack([np.interp(every, t, boxes[:, k]) for k in range(4)], 1)
    marked = np.isin(every, t)
    return smp.make_samples(every, filled, 1.0, np.where(marked, smp.MANUAL, smp.MANUAL | smp.INTERPOLATED))


def _manual_run(conn: sqlite3.Connection, asset: dict[str, Any]) -> dict[str, Any]:
    """Un único «análisis» por vídeo que agrupa las marcas a mano. No es el activo: sus pistas se ven por estar confirmadas."""
    run = db.one(conn, "SELECT * FROM analysis_runs WHERE asset_id=? AND profile='manual'", (asset["id"],))
    return run or db.insert(conn, "analysis_runs", {"match_id": asset["match_id"], "asset_id": asset["id"], "kind": "tracking", "profile": "manual", "config_hash": f"manual:{asset['id']}",
                                                    "model": {"name": "Marcas de la persona"}, "t_start": 0.0, "t_end": 0.0, "status": "done", "is_active": False})


# ── Propuestas ───────────────────────────────────────────────────────────────────────────────


# Clave de un paso ya calculado → (partes libres de cada pista que miró, resultado).
_Memory = dict[tuple, tuple[dict[tuple[str, str], list[Interval]], Any]]


class _Scene:
    """Lo que hace falta de un vídeo para proponer continuaciones, leído una vez."""

    def __init__(self, conn: sqlite3.Connection, asset_id: str, memory: _Memory):
        from .calibration import FieldMap
        self.conn, self.asset = conn, db.get(conn, "video_assets", asset_id)
        self.match_id = self.asset["match_id"]
        self.aspect = (self.asset["width"] or 16) / (self.asset["height"] or 9)
        self.limits = paths.limits(conn, self.match_id)
        self.timeline = Timeline.load(conn, self.match_id)
        self.field = FieldMap.load(conn, asset_id)
        self.teams = paths.player_teams(conn, self.match_id)
        self.run = paths.active_run(conn, asset_id)
        rows = db.rows(conn, "SELECT * FROM tracks WHERE run_id=? AND excluded=0 AND cls IN ('person','player','goalkeeper') ORDER BY t_start", (self.run["id"],)) if self.run else []
        self.tracks = {r["id"]: r for r in rows}
        self.t0 = np.array([r["t_start"] for r in rows])
        self.t1 = np.array([r["t_end"] for r in rows])
        self.ids = [r["id"] for r in rows]
        self.taken: dict[str, list[dict[str, Any]]] = {}
        for ln in db.rows(conn, "SELECT * FROM identity_links WHERE asset_id=? AND status IN ('confirmed','rejected') ORDER BY t_start", (asset_id,)):
            self.taken.setdefault(ln["track_id"], []).append(ln)
        self.memory, self.used, self.asked = memory, {}, {}
        play = [(s["t_start"], s["t_end"]) for s in self.timeline.play if s["asset_id"] == asset_id]
        self.horizon = max([self.asset["duration_s"] or 0.0, *(b for _, b in play)])
        # Fuera del juego marcado o de lo analizado no se pierde a nadie: no hay nada que revisar.
        self.watched = intervals.intersect(play or [(0.0, self.horizon)], paths.analysed_ranges(conn, asset_id))
        # Un corte dentro del propio juego no es un tramo: lo guardan los análisis en sus estadísticas.
        found = {c for r in db.rows(conn, "SELECT stats FROM analysis_runs WHERE asset_id=? AND is_active=1", (asset_id,)) for c in r["stats"].get("cuts", [])}
        self.cuts = sorted(found | {s[k] for s in self.timeline.segments if s["asset_id"] == asset_id and s["kind"] in ("replay", "closeup", "no_field") for k in ("t_start", "t_end")})

    def alive(self, a: float, b: float) -> list[dict[str, Any]]:
        """Pistas del análisis activo que tocan [a, b]."""
        return [self.tracks[self.ids[i]] for i in np.flatnonzero((self.t0 <= b) & (self.t1 >= a))]

    def free(self, track: dict[str, Any], player_id: str) -> list[Interval]:
        """Partes de la pista que nadie ha confirmado y que no se han descartado para este jugador."""
        taken = [(ln["t_start"], ln["t_end"]) for ln in self.taken.get(track["id"], []) if ln["status"] == "confirmed" or ln["player_id"] == player_id]
        self.asked[track["id"], player_id] = out = intervals.subtract([(track["t_start"], track["t_end"])], taken)
        return out

    def remember(self, key: tuple, compute: Callable[[], Any]) -> Any:
        """`compute()`, o lo que dio la última vez con la misma clave si las pistas que miró siguen igual de libres."""
        found = self.memory.get(key)
        if found is None or any(self.free(self.tracks[t], p) != free for (t, p), free in found[0].items()):
            self.asked = {}
            result = compute()
            found = (self.asked, result)
        self.used[key] = found
        return found[1]

    def cut_between(self, a: float, b: float) -> bool:
        return any(min(a, b) - .05 <= c <= max(a, b) + .05 for c in self.cuts)


class _Tip:
    """Punta de una ruta: dónde estaba el jugador al dejar de verlo, hacia delante (`way` = 1) o hacia atrás (−1)."""

    def __init__(self, samples: np.ndarray, way: int, rgb: list[float] | None, reason: str):
        part = samples if way > 0 else samples[::-1]
        last = part[-1]
        self.way, self.t, self.rgb, self.reason = way, float(last["t"]), rgb, reason
        self.box = np.array([float(last[k]) for k in "xywh"])
        near = samples[np.abs(samples["t"] - self.t) <= .8]
        self.velocity = np.zeros(2)     # unidades de imagen por segundo, en el sentido del tiempo real
        if len(near) >= 3:
            f = paths.feet(near)
            self.velocity = np.polyfit(near["t"] - self.t, f, 1)[0]


def _foot(box: np.ndarray) -> np.ndarray:
    return np.array([box[0] + box[2] / 2, box[1] + box[3]])


def _camera_shift(data: dict[str, np.ndarray], a: float, b: float, exclude: str) -> np.ndarray | None:
    """Desplazamiento mediano de la imagen entre a y b, según las demás pistas que se ven en los dos instantes.

    Mezcla cámara y movimiento general del juego, que es justo lo que hay que restar para saber si un jugador «no se ha movido».
    """
    lo, hi = min(a, b), max(a, b)
    moves = []
    for track_id, s in data.items():
        if track_id == exclude or s["t"][0] > lo + .05 or s["t"][-1] < hi - .05:
            continue
        box = paths.boxes_at(s, np.array([a, b]))
        if np.isfinite(box).all():
            moves.append(_foot(box[1]) - _foot(box[0]))
    return np.median(np.array(moves), axis=0) if len(moves) >= 3 else None


def _score(scene: _Scene, tip: _Tip, track: dict[str, Any], first: np.void, team_id: str | None, shift: np.ndarray | None) -> tuple[float, list[str]]:
    """Parecido de una pista con la continuación esperada, y los motivos en palabras."""
    t, dt = float(first["t"]), abs(float(first["t"]) - tip.t)
    box = np.array([float(first[k]) for k in "xywh"])
    reasons: list[str] = []
    h0, h1 = tip.box[3], box[3]
    jump = tip.reason == "cut" or track["start_reason" if tip.way > 0 else "end_reason"] == "cut" or scene.cut_between(tip.t, t)
    p, _ = scene.field.project(np.array([tip.t, t]), np.array([_foot(tip.box), _foot(box)])) if scene.field else (np.full((2, 2), np.nan), None)
    limit = scene.limits["max_speed_ms"] * dt + scene.limits["jump_tolerance_m"] + .5
    if np.isfinite(p).all():
        distance = moved = float(np.linalg.norm(p[1] - p[0]))
        where = "en el campo"
    elif jump:
        distance = moved = None     # tras un cambio de plano, la posición en la imagen no dice nada
    else:
        scale = np.array([scene.aspect, 1.0]) / ((h0 + h1) / 2) * PLAYER_M
        cam = shift if shift is not None else np.zeros(2)
        delta = _foot(box) - _foot(tip.box) - cam
        moved = float(np.linalg.norm(delta * scale))
        drift = np.zeros(2) if shift is None else cam / (t - tip.t) if t != tip.t else np.zeros(2)
        expected = (tip.velocity - drift) * (t - tip.t) * .6      # la inercia se gasta: nadie sigue en línea recta 3 s
        distance = float(np.linalg.norm((delta - expected) * scale))
        where = "según la altura del jugador"
    score = 1.0
    if distance is None:
        score *= .5
        reasons.append("Hay un cambio de plano en medio: la posición no sirve de pista")
    else:
        if moved > limit:
            return 0.0, [f"Tendría que haber corrido {_num(moved)} m en {_num(dt)} s"]
        score *= math.exp(-.5 * (distance / (1.0 + 2.2 * dt)) ** 2)
        reasons.append(f"A {_num(distance)} m de donde se le esperaba ({where})")
        ratio = h1 / h0
        score *= math.exp(-.5 * (math.log(ratio) / .3) ** 2)
        if not .75 < ratio < 1.33:
            reasons.append("Tamaño distinto")
    if track["team_id"] and team_id:
        same = track["team_id"] == team_id
        sure = track["team_conf"] if track["team_conf"] is not None else .5
        score *= 1.0 if same else max(.05, .8 - sure)
        reasons.append("Mismo equipo" if same else "Parece del otro equipo")
    else:
        score *= .85
        reasons.append("Equipo sin determinar")
    rgb = (track["color"] or {}).get("rgb")
    if rgb and tip.rgb:
        d = float(np.linalg.norm(np.subtract(rgb, tip.rgb))) / 255
        score *= max(.4, math.exp(-.5 * (d / .35) ** 2))
        reasons.append("Color de camiseta parecido" if d < .25 else "Color de camiseta distinto")
    score *= math.exp(-dt / 12)
    reasons.append(f"{'Reaparece' if tip.way > 0 else 'Se le deja de ver'} {_num(dt)} s {'después' if tip.way > 0 else 'antes'}")
    return score, reasons


def _num(v: float) -> str:
    return f"{v:.1f}".replace(".", ",")


def _candidates(scene: _Scene, tip: _Tip, player_id: str, until: float, own: np.ndarray) -> list[dict[str, Any]]:
    """Pistas que podrían continuar la ruta, de más a menos parecidas. `own`: últimas muestras de la ruta."""
    way, reach = tip.way, scene.limits["identity_gap_s"]
    lo, hi = sorted((tip.t - way * OVERLAP_START_S, tip.t + way * reach))
    if way > 0:
        hi = min(hi, until)
    else:
        lo = max(lo, until)
    pool = scene.alive(lo, hi)
    data = smp.read_tracks(scene.conn, [t["id"] for t in pool], min(lo, tip.t - 2), max(hi, tip.t + 2))
    out, shifts = [], {}
    for track in pool:
        s = data.get(track["id"])
        if s is None:
            continue
        free = [f for f in scene.free(track, player_id) if (f[1] > tip.t + .1 if way > 0 else f[0] < tip.t - .1)]
        if not free:
            continue
        a, b = free[0] if way > 0 else free[-1]
        score, both = paths.overlap(s, own)
        if both.sum() >= 3:
            if np.median(score[both]) < paths.SAME_BOX_IOU:
                continue            # se les ha visto a la vez en sitios distintos: es otra persona
            if (a if way > 0 else -b) <= way * tip.t + OVERLAP_START_S:
                out.append({"track_id": track["id"], "score": .95, "reasons": ["Es la misma caja que ya tenías confirmada"], "t_start": max(a, tip.t) if way > 0 else a, "t_end": b if way > 0 else min(b, tip.t)})
                continue
        edge = a if way > 0 else b
        if way * (edge - tip.t) < -OVERLAP_START_S or not lo - EPS <= edge <= hi + EPS:
            continue                # ya se le veía antes de perder al jugador, o aparece demasiado tarde
        first = s[np.argmin(np.abs(s["t"] - edge))]
        key = round(float(first["t"]), 2)
        if key not in shifts:
            shifts[key] = _camera_shift(data, tip.t, float(first["t"]), track["id"])
        value, reasons = _score(scene, tip, track, first, scene.teams.get(player_id), shifts[key])
        out.append({"track_id": track["id"], "score": round(value, 3), "reasons": reasons, "t_start": a, "t_end": b})
    return sorted(out, key=lambda c: -c["score"])


def _similar(scene: _Scene, track: dict[str, Any], team_id: str | None) -> bool:
    return not track["team_id"] or not team_id or track["team_id"] == team_id or (track["team_conf"] or 0) < .6


def crossings(scene: _Scene, track_id: str, run_id: str, a: float, b: float, team_id: str | None) -> list[tuple[float, float, str]]:
    """Ratos en que la pista se superpone con otra de aspecto parecido: ahí el seguimiento puede haberse cambiado de persona."""
    rows = db.rows(scene.conn, "SELECT * FROM tracks WHERE run_id=? AND id<>? AND excluded=0 AND cls IN ('person','player','goalkeeper') AND t_start<=? AND t_end>=?", (run_id, track_id, b, a))
    rows = [r for r in rows if _similar(scene, r, team_id)]
    out = []
    for lo in np.arange(a, b, 60.0):            # por minutos: una parte entera de todas las pistas no debe cargarse de golpe
        hi = min(b, lo + 60.0)
        ids = [r["id"] for r in rows if r["t_start"] <= hi and r["t_end"] >= lo]
        data = smp.read_tracks(scene.conn, [track_id, *ids], lo, hi)
        mine = data.pop(track_id, smp.empty())
        for other, s in data.items():
            score, _ = paths.overlap(mine, s)
            hit = np.flatnonzero(score >= CROSS_IOU)
            for part in np.split(hit, np.flatnonzero(np.diff(hit) > 3) + 1):
                if len(part) >= 2 and mine["t"][part[-1]] - mine["t"][part[0]] >= CROSS_MIN_S:
                    out.append((float(mine["t"][part[0]]), float(mine["t"][part[-1]]), other))
    return sorted(out)


def _crossing_issue(scene: _Scene, player_id: str, crossing: tuple[float, float, str], track_id: str, score: float) -> list[dict[str, Any]]:
    t0, t1, other = crossing
    rows = {r["id"]: r for r in db.rows(scene.conn, "SELECT * FROM tracks WHERE id IN (?,?)", (track_id, other))}
    cands = [{"track_id": i, "score": round(score if i == track_id else 1 - score, 3), "t_start": t1, "t_end": rows[i]["t_end"],
              "reasons": ["Es la pista que venía siguiéndole" if i == track_id else "Es la otra pista del cruce"]} for i in (track_id, other) if rows[i]["t_end"] - t1 > .3]
    if len(cands) < 2:                  # si una acaba en el cruce, ya lo trata la pérdida de identidad
        return []
    return [{"kind": "identity_ambiguous", "player_id": player_id, "at": t0, "way": 0, "t_start": t0, "t_end": t1, "reason": "crossing", "candidates": cands}]


def _lost_issue(scene: _Scene, player_id: str, tip: _Tip, reason: str, found: list[dict], until: float) -> list[dict[str, Any]]:
    gap = intervals.intersect([(min(tip.t, until), max(tip.t, until))], scene.watched)
    start, end = (gap[0] if tip.way > 0 else gap[-1]) if gap else (0.0, 0.0)
    if end - start < MIN_ISSUE_GAP_S:
        return []
    kind = "identity_ambiguous" if len(found) > 1 else "out_of_frame" if reason == "exit" and not found else "identity_lost"
    return [{"kind": kind, "player_id": player_id, "at": tip.t, "way": tip.way, "t_start": start, "t_end": end, "reason": reason or "unlinked", "candidates": found[:5]}]


def _follow(scene: _Scene, player_id: str, track: dict[str, Any], span: dict[str, Any], way: int, until: float, busy: list[Interval]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Encadena continuaciones claras desde un extremo confirmado. Se para, con aviso, en la primera duda."""
    lim, team = scene.limits, scene.teams.get(player_id)
    links: list[dict[str, Any]] = []
    a, b = span["t_start"], span["t_end"]
    edge, trust, anchor = (b if way > 0 else a), 1.0, span["link_id"]
    origin = edge
    reason = track["end_reason" if way > 0 else "start_reason"] if abs(edge - track["t_end" if way > 0 else "t_start"]) < .05 else ""
    while True:
        own = smp.read_track(scene.conn, track["id"], *((max(a, edge - 2), edge) if way > 0 else (edge, min(b, edge + 2))))
        if not len(own):
            return links, []
        tip = _Tip(own, way, (track["color"] or {}).get("rgb"), reason)
        found = [c for c in _candidates(scene, tip, player_id, until, own) if c["score"] >= .1]
        best, second = (found[0]["score"] if found else 0.0), (found[1]["score"] if len(found) > 1 else 0.0)
        clear = best * trust >= lim["identity_min_score"] and best - second >= lim["identity_margin"]
        if not clear:
            return links, _lost_issue(scene, player_id, tip, reason, found, until)
        c = found[0]
        x, y = (max(c["t_start"], tip.t), min(c["t_end"], until, origin + lim["identity_max_ahead_s"])) if way > 0 else \
               (max(c["t_start"], until, origin - lim["identity_max_ahead_s"]), min(c["t_end"], tip.t))
        spare = [s for s in intervals.subtract([(x, y)], [*busy, *((ln["t_start"], ln["t_end"]) for ln in links)]) if s[1] - s[0] > .2]
        if not spare:
            return links, []
        x, y = spare[0] if way > 0 else spare[-1]
        nxt = scene.tracks[c["track_id"]]
        crossing = next(iter(crossings(scene, nxt["id"], nxt["run_id"], x, y, team)[::way]), None)
        if crossing:                    # lo que hay detrás del cruce ya no está respaldado
            x, y = (x, crossing[0]) if way > 0 else (crossing[1], y)
        if y - x > .2:
            trust *= best
            links.append({"track_id": c["track_id"], "player_id": player_id, "t_start": x, "t_end": y, "score": round(trust, 3),
                          "reason": {"anchor": anchor, "way": way, "clues": c["reasons"], "second": round(second, 3)}})
        if crossing:
            return links, _crossing_issue(scene, player_id, crossing, nxt["id"], best)
        track, a, b, edge = nxt, x, y, (y if way > 0 else x)
        if (way > 0 and y >= min(until, origin + lim["identity_max_ahead_s"]) - .05) or (way < 0 and x <= max(until, origin - lim["identity_max_ahead_s"]) + .05):
            return links, []
        reason = track["end_reason" if way > 0 else "start_reason"]


def _propose(scene: _Scene, player_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Asociaciones propuestas y problemas pendientes de un jugador, a partir de lo que la persona ha confirmado."""
    spans = paths.spans_of(paths.links_of(scene.conn, scene.asset["id"], player_id))
    known = {r["id"]: r for r in db.rows(scene.conn, f"SELECT * FROM tracks WHERE id IN ({','.join('?' * len(spans))})", [s["track_id"] for s in spans])}
    team = scene.teams.get(player_id)
    links: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []

    def follow(span: dict[str, Any], way: int, until: float) -> list[dict[str, Any]]:
        lo, hi = sorted((span["t_end"] if way > 0 else span["t_start"], until))
        busy = intervals.intersect([(s["t_start"], s["t_end"]) for s in (*spans, *links)], [(lo, hi)])
        key = (player_id, way, until, tuple(busy), *(span[k] for k in ("link_id", "track_id", "t_start", "t_end")))
        got, problems = scene.remember(key, lambda: _follow(scene, player_id, known[span["track_id"]], span, way, until, busy))
        links.extend(got)
        return problems

    for i, span in enumerate(spans):
        nxt = spans[i + 1]["t_start"] if i + 1 < len(spans) else scene.horizon
        if nxt - span["t_end"] > paths.MIN_GAP_S:
            issues += follow(span, 1, nxt)
    for i, span in enumerate(spans):
        prev = max([s["t_end"] for s in (*spans, *links) if s["t_end"] <= span["t_start"] + EPS], default=0.0)
        if span["t_start"] - prev > MIN_ISSUE_GAP_S:
            problems = follow(span, -1, prev)
            if i == 0:                      # el hueco entre dos tramos confirmados ya tiene su aviso, el de ida
                issues += problems
    for span in spans:
        tr = known[span["track_id"]]
        a, b = span["t_start"], span["t_end"]
        for crossing in scene.remember((tr["id"], a, b, team), lambda tr=tr, a=a, b=b: crossings(scene, tr["id"], tr["run_id"], a, b, team)):
            issues += _crossing_issue(scene, player_id, crossing, tr["id"], .6)
    return links, issues


@dataclass
class _Kept:
    """Lo calculado para un vídeo en este proceso."""

    base: str                       # huella de pistas, calibración, tramos y criterios
    links: str                      # huella de las asociaciones
    issues: list[dict[str, Any]]
    memory: _Memory


_CACHE: dict[tuple[str, str], _Kept] = {}


def refresh(conn: sqlite3.Connection, asset_id: str) -> list[dict[str, Any]]:
    """Pone al día las propuestas de identidad del vídeo y devuelve los problemas abiertos.

    Solo recalcula si cambió algo de lo que dependen (asociaciones, pistas, calibración, tramos, análisis activo): así
    también vale después de deshacer o rehacer, que restauran las asociaciones pero no saben de propuestas. Si solo cambian
    las asociaciones, que es lo que pasa a cada clic, se rehacen únicamente los extremos afectados.
    """
    key = (conn.execute("PRAGMA database_list").fetchone()["file"], asset_id)
    match_id = db.get(conn, "video_assets", asset_id)["match_id"]
    confirmed = db.rows(conn, "SELECT id, track_id, player_id, t_start, t_end, status FROM identity_links WHERE asset_id=? AND status IN ('confirmed','rejected') ORDER BY id", (asset_id,))
    base = _digest([db.rows(conn, "SELECT id, is_active FROM analysis_runs WHERE asset_id=? ORDER BY id", (asset_id,)),
                    db.rows(conn, "SELECT count(*) AS n, max(updated_at) AS u, sum(excluded) AS e FROM tracks WHERE asset_id=?", (asset_id,)),
                    db.rows(conn, "SELECT id, status, updated_at FROM calibrations WHERE asset_id=? ORDER BY id", (asset_id,)),
                    db.rows(conn, "SELECT id, kind, t_start, t_end, review_status FROM segments WHERE asset_id=? ORDER BY id", (asset_id,)),
                    paths.player_teams(conn, match_id), paths.limits(conn, match_id)])
    stamp, kept = _digest(confirmed), _CACHE.get(key)
    if kept and (kept.base, kept.links) == (base, stamp):
        return kept.issues
    scene = _Scene(conn, asset_id, kept.memory if kept and kept.base == base else {})
    links, issues = [], []
    for player_id in sorted({ln["player_id"] for ln in confirmed if ln["status"] == "confirmed"}):
        got, problems = _propose(scene, player_id)
        links += got
        issues += problems
    with db.tx(conn):
        _store(conn, scene, _settle(links))
    _CACHE[key] = _Kept(base, stamp, issues, scene.used)
    return issues


def _digest(state: Any) -> str:
    return hashlib.sha256(json.dumps(state, sort_keys=True, default=str).encode()).hexdigest()


def _settle(links: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Dos jugadores no pueden ser la misma pista a la vez: gana la propuesta con más respaldo y la otra se retira."""
    out: list[dict[str, Any]] = []
    for ln in sorted(links, key=lambda x: -x["score"]):
        if not any(o["track_id"] == ln["track_id"] and min(o["t_end"], ln["t_end"]) - max(o["t_start"], ln["t_start"]) > MIN_LINK_S for o in out):
            out.append(ln)
    return out


def _store(conn: sqlite3.Connection, scene: _Scene, links: list[dict[str, Any]]) -> None:
    """Guarda las propuestas conservando el identificador de las que ya estaban. No pasan por el diario: no son de la persona."""
    rows = db.rows(conn, "SELECT * FROM identity_links WHERE asset_id=? AND status='proposed' AND source='auto'", (scene.asset["id"],))
    old, kept = {(r["track_id"], r["player_id"]): r for r in rows}, set()
    for ln in links:
        data = {k: ln[k] for k in ("t_start", "t_end", "score", "reason")}
        row = old.pop((ln["track_id"], ln["player_id"]), None)
        if row is None:
            row = db.insert(conn, "identity_links", {"match_id": scene.match_id, "asset_id": scene.asset["id"], "track_id": ln["track_id"], "player_id": ln["player_id"], "status": "proposed", "source": "auto", **data})
        elif any(row[k] != v for k, v in data.items()):
            db.update(conn, "identity_links", row["id"], data)
        kept.add(row["id"])
    for row in rows:
        if row["id"] not in kept:       # incluye las repetidas que puede devolver un «deshacer»
            db.delete(conn, "identity_links", row["id"])


# ── Después de un análisis ───────────────────────────────────────────────────────────────────


def propose_after_run(conn: sqlite3.Connection, run_id: str, *, replace_confirmed: bool = False) -> dict[str, Any]:
    """Se llama al activar un seguimiento nuevo. Lo confirmado se conserva sobre sus pistas originales y solo se propone en
    los ratos sin cubrir. Con `replace_confirmed`, además se traslada a las pistas nuevas que ocupan la misma caja."""
    run = db.get(conn, "analysis_runs", run_id)
    moved = _transfer(conn, run) if replace_confirmed else 0
    issues = refresh(conn, run["asset_id"])
    proposed = db.one(conn, "SELECT count(*) AS n FROM identity_links WHERE asset_id=? AND status='proposed' AND source='auto'", (run["asset_id"],))["n"]
    return {"moved": moved, "proposed": proposed, "to_review": len(issues)}


def _transfer(conn: sqlite3.Connection, run: dict[str, Any]) -> int:
    """Pasa las asociaciones confirmadas a las pistas nuevas que coinciden caja a caja. Lo que no coincide se queda como estaba.

    Cada asociación nueva guarda en `reason` de cuál viene y con qué solape, y todo es un único paso de deshacer.
    """
    links = db.rows(conn, """SELECT l.* FROM identity_links l JOIN tracks t ON t.id=l.track_id JOIN analysis_runs r ON r.id=t.run_id
        WHERE l.asset_id=? AND l.status='confirmed' AND t.run_id<>? AND r.profile<>'manual' ORDER BY l.t_start""", (run["asset_id"], run["id"]))
    n = 0
    with journal.change(conn, run["match_id"], "Trasladar identidades al análisis nuevo", "auto") as ch:
        for ln in links:
            mine = smp.read_track(conn, ln["track_id"], ln["t_start"], ln["t_end"])
            rows = db.rows(conn, "SELECT * FROM tracks WHERE run_id=? AND excluded=0 AND cls IN ('person','player','goalkeeper') AND t_start<=? AND t_end>=?", (run["id"], ln["t_end"], ln["t_start"]))
            data = smp.read_tracks(conn, [r["id"] for r in rows], ln["t_start"], ln["t_end"])
            for r in rows:
                s = data.get(r["id"], smp.empty())
                for a, b, score in paths.same_person(s, mine):
                    # Entre la última muestra común y el borde de la asociación puede faltar un paso de muestreo: no se deja un resto.
                    a = max(ln["t_start"], r["t_start"]) if a - ln["t_start"] < .2 else a
                    b = min(ln["t_end"], r["t_end"]) if ln["t_end"] - b < .2 else b
                    _assign(ch, r, ln["player_id"], a, b, "confirmed", source="auto", score=round(score, 3),
                            reason={"moved_from": ln["id"], "from_track": ln["track_id"], "overlap": round(score, 3)})
                    n += 1
    return n
