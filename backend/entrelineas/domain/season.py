"""Temporada: de unos filtros a sus partidos, y la ficha, el equipo, el calendario, la comparación y el archivo que salen de ellos.

`select` es la única función que convierte los filtros en partidos. Las cifras las calcula `metrics/engine.py`; aquí se piden, se
recuerdan mientras no cambie nada y se juntan con lo que consta de cada partido.
"""

from __future__ import annotations

import csv
import io
import sqlite3
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from .. import __version__, db, geometry
from ..errors import AppError
from ..ids import now_iso
from ..metrics import engine
from ..metrics.scope import ROLES, MatchScope, Scope, pt_total
from . import catalog_files, matches, people, taxonomy

Filters = dict[str, Any]        # SeasonFilters de types.ts, solo con lo que se ha elegido

# Lo que hay que haber mirado para dar un rato por revisado. Portería, balón parado y contexto no son de todos los jugadores.
MAIN = ("participation", "pass", "attack", "defence")
WHOLE = (("self", MAIN),)
SEASON = ("receptions", "passes", "passes_completed", "pass_pct", "losses", "recoveries", "shots", "scan_pct")
EVOLUTION = ["receptions", "passes", "pass_pct", "losses", "recoveries", "shots", "scan_pct"]
# Las que la página enseña además en los totales, según la posición. Son HIGHLIGHTS de frontend/src/features/stats/value.ts.
HIGHLIGHTS = {
    "goalkeeper": ("shots_faced", "saves", "save_pct", "gk_distribution_pct", "claims"),
    "centre_back": ("duels", "duel_pct", "interceptions", "pass_pct", "passes_progressive", "losses"),
    "full_back": ("passes_progressive", "cross_pct", "duel_pct", "recoveries", "losses"),
    "midfielder": ("receptions", "pass_pct", "passes_progressive", "receptions_under_pressure", "recoveries", "losses"),
    "winger": ("receptions", "dribble_pct", "cross_pct", "box_entries", "shots", "losses"),
    "forward": ("shots", "shots_on_target", "goals", "runs", "pressures"),
    "team": ("possession_pct", "passes", "pass_pct", "passes_final_third", "shots", "recoveries", "losses"),
}
KINDS = {"league": "Liga", "cup": "Copa", "friendly": "Amistoso"}
VENUES = {"home": "En casa", "away": "Fuera de casa"}
PARTS = {"H1": "1ª parte", "H2": "2ª parte", "ET1": "Prórroga 1", "ET2": "Prórroga 2", "PENS": "Penaltis", "Q": "Cuartos", "BLOCK": "Bloques"}


# ── De los filtros a los partidos ────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class LeftOut:
    match_id: str
    title: str
    reason: str             # sin mayúscula ni punto: se escribe detrás de un nombre
    asked: bool             # lo deja fuera lo que se eligió. False: falta un dato y no se sabe si lo cumple


@dataclass(frozen=True)
class Selection:
    matches: list[db.Row]   # del más antiguo al más reciente: el partido (`match`) y lo que sirve para filtrarlo
    excluded: list[LeftOut]

    @property
    def ids(self) -> list[str]:
        return [x["id"] for x in self.matches]


# Donde el partido no dice nada vale lo del encuentro del calendario al que está vinculado.
_SQL = """SELECT m.*, f.matchday AS x_matchday, f.date AS x_date, g.season AS x_season, g.competition AS x_competition,
        g.competition_kind AS x_kind, g.name AS x_group,
        (SELECT group_concat(DISTINCT kind) FROM periods WHERE match_id=m.id) AS x_parts
    FROM matches m LEFT JOIN catalog_match_links l ON l.match_id=m.id LEFT JOIN catalog_fixtures f ON f.id=l.fixture_id
        LEFT JOIN catalog_groups g ON g.id=f.group_id
    WHERE {where} ORDER BY coalesce(m.date, f.date) IS NULL, coalesce(m.date, f.date), m.created_at, m.id"""


def _season(text: str | None) -> str:
    """«2026/2027» y «2026-27» son la misma. Lo que no se entiende como temporada se queda como está escrito."""
    try:
        return catalog_files.season_of(text)
    except catalog_files.Bad:
        return (text or "").strip()


def _read(conn: sqlite3.Connection, where: str, params: db.Row) -> list[db.Row]:
    out = []
    for r in db.rows(conn, _SQL.format(where=where), params):
        m = {k: v for k, v in r.items() if not k.startswith("x_")}
        out.append({"id": m["id"], "match": m, "season": _season(m["season"] or r["x_season"]), "competition": m["competition"] or r["x_competition"] or "",
                    "group": m["group_name"] or r["x_group"] or "", "kind": m["competition_kind"] or r["x_kind"] or "", "date": m["date"] or r["x_date"],
                    "format": m["format"],                     "matchday": m["matchday"] if m["matchday"] is not None else r["x_matchday"],
                    "parts": (r["x_parts"] or "").split(",") if r["x_parts"] else [],
                    "sides": {"home": m["home_team_id"], "away": m["away_team_id"]}})
    return out


def _clean(filters: Filters | None) -> Filters:
    f = {k: v for k, v in (filters or {}).items() if v}
    return f | ({"season": _season(f["season"])} if f.get("season") else {})


def _placed(x: db.Row, team_id: str | None) -> db.Row:
    """Sede y rival, vistos desde el equipo con el que estuvo en ese partido."""
    venue = next((side for side, t in x["sides"].items() if t and t == team_id), None)
    return {**x, "team_id": team_id, "venue": venue, "rival_id": x["sides"]["away" if venue == "home" else "home"] if venue else None}


_WORDS = {"season": ("no tiene temporada apuntada", "es de otra temporada"), "competition": ("no tiene competición apuntada", "es de otra competición"),
          "group": ("no tiene grupo apuntado", "es de otro grupo"), "kind": ("no consta si es de liga, copa o amistoso", "no es de ese tipo de competición"),
          "format": ("no consta el formato", "es de otro formato"), "venue": ("no consta si jugó en casa o fuera", "no se jugó en esa sede"),
          "rival_id": ("no consta el rival", "fue contra otro equipo")}


def _misfit(x: db.Row, f: Filters) -> tuple[str, bool] | None:
    """Por qué un partido, o un encuentro sin importar, no cumple los filtros: (motivo, ¿se sabe que no lo cumple?). None si entra."""
    if f.get("match_id") and x["id"] not in f["match_id"]:
        return "no está entre los partidos elegidos", True
    for key, (unknown, other) in _WORDS.items():
        if f.get(key) and x[key] != f[key]:
            return (other, True) if x[key] else (unknown, False)
    if f.get("from") or f.get("to"):
        if not x["date"]:
            return "no tiene fecha", False
        if x["date"] < (f.get("from") or "") or x["date"] > (f.get("to") or "9999"):
            return "queda fuera de esas fechas", True
    return None


def select(conn: sqlite3.Connection, *, project_id: str, team_id: str | None = None, player_id: str | None = None, filters: Filters | None = None) -> Selection:
    """Partidos de temporada de un jugador, de un equipo o del proyecto que cumplen los filtros, y los que no, con su motivo.

    De un jugador son «sus partidos» (`people.matches_of`), y el equipo, la sede, el rival y el rol son los que tuvo en cada uno."""
    f = _clean(filters)
    params = {"project": project_id, "player": player_id, "team": team_id, "chosen": f.get("match_id") or []}
    his = f"m.id IN {people.matches_of(':player')}" if player_id else ":team IN (m.home_team_id, m.away_team_id)" if team_id else "1"
    player = db.get(conn, "players", player_id) if player_id else None
    listed = {p["match_id"]: p for p in db.rows(conn, "SELECT * FROM participations WHERE player_id=?", (player_id,))} if player_id else {}
    where, stranger = his, set()
    if f.get("match_id"):       # los elegidos se leen aunque no sean suyos, para poder decirlo
        where = f"({his} OR m.id IN (SELECT value FROM json_each(:chosen)))"
        stranger = set(f["match_id"]) - {r["id"] for r in conn.execute(f"SELECT m.id FROM matches m WHERE {his}", params)}
    kept, out = [], []
    for x in _read(conn, f"m.project_id=:project AND {where}", params):
        m, part = x["match"], listed.get(x["id"])
        x = _placed(x, people.team_in(m, part, player) if player_id else team_id or x["sides"].get(m["own_side"]))
        x |= {"participation": part, "roles": people.roles_in(part, player) if player_id else set()}
        if x["id"] in stranger:
            why = "no consta que participara" if player_id else "no juega este equipo", False
        elif m["kind"] != "match":
            why = "no es un partido: es un entrenamiento o un vídeo suelto", True
        else:
            why = _misfit(x, f) or _misfit_of_his(x, f, player_id)
        if why is None:
            kept.append(x)
        else:
            out.append(LeftOut(x["id"], m["title"], *why))
    found = {x["id"] for x in kept} | {o.match_id for o in out}
    out += [LeftOut(m, "Partido borrado", "ya no está en la biblioteca", False) for m in dict.fromkeys(f.get("match_id") or []) if m not in found]
    return Selection(kept, out)


def of_season(conn: sqlite3.Connection, match_ids: list[str], season: str) -> set[str]:
    """Cuáles de esos partidos son de una temporada, con la misma regla que `select`. La usa el buscador, de donde salen los de «Elegir partidos»."""
    wanted = _clean({"season": season})
    return {x["id"] for x in _read(conn, "m.id IN (SELECT value FROM json_each(:chosen))", {"chosen": match_ids}) if _misfit(x, wanted) is None}


def _misfit_of_his(x: db.Row, f: Filters, player_id: str | None) -> tuple[str, bool] | None:
    """Los filtros que dependen de cómo estuvo en el partido o de lo que hay marcado en él."""
    if team := f.get("team_id"):
        if not player_id and team not in x["sides"].values():
            return "no juega ese equipo", True
        if player_id and x["team_id"] != team:
            return ("lo jugó con otro equipo", True) if x["team_id"] else ("no consta con qué equipo jugó", False)
    if player_id and (role := f.get("role")) and role not in x["roles"]:
        return ("no consta en qué rol jugó", False) if x["roles"] == {None} else ("jugó en otro rol", True)
    if f.get("part") and f["part"] not in x["parts"]:
        return "no tiene marcada esa parte", False
    return None


# ── Opciones de los filtros ──────────────────────────────────────────────────────────────────


def _options(found: Iterable[db.Row], key: str, labels: db.Row | None = None) -> list[db.Row]:
    """Valores que de verdad aparecen, con en cuántos partidos."""
    counts = Counter(v for x in found for v in (x[key] if isinstance(x[key], (list, set)) else [x[key]]) if v)
    order = {k: i for i, k in enumerate(labels or {})}
    out = [{"value": v, "label": (labels or {}).get(v, v), "n": n} for v, n in counts.items()]
    return sorted(out, key=lambda o: (order.get(o["value"], len(order)), str(o["label"]).casefold()))


def options(conn: sqlite3.Connection, *, project_id: str, player_id: str | None = None, team_id: str | None = None, season: str | None = None,
            competition: str | None = None) -> db.Row:
    """`SeasonOptions`. La temporada elegida acota las competiciones, y las dos, lo demás. De un equipo entran también sus encuentros del calendario."""
    found = select(conn, project_id=project_id, player_id=player_id, team_id=team_id).matches
    if team_id:
        found = found + [x for x in _fixtures(conn, team_id) if not x["fixture"]["match_id"]]
    if not player_id:
        cards = {p["id"]: p for p in db.rows(conn, "SELECT * FROM players WHERE project_id=?", (project_id,))}
        roles: dict[str, set] = {}
        for p in db.rows(conn, "SELECT pa.* FROM participations pa JOIN matches m ON m.id=pa.match_id WHERE m.project_id=?", (project_id,)):
            roles.setdefault(p["match_id"], set()).update(people.roles_in(p, cards[p["player_id"]]))
        found = [{**x, "roles": roles.get(x["id"], set())} for x in found]
        # Sin un equipo desde el que mirar, rival puede ser cualquiera de los dos.
        found = [{**x, "rival_id": x["rival_id"] or (None if team_id else [t for t in x["sides"].values() if t])} for x in found]
    here = [x for x in found if not season or x["season"] == _season(season)]
    within = [x for x in here if not competition or x["competition"] == competition]
    names = {t["id"]: t["name"] for t in db.rows(conn, "SELECT id, name FROM teams WHERE project_id=? ORDER BY name", (project_id,))}
    played_with = [{"team_id": [x["team_id"]] if player_id else [t for t in x["sides"].values() if t]} for x in within]
    return {"seasons": sorted(_options(found, "season"), key=lambda o: o["value"], reverse=True), "competitions": _options(here, "competition"),
            "groups": _options(within, "group"),
            "kinds": _options(within, "kind", KINDS), "rivals": _options(within, "rival_id", names), "teams": _options(played_with, "team_id", names),
            "roles": _options(within, "roles", ROLES), "parts": _options(within, "parts", PARTS),
            "formats": _options(within, "format", {k: v["label"] for k, v in geometry.FORMATS.items()})}


# ── Estado y cobertura de cada partido ───────────────────────────────────────────────────────


def _states(conn: sqlite3.Connection, cards: dict[str, db.Row]) -> dict[str, str]:
    """`LocalState`: en qué punto está el vídeo de cada partido. Un error se ve en el estado del partido, que viaja aparte."""
    out = {}
    for r in db.rows(conn, """SELECT m.id,
            EXISTS (SELECT 1 FROM video_assets a WHERE a.match_id=m.id AND a.status='processing')
              OR EXISTS (SELECT 1 FROM jobs j WHERE j.match_id=m.id AND j.kind='ingest' AND j.status IN ('queued','running')) AS preparing,
            EXISTS (SELECT 1 FROM jobs j WHERE j.match_id=m.id AND j.kind IN ('tracking','proposals') AND j.status IN ('queued','running')) AS working,
            EXISTS (SELECT 1 FROM analysis_runs r WHERE r.match_id=m.id AND r.kind IN ('tracking','proposals') AND r.status='done')
              OR EXISTS (SELECT 1 FROM events e WHERE e.match_id=m.id AND e.review_status<>'rejected')
              OR EXISTS (SELECT 1 FROM review_items i WHERE i.match_id=m.id AND i.status='open')
              OR EXISTS (SELECT 1 FROM review_coverage c WHERE c.match_id=m.id) AS started
            FROM matches m WHERE m.id IN (SELECT value FROM json_each(?))""", (list(cards),)):
        card = cards[r["id"]]
        out[r["id"]] = ("none" if not card["n_assets"] else "analysing" if r["working"] else "preparing" if r["preparing"] else "reviewed" if card["review_state"] == "ready"
                        else "to_review" if r["started"] else "imported")
    return out


def _min(seconds: float) -> str:
    return f"{seconds / 60:.0f} min"


def _coverage(p: MatchScope) -> db.Row:
    """`Coverage`: minutos en que se han revisado a la vez las familias principales, sobre los suyos, y qué falta por mirar."""
    if p.without_video:
        played = p.unseen()
        text = "No hay vídeo de este partido." + (f" Constan {_min(played.scope_s)} jugados que no se han podido observar." if played else "")
        return {"reviewed_min": 0.0, "recorded_min": 0.0, "scope_min": played.scope_s / 60 if played else None, "ratio": None, "explanation": text}
    cov = p.coverage(p.reviewed(WHOLE))
    labels = {f["id"]: f["label"].lower() for f in taxonomy.base()["families"]}
    more = {k: s for k in MAIN if (s := p.coverage(p.reviewed((("self", (k,)),))).observed_s) > cov.observed_s + 1}
    each = ", ".join(f"{labels[k]} {_min(s)}" for k, s in more.items())
    notes = []
    if lost := engine.unmeasured([p], WHOLE, cov):
        notes.append(lost)
    elif cov.observed_s <= 0:
        notes.append("Marcado como revisado, pero sin ningún minuto revisado." if p.match["review_state"] == "ready" and not each
                     else "Sin ningún minuto con todo lo principal revisado.")
    if each:
        notes.append(f"Por separado: {each}.")
    if p.whole_video:
        notes.append("No hay partes marcadas: se compara con el vídeo entero.")
    elif not cov.played_known:
        notes.append("No consta cuánto jugó: se compara con la duración de las partes.")
    return {"reviewed_min": round(cov.observed_s / 60, 4), "recorded_min": round(pt_total(p.recorded) / 60, 4),
            "scope_min": round(cov.scope_s / 60, 4) if cov.scope_s else None, "ratio": cov.ratio, "explanation": " ".join(notes)}


def _coverages(whole: Scope) -> dict[str, db.Row]:
    return {p.id: _coverage(p) for p in whole.parts + whole.without_video}


# ── Cifras ───────────────────────────────────────────────────────────────────────────────────


def _query(match_ids: list[str], filters: Filters, metrics: Iterable[str], **who: str) -> db.Row:
    """La consulta de métricas de unos partidos ya elegidos. Los demás filtros solo separan partidos; el rol y la parte, también minutos y acciones."""
    query = {"match_ids": match_ids, **who, "metric_ids": list(dict.fromkeys(metrics)), "include_proposed": True}
    return query | ({"role": filters["role"]} if filters.get("role") else {}) | ({"period_ids": [filters["part"]]} if filters.get("part") else {})


def _light(ids: Iterable[str], s: Scope) -> list[db.Row]:
    """Cifras de una fila: con sus acciones, pero sin desglose, que con treinta partidos pesa y nadie lo mira ahí."""
    return [{**engine.value(i, s), "breakdown": []} for i in ids]


def _figures(conn: sqlite3.Connection, project_id: str, query: db.Row, rows: tuple[str, ...]) -> db.Row:
    """{totals: MetricsResult, rows: {partido: cifras}}. Se guarda hasta que cambie algún partido, participación, ficha o criterio."""
    if not query["match_ids"]:
        return {"totals": engine.result(engine.blank(conn, project_id, query)), "rows": {}}
    return engine.remembered(conn, "season", {**query, "rows": rows}, lambda: _compute(engine.load(conn, query), rows))


def _compute(whole: Scope, rows: tuple[str, ...]) -> db.Row:
    out = {}
    for p, s in engine.each_match(whole):
        got = [e for e in p.mine if e["type"] == "reception"] if s.parts else []
        looked = sum(1 for e in got if e["attrs"].get("scan") in ("yes", "no", "unknown"))
        out[p.id] = {"exposure": engine.exposure_of(s), "coverage": _coverage(p), "metrics": _light(rows, s),
                     "before_receiving": {"reviewed": looked, "total": len(got)} if s.parts and p.player_id else None}
    for p, reason in whole.skipped:
        s = engine.blank(whole.conn, p.match["project_id"], whole.query)
        why = f"{reason[0].upper()}{reason[1:]}"
        exposure = engine.exposure_of(s)
        if people.did_play(p.participation) is False:
            exposure |= {"played_min": 0.0, "played_source": "declared"}
        out[p.id] = {"exposure": exposure, "before_receiving": None,
                     "coverage": {"reviewed_min": 0.0, "recorded_min": 0.0, "scope_min": None, "ratio": None, "explanation": why},
                     "metrics": [{**v, "reason": why} for v in _light(rows, s)]}
    return {"totals": engine.result(whole), "rows": out}


def _rows(conn: sqlite3.Connection, found: Selection, figures: db.Row, player_id: str | None = None) -> list[db.Row]:
    """`SeasonMatchRow` de cada partido, con lo que consta de aquel día."""
    cards = {m["id"]: m for m in matches.summaries(conn, [x["match"] for x in found.matches])}
    states = _states(conn, cards)
    acted = people.acted_in(conn, player_id) if player_id else set()
    names = {t["id"]: t["name"] for t in db.rows(conn, "SELECT id, name FROM teams WHERE id IN (SELECT value FROM json_each(?))",
                                                 ([t for x in found.matches for t in (x["team_id"], x["rival_id"]) if t],))}
    player = db.get(conn, "players", player_id) if player_id else None
    out = []
    for x in found.matches:
        p = x["participation"] or {}
        out.append({"match": cards[x["id"]], "matchday": x["matchday"], "rival_name": names.get(x["rival_id"]), "venue": x["venue"], "state": states[x["id"]],
                    "number": p.get("number"), "team_id": x["team_id"], "team_name": names.get(x["team_id"]), "role": people.role_in(p, player),
                    "position_label": p.get("position_label") or "",
                    "starter": p.get("starter"), "played": True if x["id"] in acted else people.did_play(p), **figures["rows"][x["id"]]})
    return out


# ── Ficha del jugador ────────────────────────────────────────────────────────────────────────


def of_player(conn: sqlite3.Connection, player_id: str, filters: Filters) -> db.Row:
    """`PlayerSeason`."""
    card = people.view(conn, player_id)
    found = select(conn, project_id=card["project_id"], player_id=player_id, filters=filters)
    figures = _figures(conn, card["project_id"], _query(found.ids, filters, _totals_of(card), player_id=player_id), SEASON)
    rows = _rows(conn, found, figures, player_id)
    return {"player": card, "filters": filters, "counts": _counts(rows, found), "totals": figures["totals"], "matches": rows, "evolution_metrics": EVOLUTION,
            "objectives": db.rows(conn, "SELECT * FROM objectives WHERE player_id=? ORDER BY created_at DESC", (player_id,))}


def _totals_of(player: db.Row) -> tuple[str, ...]:
    return SEASON + HIGHLIGHTS.get(player["role"] or "midfielder", HIGHLIGHTS["midfielder"])


def _counts(rows: list[db.Row], found: Selection) -> db.Row:
    """Recuentos de la ficha. Lo que no consta se queda en None: ni resta ni cuenta como cero."""
    played = [r for r in rows if r["played"]]
    known = [r["exposure"]["played_min"] for r in played if r["exposure"]["played_min"] is not None]
    seen = [r["exposure"]["visible_min"] for r in rows if r["exposure"]["visible_min"] is not None]
    starts = [r["starter"] for r in rows if r["starter"] is not None]
    called = sum(1 for x in found.matches if (x["participation"] or {}).get("starter") is not None or people.did_play(x["participation"]) is not None)
    where = Counter(r["position_label"] or ROLES.get(r["role"] or "") for r in played)
    return {"matches": len(rows), "called": called or None, "played": len(played), "starts": sum(starts) if starts else None,
            "reviewed": sum(1 for r in rows if r["state"] == "reviewed"),
            "partial": sum(1 for r in rows if r["state"] != "reviewed" and r["coverage"]["reviewed_min"] > 0),
            "without_video": sum(1 for r in rows if r["state"] == "none"), "played_min": round(sum(known), 4) if known else None, "played_known_in": len(known),
            "visible_min": round(sum(seen), 4) if seen else None, "reviewed_min": round(sum(r["coverage"]["reviewed_min"] for r in rows), 4),
            "positions": [{"label": k, "n": n} for k, n in where.most_common() if k]}


# ── Equipo ───────────────────────────────────────────────────────────────────────────────────


def of_team(conn: sqlite3.Connection, team_id: str, filters: Filters) -> db.Row:
    """`TeamSeason`."""
    team = db.one(conn, f"{matches.TEAMS_SQL} WHERE t.id=?", (db.get(conn, "teams", team_id)["id"],))
    found = select(conn, project_id=team["project_id"], team_id=team_id, filters=filters)
    query = _query(found.ids, filters, (*SEASON, *HIGHLIGHTS["team"]), team_id=team_id)
    if found.ids:
        figures = engine.remembered(conn, "team-season", query, lambda: _team_figures(conn, query))
    else:
        figures = {**_figures(conn, team["project_id"], query, SEASON), "attribution": [], "players": []}
    return {"team": team, "filters": filters, "totals": figures["totals"], "matches": _rows(conn, found, figures), "attribution": figures["attribution"],
            "players": figures["players"]}


def _team_figures(conn: sqlite3.Connection, query: db.Row) -> db.Row:
    read: dict[str, MatchScope] = {}        # cada partido se lee una vez, aunque se pregunte por todos sus jugadores
    whole = engine.load(conn, query, read)
    return {**_compute(whole, SEASON), "attribution": _attribution(whole), "players": _squad(conn, query, read)}


def _attribution(whole: Scope) -> list[db.Row]:
    """De quién son las acciones del equipo, por familias. Las que no son de nadie se cuentan aquí y en ningún jugador."""
    out = []
    for family in taxonomy.base()["families"]:
        if family["id"] == "context":
            continue
        actions = [e for e in whole.mine if e["family"] == family["id"]]
        loose = [e["id"] for e in actions if not e["player_id"]]
        out.append({"family": family["id"], "label": family["label"], "total": len(actions), "attributed": len(actions) - len(loose),
                    "unattributed": len(loose), "event_ids": loose})
    return out


def _squad(conn: sqlite3.Connection, query: db.Row, read: dict[str, MatchScope]) -> list[db.Row]:
    """Una fila por jugador, con sus partidos en este equipo. Salen de sus acciones, no de repartir las del equipo."""
    out = []
    for player_id, ids in people.players_in(conn, query["match_ids"]).items():
        mine = [m for m in ids if read[m].team_of(player_id) == query["team_id"] and query.get("role") in (None, *read[m].roles_of(player_id))]
        if not mine:
            continue
        s = engine.load(conn, {**{k: v for k, v in query.items() if k != "team_id"}, "player_id": player_id, "match_ids": mine, "metric_ids": list(SEASON)},
                        read)
        listed = [read[m].participations.get(player_id) or {} for m in mine]
        out.append({"player_id": player_id, "name": read[mine[0]].players[player_id]["name"],
                    "number": next((p["number"] for p in reversed(listed) if p.get("number") is not None), None),
                    "matches": len(mine), "reviewed_min": round(s.coverage(WHOLE).observed_s / 60, 4), "metrics": _light(SEASON, s)})
    return sorted(out, key=lambda p: (p["number"] is None, p["number"] or 0, p["name"].casefold(), p["player_id"]))


# ── Calendario del equipo ────────────────────────────────────────────────────────────────────


def _fixtures(conn: sqlite3.Connection, team_id: str) -> list[db.Row]:
    """Encuentros de sus inscripciones, con lo mismo que sirve para filtrar un partido."""
    from . import catalog

    out = []
    for f in catalog.fixtures_of_team(conn, team_id):
        x = {"id": None, "fixture": f, "season": f["season"], "competition": f["competition"], "group": f["group_name"], "kind": f["competition_kind"],
             "date": f["date"], "format": catalog.FORMAT_OF.get(f["discipline"], "custom"), "matchday": f["matchday"], "parts": [], "roles": set(),
             "sides": {"home": f["home"]["team_id"], "away": f["away"]["team_id"]}}
        out.append(_placed(x, team_id))
    return out


def calendar(conn: sqlite3.Connection, team_id: str, filters: Filters) -> db.Row:
    """`TeamCalendar`: los encuentros de sus inscripciones y los partidos del proyecto que no salen en el calendario.

    Un encuentro sin importar no tiene vídeo, participaciones ni minutos. El rol y la parte no separan encuentros: aquí no se aplican."""
    from . import catalog

    project_id = db.get(conn, "teams", team_id)["project_id"]
    f = {k: v for k, v in _clean(filters).items() if k not in ("role", "part")}
    found, fixtures = select(conn, project_id=project_id, team_id=team_id, filters=f), _fixtures(conn, team_id)
    local, out = {x["id"]: x for x in found.matches}, {o.match_id for o in found.excluded}
    # Un encuentro puede estar vinculado a un partido que se guardó con otro equipo: es su jornada igual, aunque aquí no tenga cobertura.
    others = [x["fixture"]["match_id"] for x in fixtures if x["fixture"]["match_id"] and x["fixture"]["match_id"] not in local.keys() | out]
    cards = {m["id"]: m for m in matches.summaries(conn, [*(x["match"] for x in found.matches), *(db.get(conn, "matches", m) for m in others)])}
    states = _states(conn, cards)
    query = {"match_ids": found.ids, "team_id": team_id}
    reviewed = engine.remembered(conn, "calendar", query, lambda: _coverages(engine.load(conn, query))) if found.ids else {}
    names = {t["id"]: t["name"] for t in db.rows(conn, "SELECT id, name FROM teams WHERE project_id=?", (project_id,))}
    filled = {r["match_id"]: r["filled"] for r in db.rows(conn, "SELECT match_id, filled FROM catalog_match_links WHERE project_id=?", (project_id,))}

    def row(x: db.Row, fixture: db.Row | None, card: db.Row | None) -> db.Row:
        rival = fixture["away" if x["venue"] == "home" else "home"]["name"] if fixture else names.get(x["rival_id"]) or ""
        state = states[card["id"]] if card else "none"
        return {"key": card["id"] if card else fixture["id"], "fixture": fixture, "match": card, "matchday": x["matchday"], "date": x["date"],
                "time": fixture and fixture["time"],
                "venue": x["venue"], "rival_name": rival, "state": state, "coverage": None if state == "none" else reviewed.get(card["id"]),
                "differs": bool(card and fixture and catalog.differences(conn, card, fixture, filled[card["id"]]))}

    rows = []
    for x in fixtures:
        linked = x["fixture"]["match_id"]
        if linked in local:         # manda lo que diga ahora el calendario; lo que no diga, el partido
            mine = local.pop(linked)
            rows.append(row({**x, **{k: mine[k] for k in ("matchday", "date") if x[k] is None}}, x["fixture"], cards[linked]))
        elif linked not in out and _misfit({**x, "id": linked}, f) is None:
            rows.append(row(x, x["fixture"], cards.get(linked)))
    rows += [row(x, None, cards[x["id"]]) for x in local.values()]
    rows.sort(key=lambda r: (r["date"] is None, r["date"] or "", r["time"] or "", r["matchday"] is None, r["matchday"] or 0, r["key"]))
    return {"entries": (entries := catalog.entries(conn, project_id, {}, team_id=team_id)["entries"]), "rows": rows, **_standings(conn, project_id, entries, f)}


def _standings(conn: sqlite3.Connection, project_id: str, entries: list[db.Row], f: Filters) -> db.Row:
    """Clasificación del grupo que se está mirando: el de la temporada más reciente que cumpla los filtros y la traiga."""
    from . import catalog

    columns = {"season": "season", "competition": "competition", "group": "group_name", "kind": "competition_kind"}
    fits = [e for e in entries if all(not f.get(k) or e[column] == f[k] for k, column in columns.items())]
    groups = [catalog.group(conn, g, project_id) for g in dict.fromkeys(e["group_id"] for e in fits if e["season"] == fits[0]["season"])]
    g = next((g for g in groups if g["standings"]), groups[0] if groups else None)
    return {"standings": g["standings"] if g else [], "standings_on": g and g["standings_on"],
            "group": g and {k: g[k] for k in ("id", "name", "competition", "reference_url", "source")}}


# ── Comparar ─────────────────────────────────────────────────────────────────────────────────


def compare(conn: sqlite3.Connection, player_ids: list[str], mode: str, filters: Filters, metric_ids: list[str] | None = None) -> db.Row:
    """`SeasonCompare`: los mismos filtros para todos. `common` deja solo los partidos en los que consta que jugaron todos."""
    players = [db.get(conn, "players", p) for p in player_ids]
    if len(set(player_ids)) < len(player_ids):
        raise AppError("jugador_repetido", "Elige jugadores distintos.", status=422)
    if len({p["project_id"] for p in players}) > 1:
        raise AppError("proyectos_distintos", "Los jugadores son de proyectos distintos y pueden usar criterios diferentes.", status=422)
    project_id = players[0]["project_id"]
    chosen = {p["id"]: select(conn, project_id=project_id, player_id=p["id"], filters=filters) for p in players}
    titles = {x["id"]: x["match"]["title"] for s in chosen.values() for x in s.matches}
    acted = {pid: people.acted_in(conn, pid) for pid in chosen}
    played = {pid: {x["id"]: x["id"] in acted[pid] or people.did_play(x["participation"]) for x in s.matches} for pid, s in chosen.items()}
    used = {pid: [m for m, yes in got.items() if yes is not False and (mode == "all" or yes)] for pid, got in played.items()}
    why: dict[str, dict[str, str]] = {}         # partido → jugador → por qué no entra
    for pid, s in chosen.items():
        for o in s.excluded:
            if not o.asked or (mode == "common" and o.match_id in titles):      # lo que un filtro quita a todos no hace falta contarlo
                why.setdefault(o.match_id, {})[pid] = o.reason
    for pid, got in played.items():
        for m in titles if mode == "common" else got:
            if m not in used[pid] and pid not in why.get(m, {}):
                why.setdefault(m, {})[pid] = "consta que no llegó a jugar" if got.get(m) is False else "no consta que jugara"
    titles |= {o.match_id: o.title for s in chosen.values() for o in s.excluded}
    if mode == "common":
        both = set.intersection(*(set(ids) for ids in used.values()))
        used = {pid: [m for m in ids if m in both] for pid, ids in used.items()}
        why = {m: reasons for m, reasons in why.items() if m not in both}
    same = Counter(p["name"] for p in players)

    def label(i: int, p: db.Row) -> str:
        if same[p["name"]] == 1:
            return p["name"]
        return f"{p['name']} ({'ficha' if p['default_number'] is None else 'dorsal'} {i + 1 if p['default_number'] is None else p['default_number']})"

    labels = {p["id"]: label(i, p) for i, p in enumerate(players)}
    asked = {"players": [[pid, labels[pid], ids] for pid, ids in used.items()], "match_ids": sorted({m for ids in used.values() for m in ids}),
             "metric_ids": metric_ids,
             "role": filters.get("role"), "part": filters.get("part")}
    figures = engine.remembered(conn, "season-compare", asked, lambda: _compared(conn, project_id, asked))
    for pid, left in figures["skipped"].items():        # solo se sabe al leer el vídeo, como que no tenga marcada la parte elegida
        for m, reason in left.items():
            why.setdefault(m, {})[pid] = reason
    out = [{"match_id": m, "title": titles[m], "reason": _reasons(reasons, labels)} for m, reasons in why.items()]
    return {**{k: v for k, v in figures.items() if k != "skipped"}, "mode": mode, "excluded": sorted(out, key=lambda x: x["title"])}


def _reasons(reasons: dict[str, str], labels: dict[str, str]) -> str:
    """El motivo de todos una vez; si no es el mismo, el de cada uno con su nombre."""
    if len(reasons) == len(labels) and len(set(reasons.values())) == 1:
        text = next(iter(reasons.values()))
        return f"{text[0].upper()}{text[1:]}."
    return " ".join(f"{labels[p]}: {text}." for p, text in reasons.items())


def _compared(conn: sqlite3.Connection, project_id: str, asked: db.Row) -> db.Row:
    scopes, used, skipped, read = [], [], {}, {}
    for pid, label, ids in asked["players"]:
        query = _query(ids, asked, (), player_id=pid) | {"metric_ids": None}
        s = engine.load(conn, query, read) if ids else engine.blank(conn, project_id, query)
        cov = s.coverage(WHOLE)
        scopes.append((label, s))
        skipped[pid] = {p.id: reason.rstrip(".") for p, reason in s.skipped}
        used.append({"player_id": pid, "match_ids": [m for m in ids if m not in skipped[pid]], "minutes": round((cov.observed_s + cov.over_s) / 60, 4) or None})
    return {**engine.compare_scopes(scopes, asked["metric_ids"]), "used": used, "skipped": skipped}


# ── Archivo ──────────────────────────────────────────────────────────────────────────────────

CSV_PLACE = ["fila", "partido", "jornada", "fecha", "temporada", "competicion", "grupo", "sede", "rival", "equipo", "dorsal", "rol"]
CSV_END = ["version_metrica", "version_criterios", "revision_origen"]


def export(conn: sqlite3.Connection, filters: Filters, *, player_ids: list[str] | None = None, team_id: str | None = None) -> str:
    """Las cifras de uno o varios jugadores, o de un equipo, con de dónde salen: filtros, partidos que entran y que no, revisiones y criterios.

    Con «;», coma decimal y BOM, como los demás archivos."""
    if bool(player_ids) == bool(team_id):
        raise AppError("sin_sujeto", "Elige uno o varios jugadores, o un equipo.", status=422)
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")

    def line(*cells: Any) -> None:
        writer.writerow([engine._cell(c) for c in cells])

    subjects = [of_team(conn, team_id, filters)] if team_id else [of_player(conn, p, filters) for p in dict.fromkeys(player_ids)]
    if len({s["team" if team_id else "player"]["project_id"] for s in subjects}) > 1:
        raise AppError("proyectos_distintos", "Los jugadores son de proyectos distintos y pueden usar criterios diferentes.", status=422)
    line("Exportado", now_iso())
    line("Versión de Entre Líneas", __version__)
    line("Filtros", _in_words(conn, filters))
    line("Cómo leerlo", "Vacío no es cero: falta el dato y «motivo» dice por qué. Los totales suman numeradores y denominadores; "
         "no son la media de los partidos.")
    blocks = []
    for s in subjects:
        who = s.get("team") or s["player"]
        kind = {"team_id": who["id"]} if team_id else {"player_id": who["id"]}
        found = select(conn, project_id=who["project_id"], filters=filters, **kind)
        ids = tuple(m["id"] for m in s["totals"]["metrics"])
        blocks.append((who, found, s, _figures(conn, who["project_id"], _query(found.ids, filters, ids, **kind), ids)))
        line("Equipo" if team_id else "Jugador", who["name"], "Criterios", s["totals"]["criteria_version"])
        for r in s["matches"]:
            line("Entra", r["match"]["title"], r["match"]["date"], f"revisión {r['match']['revision']}", r["coverage"]["explanation"])
        for o in found.excluded:
            line("No entra", o.title, None, None, o.reason)
    line()
    line("sujeto", *CSV_PLACE, *engine.CSV_COLUMNS[:22], *CSV_END)
    for who, found, s, figures in blocks:
        for x, r in zip(found.matches, s["matches"], strict=True):
            place = ("partido", r["match"]["title"], x["matchday"], x["date"], x["season"], x["competition"], x["group"], VENUES.get(x["venue"]),
                     r["rival_name"], r["team_name"], r["number"], r["role"])
            for v in figures["rows"][x["id"]]["metrics"]:
                line(who["name"], *place, *engine.csv_value(v), v["version"], v["criteria_version"], r["match"]["revision"])
        for v in s["totals"]["metrics"]:
            line(who["name"], "total", f"{len(found.matches)} {'partido' if len(found.matches) == 1 else 'partidos'}", *[None] * 10, *engine.csv_value(v),
                 v["version"], v["criteria_version"], None)
    return "\ufeff" + out.getvalue()


def _in_words(conn: sqlite3.Connection, f: Filters) -> str:
    """Los filtros como se leen en la pantalla."""
    def team(id_: str) -> str:
        return (db.find(conn, "teams", id_) or {"name": "ya no está"})["name"]

    says = {"season": ("Temporada", str), "competition": ("Competición", str), "group": ("Grupo", str), "kind": ("Tipo", KINDS.get),
            "venue": ("Sede", VENUES.get), "rival_id": ("Rival", team),
            "team_id": ("Equipo", team), "from": ("Desde", str), "to": ("Hasta", str), "role": ("Rol", ROLES.get), "part": ("Parte", PARTS.get),
            "format": ("Formato", lambda v: geometry.FORMATS[v]["label"]), "match_id": ("Partidos elegidos", len)}
    return "; ".join(f"{label}: {say(f[k])}" for k, (label, say) in says.items() if f.get(k)) or "Ninguno: todos los partidos"
