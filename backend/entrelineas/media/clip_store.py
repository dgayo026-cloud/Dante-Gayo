"""Clips guardados y colecciones: crear, sacar de eventos, ordenar y enseñar.

Un clip es solo un rango de un vídeo con sus opciones de presentación; no ocupa disco hasta que se exporta.
Un clip que junta varios eventos los guarda todos en `render.event_ids` (la tabla solo tiene sitio para uno).
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable
from typing import Any

from .. import db
from ..clocks import Timeline
from ..domain import events as event_store
from ..errors import AppError, Conflict, NotFound
from ..intervals import EPS
from ..metrics import criteria
from . import exports

EVENTS = "event_ids"


# ── Leer ─────────────────────────────────────────────────────────────────────────────────────


def find(conn: sqlite3.Connection, *, ids: list[str] | None = None, match_id: str | None = None, project_id: str | None = None,
         favorite: bool | None = None, player_id: str | None = None, event_id: str | None = None) -> list[db.Row]:
    """Clips que cumplen todo lo pedido, en orden de partido. Con `ids`, en el orden de la lista."""
    if ids is None and not (match_id or project_id or player_id or event_id):
        raise AppError("falta_filtro", "Indica de qué partido o de qué proyecto quieres los clips.")
    rows = db.rows(conn, """SELECT c.* FROM clips c JOIN matches m ON m.id=c.match_id WHERE (:ids IS NULL OR c.id IN (SELECT value FROM json_each(:ids)))
        AND (:match IS NULL OR c.match_id=:match) AND (:project IS NULL OR m.project_id=:project) AND (:favorite IS NULL OR c.favorite=:favorite)
        AND (:player IS NULL OR c.player_id=:player)
        AND (:event IS NULL OR c.event_id=:event OR EXISTS (SELECT 1 FROM json_each(c.render, '$.event_ids') WHERE value=:event))""",
        {"ids": ids, "match": match_id, "project": project_id, "favorite": favorite, "player": player_id, "event": event_id})
    if ids is not None:
        order = {c: i for i, c in enumerate(ids)}
        return sorted(rows, key=lambda c: order[c["id"]])
    return in_order(conn, rows)


def in_order(conn: sqlite3.Connection, rows: Iterable[db.Row]) -> list[db.Row]:
    """Orden cronológico: por partido y, dentro de él, por el reloj del vídeo de referencia (una segunda cámara se intercala)."""
    rows = list(rows)
    lines = {m: Timeline.load(conn, m) for m in {c["match_id"] for c in rows}}

    def key(c: db.Row) -> tuple:
        line = lines[c["match_id"]]
        asset_id, t = line.to_reference(c["asset_id"], c["t_start"])
        return line.match["date"] or "", line.match["created_at"], c["match_id"], line.assets[asset_id]["ord"], t, c["t_end"], c["id"]

    return sorted(rows, key=key)


def views(conn: sqlite3.Connection, rows: list[db.Row]) -> list[dict[str, Any]]:
    """Clip de types.ts, en un número fijo de consultas por partido."""
    lines = {m: Timeline.load(conn, m) for m in {c["match_id"] for c in rows}}
    found = {e["id"]: e for e in event_store.load(conn, ids=list({c["event_id"] for c in rows if c["event_id"]}))} if rows else {}
    files: dict[str, list[dict]] = {c["id"]: [] for c in rows}
    made = db.rows(conn, "SELECT * FROM exports WHERE kind='clip' AND json_extract(params,'$.clip_id') IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, id", (list(files),))
    for view in exports.views(conn, made):
        files[view["params"]["clip_id"]].append(view)
    out = []
    for c in rows:
        line = lines[c["match_id"]]
        out.append({**c, "render": {k: v for k, v in c["render"].items() if k != EVENTS}, "event_ids": event_ids(c),
                    "clock": line.locate(c["asset_id"], c["t_start"]).as_dict(), "match_title": line.match["title"],
                    "event": found.get(c["event_id"]), "exports": files[c["id"]]})
    return out


def event_ids(clip: db.Row) -> list[str]:
    return clip["render"].get(EVENTS) or ([clip["event_id"]] if clip["event_id"] else [])


# ── Crear y corregir ─────────────────────────────────────────────────────────────────────────


def create(conn: sqlite3.Connection, data: db.Row) -> db.Row:
    match = db.get(conn, "matches", data["match_id"])
    row = _checked(conn, match, data)
    if not (row.get("title") or "").strip():
        row["title"] = _title(conn, row)
    return db.insert(conn, "clips", row)


def update(conn: sqlite3.Connection, clip_id: str, patch: db.Row) -> db.Row:
    clip = db.get(conn, "clips", clip_id)
    if "title" in patch and not (patch["title"] or "").strip():
        raise AppError("falta_titulo", "El clip necesita un título.")
    if "render" in patch and clip["render"].get(EVENTS):
        patch = {**patch, "render": {**patch["render"], EVENTS: clip["render"][EVENTS]}}
    row = _checked(conn, db.get(conn, "matches", clip["match_id"]), {**clip, **patch})
    return db.update(conn, "clips", clip_id, {k: row[k] for k in {*patch, "t_start", "t_end"}})


def _checked(conn: sqlite3.Connection, match: db.Row, data: db.Row) -> db.Row:
    asset = db.get(conn, "video_assets", data["asset_id"])
    if asset["match_id"] != match["id"]:
        raise AppError("video_no_valido", "Ese vídeo no es de este partido.", status=422)
    for key, table, what in (("event_id", "events", "el evento en este partido"), ("sequence_id", "sequences", "la secuencia en este partido")):
        if data.get(key):
            other = db.find(conn, table, data[key])
            if other is None or other["match_id"] != match["id"]:
                raise NotFound(what, data[key])
    for player_id in filter(None, (data.get("player_id"), (data.get("render") or {}).get("follow_player_id"))):
        player = db.find(conn, "players", player_id)
        if player is None or player["project_id"] != match["project_id"]:
            raise NotFound("el jugador en este proyecto", player_id)
    if data["t_end"] <= data["t_start"]:
        raise AppError("rango_no_valido", "El final tiene que ser posterior al inicio.", status=422)
    start, end = max(0.0, data["t_start"]), min(data["t_end"], _limit(asset))
    if end - start <= EPS:
        raise AppError("rango_no_valido", "El clip cae entero fuera del vídeo.", {"duration_s": asset["duration_s"]}, status=422)
    return {**data, "t_start": start, "t_end": end}


def _limit(asset: db.Row) -> float:
    return asset["usable_until_s"] or asset["duration_s"] or float("inf")


def _title(conn: sqlite3.Connection, clip: db.Row) -> str:
    if clip.get("event_id"):
        event = event_store.load(conn, ids=[clip["event_id"]])[0]
        return f"{event['type_label']} · {event['clock']['label']}"
    label = Timeline.load(conn, clip["match_id"]).locate(clip["asset_id"], clip["t_start"]).label
    named = clip.get("sequence_id") and db.get(conn, "sequences", clip["sequence_id"])["title"]
    return f"{named or 'Clip'} · {label}"


# ── A partir de eventos ──────────────────────────────────────────────────────────────────────


def from_events(conn: sqlite3.Connection, ids: list[str], *, before_s: float | None = None, after_s: float | None = None,
                merge_overlaps: bool = False) -> list[db.Row]:
    """Un clip por evento, en orden de partido. El rango puesto a mano en un evento manda sobre los márgenes."""
    found = event_store.load(conn, ids=ids)
    if missing := set(ids) - {e["id"] for e in found}:
        raise NotFound("el evento", next(i for i in ids if i in missing))
    if len(projects := {db.get(conn, "matches", m)["project_id"] for m in {e["match_id"] for e in found}}) > 1:
        raise AppError("proyectos_distintos", "Los eventos son de proyectos distintos. Crea los clips de cada proyecto por separado.")
    margins = criteria.for_project(conn, projects.pop()) if projects else {}
    margins = {"clip_before_s": margins.get("clip_before_s") if before_s is None else before_s,
               "clip_after_s": margins.get("clip_after_s") if after_s is None else after_s}
    drafts = []
    for e in found:
        asset = db.find(conn, "video_assets", e["asset_id"]) if e["asset_id"] else None
        if asset is None:
            continue
        start, end = event_store.clip_range(e, margins, asset)
        if end - start > EPS:  # un evento más allá de lo que se puede leer de un vídeo cortado
            drafts.append({"match_id": e["match_id"], "asset_id": asset["id"], "t_start": start, "t_end": end, "events": [e]})
    if not drafts:
        raise AppError("eventos_sin_video", "Ninguno de esos eventos tiene vídeo del que sacar un clip.")
    if merge_overlaps:
        drafts = _merge(drafts)
    with db.tx(conn):
        return in_order(conn, [_store(conn, d) for d in drafts])


def _merge(drafts: list[db.Row]) -> list[db.Row]:
    out: list[db.Row] = []
    for d in sorted(drafts, key=lambda d: (d["asset_id"], d["t_start"])):
        last = out[-1] if out else None
        if last and last["asset_id"] == d["asset_id"] and d["t_start"] < last["t_end"] - EPS:
            last["t_end"], last["events"] = max(last["t_end"], d["t_end"]), [*last["events"], *d["events"]]
        else:
            out.append(d)
    return out


def _store(conn: sqlite3.Connection, draft: db.Row) -> db.Row:
    found = sorted(draft["events"], key=lambda e: e["t"])
    lead, ids = found[0], [e["id"] for e in found]
    for clip in db.rows(conn, "SELECT * FROM clips WHERE event_id=? AND asset_id=? AND abs(t_start-?)<1e-3 AND abs(t_end-?)<1e-3 ORDER BY created_at",
                        (lead["id"], draft["asset_id"], draft["t_start"], draft["t_end"])):
        if event_ids(clip) == ids:  # pedir los mismos clips dos veces no los duplica
            return clip
    names = list(dict.fromkeys(e["type_label"] for e in found))
    label = " y ".join(names) if len(names) < 3 else f"{names[0]}, {names[1]} y {len(names) - 2} más"
    players = {e["player_id"] for e in found}
    return db.insert(conn, "clips", {
        **{k: draft[k] for k in ("match_id", "asset_id", "t_start", "t_end")}, "event_id": lead["id"], "player_id": players.pop() if len(players) == 1 else None,
        "title": f"{label} · {lead['clock']['label']}", "render": {EVENTS: ids} if len(ids) > 1 else {}})


# ── Colecciones ──────────────────────────────────────────────────────────────────────────────


def collections(conn: sqlite3.Connection, *, project_id: str | None = None, collection_id: str | None = None) -> list[dict[str, Any]]:
    """Collection de types.ts."""
    return db.rows(conn, """SELECT k.*, count(c.id) AS n_items, coalesce(sum(c.t_end-c.t_start), 0.0) AS duration_s
        FROM collections k LEFT JOIN collection_items i ON i.collection_id=k.id LEFT JOIN clips c ON c.id=i.clip_id
        WHERE (:project IS NULL OR k.project_id=:project) AND (:id IS NULL OR k.id=:id) GROUP BY k.id ORDER BY k.created_at DESC, k.id""",
        {"project": project_id, "id": collection_id})


def items(conn: sqlite3.Connection, collection_id: str) -> list[db.Row]:
    return db.rows(conn, "SELECT * FROM collection_items WHERE collection_id=? ORDER BY ord, created_at, id", (collection_id,))


def collection(conn: sqlite3.Connection, collection_id: str) -> dict[str, Any]:
    """CollectionDetail de types.ts."""
    db.get(conn, "collections", collection_id)
    rows = items(conn, collection_id)
    clips = {c["id"]: c for c in views(conn, find(conn, ids=[r["clip_id"] for r in rows]))}
    return {**collections(conn, collection_id=collection_id)[0],
            "items": [{"id": r["id"], "ord": r["ord"], "comment": r["comment"], "clip": clips[r["clip_id"]]} for r in rows]}


def set_items(conn: sqlite3.Connection, collection_id: str, wanted: list[tuple[str, str | None]], expected: str | None = None) -> None:
    """Deja la colección con esos clips y en ese orden. Sin comentario nuevo se conserva el que hubiera.

    La lista llega entera, así que guardarla borra lo que otra ventana haya añadido entre medias. Con `expected`, el
    `updated_at` que tenía al leerla, solo se guarda si nadie la ha cambiado."""
    with db.tx(conn):
        row = db.get(conn, "collections", collection_id)
        if expected and row["updated_at"] != expected:
            raise Conflict("coleccion_cambiada", "Esta colección se ha cambiado en otra ventana y no se ha guardado nada. Vuelve a abrirla y repite el cambio.",
                           {"updated_at": row["updated_at"]})
        wanted = list(dict(wanted).items())
        known = {r["id"] for r in db.rows(conn, "SELECT c.id FROM clips c JOIN matches m ON m.id=c.match_id WHERE m.project_id=? AND c.id IN (SELECT value FROM json_each(?))",
                                          (row["project_id"], [c for c, _ in wanted]))}
        if missing := [c for c, _ in wanted if c not in known]:
            raise AppError("clip_desconocido", "Alguno de los clips elegidos ya no existe o es de otro proyecto.", missing)
        before = {r["clip_id"]: r for r in items(conn, collection_id)}
        for clip_id, old in before.items():
            if clip_id not in known:
                db.delete(conn, "collection_items", old["id"])
        for i, (clip_id, comment) in enumerate(wanted, 1):
            if old := before.get(clip_id):
                db.update(conn, "collection_items", old["id"], {"ord": i, "comment": old["comment"] if comment is None else comment})
            else:
                db.insert(conn, "collection_items", {"collection_id": collection_id, "clip_id": clip_id, "ord": i, "comment": comment or ""})
        db.update(conn, "collections", collection_id, {"name": row["name"]})  # cambiar los clips también cuenta como modificarla


def append(conn: sqlite3.Connection, collection_id: str, clip_ids: list[str]) -> None:
    """Añade al final los que no estén ya."""
    set_items(conn, collection_id, [*((r["clip_id"], None) for r in items(conn, collection_id)), *((c, None) for c in clip_ids)])
