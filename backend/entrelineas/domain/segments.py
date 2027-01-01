"""Tramos de vídeo, cobertura revisada y control del balón: reglas para que los relojes sigan siendo coherentes."""

from __future__ import annotations

import sqlite3
from collections.abc import Container
from typing import Any

from .. import db, intervals, journal
from ..clocks import COUNTED, MONTAGE, is_montage
from ..errors import AppError, Conflict
from ..intervals import EPS
from . import taxonomy

KINDS = ("play", "break", "stoppage", "replay", "closeup", "no_field", "excluded")
STATES = ("team", "contested", "out", "unknown")
SAME_CLOCK_S = 0.1      # la interfaz calcula el reloj de un tramo que sigue a otro con los decimales que enseña


def _invalid(code: str, message: str, detail: Any = None) -> AppError:
    return AppError(code, message, detail, status=422)


def check_range(conn: sqlite3.Connection, match_id: str, row: db.Row) -> db.Row:
    """Vídeo del partido y rango dentro de él. Un final que se pasa por un redondeo se recorta al del vídeo."""
    asset = db.get(conn, "video_assets", row["asset_id"])
    if asset["match_id"] != match_id:
        raise _invalid("video_no_valido", "Ese vídeo no es de este partido.")
    if row["t_start"] < 0:
        raise _invalid("rango_no_valido", "El inicio no puede ser anterior al principio del vídeo.")
    limit = asset["duration_s"]
    if limit and row["t_end"] > limit:
        if row["t_end"] > limit + 0.5:
            raise _invalid("rango_no_valido", f"El vídeo dura {limit:.2f} s y el final indicado cae después.", {"duration_s": limit})
        row = {**row, "t_end": limit}
    if row["t_end"] <= row["t_start"]:
        raise _invalid("rango_no_valido", "El final tiene que ser posterior al inicio.")
    return row


# ── Tramos ───────────────────────────────────────────────────────────────────────────────────


def check_segment(conn: sqlite3.Connection, match_id: str, row: db.Row, pending: Container[str] = ()) -> db.Row:
    """Tramo listo para guardar. `pending`: los que van a cambiar en el mismo paso y todavía tienen los límites viejos."""
    if row["kind"] not in KINDS:
        raise _invalid("tramo_no_valido", f"Tipo de tramo no válido. Opciones: {', '.join(KINDS)}.")
    row = check_range(conn, match_id, row)
    if row["kind"] != "play":
        return {**row, "period_id": None, "period_start_s": None, "auto_start_s": None}
    if not row["period_id"]:
        raise _invalid("falta_parte", "Un tramo de juego necesita saber a qué parte pertenece.")
    period = db.get(conn, "periods", row["period_id"])
    if period["match_id"] != match_id:
        raise _invalid("parte_no_valida", "Esa parte no es de este partido.")
    cut = db.get(conn, "video_assets", row["asset_id"])["material"]
    if row["review_status"] not in COUNTED:
        return row if cut in MONTAGE else {**row, "period_start_s": row["period_start_s"] or 0.0}

    others = [s for s in db.rows(conn, "SELECT * FROM segments WHERE asset_id=? AND kind='play' AND review_status IN ('confirmed','corrected') ORDER BY t_start", (row["asset_id"],))
              if s["id"] != row.get("id") and s["id"] not in pending]
    for s in others:
        if s["t_start"] < row["t_end"] - EPS and row["t_start"] < s["t_end"] - EPS:
            name = db.get(conn, "periods", s["period_id"])["name"]
            raise Conflict("tramos_solapados", f"Ese rango se pisa con otro tramo de juego de «{name}». Ajusta antes sus límites.",
                           {"segment_id": s["id"], "t_start": s["t_start"], "t_end": s["t_end"]})
    same = [s for s in others if s["period_id"] == row["period_id"]]
    row = _with_clock(row, same, montage=cut in MONTAGE)
    if row["period_start_s"] is None:
        return row
    if row["period_start_s"] < 0:
        raise _invalid("reloj_incoherente", "El reloj de la parte no puede empezar antes de cero.")
    for s in same:
        if s["period_start_s"] is None or cut == "clips":       # las jugadas sueltas pueden ir en cualquier orden
            continue
        first, second = (s, row) if s["t_start"] < row["t_start"] else (row, s)
        if first["period_start_s"] + first["t_end"] - first["t_start"] > second["period_start_s"] + 0.05:
            raise _invalid("reloj_incoherente", f"El reloj de «{period['name']}» iría hacia atrás entre dos tramos del mismo vídeo. "
                           "Revisa en qué minuto empieza cada uno.", {"segment_id": s["id"]})
    return row


def _supposed(row: db.Row, same: list[db.Row]) -> list[float]:
    """Relojes que se supondrían para un tramo si nadie dice el suyo: donde lo dejó el anterior de su parte o, sin él, desde cero.
    El segundo valor es el de la interfaz al partir un tramo sin perder juego: el reloj no se paró entre los dos."""
    clocked = [(s, s["period_start_s"] if s["period_start_s"] is not None else s["auto_start_s"]) for s in same if s["t_end"] <= row["t_start"] + EPS]
    if not clocked or clocked[-1][1] is None:
        return [0.0]
    last, start = clocked[-1]
    return [start + last["t_end"] - last["t_start"], start + row["t_start"] - last["t_start"]]


def _with_clock(row: db.Row, same: list[db.Row], *, montage: bool) -> db.Row:
    """Pone el reloj con el que empieza el tramo y apunta en `auto_start_s` si es supuesto. En un montaje no se supone: queda sin reloj."""
    supposed, said = _supposed(row, same), row["period_start_s"]
    if said is None:
        return {**row, "period_start_s": None if montage else supposed[0], "auto_start_s": supposed[0]}
    guessed = not montage and (said == row.get("auto_start_s") or any(abs(said - x) <= SAME_CLOCK_S for x in supposed))
    return {**row, "auto_start_s": said if guessed else None}


def settle_clocks(conn: sqlite3.Connection, asset: db.Row, *, mark: bool = False) -> None:
    """Pone los tramos de un vídeo de acuerdo con lo que contiene. En un montaje pierden el reloj los que lo tenían supuesto, y si deja
    de serlo lo recuperan. `mark`: el vídeo acaba de pasar a ser un montaje y hay que mirar cuáles eran supuestos.

    No es una edición de la persona sobre los tramos: no pasa por el diario, y por eso se repite después de deshacer."""
    play = "asset_id=? AND kind='play'"
    if not is_montage(asset):
        conn.execute(f"UPDATE segments SET period_start_s=coalesce(auto_start_s, 0) WHERE {play} AND period_start_s IS NULL", (asset["id"],))
        return
    if mark:
        rows = db.rows(conn, f"SELECT * FROM segments WHERE {play} ORDER BY t_start", (asset["id"],))
        for i, row in enumerate(rows):
            same = [s for s in rows[:i] if s["period_id"] == row["period_id"] and s["review_status"] in COUNTED]
            db.update(conn, "segments", row["id"], {"auto_start_s": _with_clock(row, same, montage=False)["auto_start_s"]})
    conn.execute(f"UPDATE segments SET period_start_s=NULL WHERE {play} AND auto_start_s IS NOT NULL", (asset["id"],))


def edit_segments(conn: sqlite3.Connection, match_id: str, items: list[db.Row]) -> list[db.Row]:
    """Cambia uno o varios tramos en un solo paso de deshacer: o entran todos o no entra ninguno. Los devuelve en el orden pedido.

    Se comprueban en orden de tiempo y contra lo que ya ha cambiado, no contra los límites viejos: así dos tramos contiguos se
    pueden correr a la vez sin que uno se pise con el sitio que el otro está dejando."""
    if not items:
        return []
    pending = {i["id"] for i in items}
    if len(pending) < len(items):
        raise _invalid("tramo_no_valido", "El mismo tramo aparece dos veces en la lista.")
    only = {i["review_status"] if i.keys() == {"id", "review_status"} else None for i in items}
    verb = {("confirmed",): "Confirmar", ("rejected",): "Descartar"}.get(tuple(only), "Editar")
    with journal.change(conn, match_id, f"{verb} {len(items)} tramos" if len(items) > 1 else "Editar tramo") as ch:
        rows = [_edited(conn, match_id, i) for i in items]
        for row in sorted(rows, key=lambda r: (r["asset_id"], r["t_start"])):
            pending.discard(row["id"])
            ch.update("segments", row["id"], check_segment(conn, match_id, row, pending))
    return [db.get(conn, "segments", i["id"]) for i in items]


def _edited(conn: sqlite3.Connection, match_id: str, patch: db.Row) -> db.Row:
    old = db.get(conn, "segments", patch["id"])
    if old["match_id"] != match_id:
        raise _invalid("tramo_no_valido", "Ese tramo no es de este partido.", {"segment_id": old["id"]})
    del old["updated_at"]
    moved = any(patch.get(k, old[k]) != old[k] for k in ("t_start", "t_end", "kind", "period_id"))
    if old["source"] == "auto" and moved and patch.get("review_status", "confirmed") == "confirmed":
        patch = {**patch, "review_status": "corrected"}     # cambiar un tramo propuesto es corregirlo; confirmarlo tal cual, no
    return {**old, **patch}


# ── Cobertura revisada ───────────────────────────────────────────────────────────────────────


def add_coverage(conn: sqlite3.Connection, match_id: str, data: db.Row) -> db.Row:
    """Declara un rango como revisado y lo une a los contiguos que digan lo mismo."""
    row = check_range(conn, match_id, data)
    owner = {"player": "player_id", "team": "team_id"}.get(row["scope"])
    row = {**row, "player_id": None, "team_id": None, **({owner: data.get(owner)} if owner else {})}
    if owner and not row[owner]:
        raise _invalid("cobertura_no_valida", "Indica de qué jugador o equipo has revisado todas las acciones.")
    if owner:
        db.get(conn, "players" if owner == "player_id" else "teams", row[owner])
    project = db.get(conn, "matches", match_id)["project_id"]
    known = {f["id"] for d in taxonomy.for_project(conn, project) for f in d["families"]}
    families = sorted(set(row["families"] or ["*"]))
    if "*" in families:
        families = ["*"]
    elif unknown := set(families) - known:
        raise _invalid("cobertura_no_valida", f"No existe la familia de eventos «{sorted(unknown)[0]}».")
    row["families"] = families
    with journal.change(conn, match_id, "Marcar rango revisado") as ch:
        same = [c for c in db.rows(conn, "SELECT * FROM review_coverage WHERE asset_id=? AND scope=? AND player_id IS ? AND team_id IS ?",
                                   (row["asset_id"], row["scope"], row["player_id"], row["team_id"])) if sorted(c["families"]) == families]
        touching = [c for c in same if c["t_start"] <= row["t_end"] + EPS and c["t_end"] >= row["t_start"] - EPS]
        start = min([row["t_start"], *(c["t_start"] for c in touching)])
        end = max([row["t_end"], *(c["t_end"] for c in touching)])
        if not touching:
            return ch.insert("review_coverage", row)
        for c in touching[1:]:
            ch.delete("review_coverage", c["id"])
        return ch.update("review_coverage", touching[0]["id"], {"t_start": start, "t_end": end})


# ── Control del balón ────────────────────────────────────────────────────────────────────────


def set_control(conn: sqlite3.Connection, match_id: str, data: db.Row, *, control_id: str | None = None) -> db.Row:
    """Crea o cambia un intervalo de control. En cada instante hay un solo estado: el nuevo recorta a los demás."""
    with journal.change(conn, match_id, "Editar control del balón" if control_id else "Marcar control del balón") as ch:
        return _put_control(ch, data, control_id)


def _put_control(ch: journal.Change, data: db.Row, control_id: str | None) -> db.Row:
    row = check_range(ch.conn, ch.match_id, data)
    if row["state"] not in STATES:
        raise _invalid("control_no_valido", f"Estado no válido. Opciones: {', '.join(STATES)}.")
    if row["state"] == "team":
        if row.get("player_id") and not row.get("team_id"):
            part = db.one(ch.conn, "SELECT team_id FROM participations WHERE match_id=? AND player_id=?", (ch.match_id, row["player_id"]))
            row["team_id"] = part and part["team_id"]
        if not row.get("team_id"):
            raise _invalid("control_no_valido", "Indica qué equipo tiene el balón.")
    else:
        row = {**row, "team_id": None, "player_id": None}
    if row["review_status"] != "rejected":
        _make_room(ch, row, control_id)
    return ch.update("control_intervals", control_id, row) if control_id else ch.insert("control_intervals", row)


def review_control(conn: sqlite3.Connection, match_id: str, ids: list[str], status: str) -> list[db.Row]:
    """Confirma o descarta varios intervalos en un solo paso de deshacer: o todos o ninguno. Los devuelve en el orden pedido.

    Lo que ya estaba confirmado o corregido a mano no se rebaja a «confirmado»."""
    ids = list(dict.fromkeys(ids))
    if not ids:
        return []
    verb, what = "Confirmar" if status == "confirmed" else "Descartar", "posesión" if len(ids) == 1 else "posesiones"
    with journal.change(conn, match_id, f"{verb} {len(ids)} {what}") as ch:
        found = sorted((db.get(conn, "control_intervals", i) for i in ids), key=lambda c: (c["asset_id"], c["t_start"]))
        if foreign := next((c for c in found if c["match_id"] != match_id), None):
            raise _invalid("control_no_valido", "Ese intervalo no es de este partido.", {"control_id": foreign["id"]})
        if status == "confirmed":
            for a, b in zip(found, found[1:], strict=False):    # confirmar uno recortaría al otro, que también se ha pedido entero
                if a["asset_id"] == b["asset_id"] and b["t_start"] < a["t_end"] - EPS:
                    raise Conflict("control_solapado", "Dos de los intervalos elegidos se pisan. Confirma solo uno de ellos.", {"ids": [a["id"], b["id"]]})
        for c in found:
            if c["review_status"] == status or (status == "confirmed" and c["review_status"] in COUNTED):
                continue
            del c["updated_at"]
            _put_control(ch, {**c, "review_status": status}, c["id"])
    return [db.get(conn, "control_intervals", i) for i in ids]


def _make_room(ch: journal.Change, row: db.Row, control_id: str | None) -> None:
    for c in db.rows(ch.conn, "SELECT * FROM control_intervals WHERE asset_id=? AND review_status<>'rejected' AND t_start<? AND t_end>? AND id IS NOT ?",
                     (row["asset_id"], row["t_end"] - EPS, row["t_start"] + EPS, control_id)):
        left = intervals.subtract([(c["t_start"], c["t_end"])], [(row["t_start"], row["t_end"])])
        if not left:
            ch.delete("control_intervals", c["id"])
            continue
        ch.update("control_intervals", c["id"], {"t_start": left[0][0], "t_end": left[0][1]})
        for start, end in left[1:]:
            ch.insert("control_intervals", {k: v for k, v in c.items() if k not in ("id", "created_at", "updated_at")} | {"t_start": start, "t_end": end})
