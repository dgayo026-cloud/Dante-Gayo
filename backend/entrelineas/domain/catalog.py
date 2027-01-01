"""Calendario de competición: consultarlo y vincularlo con los equipos y los partidos de un proyecto.

El catálogo (fuentes, grupos, inscripciones y encuentros) es de la instalación y solo lo escribe `catalog_import`. Los vínculos son de
cada proyecto y los decide la persona: aquí un nombre igual sirve para buscar y para proponer, nunca para elegir.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import date
from typing import Any, Protocol

from .. import db, journal
from ..errors import AppError, Conflict
from . import matches
from .catalog_files import GENERIC, Bad, core, full_name, natural, season_of, split_letter, words
from .text import fold


class Provider(Protocol):
    """Una fuente que se puede consultar sola. Devuelve el nombre y el texto de un archivo, y entra por el mismo camino que uno elegido a mano."""

    def fetch(self, source: db.Row) -> tuple[str, str]: ...


# Clave: `catalog_sources.kind`. No hay ninguno: hace falta una interfaz documentada y permiso para usarla (docs/CALENDARIO.md).
PROVIDERS: dict[str, Provider] = {}

LEVELS = (
    ("season", "Temporada"),
    ("branch", "Ramo"),
    ("discipline", "Disciplina"),
    ("competition", "Competición"),
    ("category", "Categoría"),
    ("division", "División"),
    ("group_id", "Grupo"),
)
OPTION_LABELS = {
    "branch": {"mixt": "Mixt", "femeni": "Femení"},
    "discipline": {"F11": "Fútbol 11", "F7": "Fútbol 7", "F5": "Fútbol 5", "sala": "Fútbol sala", "platja": "Fútbol playa"},
}
# Fútbol 5 y playa no tienen formato propio en los partidos: van sin medidas ni partes de fábrica antes que con las de otro deporte.
FORMAT_OF = {"": "F11", "F11": "F11", "F7": "F7", "sala": "sala", "F5": "custom", "platja": "custom"}
# Lo que pasa del encuentro al partido y cómo se llama.
COPIED = {"date": "Fecha", "venue": "Campo", "season": "Temporada", "competition": "Competición", "group_name": "Grupo", "matchday": "Jornada"}
SIDES = {"home": "Equipo local", "away": "Equipo visitante"}
UNTOUCHED = {"name": "", "short_name": "", "color_primary": None, "color_secondary": None, "notes": ""}  # equipo creado solo, sin retocar


# ── Fuentes ──────────────────────────────────────────────────────────────────────────────────


def source(conn: sqlite3.Connection, source_id: str) -> db.Row:
    row = db.get(conn, "catalog_sources", source_id)
    photo = db.one(conn, "SELECT * FROM catalog_snapshots WHERE source_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1", (source_id,))
    counts = db.one(
        conn,
        """SELECT (SELECT count(*) FROM catalog_groups WHERE source_id=:s) AS n_groups,
            (SELECT count(*) FROM catalog_fixtures WHERE source_id=:s) AS n_fixtures""",
        {"s": source_id},
    )
    keep = ("id", "provider", "name", "kind", "is_synthetic", "reference_url", "permission_note", "last_attempt_at", "last_error")
    shown = ("id", "source_id", "version", "consulted_at", "reference_url", "filename", "format", "stats", "created_at")
    return {**{k: row[k] for k in keep}, "can_refresh": row["kind"] in PROVIDERS, "snapshot": photo and {k: photo[k] for k in shown}, **counts}


def sources(conn: sqlite3.Connection) -> list[db.Row]:
    return [source(conn, r["id"]) for r in db.rows(conn, "SELECT id FROM catalog_sources ORDER BY is_synthetic, created_at, id")]


def delete_source(conn: sqlite3.Connection, source_id: str, force: bool = False) -> None:
    with db.tx(conn):
        db.get(conn, "catalog_sources", source_id)
        n = db.one(
            conn,
            """SELECT (SELECT count(*) FROM catalog_team_links l JOIN catalog_entries e ON e.id=l.entry_id WHERE e.source_id=:s) AS teams,
            (SELECT count(*) FROM catalog_match_links l JOIN catalog_fixtures f ON f.id=l.fixture_id WHERE f.source_id=:s) AS matches""",
            {"s": source_id},
        )
        if (n["teams"] or n["matches"]) and not force:
            what = " y ".join(
                f"{c} {one if c == 1 else many}" for c, one, many in ((n["teams"], "equipo", "equipos"), (n["matches"], "partido", "partidos")) if c
            )
            raise Conflict(
                "fuente_en_uso",
                f"Este calendario está vinculado con {what}. Si lo quitas se pierden esos vínculos; los equipos, los partidos y sus vídeos se quedan.",
                n,
            )
        db.delete(conn, "catalog_sources", source_id)


# ── Filtros y búsqueda ───────────────────────────────────────────────────────────────────────


def _where(chosen: db.Row, upto: str | None = None) -> tuple[str, db.Row]:
    keys = [k for k, _ in LEVELS]
    keys = keys[: keys.index(upto)] if upto else keys
    used = {k: chosen[k] for k in keys if chosen.get(k)}
    return " AND ".join(["1", *(f"g.{'id' if k == 'group_id' else k} = :{k}" for k in used)]), used


def filters(conn: sqlite3.Connection, chosen: db.Row) -> db.Row:
    """`CatalogFilters`: un nivel por desplegable, cada uno con lo que hay dentro de lo elegido en los anteriores. `n` son equipos inscritos."""
    levels = []
    for key, title in LEVELS:
        where, params = _where(chosen, key)
        if key == "group_id":
            options = _group_options(conn, where, params)
        else:
            found = db.rows(
                conn,
                f"""SELECT g.{key} AS value, count(e.id) AS n FROM catalog_groups g LEFT JOIN catalog_entries e ON e.group_id=g.id
                WHERE {where} AND g.{key} <> '' GROUP BY g.{key}""",
                params,
            )
            options = [{**o, "label": OPTION_LABELS.get(key, {}).get(o["value"], o["value"])} for o in found]
            options.sort(key=lambda o: natural(o["label"]), reverse=key == "season")
        if options:
            levels.append({"key": key, "label": title, "options": options})
    return {"levels": levels}


def _group_options(conn: sqlite3.Connection, where: str, params: db.Row) -> list[db.Row]:
    found = db.rows(
        conn,
        f"""SELECT g.id, g.name, g.competition, g.season, s.name AS source, (SELECT count(*) FROM catalog_entries e WHERE e.group_id=g.id) AS n
        FROM catalog_groups g JOIN catalog_sources s ON s.id=g.source_id WHERE {where}""",
        params,
    )
    labels = {g["id"]: g["name"] for g in found}
    for extra in ("competition", "season", "source"):  # «Grup 1» hay en todas las competiciones: se añade lo que haga falta para distinguirlos
        repeated = {x for x in labels.values() if list(labels.values()).count(x) > 1}
        labels = {
            g["id"]: f"{g[extra]} · {labels[g['id']]}" if labels[g["id"]] in repeated and len({o[extra] for o in found}) > 1 else labels[g["id"]] for g in found
        }
    return sorted(({"value": g["id"], "label": labels[g["id"]], "n": g["n"]} for g in found), key=lambda o: (natural(o["label"]), o["value"]))


ENTRIES_SQL = """SELECT e.id, e.name, e.letter, e.club_id, c.name AS club_name, e.aliases, c.aliases AS club_aliases, e.reference_url, e.group_id,
    g.season, g.branch, g.discipline, g.competition, g.category, g.division, g.name AS group_name, s.is_synthetic, l.team_id, t.name AS team_name
    FROM catalog_entries e JOIN catalog_clubs c ON c.id=e.club_id JOIN catalog_groups g ON g.id=e.group_id JOIN catalog_sources s ON s.id=e.source_id
    LEFT JOIN catalog_team_links l ON l.entry_id=e.id AND l.project_id=:project LEFT JOIN teams t ON t.id=l.team_id"""


def _hits(query: list[str], entry: db.Row) -> bool:
    """¿Sale cada palabra? Una o dos letras tienen que ser una palabra entera: la «A» de «Juvenil A» no es cualquier «a»."""
    text = {
        w
        for x in (
            entry["name"],
            entry["club_name"],
            *entry["aliases"],
            *entry["club_aliases"],
            entry["letter"],
            entry["category"],
            entry["division"],
            entry["competition"],
            entry["group_name"],
        )
        for w in words(x)
    }
    return all(q in text if len(q) <= 2 else any(q in w for w in text) for q in query)


def _loose(query: list[str]) -> list[str]:
    """La búsqueda sin lo que cada uno escribe a su manera: «Club Esportiu», «At.», «C E», la «l» o la «d» con apóstrofo."""
    alone = [len(w) == 1 and w.isalpha() for w in query]
    kept = []
    for i, w in enumerate(query):
        spelled = alone[i] and (alone[i - 1 : i] == [True] or alone[i + 1 : i + 2] == [True])  # siglas sueltas
        elided = w in ("l", "d") and alone[i + 1 : i + 2] == [False]
        if w not in GENERIC and not spelled and not elided:
            kept.append(w)
    return kept


def entries(conn: sqlite3.Connection, project_id: str, chosen: db.Row, *, q: str | None = None, team_id: str | None = None, limit: int = 100) -> db.Row:
    """Inscripciones que cumplen los filtros, de la temporada más reciente a la más antigua. Si varias valen, salen todas."""
    db.get(conn, "projects", project_id)
    where, params = _where(chosen)
    found = db.rows(conn, f"{ENTRIES_SQL} WHERE {where} AND (:team IS NULL OR l.team_id=:team)", {**params, "project": project_id, "team": team_id})
    if q and (query := list(words(q))):
        loose = _loose(query)
        found = [e for e in found if _hits(query, e)] or [e for e in found if loose and _hits(loose, e)]
    found.sort(key=lambda e: (natural(e["club_name"]), natural(e["competition"]), natural(e["group_name"]), e["letter"], natural(e["name"]), e["id"]))
    found.sort(key=lambda e: e["season"], reverse=True)
    return {"total": len(found), "entries": _finish(conn, found[:limit])}


def _finish(conn: sqlite3.Connection, found: list[db.Row]) -> list[db.Row]:
    """`CatalogEntry`: añade los encuentros de cada una y deja los alias juntos."""
    counts = {
        r["id"]: r["n"]
        for r in db.rows(
            conn,
            """SELECT j.value AS id, (SELECT count(*) FROM catalog_fixtures WHERE home_entry_id=j.value)
        + (SELECT count(*) FROM catalog_fixtures WHERE away_entry_id=j.value) AS n FROM json_each(?) j""",
            ([e["id"] for e in found],),
        )
    }
    return [
        {
            **{k: v for k, v in e.items() if k != "club_aliases"},
            "aliases": list(dict.fromkeys([*e["aliases"], *e["club_aliases"]])),
            "is_synthetic": bool(e["is_synthetic"]),
            "n_fixtures": counts[e["id"]],
        }
        for e in found
    ]


def entry(conn: sqlite3.Connection, project_id: str, entry_id: str) -> db.Row:
    db.get(conn, "catalog_entries", entry_id)
    return _finish(conn, db.rows(conn, f"{ENTRIES_SQL} WHERE e.id=:id", {"project": project_id, "id": entry_id}))[0]


# ── Encuentros ───────────────────────────────────────────────────────────────────────────────


def _by_id(conn: sqlite3.Connection, sql: str, ids: set[str], **params: Any) -> dict[str, db.Row]:
    return {r["id"]: r for r in db.rows(conn, sql.replace("(:ids)", "(SELECT value FROM json_each(:ids))"), {"ids": list(ids), **params})}


def fixture_view(conn: sqlite3.Connection, project_id: str, rows: list[db.Row]) -> list[db.Row]:
    """`Fixture` de types.ts para filas de `catalog_fixtures`, en su mismo orden y con un número fijo de consultas."""
    sides = _by_id(
        conn,
        """SELECT e.id, e.name, e.letter, c.name AS club, l.team_id FROM catalog_entries e JOIN catalog_clubs c ON c.id=e.club_id
        LEFT JOIN catalog_team_links l ON l.entry_id=e.id AND l.project_id=:project WHERE e.id IN (:ids)""",
        {f[k] for f in rows for k in ("home_entry_id", "away_entry_id")},
        project=project_id,
    )
    groups = _by_id(
        conn,
        """SELECT g.id, g.season, g.competition, g.competition_kind, g.name AS group_name, g.discipline, s.is_synthetic, s.name AS source
        FROM catalog_groups g JOIN catalog_sources s ON s.id=g.source_id WHERE g.id IN (:ids)""",
        {f["group_id"] for f in rows},
    )
    photos = _by_id(conn, "SELECT id, version, consulted_at FROM catalog_snapshots WHERE id IN (:ids)", {f["snapshot_id"] for f in rows})
    links = _by_id(
        conn,
        "SELECT fixture_id AS id, match_id FROM catalog_match_links WHERE project_id=:project AND fixture_id IN (:ids)",
        {f["id"] for f in rows},
        project=project_id,
    )

    def side(entry_id: str) -> db.Row:
        e = sides[entry_id]
        return {"entry_id": entry_id, "name": full_name(e["name"], e["club"], e["letter"]), "team_id": e["team_id"]}

    out = []
    for f in rows:
        g, photo = groups[f["group_id"]], photos[f["snapshot_id"]]
        out.append(
            {
                **{k: f[k] for k in ("id", "group_id", "matchday", "date", "time", "status", "venue", "score_home", "score_away", "reference_url")},
                **{k: g[k] for k in ("season", "competition", "competition_kind", "group_name", "discipline")},
                "is_synthetic": bool(g["is_synthetic"]),
                "home": side(f["home_entry_id"]),
                "away": side(f["away_entry_id"]),
                "missing": f["missing_since"] is not None,
                "history": [{"on": h["on"], "changes": h["changes"]} for h in f["history"]],
                "source": {"name": g["source"], "version": photo["version"], "consulted_at": photo["consulted_at"]},
                "match_id": links[f["id"]]["match_id"] if f["id"] in links else None,
            }
        )
    return out


FIXTURE_ORDER = "f.date IS NULL, f.date, f.time IS NULL, f.time, f.matchday IS NULL, f.matchday, f.id"


def fixtures_of_team(
    conn: sqlite3.Connection,
    team_id: str,
    season: str | None = None,
    group: str | None = None,
    *,
    competition: str | None = None,
    kind: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> list[db.Row]:
    """`Fixture` de todas las inscripciones vinculadas con ese equipo, por fecha y con los sin fecha al final. `group`: su nombre o su id."""
    team = db.get(conn, "teams", team_id)
    rows = db.rows(
        conn,
        f"""SELECT f.* FROM catalog_fixtures f JOIN catalog_groups g ON g.id=f.group_id
        WHERE EXISTS (SELECT 1 FROM catalog_team_links l WHERE l.project_id=:project AND l.team_id=:team AND l.entry_id IN (f.home_entry_id, f.away_entry_id))
        AND (:season IS NULL OR g.season=:season) AND (:group IS NULL OR :group IN (g.id, g.name)) AND (:competition IS NULL OR g.competition=:competition)
        AND (:kind IS NULL OR g.competition_kind=:kind) AND (:from IS NULL OR f.date>=:from) AND (:to IS NULL OR f.date<=:to) ORDER BY {FIXTURE_ORDER}""",
        {
            "project": team["project_id"],
            "team": team_id,
            "season": season or None,
            "group": group or None,
            "competition": competition or None,
            "kind": kind or None,
            "from": date_from or None,
            "to": date_to or None,
        },
    )
    return fixture_view(conn, team["project_id"], rows)


def fixtures(
    conn: sqlite3.Connection,
    project_id: str,
    *,
    group_id: str | None = None,
    entry_id: str | None = None,
    team_id: str | None = None,
    season: str | None = None,
    matchday: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    q: str | None = None,
    unlinked: bool = False,
    limit: int = 500,
) -> db.Row:
    db.get(conn, "projects", project_id)
    where = ["1"]
    params = {
        "project": project_id,
        "group": group_id,
        "entry": entry_id,
        "team": team_id,
        "season": season,
        "matchday": matchday,
        "from": date_from,
        "to": date_to,
    }
    for key, test in (
        ("group", "f.group_id=:group"),
        ("season", "g.season=:season"),
        ("matchday", "f.matchday=:matchday"),
        ("from", "f.date>=:from"),
        ("to", "f.date<=:to"),
        ("entry", ":entry IN (f.home_entry_id, f.away_entry_id)"),
        (
            "team",
            "EXISTS (SELECT 1 FROM catalog_team_links l WHERE l.project_id=:project AND l.team_id=:team AND l.entry_id IN (f.home_entry_id, f.away_entry_id))",
        ),
    ):
        if params[key] not in (None, ""):
            where.append(test)
    if unlinked:
        where.append("NOT EXISTS (SELECT 1 FROM catalog_match_links m WHERE m.project_id=:project AND m.fixture_id=f.id)")
    order = "f.matchday IS NULL, f.matchday, " if group_id else ""
    base = f"FROM catalog_fixtures f JOIN catalog_groups g ON g.id=f.group_id WHERE {' AND '.join(where)}"
    query = list(words(q or ""))
    rows = db.rows(conn, f"SELECT f.* {base} ORDER BY {order}{FIXTURE_ORDER} LIMIT {-1 if query else limit}", params)
    total = db.one(conn, f"SELECT count(*) AS n {base}", params)["n"]
    if query:
        # Las palabras se reparten entre los dos equipos: «cabrils vallserena» es ese partido.
        texts = {
            e["id"]: e
            for e in db.rows(
                conn,
                f"{ENTRIES_SQL} WHERE e.group_id IN (SELECT value FROM json_each(:groups))",
                {"project": project_id, "groups": list({f["group_id"] for f in rows})},
            )
        }
        found = {id_: [_hits([w], e) for w in query] for id_, e in texts.items()}
        rows = [f for f in rows if all(a or b for a, b in zip(found[f["home_entry_id"]], found[f["away_entry_id"]], strict=True))]
        total = len(rows)
    return {"total": total, "fixtures": fixture_view(conn, project_id, rows[:limit])}


def group(conn: sqlite3.Connection, group_id: str, project_id: str) -> db.Row:
    """`CatalogGroup`: equipos, encuentros por jornada y clasificación, si la fuente la trae."""
    db.get(conn, "projects", project_id)
    g = db.get(conn, "catalog_groups", group_id)
    origin = db.get(conn, "catalog_sources", g["source_id"])
    photo = db.get(conn, "catalog_snapshots", g["snapshot_id"])
    teams = entries(conn, project_id, {"group_id": group_id}, limit=1000)["entries"]
    names = {e["id"]: full_name(e["name"], e["club_name"], e["letter"]) for e in teams}
    return {
        **{
            k: g[k]
            for k in (
                "id",
                "season",
                "branch",
                "discipline",
                "competition",
                "competition_kind",
                "category",
                "division",
                "name",
                "reference_url",
                "standings_on",
            )
        },
        "is_synthetic": origin["is_synthetic"],
        "entries": teams,
        "fixtures": fixtures(conn, project_id, group_id=group_id, limit=5000)["fixtures"],
        "standings": [{**line, "name": names[line["entry_id"]]} for line in g["standings"] if line["entry_id"] in names],
        "source": {"name": origin["name"], "version": photo["version"], "consulted_at": photo["consulted_at"]},
    }


# ── Vincular un equipo ───────────────────────────────────────────────────────────────────────


def link_entry(conn: sqlite3.Connection, entry_id: str, project_id: str, team_id: str | None, is_own: bool | None = None) -> db.Row:
    """«Esta inscripción es este equipo». Sin `team_id` crea uno con ese nombre, aunque ya haya otro que se llame igual: serían dos.

    Si la inscripción ya tenía el equipo que se creó solo al abrir un partido suyo y nadie lo ha usado para nada más, el elegido ocupa su
    lugar en esos partidos. Es lo que pasa al vincular a tu equipo después de haber empezado."""
    with db.tx(conn):
        db.get(conn, "projects", project_id)
        found = db.get(conn, "catalog_entries", entry_id)
        if team_id and db.get(conn, "teams", team_id)["project_id"] != project_id:
            raise AppError("otro_proyecto", "Ese equipo es de otro proyecto.", status=422)
        link = db.one(conn, "SELECT * FROM catalog_team_links WHERE project_id=? AND entry_id=?", (project_id, entry_id))
        if link is None:
            if team_id is None:
                _new_team(conn, project_id, entry_id, is_own=True if is_own is None else is_own)
            else:
                _link(conn, project_id, found, team_id)
        elif team_id not in (None, link["team_id"]):
            _replace_team(conn, link, found, team_id)
        now = db.one(conn, "SELECT team_id FROM catalog_team_links WHERE project_id=? AND entry_id=?", (project_id, entry_id))["team_id"]
        if is_own is not None:
            db.update(conn, "teams", now, {"is_own": is_own})
        _own_sides(conn, entry_id, now)
        return entry(conn, project_id, entry_id)


def _own_sides(conn: sqlite3.Connection, entry_id: str, team_id: str) -> None:
    """Los partidos ya abiertos de tu equipo que no decían cuál de los dos era el tuyo."""
    for m in db.rows(
        conn,
        """SELECT m.id, h.is_own AS home, a.is_own AS away FROM matches m JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id
            JOIN catalog_match_links l ON l.match_id=m.id JOIN catalog_fixtures f ON f.id=l.fixture_id
            WHERE m.own_side IS NULL AND ? IN (h.id, a.id) AND ? IN (f.home_entry_id, f.away_entry_id)""",
        (team_id, entry_id),
    ):
        if bool(m["home"]) != bool(m["away"]):
            matches.update(conn, m["id"], {"own_side": "home" if m["home"] else "away"})


def _entry_name(conn: sqlite3.Connection, entry_id: str) -> str:
    e = db.one(conn, "SELECT e.name, e.letter, c.name AS club FROM catalog_entries e JOIN catalog_clubs c ON c.id=e.club_id WHERE e.id=?", (entry_id,))
    return full_name(e["name"], e["club"], e["letter"])


def _link(conn: sqlite3.Connection, project_id: str, found: db.Row, team_id: str) -> None:
    other = db.one(
        conn,
        "SELECT e.id FROM catalog_team_links l JOIN catalog_entries e ON e.id=l.entry_id WHERE l.team_id=? AND e.group_id=? AND e.id<>?",
        (team_id, found["group_id"], found["id"]),
    )
    if other:  # jugarían entre ellos, y un equipo no juega contra sí mismo
        raise Conflict(
            "equipo_en_el_grupo",
            f"«{db.get(conn, 'teams', team_id)['name']}» ya está vinculado en ese grupo con «{_entry_name(conn, other['id'])}». "
            "Son dos equipos distintos: elige otro o crea uno.",
        )
    db.insert(conn, "catalog_team_links", {"project_id": project_id, "team_id": team_id, "entry_id": found["id"]})


def _new_team(conn: sqlite3.Connection, project_id: str, entry_id: str, *, is_own: bool) -> str:
    team = db.insert(conn, "teams", {"project_id": project_id, "name": _entry_name(conn, entry_id), "is_own": is_own})
    _link(conn, project_id, db.get(conn, "catalog_entries", entry_id), team["id"])
    return team["id"]


def _replace_team(conn: sqlite3.Connection, link: db.Row, found: db.Row, team_id: str) -> None:
    old = db.get(conn, "teams", link["team_id"])
    used = db.one(
        conn,
        """SELECT (SELECT count(*) FROM players WHERE team_id=:t) + (SELECT count(*) FROM participations WHERE team_id=:t)
        + (SELECT count(*) FROM catalog_team_links WHERE team_id=:t AND id<>:link)
        + (SELECT count(*) FROM matches m WHERE :t IN (m.home_team_id, m.away_team_id) AND NOT EXISTS (SELECT 1 FROM catalog_match_links l
            JOIN catalog_fixtures f ON f.id=l.fixture_id WHERE l.match_id=m.id AND :e IN (f.home_entry_id, f.away_entry_id))) AS n""",
        {"t": old["id"], "link": link["id"], "e": found["id"]},
    )["n"]
    if used:
        raise Conflict(
            "equipo_ya_vinculado",
            f"Ese equipo de la competición ya está vinculado con «{old['name']}». Desvincúlalo antes de elegir otro.",
            {"team_id": old["id"]},
        )
    db.delete(conn, "catalog_team_links", link["id"])
    _link(conn, link["project_id"], found, team_id)
    moved = db.rows(conn, "SELECT id, home_team_id FROM matches WHERE ? IN (home_team_id, away_team_id)", (old["id"],))
    for m in moved:
        matches.update(conn, m["id"], {f"{'home' if m['home_team_id'] == old['id'] else 'away'}_team_id": team_id})
    if {k: old[k] for k in UNTOUCHED} == {**UNTOUCHED, "name": _entry_name(conn, found["id"])} and not _in_use(conn, old["id"]):
        for m in moved:
            journal.merge_team(conn, m["id"], old["id"], team_id)
        db.delete(conn, "teams", old["id"])  # se creó solo y nadie le ha puesto nada; uno escrito a mano se queda


def _in_use(conn: sqlite3.Connection, team_id: str) -> bool:
    """¿Lo cita alguna tabla? Un informe, un objetivo o un patrón de rival se irían con él."""
    tables = [r["name"] for r in db.rows(conn, "SELECT name FROM sqlite_master WHERE type='table'")]
    columns = [(t, f["from"]) for t in tables for f in conn.execute(f"PRAGMA foreign_key_list({t})").fetchall() if f["table"] == "teams"]
    return any(db.one(conn, f"SELECT 1 AS x FROM {t} WHERE {column}=? LIMIT 1", (team_id,)) for t, column in columns)


def unlink_entry(conn: sqlite3.Connection, entry_id: str, project_id: str) -> None:
    """Los partidos que ya se hubieran creado conservan su equipo."""
    db.get(conn, "catalog_entries", entry_id)
    conn.execute("DELETE FROM catalog_team_links WHERE project_id=? AND entry_id=?", (project_id, entry_id))


# ── Vincular un partido ──────────────────────────────────────────────────────────────────────


def _copy_of(f: db.Row) -> db.Row:
    """Lo que un partido toma de su encuentro. El resultado oficial no: se enseña aparte."""
    return {
        "date": f["date"],
        "venue": f["venue"],
        "season": f["season"],
        "competition": f["competition"],
        "group_name": f["group_name"],
        "matchday": f["matchday"],
        "competition_kind": f["competition_kind"],
    }


def _team_for(conn: sqlite3.Connection, project_id: str, side: db.Row, own: bool) -> str:
    return side["team_id"] or _new_team(conn, project_id, side["entry_id"], is_own=own)


def match_from_fixture(
    conn: sqlite3.Connection, fixture_id: str, project_id: str, *, match_id: str | None = None, own_side: str | None = None, reference_url: str = ""
) -> str:
    """Partido de un encuentro: el que ya tiene, el que se diga en `match_id` o uno nuevo. Devuelve su id.

    Comprobar y crear van en la misma transacción de escritura, así que dos peticiones a la vez acaban en el mismo partido."""
    with db.tx(conn):
        db.get(conn, "projects", project_id)
        f = fixture_view(conn, project_id, [db.get(conn, "catalog_fixtures", fixture_id)])[0]
        if f["match_id"]:
            if match_id and match_id != f["match_id"]:
                raise Conflict(
                    "encuentro_ya_vinculado",
                    f"Ese encuentro ya es el de «{db.get(conn, 'matches', f['match_id'])['title']}». Desvincúlalo antes de elegir otro partido.",
                    {"match_id": f["match_id"]},
                )
            return f["match_id"]
        if match_id:
            filled = _fill(conn, project_id, match_id, f, own_side, reference_url)
        else:
            filled = _copy_of(f)
            teams = {side: _team_for(conn, project_id, f[side], own_side == side) for side in SIDES}
            mine = [side for side in SIDES if db.get(conn, "teams", teams[side])["is_own"]]
            match_id = matches.create(
                conn,
                {
                    "project_id": project_id,
                    "kind": "match",
                    "title": f"{f['home']['name']} – {f['away']['name']}",
                    **filled,
                    "format": FORMAT_OF[f["discipline"]],
                    "home_team_id": teams["home"],
                    "away_team_id": teams["away"],
                    "own_side": own_side or (mine[0] if len(mine) == 1 else None),
                    "reference_url": reference_url,
                },
            )
        db.insert(conn, "catalog_match_links", {"project_id": project_id, "fixture_id": fixture_id, "match_id": match_id, "filled": filled})
        return match_id


def _fill(conn: sqlite3.Connection, project_id: str, match_id: str, f: db.Row, own_side: str | None, reference_url: str) -> db.Row:
    """Completa lo que el partido tenía en blanco y devuelve lo copiado. Lo que ya decía otra cosa no se toca."""
    match = db.get(conn, "matches", match_id)
    if match["project_id"] != project_id:
        raise AppError("otro_proyecto", "Ese partido es de otro proyecto.", status=422)
    if db.one(conn, "SELECT id FROM catalog_match_links WHERE match_id=?", (match_id,)):
        raise Conflict("partido_ya_vinculado", f"«{match['title']}» ya está vinculado con otro encuentro. Desvincúlalo antes.", {"match_id": match_id})
    filled = {k: v for k, v in _copy_of(f).items() if match[k] in (None, "")}
    patch = dict(filled)
    here = {match["home_team_id"], match["away_team_id"]}
    for side in SIDES:
        if match[f"{side}_team_id"] is None and f[side]["team_id"] not in here - {None}:
            patch[f"{side}_team_id"] = _team_for(conn, project_id, f[side], (own_side or match["own_side"]) == side)
    if not match["own_side"]:
        teams = {side: patch.get(f"{side}_team_id") or match[f"{side}_team_id"] for side in SIDES}
        mine = [side for side in SIDES if teams[side] and db.get(conn, "teams", teams[side])["is_own"]]
        patch["own_side"] = own_side or (mine[0] if len(mine) == 1 else None)
    if reference_url and not match["reference_url"]:
        patch["reference_url"] = reference_url
    matches.update(conn, match_id, patch)
    return filled


def unlink_match(conn: sqlite3.Connection, match_id: str) -> None:
    """El partido se queda con todo lo suyo, también con lo que se copió del calendario."""
    db.get(conn, "matches", match_id)
    conn.execute("DELETE FROM catalog_match_links WHERE match_id=?", (match_id,))


def apply(conn: sqlite3.Connection, match_id: str, fields: list[str]) -> None:
    """Pasa al partido lo que dice ahora el calendario, solo en los campos pedidos."""
    with db.tx(conn):
        match = db.get(conn, "matches", match_id)
        link = _link_of(conn, match_id)
        if link is None:
            raise Conflict("sin_encuentro", "Este partido no está vinculado con ningún encuentro del calendario.")
        if bad := [x for x in fields if x not in COPIED and x not in ("home_team_id", "away_team_id")]:
            raise AppError("campo_no_valido", f"«{bad[0]}» no es un dato que venga del calendario.", {"fields": bad}, status=422)
        f = fixture_view(conn, match["project_id"], [db.get(conn, "catalog_fixtures", link["fixture_id"])])[0]
        fields = [d["field"] for d in differences(conn, match, f, link["filled"]) if d["field"] in fields]  # un hueco del calendario no borra nada
        patch = {k: v for k, v in _copy_of(f).items() if k in fields}
        teams = {f"{side}_team_id": _team_for(conn, match["project_id"], f[side], match["own_side"] == side) for side in SIDES if f"{side}_team_id" in fields}
        matches.update(conn, match_id, patch | teams)
        db.update(conn, "catalog_match_links", link["id"], {"filled": {**link["filled"], **patch}})


# ── El encuentro en la ficha del partido ─────────────────────────────────────────────────────


def _link_of(conn: sqlite3.Connection, match_id: str) -> db.Row | None:
    return db.one(conn, "SELECT * FROM catalog_match_links WHERE match_id=?", (match_id,))


def match_fixture(conn: sqlite3.Connection, match: db.Row) -> db.Row | None:
    """`MatchFixture` de types.ts, o None si el partido no está vinculado."""
    link = _link_of(conn, match["id"])
    if link is None:
        return None
    f = fixture_view(conn, match["project_id"], [db.get(conn, "catalog_fixtures", link["fixture_id"])])[0]
    return {"fixture": f, "results": _results(conn, match, f), "differences": differences(conn, match, f, link["filled"])}


def _same(key: str, a: Any, b: Any) -> bool:
    if key == "season" and a and b:
        try:
            return season_of(a) == season_of(b)
        except Bad:
            pass
    return words(str(a or "")) == words(str(b or "")) if key != "matchday" else a == b


def differences(conn: sqlite3.Connection, match: db.Row, f: db.Row, filled: db.Row) -> list[db.Row]:
    ours = _copy_of(f)
    out = []
    for key, title in COPIED.items():
        withdrawn = key == "date" and filled.get("date") and ours["date"] is None  # tenía fecha y el calendario se la ha quitado
        if (ours[key] in (None, "") and not withdrawn) or _same(key, ours[key], match[key]):
            continue
        out.append(
            {
                "field": key,
                "label": title,
                "calendar": None if ours[key] is None else str(ours[key]),
                "match": None if match[key] in (None, "") else str(match[key]),
            }
        )
    names = {t["id"]: t["name"] for t in db.rows(conn, "SELECT id, name FROM teams WHERE id IN (?,?)", (match["home_team_id"], match["away_team_id"]))}
    for side, title in SIDES.items():
        here = match[f"{side}_team_id"]
        # Sin vincular no se sabe si son el mismo: solo se avisa si ni siquiera se llaman igual.
        if here != f[side]["team_id"] if f[side]["team_id"] else words(names.get(here, "")) != words(f[side]["name"]):
            out.append({"field": f"{side}_team_id", "label": title, "calendar": f[side]["name"], "match": names.get(here)})
    return out


def _results(conn: sqlite3.Connection, match: db.Row, f: db.Row) -> db.Row:
    """Tres marcadores de tres sitios. Ninguno corrige a otro."""
    states = {
        "postponed": "Aplazado: aún no hay resultado.",
        "canceled": "Cancelado.",
        "suspended": "Suspendido.",
        "scheduled": "El calendario aún no trae resultado.",
    }
    official = {
        "home": f["score_home"],
        "away": f["score_away"],
        "note": states.get(f["status"], "El calendario no trae el resultado.") if None in (f["score_home"], f["score_away"]) else None,
    }
    annotated = {
        "home": match["score_home"],
        "away": match["score_away"],
        "note": "Sin anotar." if None in (match["score_home"], match["score_away"]) else None,
    }
    observed, whole = _observed(conn, match)
    if f["home"]["team_id"] and (f["home"]["team_id"], f["away"]["team_id"]) == (match["away_team_id"], match["home_team_id"]):
        annotated, observed = (
            {**x, "home": x["away"], "away": x["home"]} for x in (annotated, observed)
        )  # el partido los tiene al revés: se compara por equipos
    explanation = _explain(official, annotated, observed, whole)
    return {"official": official, "annotated": annotated, "observed": observed, "differ": explanation is not None, "explanation": explanation}


ATTACK = (("self", ("attack",)),)


def _observed(conn: sqlite3.Connection, match: db.Row) -> tuple[db.Row, bool]:
    """Goles confirmados que se ven en el vídeo, por equipo, y si se ha revisado el partido entero. Sin goles ni revisión no hay cero: no hay dato."""
    from ..metrics import scope

    def nothing(note: str) -> tuple[db.Row, bool]:
        return {"home": None, "away": None, "note": note}, False

    if not db.one(conn, "SELECT id FROM video_assets WHERE match_id=? LIMIT 1", (match["id"],)):
        return nothing("Sin vídeo todavía.")
    teams = {side: match[f"{side}_team_id"] for side in SIDES}
    if None in teams.values():
        return nothing("Faltan los equipos del partido.")
    read: dict[str, scope.MatchScope] = {}
    loaded = {side: scope.load(conn, {"match_ids": [match["id"]], "team_id": team}, read) for side, team in teams.items()}
    if not all(s.parts for s in loaded.values()):
        return nothing("El vídeo todavía no se puede usar.")
    tagged = scope.goals(loaded["home"].parts[0].counted)
    cover = {side: s.parts[0].coverage(s.parts[0].reviewed(ATTACK)) for side, s in loaded.items()}
    count = {side: sum(1 for e in tagged if e["team_id"] == team) for side, team in teams.items()}
    out = {side: count[side] if count[side] or cover[side].observed_s > 0 else None for side in SIDES}
    seen = {side: f"{c.observed_s / 60:.0f} de {c.scope_s / 60:.0f} min" for side, c in cover.items()}
    if not any(c.observed_s > 0 for c in cover.values()):
        note = "Solo cuenta los goles etiquetados: aún no se ha marcado nada como revisado."
    elif len(set(seen.values())) == 1:
        note = f"Revisados {seen['home']}."
    else:
        note = f"Revisados {seen['home']} del local y {seen['away']} del visitante."
    if loose := sum(1 for e in tagged if e["team_id"] not in teams.values()):
        note += f" {'Hay 1 gol' if loose == 1 else f'Hay {loose} goles'} sin equipo, que no se {'cuenta' if loose == 1 else 'cuentan'}."
    whole = all(c.bounded and c.ratio is not None and c.ratio >= loaded[side].criteria["coverage_complete"] for side, c in cover.items())
    return {**out, "note": note}, whole


def _score(line: db.Row) -> str:
    return "–".join("?" if line[side] is None else str(line[side]) for side in SIDES)


def _explain(official: db.Row, annotated: db.Row, observed: db.Row, whole: bool) -> str | None:
    """Qué no cuadra y si es normal. None si nada se contradice."""
    known = [x for x in (official, annotated) if None not in (x["home"], x["away"])]
    out = []
    if len(known) == 2 and _score(official) != _score(annotated):
        out.append(
            f"El calendario dice {_score(official)} y el marcador que has anotado es {_score(annotated)}. Comprueba cuál es el bueno: ninguno cambia al otro."
        )
    if known and (gaps := [known[0][side] - observed[side] for side in SIDES if observed[side] is not None]) and any(gaps):
        name, n = "oficial" if known[0] is official else "que has anotado", sum(observed[side] or 0 for side in SIDES)
        seen = f"{'1 gol' if n == 1 else f'{n} goles'} ({_score(observed)})" if n else "ningún gol"
        if min(gaps) < 0:
            out.append(
                f"En el vídeo hay etiquetados más goles que en el resultado {name}: {_score(observed)} frente a {_score(known[0])}. "
                "Revisa esos goles y a qué equipo están puestos."
            )
        elif whole:
            out.append(
                f"El resultado {name} es {_score(known[0])} y, con el partido entero revisado, hay {seen}. "
                "Puede faltar un gol por etiquetar o ser en propia puerta, que no se cuenta aquí."
            )
        else:
            out.append(
                f"El resultado {name} es {_score(known[0])} y en lo revisado del vídeo hay {seen}. "
                f"Es normal si el vídeo o la revisión no cubren todo el partido. {observed['note']}"
            )
    return " ".join(out) or None


# ── Sugerir por el nombre del archivo ────────────────────────────────────────────────────────


def _days_in(text: str) -> list[str]:
    out = []
    for pattern, order in (
        (r"(?<!\d)(20\d{2})[-_. ]?(\d{2})[-_. ]?(\d{2})(?!\d)", (1, 2, 3)),
        (r"(?<!\d)(\d{1,2})[-_. ](\d{1,2})[-_. ](20\d{2}|\d{2})(?!\d)", (3, 2, 1)),
    ):
        for found in re.finditer(pattern, text):
            year, month, day = (int(found[i]) for i in order)
            try:
                out.append(date(year + 2000 * (year < 100), month, day).isoformat())
            except ValueError:
                continue
    return out


def suggest(conn: sqlite3.Connection, project_id: str, filename: str, limit: int = 8) -> list[db.Row]:
    """Encuentros que cuadran con el nombre de un archivo, con los motivos y los más claros primero. Solo propone."""
    db.get(conn, "projects", project_id)
    name = fold(filename.replace("\\", "/").rsplit("/", 1)[-1].rsplit(".", 1)[0])
    days = set(_days_in(name))
    found_round = re.search(r"(?:^|[^a-z])(?:jornada|j)[-_. ]?(\d{1,2})(?!\d)", name)
    round_ = int(found_round[1]) if found_round else None
    text = {w for w in re.findall(r"[a-z]+", name) if len(w) > 3}
    named, mine = {}, set()
    for e in db.rows(
        conn,
        """SELECT e.id, c.name AS club, t.is_own FROM catalog_entries e JOIN catalog_clubs c ON c.id=e.club_id
            LEFT JOIN catalog_team_links l ON l.entry_id=e.id AND l.project_id=? LEFT JOIN teams t ON t.id=l.team_id""",
        (project_id,),
    ):
        own = core(split_letter(e["club"])[0])
        if hit := {w for w in own if w in text}:
            named[e["id"]] = len(hit) / len(own)
        if e["is_own"]:
            mine.add(e["id"])
    if not (named or (mine and (days or round_ is not None))):
        return []
    close = named.keys() | mine
    ranked = []
    for f in db.rows(
        conn,
        """SELECT * FROM catalog_fixtures WHERE home_entry_id IN (SELECT value FROM json_each(:ids))
            OR away_entry_id IN (SELECT value FROM json_each(:ids))""",
        {"ids": list(close)},
    ):
        sides = [f["home_entry_id"], f["away_entry_id"]]
        by_name, both = [s for s in sides if s in named], all(s in close for s in sides)
        same_day, same_round = f["date"] in days, round_ is not None and f["matchday"] == round_
        if not (same_day or same_round or (both and any(s not in mine for s in by_name))):
            continue
        score = 4 * same_day + 2 * same_round + sum(1 + named[s] for s in by_name) + sum(s in mine for s in sides)
        ranked.append((-score, f["date"] is None, f["date"] or "", f["id"], f, by_name, same_day, same_round))
    ranked = sorted(ranked, key=lambda x: x[:4])[:limit]
    views = fixture_view(conn, project_id, [x[4] for x in ranked])
    out = []
    for view, (*_, by_name, same_day, same_round) in zip(views, ranked, strict=True):
        teams = [view["home"], view["away"]]
        reasons = ["El nombre lleva la fecha del encuentro."] if same_day else []
        reasons += [f"El nombre lleva la jornada {view['matchday']}."] if same_round else []
        reasons += [f"El nombre se parece a «{s['name']}»." for s in teams if s["entry_id"] in by_name]
        reasons += [f"«{s['name']}» es tu equipo." for s in teams if s["entry_id"] in mine]
        out.append({"fixture": view, "reasons": reasons})
    return out
