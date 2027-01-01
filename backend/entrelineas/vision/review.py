"""Bandeja de revisión: qué conviene mirar, por qué y qué pasa al responder.

Orden: primero el peso que se enseña (alto, medio o bajo, según `impact`) y, dentro de cada uno, `impact × (0,5 + uncertainty / 2)`.
Un asunto casi seguro baja entre los de su peso, pero no desaparece.

* `impact` (0–1) = peso del asunto × peso del jugador × extensión.
    - asunto: cuánto cambian los datos si está mal (`KIND_WEIGHT` y, en los eventos, `EVENT_WEIGHT`);
    - jugador: 1 si es el jugador principal del partido, 0,6 si es de su equipo y 0,35 si no; sin jugador principal, 0,8 el equipo propio;
    - extensión: 0,4 + 0,6 × (segundos afectados / 60, hasta 1). En los eventos y duplicados vale 1.
* `uncertainty` (0–1) = 1 − confianza del cálculo o, si hay varios candidatos, 1 − la ventaja del primero sobre el segundo.

Cada respuesta es un paso de deshacer. `review_items` no está en el diario, así que cada una guarda el grupo de cambios que la
aplicó: si ese grupo se deshace, el asunto vuelve a estar abierto (`sync`), y si se rehace, resuelto.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable
from typing import Any

from .. import db, journal
from ..clocks import Timeline, fmt
from ..domain import exchange, locations
from ..errors import AppError, Conflict
from ..intervals import EPS
from . import identity, paths

KIND_WEIGHT = {"identity_ambiguous": .95, "identity_lost": .85, "identity_proposal": .75, "out_of_frame": .5, "duplicate": .8, "cut": .7, "low_calibration": .65}
EVENT_WEIGHT = {"goal": 1.0, "shot": .95, "loss": .85, "recovery": .8, "reception": .75, "pass": .7}
# Los mismos cortes que `level` en features/review/review.ts: si la lista dice «Peso alto», va antes que «Peso medio».
WEIGHT_ORDER = "(impact>=0.66)+(impact>=0.33) DESC, impact*(0.5+uncertainty/2) DESC"
MAX_TWINS = 3               # posibles repeticiones que se preguntan por evento: con miles de jugadas juntas, todas las parejas no caben
OUTCOME = {"accept": "resolved", "correct": "resolved", "merge": "resolved", "reject": "dismissed", "defer": "deferred", "reopen": "open"}
IDENTITY = ("identity_lost", "identity_ambiguous", "identity_proposal", "out_of_frame")
SEGMENT_TITLE = {"replay": "¿Es una repetición?", "closeup": "¿Es un primer plano?", "no_field": "¿Se deja de ver el campo?"}
LOST_WHY = {"occlusion": "le tapan", "exit": "sale de la imagen", "cut": "hay un corte en el vídeo", "lost": "el seguimiento lo pierde", "end": "ahí acaba el análisis",
            "enter": "entra en la imagen", "reappear": "reaparece", "start": "ahí empieza el análisis", "unlinked": "ahí acaba lo que confirmaste"}


# ── Qué hay que revisar ──────────────────────────────────────────────────────────────────────

_Found = tuple[str, str, dict[str, Any]]        # título, explicación y fila

class _Desk:
    """Lo que hace falta de un partido para redactar y ordenar sus asuntos."""

    def __init__(self, conn: sqlite3.Connection, match_id: str):
        self.conn, self.match = conn, db.get(conn, "matches", match_id)
        self.timeline = Timeline.load(conn, match_id)
        self.limits = paths.limits(conn, match_id)
        self.teams = paths.player_teams(conn, match_id)
        pid = self.match["project_id"]
        self.names = {r["id"]: r["name"] for t in ("players", "teams") for r in db.rows(conn, f"SELECT id, name FROM {t} WHERE project_id=?", (pid,))}
        self.own = self.match["away_team_id"] if self.match["own_side"] == "away" else self.match["home_team_id"]
        self.main = self.match["main_player_id"]

    def weight(self, player_id: str | None, team_id: str | None = None) -> float:
        if self.main:
            if player_id == self.main:
                return 1.0
            return .6 if (self.teams.get(player_id or "") or team_id) == self.teams.get(self.main, self.own) else .35
        return .8 if (self.teams.get(player_id or "") or team_id) == self.own else .5

    def clock(self, asset_id: str | None, t: float) -> str:
        return self.timeline.locate(asset_id, t).label

    def item(self, key: str, kind: str, asset_id: str | None, t0: float, t1: float, uncertainty: float, *, player_id: str | None = None, team_id: str | None = None,
             weight: float | None = None, seconds: float | None = None, **payload: Any) -> dict[str, Any]:
        extent = 1.0 if seconds is None else .4 + .6 * min(1.0, seconds / 60)
        impact = (weight if weight is not None else KIND_WEIGHT[kind]) * self.weight(player_id, team_id) * extent
        return {"dedupe_key": key, "kind": kind, "asset_id": asset_id, "t_start": round(max(0.0, t0), 3), "t_end": round(max(t0, t1), 3),
                "impact": round(min(1.0, impact), 3), "uncertainty": round(min(1.0, max(0.0, uncertainty)), 3),
                "payload": {k: v for k, v in {"player_id": player_id, **payload}.items() if v is not None}}


def _dur(seconds: float) -> str:
    return f"{seconds:.0f} s" if seconds < 90 else f"{fmt(seconds)} min"


def _num(v: float) -> str:
    return f"{v:.1f}".replace(".", ",")


def _identity_items(desk: _Desk, asset_id: str) -> list[_Found]:
    out = []
    for i in identity.refresh(desk.conn, asset_id):
        name, cands, at = desk.names[i["player_id"]], i["candidates"], i["at"]
        gap = i["t_end"] - i["t_start"]
        scores = [c["score"] for c in cands] + [0.0, 0.0]
        if i["reason"] == "crossing":
            title = f"{name} se cruza con alguien parecido"
            text = "Las dos pistas se superponen y pudieron intercambiarse. Mira quién sale por cada lado y di cuál es."
            key = f"cross:{asset_id}:{i['player_id']}:{':'.join(sorted(c['track_id'] for c in cands))}:{at:.0f}"
            affected = max(c["t_end"] - c["t_start"] for c in cands)
        else:
            why = LOST_WHY.get(i["reason"], "el seguimiento lo pierde")
            back = i["way"] < 0
            where = "Antes de este momento no se sabe dónde estaba" if back else f"Deja de verse porque {why}"
            title = {"identity_ambiguous": f"¿Cuál de estos es {name}?", "out_of_frame": f"{name} sale de la imagen", "identity_lost": f"¿Dónde está {name}?"}[i["kind"]]
            tail = "" if cands else " Nadie de los que se ven encaja."
            text = f"{where}. Quedan {_dur(gap)} sin saber quién es.{tail}"
            key = f"gap:{asset_id}:{i['player_id']}:{i['way']}:{at:.1f}"
            affected = gap
        # El bucle enseña la pérdida y, si las hay, las reapariciones; el hueco entero puede durar minutos.
        reach = [c["t_start"] if i["way"] >= 0 else c["t_end"] for c in cands]
        t0, t1 = min([at - 1.0, *reach]), max([at + 1.0, *(x + 1.0 for x in reach)])
        sure = max(0.0, scores[0] - scores[1]) if len(cands) > 1 else scores[0]
        out.append((title, text, desk.item(key, i["kind"], asset_id, max(t0, at - 6), min(t1, at + 6), 1 - sure, player_id=i["player_id"], seconds=affected,
                                           candidates=cands or None, at=round(at, 3), gap=[round(i["t_start"], 3), round(i["t_end"], 3)])))
    for ln in db.rows(desk.conn, "SELECT * FROM identity_links WHERE asset_id=? AND status='proposed' ORDER BY t_start", (asset_id,)):
        name, clues = desk.names[ln["player_id"]], ln["reason"].get("clues") or ["Propuesta sin detalle"]
        track = db.get(desk.conn, "tracks", ln["track_id"])
        t0 = ln["t_start"] if ln["reason"].get("way", 1) > 0 else ln["t_end"]
        out.append((f"¿Sigue siendo {name}?", f"{'. '.join(clues)}. Si lo confirmas, sumas {_dur(ln['t_end'] - ln['t_start'])} de seguimiento.",
                    desk.item(f"link:{ln['track_id']}:{ln['player_id']}", "identity_proposal", asset_id, t0 - 1, t0 + 2, 1 - (ln["score"] or 0), player_id=ln["player_id"],
                              seconds=ln["t_end"] - ln["t_start"], link_id=ln["id"], at=round(t0, 3),
                              candidates=[{"track_id": ln["track_id"], "score": ln["score"] or 0.0, "reasons": clues, "t_start": ln["t_start"], "t_end": min(ln["t_end"], track["t_end"])}])))
    return out


def _from_file(origin: dict[str, Any]) -> str:
    """De dónde viene una jugada importada y qué decía allí, que puede no ser lo que se ha entendido."""
    says = origin["says"] if isinstance(origin.get("says"), dict) else {}
    quoted = ", ".join(f"«{says[k]}»" for k in ("type", "player", "team") if says.get(k))
    version = f" (versión {origin['version']})" if origin.get("version") else ""
    return f"Viene de un archivo de {'«' + str(origin['provider']) + '»' if origin.get('provider') else 'otro programa'}{version}.{f' Allí pone {quoted}.' if quoted else ''} No cuenta hasta que lo confirmes."


def _event_items(desk: _Desk, events: list[dict[str, Any]]) -> list[_Found]:
    out = []
    for e in events:
        origin = exchange.provenance(e) if e["source"] == "import" else None
        if e["review_status"] not in ("proposed", "deferred") or not (e["source"] == "auto" or origin):
            continue
        who = e["player_name"] or e["team_name"] or "alguien sin identificar"
        outcome = {"intercepted": " interceptado", "out": " fuera"}.get(e["outcome"], "") if e["type"] == "pass" else ""
        text = _from_file(origin) if origin else ". ".join(e["evidence"].get("reasons") or ["Propuesta sin detalle"]) + "."
        out.append((f"{e['type_label']}{outcome} de {who}", text,
                    desk.item(f"event:{e['id']}", "event_proposal", e["asset_id"], e["t"], e["t_end"] or e["t"], 1 - (e["confidence"] or 0), player_id=e["player_id"], team_id=e["team_id"],
                              weight=EVENT_WEIGHT.get(e["type"], .6), event_id=e["id"])))
    return out


def _duplicate_items(desk: _Desk, events: list[dict[str, Any]], check: Callable[[], None]) -> list[_Found]:
    """Dos eventos del mismo tipo, casi a la vez y sin nada que los distinga. También entre cámaras sincronizadas y con lo importado."""
    tol = desk.limits["proposal_tolerance_s"]
    linked = {(r["from_id"], r["to_id"]) for r in db.rows(desk.conn, "SELECT from_id, to_id FROM event_links WHERE match_id=?", (desk.match["id"],))}
    placed = sorted(((*desk.timeline.to_reference(e["asset_id"], e["t"]), e) for e in events if e["asset_id"] and not e["is_replay"] and not e["clock"]["in_replay"]),
                    key=lambda x: (exchange.action(x[2]["type"]), x[0], x[1]))
    foreign = {e["id"] for e in events if e["source"] == "import" and exchange.provenance(e)}
    reach = max(tol, exchange.NEAR_S) if foreign else tol
    out = []
    for i, (asset, t, a) in enumerate(placed):
        check()
        twins = 0
        for j in range(i + 1, len(placed)):
            other, u, b = placed[j]
            if exchange.action(a["type"]) != exchange.action(b["type"]) or other != asset or u - t > reach + EPS or twins == MAX_TWINS:
                break
            outside = a["id"] in foreign or b["id"] in foreign      # de otro programa: ni el instante ni el nombre del tipo son tan exactos
            if not outside and (a["type"] != b["type"] or u - t > tol + EPS) or exchange.told_apart(a, b):
                continue
            untouched = a["review_status"] == b["review_status"] == "proposed" and a["run_id"] == b["run_id"] and not outside
            if untouched or (a["id"], b["id"]) in linked or (b["id"], a["id"]) in linked:
                continue
            if not exchange.compatible(a, b):
                continue
            twins += 1
            same = bool(a["player_id"]) and a["player_id"] == b["player_id"]
            keep, extra = sorted((a, b), key=lambda e: (e["review_status"] == "proposed", e["source"] == "auto", e["created_at"]))
            who = a["player_name"] or b["player_name"]
            where = " desde dos cámaras" if a["asset_id"] != b["asset_id"] else ""
            out.append(("¿Es la misma jugada?", f"Hay dos: {a['type_label'].lower()}{f' de {who}' if who else ''}, separadas {_num(u - t)} s{where}. Si son la misma, se contaría dos veces.",
                        desk.item(f"dup:{':'.join(sorted((a['id'], b['id'])))}", "duplicate", keep["asset_id"], min(keep["t"], extra["t"]) if keep["asset_id"] == extra["asset_id"] else keep["t"],
                                  max(keep["t"], extra["t"]) if keep["asset_id"] == extra["asset_id"] else keep["t"], (.4 if same else .7) + .3 * (u - t) / (reach if outside else tol),
                                  player_id=a["player_id"] or b["player_id"], team_id=a["team_id"] or b["team_id"], event_ids=[keep["id"], extra["id"]])))
    return out


def _cut_items(desk: _Desk, asset_id: str, events: list[dict[str, Any]]) -> list[_Found]:
    out = []
    for s in db.rows(desk.conn, "SELECT * FROM segments WHERE asset_id=? AND source='auto' AND review_status='proposed' AND kind<>'play' ORDER BY t_start", (asset_id,)):
        size = s["t_end"] - s["t_start"]
        inside = sum(1 for e in events if e["asset_id"] == asset_id and s["t_start"] <= e["t"] < s["t_end"])
        text = f"Dura {_dur(size)}. Si lo aceptas, ese rato deja de contar como tiempo observado."
        if inside:
            text += f" Dentro hay {inside} {'evento' if inside == 1 else 'eventos'}{', que dejará de contar' if inside == 1 else ', que dejarán de contar'}." if s["kind"] == "replay" else f" Dentro hay {inside} {'evento' if inside == 1 else 'eventos'}."
        item = desk.item(f"segment:{asset_id}:{s['kind']}:{s['t_start']:.0f}", "cut", asset_id, s["t_start"], s["t_end"], 1 - (s["confidence"] or 0), player_id=desk.main, team_id=desk.own,
                         seconds=60 if inside else size, segment_id=s["id"])
        out.append((SEGMENT_TITLE.get(s["kind"], "¿Es correcto este tramo?"), text, item))
    return out


def _calibration_items(desk: _Desk, asset_id: str) -> list[_Found]:
    from . import calibration
    out = []
    for c in calibration.list_views(desk.conn, asset_id):
        drift = c["drift"] or {}
        unmeasured = c["motion"] == "compensated" and c["status"] == "valid" and drift.get("max_m") is None and c["t_end"] - c["t_start"] > 20
        lost = c["status"] == "valid" and (drift.get("lost_from") is not None or drift.get("lost_before") is not None)
        if c["status"] not in ("low_quality", "invalid") and not unmeasured and not lost:
            continue
        title = "Una calibración no da posiciones" if c["status"] != "valid" else "La calibración no cubre todo su tramo" if lost else "La deriva de una calibración está sin medir"
        out.append((title, c["status_reason"], desk.item(f"calibration:{c['id']}:{c['status']}:{lost:d}", "low_calibration", asset_id, c["t_ref"], c["t_ref"] + 1, .9 if c["status"] != "valid" else .6,
                                                         player_id=desk.main, team_id=desk.own, seconds=c["t_end"] - c["t_start"], calibration_id=c["id"])))
    return out


# ── Guardar ──────────────────────────────────────────────────────────────────────────────────


def _live(conn: sqlite3.Connection, resolution: dict[str, Any] | None) -> dict[str, Any] | None:
    """La respuesta que manda: la última cuyo cambio sigue en pie."""
    while resolution:
        group = db.find(conn, "change_groups", resolution["group_id"])
        if group and not group["undone"]:
            return resolution
        resolution = resolution["previous"]
    return None


def sync(conn: sqlite3.Connection, match_id: str) -> None:
    """Pone al día el estado de los asuntos respondidos después de deshacer o rehacer."""
    with db.tx(conn):
        for r in db.rows(conn, "SELECT id, status, resolution FROM review_items WHERE match_id=? AND resolution IS NOT NULL", (match_id,)):
            now = (_live(conn, r["resolution"]) or {"status": "open"})["status"]
            if now != r["status"]:
                db.update(conn, "review_items", r["id"], {"status": now})


_SEEN: dict[tuple[str, str], int] = {}      # (base, partido) → revisión con la que se calculó la bandeja en este proceso


def rebuild(conn: sqlite3.Connection, match_id: str, *, check: Callable[[], None] = lambda: None) -> int:
    """Vuelve a calcular los asuntos pendientes respetando lo respondido y lo aplazado. Devuelve cuántos quedan abiertos.

    `check` se llama a menudo y corta lanzando: un trabajo cancelado no espera a que acabe la bandeja."""
    from ..domain import events as domain
    desk = _Desk(conn, match_id)
    events = domain.load(conn, match_ids=[match_id])
    found = [*_event_items(desk, events), *_duplicate_items(desk, events, check)]
    for asset_id in desk.timeline.assets:
        found += [*_identity_items(desk, asset_id), *_cut_items(desk, asset_id, events), *_calibration_items(desk, asset_id)]
    set_aside = {e["id"] for e in events if e["review_status"] == "deferred"}
    with db.tx(conn):
        sync(conn, match_id)
        old = {r["dedupe_key"]: r for r in db.rows(conn, "SELECT * FROM review_items WHERE match_id=?", (match_id,))}
        for key, (title, text, item) in {f[2]["dedupe_key"]: f for f in found}.items():
            check()
            item["payload"] |= {"title": title, "description": text}
            row = old.pop(key, None)
            if row and row["status"] in ("resolved", "dismissed"):
                if not _came_back(row, item):
                    continue
                item |= {"status": "open", "resolution": None}
            elif item["kind"] == "event_proposal":      # un evento también se aplaza y se recupera desde el editor
                item["status"] = "deferred" if item["payload"]["event_id"] in set_aside else "open"
            if row is None:
                db.insert(conn, "review_items", {**item, "match_id": match_id})
            elif any(row[k] != v for k, v in item.items()):
                db.update(conn, "review_items", row["id"], item)
        for row in old.values():
            if row["status"] in ("open", "deferred"):
                db.delete(conn, "review_items", row["id"])
        _SEEN[_place(conn, match_id)] = desk.match["revision"]
        return db.one(conn, "SELECT count(*) AS n FROM review_items WHERE match_id=? AND status='open'", (match_id,))["n"]


def _came_back(row: dict[str, Any], item: dict[str, Any]) -> bool:
    """Un asunto resuelto cambiando los datos vuelve a estar como antes (p. ej. se quitó después la asociación): se pregunta otra vez.
    Lo descartado no vuelve nunca. Un cruce, un campo dudoso o alguien fuera de la imagen siguen ahí aunque ya se haya respondido."""
    if row["status"] == "dismissed" or row["kind"] in ("low_calibration", "out_of_frame") or row["dedupe_key"].startswith("cross:"):
        return False
    before, now = row["payload"].get("gap"), item["payload"].get("gap")
    return not (before and now) or now[1] - now[0] > before[1] - before[0] - 1.0    # señalarlo más tarde encoge el hueco, no lo cierra


def _place(conn: sqlite3.Connection, match_id: str) -> tuple[str, str]:
    return conn.execute("PRAGMA database_list").fetchone()["file"], match_id


def refresh(conn: sqlite3.Connection, match_id: str) -> None:
    """Recalcula la bandeja solo si el partido ha cambiado desde la última vez."""
    if _SEEN.get(_place(conn, match_id)) != db.get(conn, "matches", match_id)["revision"]:
        rebuild(conn, match_id)


def items(conn: sqlite3.Connection, match_id: str, status: str | None = None, kind: str | None = None) -> list[dict[str, Any]]:
    """ReviewItem de types.ts, en orden de prioridad."""
    refresh(conn, match_id)
    rows = db.rows(conn, f"SELECT * FROM review_items WHERE match_id=? {'AND status=?' if status else ''} {'AND kind=?' if kind else ''} ORDER BY {WEIGHT_ORDER}, t_start, id",
                   (match_id, *([status] if status else []), *([kind] if kind else [])))
    return views(conn, match_id, rows)


def views(conn: sqlite3.Connection, match_id: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    from ..domain import events as domain
    timeline = Timeline.load(conn, match_id)
    wanted = [r["payload"]["event_id"] for r in rows if r["payload"].get("event_id")]
    events = {e["id"]: e for e in domain.load(conn, ids=wanted)} if wanted else {}
    out = []
    for r in rows:
        payload = dict(r["payload"])
        title, text = payload.pop("title", ""), payload.pop("description", "")
        t = payload.pop("at", r["t_start"])
        payload.pop("gap", None)
        out.append({**{k: r[k] for k in ("id", "match_id", "asset_id", "kind", "t_start", "t_end", "impact", "uncertainty", "status")}, "title": title, "description": text,
                    "clock": timeline.locate(r["asset_id"], t).as_dict(), "payload": payload, "event": events.get(payload.get("event_id"))})
    return out


# ── Responder ────────────────────────────────────────────────────────────────────────────────


def resolve(conn: sqlite3.Connection, item_id: str, body: dict[str, Any], *, author: str = "local") -> dict[str, Any]:
    """Aplica la respuesta de la persona como un solo paso de deshacer y devuelve el asunto ya actualizado."""
    from ..domain import events as domain
    action, match_id = body["action"], db.get(conn, "review_items", item_id)["match_id"]
    with db.tx(conn):
        sync(conn, match_id)
        row = db.get(conn, "review_items", item_id)
        row["resolution"], p = _live(conn, row["resolution"]), row["payload"]
        if action == "merge" or (action == "accept" and row["kind"] == "duplicate"):
            if row["kind"] != "duplicate":
                raise _not_here(action)
            ids = p["event_ids"]
            keep = body.get("keep_id") or ids[0]
            if keep not in ids:
                raise AppError("evento_no_valido", "Elige uno de los dos eventos del asunto.", {"keep_id": keep}, status=422)
            domain.merge(conn, match_id, keep, [i for i in ids if i != keep], author=author)     # abre su propio paso
            group = db.one(conn, "SELECT id FROM change_groups WHERE match_id=? ORDER BY seq DESC LIMIT 1", (match_id,))["id"]
        else:
            verb = {"accept": "Aceptar", "correct": "Corregir", "reject": "Descartar", "defer": "Aplazar", "reopen": "Reabrir"}[action]
            with journal.change(conn, match_id, f"{verb}: {p['title']}", author) as ch:
                _apply(ch, row, body)
                # Aplazar o dar algo por bueno no cambia datos, pero también se puede deshacer: el paso tiene que existir.
                ch.touched.append(("review_items", item_id))
                group = ch.group_id
        done = {"action": action, "status": OUTCOME[action], "group_id": group, "previous": row["resolution"]}
        db.update(conn, "review_items", item_id, {"status": OUTCOME[action], "resolution": done})
        locations.refresh(conn, match_id, row["asset_id"])
        rebuild(conn, match_id)
        now = db.find(conn, "review_items", item_id) or {**row, "status": OUTCOME[action]}       # reabierto y ya sin motivo
    return views(conn, match_id, [now])[0]


def _not_here(action: str) -> AppError:
    return AppError("accion_no_valida", "Esa respuesta no sirve para este asunto.", {"action": action}, status=422)


def _apply(ch: journal.Change, row: dict[str, Any], body: dict[str, Any]) -> None:
    action, kind, p = body["action"], row["kind"], row["payload"]
    if action == "reopen":
        _reopen(ch, row)
    elif kind == "event_proposal":
        _event(ch, p["event_id"], action, body.get("patch") or {})
    elif action == "defer":
        return
    elif kind in IDENTITY:
        _identity(ch, row, body)
    elif kind == "cut":
        if action == "correct":
            raise _not_here(action)
        if db.find(ch.conn, "segments", p["segment_id"]) is None:
            raise Conflict("ya_no_existe", "Ese tramo ya no existe. Actualiza la bandeja.")
        ch.update("segments", p["segment_id"], {"review_status": "confirmed" if action == "accept" else "rejected"})
    elif kind == "low_calibration":
        if action == "correct":
            raise _not_here(action)
        if action == "reject":
            from . import calibration
            calibration.delete(ch.conn, p["calibration_id"], change=ch)
    elif action != "reject":                    # duplicado: «son distintas» no cambia nada; la fusión va aparte
        raise _not_here(action)


def _event(ch: journal.Change, event_id: str, action: str, patch: dict[str, Any]) -> None:
    from ..domain import events as domain
    if db.find(ch.conn, "events", event_id) is None:
        raise Conflict("ya_no_existe", "Esa propuesta ya no existe. Actualiza la bandeja.")
    state = {"accept": "confirmed", "correct": "confirmed", "reject": "rejected", "defer": "deferred"}[action]
    domain.update(ch.conn, event_id, {**(patch if action == "correct" else {}), "review_status": state}, author="local", change=ch)


def _identity(ch: journal.Change, row: dict[str, Any], body: dict[str, Any]) -> None:
    action, p = body["action"], row["payload"]
    cands = p.get("candidates") or []
    if action == "reject":
        # «Ninguno de estos»: no se le vuelven a proponer. Sin candidatos no hay nada que descartar.
        for c in cands:
            identity.link(ch.conn, row["asset_id"], {"track_id": c["track_id"], "player_id": p["player_id"], "t_start": c["t_start"], "t_end": c["t_end"], "status": "rejected"}, change=ch)
        return
    if action == "accept" and row["kind"] == "out_of_frame" and not body.get("track_id"):
        return
    track_id = body.get("track_id") or (cands[0]["track_id"] if len(cands) == 1 else None)
    if track_id is None:
        raise AppError("falta_elegir", "Elige en el vídeo cuál es el jugador.", status=422)
    player_id = body.get("player_id") or p["player_id"]
    chosen = next((c for c in cands if c["track_id"] == track_id), None)
    a, b = (chosen["t_start"], chosen["t_end"]) if chosen else _free_part(ch.conn, row["asset_id"], track_id, player_id, p.get("gap") or [row["t_start"], row["t_end"]])
    identity.link(ch.conn, row["asset_id"], {"track_id": track_id, "player_id": player_id, "t_start": a, "t_end": b}, change=ch)


def _free_part(conn: sqlite3.Connection, asset_id: str, track_id: str, player_id: str, gap: list[float]) -> tuple[float, float]:
    """Trozo de una pista señalada a mano que cae en el hueco, sin quitarle a nadie lo que ya tenga confirmado."""
    t = min(max(gap[0], db.get(conn, "tracks", track_id)["t_start"]), gap[1])
    got = identity.preview(conn, asset_id, {"track_id": track_id, "player_id": player_id, "t": t})
    return got["t_start"], got["t_end"]


def _reopen(ch: journal.Change, row: dict[str, Any]) -> None:
    """Deja los datos como antes de la última respuesta. Si después se ha tocado lo mismo, no se pisa: se avisa."""
    if row["status"] == "open":
        raise Conflict("ya_abierto", "Ese asunto ya está abierto.")
    if row["resolution"] is None:               # aplazado desde el editor, no desde la bandeja
        ch.update("events", row["payload"]["event_id"], {"review_status": "proposed"})
        return
    for c in db.rows(ch.conn, "SELECT * FROM changes WHERE group_id=? ORDER BY id DESC", (row["resolution"]["group_id"],)):
        table, id_, before, after = c["entity"], c["entity_id"], c["before"], c["after"]
        now = db.find(ch.conn, table, id_)
        untouched = now is None if after is None else now is not None and locations.same_apart_from_place(now, after)
        if not untouched:
            raise Conflict("cambiado_despues", "Eso ha cambiado después de responder. Deshaz primero lo más reciente o corrígelo en el editor.")
        if table in journal.LINK_ONLY:
            if now is not None:
                for column in before.keys() - {"id"}:
                    ch.relink(table, id_, column, before[column])
        elif before is None:
            ch.delete(table, id_)
        elif now is None:
            ch.insert(table, before)
        else:
            ch.update(table, id_, {k: v for k, v in before.items() if k not in ("id", "updated_at")})
