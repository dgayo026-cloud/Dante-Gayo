"""Partidos: ficha, estado, equipos, participaciones y búsqueda."""

from __future__ import annotations

import sqlite3
from typing import Any

from .. import db, geometry, journal
from ..errors import AppError, Conflict
from . import people
from .text import fold, matches_words

# Trabajos que preparan o analizan un partido. Exportar un clip no lo devuelve a «analizando».
ANALYSIS_JOBS = ("ingest", "cuts", "tracking", "proposals", "calibration_motion")
JOB_LABELS = {"ingest": "Preparación del vídeo", "cuts": "Búsqueda de cortes", "tracking": "Seguimiento",
              "proposals": "Propuestas de eventos", "calibration_motion": "Calibración con movimiento"}
JOB_FIELDS = ("id", "project_id", "match_id", "asset_id", "kind", "payload", "status", "cancel_requested", "stage", "stages_done",
              "progress", "message", "attempts", "max_attempts", "result", "error", "created_at", "started_at", "finished_at")


def job_view(row: db.Row, conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    """`Job` de types.ts. Lo que falta solo se calcula con `conn`: recién encolado da igual, y sale en la siguiente consulta."""
    from ..jobs import meter
    return {**{k: row[k] for k in JOB_FIELDS}, "metrics": {k: v for k, v in row["metrics"].items() if k != "now"},
            "eta_s": meter.remaining(conn, row) if conn else None}


# ── Estado ───────────────────────────────────────────────────────────────────────────────────


def status_of(match: db.Row, assets: list[db.Row], jobs: list[db.Row], n_reviews: int, has_parts: bool) -> tuple[str, str]:
    """Estado del partido en la biblioteca y una frase que lo explica. `jobs` va del más reciente al más antiguo."""
    if not assets:
        return "pending", "Falta añadir el vídeo."
    work = [j for j in jobs if j["kind"] in ANALYSIS_JOBS]
    active = [j for j in work if j["status"] in ("queued", "running")]
    if active:
        job = next((j for j in active if j["status"] == "running"), active[-1])
        what = JOB_LABELS[job["kind"]]
        if job["status"] == "queued":
            return "processing", f"{what}: en cola."
        return "processing", f"{what}: {job['progress']:.0%}".replace("%", " %")
    if any(a["status"] == "processing" for a in assets):
        return "processing", "Preparando el vídeo."
    if match["review_state"] == "ready":
        return "ready", "Marcado como revisado."
    broken = next((a for a in assets if a["status"] == "error"), None)
    if broken:
        return "error", (broken["error"] or {}).get("message") or "Un vídeo no se pudo preparar. Puedes reintentarlo."
    latest: dict[tuple, db.Row] = {}
    for j in work:
        latest.setdefault((j["kind"], j["asset_id"]), j)
    # Buscar cortes es una ayuda: si falla, se puede etiquetar igual y no se anuncia el partido como roto.
    failed = next((j for j in latest.values() if j["status"] == "error" and j["kind"] != "cuts"), None)
    if failed:
        return "error", f"{JOB_LABELS[failed['kind']]}: {(failed['error'] or {}).get('message') or 'no terminó. Puedes reintentarlo.'}"
    if all(a["status"] == "pending" for a in assets):
        return "pending", "El vídeo todavía no se ha preparado."
    if n_reviews:
        return "to_review", "1 cosa por revisar." if n_reviews == 1 else f"{n_reviews} cosas por revisar."
    return "to_review", "Listo para etiquetar." if has_parts else "Falta marcar dónde empieza y acaba cada parte."


# ── Leer ─────────────────────────────────────────────────────────────────────────────────────


def _grouped(conn: sqlite3.Connection, ids: list[str], sql: str) -> dict[str, list[db.Row]]:
    out: dict[str, list[db.Row]] = {i: [] for i in ids}
    for r in db.rows(conn, sql.replace("(:ids)", "(SELECT value FROM json_each(:ids))"), {"ids": ids}):
        out[r["match_id"]].append(r)
    return out


def summaries(conn: sqlite3.Connection, rows: list[db.Row], assets: dict[str, list[db.Row]] | None = None) -> list[dict[str, Any]]:
    """`Match` de types.ts con lo calculado, en un número fijo de consultas. `assets`: los vídeos de cada partido, si ya se han leído."""
    from ..media.service import asset_view

    ids = [m["id"] for m in rows]
    assets = assets or _grouped(conn, ids, "SELECT * FROM video_assets WHERE match_id IN (:ids) ORDER BY ord, id")
    jobs = _grouped(conn, ids, "SELECT * FROM jobs WHERE match_id IN (:ids) ORDER BY created_at DESC, rowid DESC")
    counts = _grouped(conn, ids, """SELECT m.id AS match_id,
        (SELECT count(*) FROM events e WHERE e.match_id=m.id AND e.review_status IN ('confirmed','corrected')) AS events,
        (SELECT count(*) FROM review_items r WHERE r.match_id=m.id AND r.status='open') AS reviews,
        (SELECT count(*) FROM segments s WHERE s.match_id=m.id AND s.kind='play' AND s.review_status IN ('confirmed','corrected')) AS parts
        FROM matches m WHERE m.id IN (:ids)""")
    people = {r["id"]: r["name"] for r in db.rows(conn, """SELECT id, name FROM teams WHERE id IN (SELECT home_team_id FROM matches UNION SELECT away_team_id FROM matches)
        UNION SELECT id, name FROM players WHERE id IN (SELECT main_player_id FROM matches)""")}
    out = []
    for m in rows:
        videos, n = assets[m["id"]], counts[m["id"]][0]
        status, detail = status_of(m, videos, jobs[m["id"]], n["reviews"], n["parts"] > 0)
        lengths = [a["duration_s"] for a in videos if a["sync_ref_asset_id"] is None and a["duration_s"] is not None]
        origins = {a["origin"] for a in videos}
        out.append({
            **m, "status": status, "status_detail": detail,
            "home_team_name": people.get(m["home_team_id"]), "away_team_name": people.get(m["away_team_id"]),
            "main_player_name": people.get(m["main_player_id"]),
            "duration_s": sum(lengths) if lengths else None, "n_assets": len(videos), "n_events": n["events"], "n_open_reviews": n["reviews"],
            "poster_url": next((v["poster_url"] for v in map(asset_view, videos) if v["poster_url"]), None),
            # Si algo del partido es de prueba, el partido se presenta como de prueba.
            "origin": next((o for o in ("synthetic", "licensed", "personal") if o in origins), None),
        })
    return out


def search(conn: sqlite3.Connection, *, project_id: str | None = None, season: str | None = None, team_id: str | None = None,
           rival_id: str | None = None, player_id: str | None = None, tag: str | None = None, status: str | None = None,
           kind: str | None = None, q: str | None = None, competition: str | None = None, group: str | None = None, competition_kind: str | None = None,
           date_from: str | None = None, date_to: str | None = None, format: str | None = None) -> list[dict[str, Any]]:
    where, params = ["1"], {}
    simple = {"project_id": project_id, "kind": kind, "competition": competition, "group_name": group, "competition_kind": competition_kind, "format": format}
    for column, value in simple.items():
        if value:
            where.append(f"m.{column} = :{column}")
            params[column] = value
    for name, compare, value in (("since", ">=", date_from), ("until", "<=", date_to)):
        if value:
            where.append(f"m.date {compare} :{name}")
            params[name] = value
    if team_id:
        where.append(":team IN (m.home_team_id, m.away_team_id)")
        params["team"] = team_id
    if rival_id:  # el rival es el otro equipo: si no se ha dicho cuál es el propio, vale cualquiera de los dos
        where.append("((m.home_team_id = :rival AND m.own_side IS NOT 'home') OR (m.away_team_id = :rival AND m.own_side IS NOT 'away'))")
        params["rival"] = rival_id
    if player_id:
        where.append(f"m.id IN {people.matches_of(':player')}")
        params["player"] = player_id
    if tag:
        where.append("""(EXISTS (SELECT 1 FROM json_each(m.tags) WHERE value = :tag)
            OR EXISTS (SELECT 1 FROM events e, json_each(e.tags) j WHERE e.match_id=m.id AND j.value = :tag AND e.review_status <> 'rejected'))""")
        params["tag"] = tag
    rows = db.rows(conn, f"SELECT m.* FROM matches m WHERE {' AND '.join(where)} ORDER BY m.date IS NULL, m.date DESC, m.created_at DESC", params)
    if season:
        from . import season as seasons  # también usa este módulo
        same = seasons.of_season(conn, [r["id"] for r in rows], season)
        rows = [r for r in rows if r["id"] in same]
    found = summaries(conn, rows)
    if status:
        found = [m for m in found if m["status"] == status]
    if q and q.strip():
        names: dict[str, list[str]] = {}
        for r in db.rows(conn, "SELECT pa.match_id, p.name FROM participations pa JOIN players p ON p.id=pa.player_id"):
            names.setdefault(r["match_id"], []).append(r["name"])
        found = [m for m in found if matches_words(q, m["title"], m["season"], m["competition"], m["venue"], m["date"], m["home_team_name"], m["away_team_name"],
                                                   m["main_player_name"], m["notes"], *m["tags"], *names.get(m["id"], []))]
    return found


TEAMS_SQL = """SELECT t.*, (SELECT count(*) FROM players p WHERE p.team_id=t.id) AS n_players,
    (SELECT count(*) FROM matches m WHERE t.id IN (m.home_team_id, m.away_team_id)) AS n_matches FROM teams t"""
PARTICIPATIONS_SQL = "SELECT pa.*, p.name AS player_name FROM participations pa JOIN players p ON p.id=pa.player_id"


def detail(conn: sqlite3.Connection, match_id: str) -> dict[str, Any]:
    """`MatchDetail` de types.ts."""
    with db.snapshot(conn):
        return _detail(conn, match_id)


def _detail(conn: sqlite3.Connection, match_id: str) -> dict[str, Any]:
    from ..media.service import asset_view
    from . import catalog  # también crea partidos con este módulo
    match = db.get(conn, "matches", match_id)
    one = (match_id,)
    undo, redo = journal.next_steps(conn, match_id)
    jobs = db.rows(conn, "SELECT * FROM jobs WHERE match_id=? ORDER BY status IN ('running','queued') DESC, created_at DESC, rowid DESC LIMIT 40", one)
    videos = db.rows(conn, "SELECT * FROM video_assets WHERE match_id=? ORDER BY ord, id", one)
    return {
        **summaries(conn, [match], {match_id: videos})[0],
        "assets": [asset_view(a) for a in videos],
        "periods": db.rows(conn, "SELECT * FROM periods WHERE match_id=? ORDER BY ord", one),
        "segments": db.rows(conn, "SELECT s.* FROM segments s JOIN video_assets a ON a.id=s.asset_id WHERE s.match_id=? ORDER BY a.ord, s.t_start", one),
        "participations": db.rows(conn, f"{PARTICIPATIONS_SQL} WHERE pa.match_id=? ORDER BY pa.team_id, pa.number IS NULL, pa.number, p.name", one),
        "coverage": db.rows(conn, "SELECT * FROM review_coverage WHERE match_id=? ORDER BY asset_id, t_start", one),
        "teams": db.rows(conn, f"""{TEAMS_SQL} WHERE t.id IN (:home, :away) OR t.id IN (SELECT team_id FROM participations WHERE match_id=:id)
            ORDER BY t.id IS NOT :home, t.id IS NOT :away, t.name""", {"home": match["home_team_id"], "away": match["away_team_id"], "id": match_id}),
        "jobs": [job_view(j, conn) for j in jobs],
        "can_undo": undo is not None, "can_redo": redo is not None,
        "undo_label": undo, "redo_label": redo,
        "fixture": catalog.match_fixture(conn, match),
    }


# ── Crear y editar ───────────────────────────────────────────────────────────────────────────


def team_named(conn: sqlite3.Connection, project_id: str, name: str, **extra: Any) -> str:
    """Equipo con ese nombre en el proyecto; si no existe, se crea."""
    wanted = fold(name)
    for t in db.rows(conn, "SELECT id, name FROM teams WHERE project_id=? ORDER BY created_at", (project_id,)):
        if fold(t["name"]) == wanted:
            return t["id"]
    return db.insert(conn, "teams", {"project_id": project_id, "name": name.strip(), **extra})["id"]


def default_periods(match: db.Row) -> list[db.Row]:
    fmt = geometry.FORMATS[match["format"] if match["kind"] == "match" else "custom"]
    return [{"kind": kind, "name": name, "nominal_s": nominal, "clock_start_s": start, "ord": i}
            for i, (kind, name, nominal, start) in enumerate(fmt["periods"], start=1)]


def _resolve(conn: sqlite3.Connection, project_id: str, data: db.Row, current: db.Row) -> db.Row:
    """Comprueba referencias y completa lo que se deduce de lo que ha llegado."""
    row = dict(data)
    if "title" in row and not (row["title"] or "").strip():
        raise AppError("titulo_vacio", "El partido necesita un título.", status=422)
    for side in ("home", "away"):
        name = row.pop(f"{side}_team_name", None)
        if name and name.strip() and not row.get(f"{side}_team_id"):
            own = (row.get("own_side") or current.get("own_side")) == side
            row[f"{side}_team_id"] = team_named(conn, project_id, name, is_own=own)
    for key, table in (("home_team_id", "teams"), ("away_team_id", "teams"), ("main_player_id", "players")):
        if row.get(key) and db.get(conn, table, row[key])["project_id"] != project_id:
            raise AppError("otro_proyecto", "Ese equipo o jugador es de otro proyecto.", status=422)
    home, away = (row.get(k, current.get(k)) for k in ("home_team_id", "away_team_id"))
    if home and home == away:
        if home in (current.get("home_team_id"), current.get("away_team_id")):
            name = db.get(conn, "teams", home)["name"]
            raise AppError("mismo_equipo", f"«{name}» ya es el otro equipo de este partido. Si los dos están al revés, intercámbialos: cada uno conserva lo suyo.", status=422)
        raise AppError("mismo_equipo", "Un equipo no puede jugar contra sí mismo. Elige otro rival.", status=422)
    if "field_source" not in row and {"field_length_m", "field_width_m"} & set(row):
        length, width = (row.get(k, current.get(k)) for k in ("field_length_m", "field_width_m"))
        row["field_source"] = "declared" if length and width else "default"
    return row


def create(conn: sqlite3.Connection, data: db.Row) -> str:
    """Crea el partido con sus equipos y las partes habituales del formato. Devuelve su id."""
    with db.tx(conn):
        project_id = db.get(conn, "projects", data["project_id"])["id"]
        match = db.insert(conn, "matches", _resolve(conn, project_id, data, {}))
        for p in default_periods(match):
            db.insert(conn, "periods", {**p, "match_id": match["id"]})
        if match["main_player_id"]:
            db.insert(conn, "participations", {"match_id": match["id"], **_entry(conn, match, match["main_player_id"])})
        return match["id"]


def _entry(conn: sqlite3.Connection, match: db.Row, player_id: str) -> db.Row:
    """Datos con los que un jugador entra en un partido si no se dice otra cosa."""
    player = db.get(conn, "players", player_id)
    team = player["team_id"] if player["team_id"] in (match["home_team_id"], match["away_team_id"]) else None
    own = match[f"{match['own_side']}_team_id"] if match["own_side"] else None
    return {"player_id": player_id, "team_id": team or own, "number": player["default_number"], "role": player["role"], "position_label": player["position_label"]}


def update(conn: sqlite3.Connection, match_id: str, patch: db.Row) -> None:
    with db.tx(conn):
        old = db.get(conn, "matches", match_id)
        row = _resolve(conn, old["project_id"], patch, old)
        if any(row.get(side, old[side]) != old[side] for side in journal.SIDES):
            _change_teams(conn, old, row)
        new = db.update(conn, "matches", match_id, row)
        if (old["format"], old["kind"]) != (new["format"], new["kind"]):
            _swap_default_periods(conn, old, new)
        player = new["main_player_id"]
        if player and not db.one(conn, "SELECT id FROM participations WHERE match_id=? AND player_id=?", (match_id, player)):
            with journal.change(conn, match_id, "Añadir jugador al partido") as ch:
                ch.insert("participations", _entry(conn, new, player))
        ignored = ("updated_at", "tags", "review_state")  # no cambian ningún dato calculado
        if any(old[k] != new[k] for k in old if k not in ignored) and new["revision"] == old["revision"]:
            journal.bump(conn, match_id)


def _change_teams(conn: sqlite3.Connection, old: db.Row, row: db.Row) -> None:
    """Corregir quién jugó, como un paso que se puede deshacer. Lo etiquetado sigue a su equipo y lo de uno nunca acaba en el otro (`journal.team_moves`).

    Si un equipo cambia de lado, van con él el sentido de ataque, cuál es el tuyo, el marcador y la camiseta: en el vídeo no ha cambiado nada."""
    home, away = journal.SIDES
    new = {**old, **row}
    moves = journal.team_moves(old, new)

    def tagged(team_id: str) -> bool:
        return any(conn.execute(f"SELECT 1 FROM {t} WHERE match_id=? AND team_id=? LIMIT 1", (old["id"], team_id)).fetchone() for t in journal.TEAM_TABLES)

    for team in (old[home], old[away]):
        if not team or moves.get(team) == team or not tagged(team):
            continue
        if team not in moves:
            raise Conflict("equipo_con_datos", f"«{db.get(conn, 'teams', team)['name']}» ya tiene jugadas o jugadores en este partido y se quedarían sin equipo. "
                           "Si el nombre está mal, escribe el bueno en su lugar. Si los dos equipos están al revés, intercámbialos.", {"team_id": team})
        if tagged(moves[team]):
            raise Conflict("equipo_con_datos", f"«{db.get(conn, 'teams', moves[team])['name']}» ya tiene jugadas o jugadores en este partido: se mezclarían con los de "
                           f"«{db.get(conn, 'teams', team)['name']}». Cámbialos antes de equipo.", {"team_id": moves[team]})
    label = "Intercambiar los equipos" if {new[home], new[away]} == {old[home], old[away]} else "Cambiar los equipos del partido"
    with journal.change(conn, old["id"], label) as ch:
        patch = {side: new[side] for side in journal.SIDES}
        if moves.get(old[home], 0) == new[away] or moves.get(old[away], 0) == new[home]:
            other = {"home": "away", "away": "home", "right": "left", "left": "right"}
            if "own_side" not in row and old["own_side"]:
                patch["own_side"] = other[old["own_side"]]
            if not {"score_home", "score_away"} & set(row):
                patch |= {"score_home": old["score_away"], "score_away": old["score_home"]}
            if old["kits"]:
                patch["kits"] = {to: old["kits"][side] for side, to in (("home", "away"), ("away", "home")) if old["kits"].get(side)}
            for p in db.rows(conn, "SELECT id, home_attacks FROM periods WHERE match_id=? AND home_attacks IS NOT NULL", (old["id"],)):
                ch.update("periods", p["id"], {"home_attacks": other[p["home_attacks"]]})
        ch.change_teams(patch)


def _swap_default_periods(conn: sqlite3.Connection, old: db.Row, new: db.Row) -> None:
    """Al cambiar de formato se cambian las partes, si seguían siendo las de fábrica y aún no se habían marcado."""
    keys = ("kind", "name", "nominal_s", "clock_start_s", "ord")
    current = db.rows(conn, "SELECT * FROM periods WHERE match_id=? ORDER BY ord", (old["id"],))
    untouched = [{k: p[k] for k in keys} for p in current] == default_periods(old) and all(p["home_attacks"] is None and p["duration_s"] is None for p in current)
    if untouched and not db.one(conn, "SELECT id FROM segments WHERE match_id=? AND period_id IS NOT NULL", (old["id"],)):
        with journal.change(conn, old["id"], "Cambiar las partes al nuevo formato") as ch:
            for p in current:
                ch.delete("periods", p["id"])
            for p in default_periods(new):
                ch.insert("periods", p)


# ── Participaciones ──────────────────────────────────────────────────────────────────────────


def participation(conn: sqlite3.Connection, participation_id: str) -> dict[str, Any]:
    db.get(conn, "participations", participation_id)
    return db.one(conn, f"{PARTICIPATIONS_SQL} WHERE pa.id=?", (participation_id,))


def add_participation(conn: sqlite3.Connection, match_id: str, data: db.Row) -> dict[str, Any]:
    """Añade un jugador al partido, existente o escrito por su nombre. Un nombre igual no identifica a nadie: escribirlo crea una ficha nueva,
    y para usar la que ya hay se manda su `player_id`."""
    match = db.get(conn, "matches", match_id)
    name = (data.pop("player_name", None) or "").strip()
    with journal.change(conn, match_id, "Añadir jugador al partido") as ch:
        here = {r["player_id"] for r in db.rows(conn, "SELECT player_id FROM participations WHERE match_id=?", (match_id,))}
        player_id = data.get("player_id")
        if not player_id:
            if not name:
                raise AppError("falta_jugador", "Elige un jugador o escribe su nombre.", status=422)
            player_id = db.insert(conn, "players", {"project_id": match["project_id"], "team_id": data.get("team_id"), "name": name, "default_number": data.get("number"),
                                                    "role": data.get("role"), "position_label": data.get("position_label") or ""})["id"]
        elif db.get(conn, "players", player_id)["project_id"] != match["project_id"]:
            raise AppError("otro_proyecto", "Ese jugador es de otro proyecto.", status=422)
        if player_id in here:
            raise Conflict("ya_participa", "Ese jugador ya está en la lista del partido.", {"player_id": player_id})
        given = {k: v for k, v in data.items() if v is not None}
        before = people.team_in(match, None, db.get(conn, "players", player_id))
        row = ch.insert("participations", _checked(conn, match, {**_entry(conn, match, player_id), **given, "player_id": player_id}))
        _follow_team(conn, ch, row, before)
    return participation(conn, row["id"])


def update_participation(conn: sqlite3.Connection, participation_id: str, patch: db.Row) -> dict[str, Any]:
    old = db.get(conn, "participations", participation_id)
    match = db.get(conn, "matches", old["match_id"])
    patch.pop("player_name", None)
    with journal.change(conn, match["id"], "Editar datos del jugador en el partido") as ch:
        new = ch.update("participations", participation_id, _checked(conn, match, patch))
        _follow_team(conn, ch, new, people.team_in(match, old, db.get(conn, "players", old["player_id"])))
    return participation(conn, participation_id)


def _follow_team(conn: sqlite3.Connection, ch: journal.Change, now: db.Row, before: str | None) -> None:
    """Al corregir con qué equipo jugó, lo suyo en ese partido va con él, en el mismo paso. Lo que alguien apuntó a otro equipo no se toca."""
    if not now["team_id"] or now["team_id"] == before:
        return
    for table in ("events", "control_intervals"):
        for r in db.rows(conn, f"SELECT id FROM {table} WHERE match_id=? AND player_id=? AND (team_id IS NULL OR team_id=?)", (now["match_id"], now["player_id"], before)):
            ch.update(table, r["id"], {"team_id": now["team_id"]})


def _checked(conn: sqlite3.Connection, match: db.Row, row: db.Row) -> db.Row:
    if row.get("team_id") and db.get(conn, "teams", row["team_id"])["project_id"] != match["project_id"]:
        raise AppError("otro_proyecto", "Ese equipo es de otro proyecto.", status=422)
    if row.get("number") is not None and not 0 <= row["number"] <= 999:
        raise AppError("dorsal_no_valido", "El dorsal tiene que estar entre 0 y 999.", status=422)
    if row.get("minutes_declared") is not None and not 0 <= row["minutes_declared"] <= 300:
        raise AppError("minutos_no_validos", "Los minutos jugados tienen que estar entre 0 y 300.", status=422)
    if row.get("stints") is not None:
        row = {**row, "stints": _check_stints(conn, match["id"], row["stints"])}
    return row


def _check_stints(conn: sqlite3.Connection, match_id: str, stints: list[dict]) -> list[dict]:
    """Ratos en el campo, en reloj de periodo. `end_s` null es «hasta el final de la parte»."""
    periods = {p["id"]: p for p in db.rows(conn, "SELECT id, name, ord FROM periods WHERE match_id=?", (match_id,))}

    def bad(message: str) -> AppError:
        return AppError("tramos_no_validos", message, status=422)

    if any(s["period_id"] not in periods for s in stints):
        raise bad("Un tramo jugado apunta a una parte que no es de este partido.")
    stints = sorted(stints, key=lambda s: (periods[s["period_id"]]["ord"], s["start_s"]))
    previous = None
    for s in stints:
        name = periods[s["period_id"]]["name"]
        if s["start_s"] < 0 or (s["end_s"] is not None and s["end_s"] <= s["start_s"]):
            raise bad(f"En «{name}», la salida tiene que ser posterior a la entrada.")
        if previous and previous["period_id"] == s["period_id"] and (previous["end_s"] is None or previous["end_s"] > s["start_s"]):
            raise bad(f"En «{name}» hay dos tramos jugados que se pisan.")
        previous = s
    return stints
