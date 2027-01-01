"""Comparar un calendario leído con el guardado, enseñarlo y guardarlo de una vez.

La vista previa y la importación hacen el mismo `Plan`; solo la segunda lo escribe, dentro de una transacción. Las claves y su
ámbito están en docs/CALENDARIO.md. Una clave que empieza por «~» la hemos derivado de los nombres; las demás son de la fuente.
"""

from __future__ import annotations

import hashlib
import logging
import sqlite3
from collections.abc import Callable
from typing import Any

from .. import db
from ..errors import AppError, Conflict, from_system
from ..ids import new_id, now_iso
from . import catalog, catalog_files, matches
from .catalog_files import Bad, Record, Sheet, core, distinct, full_name, natural, runs, side_key, words

log = logging.getLogger("entrelineas.calendario")

SHOWN_ROWS = 1000  # filas que enseña la vista previa; los recuentos son siempre de todas
GROUP_FACTS = ("branch", "discipline", "competition_kind", "category", "division")
FACTS = ("matchday", "date", "time", "status", "venue", "score_home", "score_away")
BLANK = {"matchday": None, "date": None, "time": None, "status": "scheduled", "venue": "", "score_home": None, "score_away": None, "reference_url": ""}
SHOWN_AS = {
    "branch": "la rama",
    "discipline": "la disciplina",
    "competition_kind": "el tipo de competición",
    "category": "la categoría",
    "division": "la división",
}


# ── Claves ───────────────────────────────────────────────────────────────────────────────────


def _join(text: str) -> str:
    return "-".join(words(text))


def group_key(d: db.Row) -> str:
    name = [w for w in words(d["group"]) if w not in ("grup", "grupo", "group")] or words(d["group"])
    return d["group_id"] or f"~{_join(d['season'])}/{_join(d['competition'])}/{'-'.join(name)}"


def entry_key(side: db.Row) -> str:
    return side["id"] or side_key(side)


def club_key(id_: str, name: str) -> str:
    return id_ or f"~{_join(name)}"


def fixture_key(d: db.Row) -> str:
    """Sin la fecha: un aplazamiento es el mismo encuentro."""
    round_ = "j" if d.get("matchday") is None else f"j{d['matchday']}"
    return d["id"] or "~" + "/".join(x.lstrip("~") for x in (group_key(d), round_, entry_key(d["home"]), entry_key(d["away"])))


def _other_club(a: db.Row, b: db.Row) -> bool:
    """¿Dicen los dos su club y no se parecen en nada? «C.E. Cabrils» y «Cabrils» sí se parecen."""
    return bool(a["club_said"] and b["club_said"] and a["club"] and b["club"]) and core(a["club"]).isdisjoint(core(b["club"]))


# ── Una tabla del catálogo ───────────────────────────────────────────────────────────────────


class _Table:
    """Registros de una tabla por su clave: los que había, los que entran y lo que cambia en cada uno."""

    def __init__(self, conn: sqlite3.Connection, name: str, source_id: str, key: Callable[[db.Row], tuple] = lambda r: (r["external_id"],)):
        self.conn, self.name = conn, name
        found = db.rows(conn, f"SELECT * FROM {name} WHERE source_id=?", (source_id,))
        self.by_key = {key(r): r for r in found}
        self.new: dict[str, db.Row] = {}
        self.patches: dict[str, db.Row] = {}
        self.seen: set[str] = set()

    def add(self, key: tuple, row: db.Row) -> db.Row:
        row = {"id": new_id(self.name), **row}
        self.by_key[key] = self.new[row["id"]] = row
        return row

    def change(self, row: db.Row, values: db.Row) -> dict[str, list[Any]]:
        """Deja la fila con esos valores y devuelve lo que ha cambiado: {columna: [antes, después]}."""
        changes = {k: [row[k], v] for k, v in values.items() if row[k] != v}
        row.update(values)
        self.seen.add(row["id"])
        if changes and row["id"] not in self.new:
            self.patches.setdefault(row["id"], {}).update({k: v for k, (_, v) in changes.items()})
        return changes

    def write(self, source_id: str, snapshot_id: str, stamp: str) -> None:
        if self.new:
            rows = [{**r, "source_id": source_id, "snapshot_id": snapshot_id, "created_at": stamp, "updated_at": stamp} for r in self.new.values()]
            names = list(rows[0])
            self.conn.executemany(f"INSERT INTO {self.name} ({','.join(names)}) VALUES ({','.join('?' * len(names))})", [[r[n] for n in names] for r in rows])
        for id_, patch in self.patches.items():
            db.update(self.conn, self.name, id_, {**patch, "updated_at": stamp})
        # Lo que sigue igual solo apunta a la última foto en la que se ha visto.
        self.conn.execute(f"UPDATE {self.name} SET snapshot_id=? WHERE id IN (SELECT value FROM json_each(?))", (snapshot_id, list(self.seen - set(self.new))))


# ── El plan ──────────────────────────────────────────────────────────────────────────────────


class Plan:
    """Qué pasaría al importar esta hoja, sin haber escrito nada todavía."""

    def __init__(self, conn: sqlite3.Connection, sheet: Sheet, filename: str, content: str, defaults: db.Row | None):
        self.conn, self.sheet, self.meta = conn, sheet, sheet.meta
        self.filename = filename.replace("\\", "/").rsplit("/", 1)[-1][:200]
        self.defaults = {k: v for k, v in sorted(catalog_files.clean_defaults(defaults or {}).items()) if v}
        self.digest = hashlib.sha256(content.encode()).hexdigest()
        self.source = db.one(conn, "SELECT * FROM catalog_sources WHERE provider=?", (self.meta["provider"],))
        self.source_id = self.source["id"] if self.source else new_id("catalog_sources")
        self.snapshot_id = new_id("catalog_snapshots")
        self.clubs = _Table(conn, "catalog_clubs", self.source_id)
        self._clubs: dict[str, db.Row] = {}
        # Muchas fuentes vuelven a numerar cada año: un identificador de grupo o de encuentro solo vale dentro de su temporada.
        self.groups = _Table(conn, "catalog_groups", self.source_id, lambda g: (g["season"], g["external_id"]))
        season = {g["id"]: g["season"] for g in self.groups.by_key.values()}
        self.entries = _Table(conn, "catalog_entries", self.source_id, lambda e: (e["group_id"], e["external_id"]))
        self.fixtures = _Table(conn, "catalog_fixtures", self.source_id, lambda f: (season[f["group_id"]], f["external_id"]))
        self.stored_groups = set(season)
        self.was = {e["id"]: self._full(e) for e in self.entries.by_key.values()}  # cómo se llamaba cada equipo antes de este archivo
        self.pairs: dict[tuple, list[db.Row]] = {}
        for f in self.fixtures.by_key.values():
            self.pairs.setdefault((f["group_id"], f["home_entry_id"], f["away_entry_id"]), []).append(f)
        self.outcome: dict[int, tuple[str, list[db.Row]]] = {}  # posición → (estado, cambios que se enseñan)
        self.claimed: dict[str, Record] = {}
        self.teams: dict[tuple[str, str], db.Row] = {}  # (grupo, clave) → inscripción que sale en el archivo
        self.named: set[str] = set()  # clubes a los que este archivo ya ha puesto nombre
        self.missing: list[str] = []
        latest = db.one(conn, "SELECT max(consulted_at) AS on_ FROM catalog_snapshots WHERE source_id=?", (self.source_id,))["on_"]
        if latest and self.meta["consulted_at"] and self.meta["consulted_at"] < latest:
            sheet.warn(
                None,
                "consulted_at",
                f"Este archivo es del {self.meta['consulted_at']} y ya hay uno del {latest}. Si lo importas, vuelven las fechas y los resultados antiguos.",
            )
        self._cross_check()
        for n, record in enumerate(sheet.records):
            if not record.errors:
                self.outcome[n] = ("new", []) if sheet.needs else self._place(record)
        if not sheet.needs:
            self._extras()
            self._absences()

    # ── Dentro del archivo ──
    def _cross_check(self) -> None:
        """Lo que solo se ve mirando todas las filas a la vez."""
        self.facts: dict[tuple[str, str], db.Row] = {}
        names: dict[tuple[tuple[str, str], str], db.Row] = {}
        warned: set[tuple] = set()
        same: dict[tuple[str, str], list[Record]] = {}
        for record in self.sheet.records:
            if record.errors:
                continue
            d, key = record.data, (record.data["season"], group_key(record.data))
            facts = self.facts.setdefault(
                key, {"row": record.row, "season": d["season"], "competition": d["competition"], "name": d["group"], "links": set(), "group_url": ""}
            )
            for name, column, what in (("competition", "competition", "la competición"), ("name", "group", "el grupo")):
                if words(facts[name]) != words(d[column]):
                    record.fail("group_id", f"El identificador de grupo «{d['group_id']}» sale en la fila {facts['row']} con {what} «{facts[name]}» y aquí con «{d[column]}».")
            facts["links"].add(d.get("reference_url") or "")
            facts["group_url"] = facts["group_url"] or d["group_url"]
            for fact in GROUP_FACTS:
                known = facts.get(fact) or d[fact]
                if d[fact] and words(known) != words(d[fact]):
                    record.fail(
                        fact,
                        f"El grupo «{d['group']}» de «{d['competition']}» sale en este archivo con {SHOWN_AS[fact]} «{known}» y aquí con «{d[fact]}». "
                        "Si son dos grupos distintos, añade la columna «id_grupo».",
                    )
                facts[fact] = known
            for side in (d["home"], d["away"]):
                team = (key, entry_key(side))
                first = names.setdefault(team, side)
                if side["id"] and _other_club(first, side):
                    record.fail(
                        "home_id" if side is d["home"] else "away_id",
                        f"El identificador de equipo «{side['id']}» sale en este archivo con dos clubes: «{first['club']}» y «{side['club']}».",
                    )
                elif side["id"] and words(first["name"]) != words(side["name"]) and team not in warned:
                    warned.add(team)
                    self.sheet.warn(
                        record.row,
                        None,
                        f"El equipo con identificador «{side['id']}» sale con dos nombres: «{first['name']}» y «{side['name']}». Se usa el primero.",
                    )
            same.setdefault((d["season"], fixture_key(d)), []).append(record)
        for repeated in same.values():
            if len(repeated) > 1:
                rows = runs([r.row for r in repeated])
                for r in repeated:
                    r.fail(
                        "id" if r.data["id"] else None,
                        f"El encuentro «{r.data['id']}» está repetido en las filas {rows}."
                        if r.data["id"]
                        else f"«{r.data['home']['full']} – {r.data['away']['full']}» está repetido en las filas {rows}.",
                    )

    # ── Frente a lo guardado ──
    def _group(self, record: Record) -> db.Row:
        key = (record.data["season"], group_key(record.data))
        facts = self.facts[key]
        if "placed" in facts:
            return facts["placed"]
        links = facts["links"] - {""}
        values = {k: facts[k] for k in ("season", "competition", "name")} | {k: facts.get(k) or "" for k in GROUP_FACTS}
        values["reference_url"] = facts["group_url"] or (next(iter(links)) if len(facts["links"]) == 1 and links and len(self.sheet.records) > 1 else "")
        group = self.groups.by_key.get(key)
        if group is None:
            if twin := next(
                (
                    g
                    for g in self.groups.by_key.values()
                    if (g["season"], words(g["competition"]), words(g["name"])) == (values["season"], words(values["competition"]), words(values["name"]))
                ),
                None,
            ):
                self._twin(f"el grupo «{twin['name']}» de «{twin['competition']}»")
            group = self.groups.add(key, {"external_id": key[1], **values, "standings": [], "standings_on": None})
        else:
            for fact in GROUP_FACTS:
                if values[fact] and group[fact] and words(values[fact]) != words(group[fact]):
                    self.sheet.warn(
                        facts["row"],
                        fact,
                        f"El grupo «{group['name']}» de «{group['competition']}» estaba guardado con {SHOWN_AS[fact]} «{group[fact]}» y ahora llega "
                        f"con «{values[fact]}». Si son dos grupos distintos, añade la columna «id_grupo» antes de importar.",
                    )
            for fact, what in (("competition", "la competición"), ("name", "el grupo")):
                if words(values[fact]) != words(group[fact]):
                    self.sheet.warn(
                        facts["row"], "group_id", f"El identificador de grupo «{key[1]}» estaba guardado con {what} «{group[fact]}» y ahora llega con «{values[fact]}»."
                    )
            self.groups.change(group, {k: v for k, v in values.items() if v})
        facts["placed"] = group
        return group

    def _twin(self, what: str) -> None:
        text = (
            f"Ya hay {what} de una importación anterior con otro identificador. Entraría como otro distinto: "
            "si es el mismo, usa siempre archivos con los mismos identificadores."
        )
        if all(w["message"] != text for w in self.sheet.warnings):
            self.sheet.warn(None, None, text)

    def _club(self, id_: str, name: str, aliases: list[str] | None = None) -> db.Row:
        key = (club_key(id_, name),)
        club = self.clubs.by_key.get(key)
        if club is None:
            club = self.clubs.add(key, {"external_id": key[0], "name": name, "aliases": distinct(aliases or [])})
            self.named.add(club["id"])
            return club
        # El primer nombre del archivo es el que queda: si luego lo escribe de otra manera, sirve para buscarlo y no va y viene.
        new_name = name if id_ and name and club["id"] not in self.named else club["name"]
        aliases = [*(aliases or []), name] if name else aliases
        self.named.add(club["id"])
        self.clubs.change(club, {"name": new_name, "aliases": self._aliases(club, new_name, aliases or [])})
        return club

    @staticmethod
    def _aliases(row: db.Row, name: str, extra: list[str]) -> list[str]:
        """El nombre que se deja de usar sigue sirviendo para buscar."""
        return [a for a in distinct([*row["aliases"], row["name"], *extra]) if words(a) != words(name)]

    def _full(self, entry: db.Row) -> str:
        """Nombre con el que se reconoce una inscripción: «Juvenil A» solo no dice de qué club es."""
        return full_name(entry["name"], self.clubs_by_id()[entry["club_id"]]["name"], entry["letter"])

    def clubs_by_id(self) -> dict[str, db.Row]:
        if len(self._clubs) != len(self.clubs.by_key):
            self._clubs = {c["id"]: c for c in self.clubs.by_key.values()}
        return self._clubs

    def _entry(self, record: Record, group: db.Row, side: db.Row) -> db.Row:
        key = (group["id"], entry_key(side))
        if key in self.teams:
            return self.teams[key]
        entry = self.entries.by_key.get(key)
        said = bool(side["club_id"]) or side["club_said"]
        if entry is None:
            if group["id"] in self.stored_groups:
                if any(e["group_id"] == group["id"] and words(self._full(e)) == words(side["full"]) for e in self.entries.by_key.values()):
                    self._twin(f"un equipo «{side['full']}» en «{group['name']}»")
            entry = self.entries.add(
                key,
                {
                    "external_id": key[1],
                    "group_id": group["id"],
                    "club_id": self._club(side["club_id"], side["club"])["id"],
                    "name": side["name"],
                    "letter": side["letter"],
                    "aliases": [],
                },
            )
        elif side["id"] and _other_club({"club": self.clubs_by_id()[entry["club_id"]]["name"], "club_said": True}, side):
            record.fail(
                "home_id" if side is record.data["home"] else "away_id",
                f"El identificador de equipo «{side['id']}» era de «{self._full(entry)}» y ahora llega con «{side['full']}»: se confundirían los dos.",
            )
        else:
            # Sin identificador, la clave es el nombre: si ha encajado es que no ha cambiado.
            name = side["name"] if side["id"] else entry["name"]
            values = {"name": name, "aliases": self._aliases(entry, name, [])}
            if said:  # un club deducido del nombre del equipo no corrige al que dijo la fuente
                values["club_id"] = self._club(side["club_id"], side["club"])["id"]
            if side["letter"]:
                values["letter"] = side["letter"]
            self.entries.change(entry, values)
        self.teams[key] = entry
        return entry

    def _find(self, record: Record, group: db.Row, home: db.Row, away: db.Row) -> db.Row | None:
        """El encuentro guardado que es este. Si una de las dos veces no se dijo la jornada o el identificador, vale el único cruce de esos dos
        equipos en ese campo. Dos identificadores distintos de la fuente son siempre dos encuentros."""
        d = record.data
        if found := self.fixtures.by_key.get((d["season"], fixture_key(d))):
            return found
        day = d.get("matchday")
        options = [
            f
            for f in self.pairs.get((group["id"], home["id"], away["id"]), [])
            if f["id"] not in self.claimed and (day is None or f["matchday"] in (None, day)) and not (d["id"] and not f["external_id"].startswith("~"))
        ]
        options = [f for f in options if f["date"] and f["date"] == d.get("date")] or options
        if len(options) > 1:
            record.fail("matchday", f"Hay {len(options)} encuentros guardados entre estos dos equipos en ese campo y no se sabe cuál es. Añade la jornada.")
        return options[0] if len(options) == 1 else None

    def _place(self, record: Record) -> tuple[str, list[db.Row]]:
        d = record.data
        group = self._group(record)
        home, away = self._entry(record, group, d["home"]), self._entry(record, group, d["away"])
        if record.errors:
            return "error", []
        fixture = self._find(record, group, home, away)
        if fixture and fixture["id"] in self.claimed:
            record.fail(None, f"Es el mismo encuentro que el de la fila {self.claimed[fixture['id']].row}.")
        if record.errors:
            return "error", []
        values = {k: d[k] for k in BLANK if k in d} | {"group_id": group["id"], "home_entry_id": home["id"], "away_entry_id": away["id"]}
        if fixture is None:
            key = fixture_key(d)
            fixture = self.fixtures.add((d["season"], key), {"external_id": key, **BLANK, **values, "history": [], "missing_since": None})
            self.claimed[fixture["id"]] = record
            return "new", []
        if self.sheet.format == "ics" and "status" not in d and fixture["status"] == "canceled":
            values["status"] = "scheduled"  # un .ics solo sabe decir «cancelado»: si ya no lo dice, es que vuelve a estar en pie
        self.claimed[fixture["id"]] = record
        if d["id"] and fixture["external_id"] != d["id"]:  # se guardó sin identificador y la fuente ya lo da
            self.fixtures.by_key[(d["season"], d["id"])] = self.fixtures.by_key.pop((d["season"], fixture["external_id"]))
            self.fixtures.change(fixture, {"external_id": d["id"]})
        before = dict(fixture)
        changes = self.fixtures.change(fixture, values)
        shown = self._shown(before, fixture, changes)
        if facts := {k: v for k, v in changes.items() if k in FACTS}:
            self.fixtures.change(
                fixture, {"history": [*fixture["history"], {"snapshot_id": self.snapshot_id, "on": self.meta["consulted_at"], "changes": facts}]}
            )
        if before["missing_since"]:
            self.fixtures.change(fixture, {"missing_since": None})
            shown.append({"field": "missing", "before": "No salía en la última foto", "after": "Vuelve a salir"})
        return ("updated" if shown else "unchanged"), shown

    def _shown(self, before: db.Row, after: db.Row, changes: dict[str, list[Any]]) -> list[db.Row]:
        def score(f: db.Row) -> str | None:
            return None if f["score_home"] is None or f["score_away"] is None else f"{f['score_home']}–{f['score_away']}"

        out = [
            {"field": k, "before": None if a in (None, "") else str(a), "after": None if b in (None, "") else str(b)}
            for k, (a, b) in changes.items()
            if k in ("matchday", "date", "time", "status", "venue")
        ]
        if {"score_home", "score_away"} & set(changes):
            out.append({"field": "score", "before": score(before), "after": score(after)})
        if "reference_url" in changes:
            out.append({"field": "url", "before": before["reference_url"] or None, "after": after["reference_url"] or None})
        if "group_id" in changes:
            names = {g["id"]: g["name"] for g in self.groups.by_key.values()}
            out.append({"field": "group", "before": names[before["group_id"]], "after": names[after["group_id"]]})
        entries = {e["id"]: e for e in self.teams.values()}
        for side in ("home", "away"):
            old, new = before[f"{side}_entry_id"], after[f"{side}_entry_id"]
            was, now = self.was.get(old, ""), self._full(entries[new])
            if old != new:
                out.append({"field": side, "before": was or self._full(entries[old]), "after": now})
            elif was != now:
                out.append({"field": side, "before": was, "after": now})
        return out

    def _extras(self) -> None:
        """Clubes con sus otros nombres y clasificación: ayudan, pero un fallo aquí no impide importar los encuentros."""
        for item in self.sheet.clubs:
            try:
                id_, name = (catalog_files.text_of(item.get(k), k) for k in ("id", "name"))
                given = item.get("aliases") or []
                aliases = [catalog_files.text_of(a, "aliases") for a in (given if isinstance(given, list) else str(given).split("|"))]
            except Bad as exc:
                self.sheet.warn(None, None, f"Un club de la lista no se puede leer ({exc.message}) y se deja fuera.")
                continue
            if words(name) or (id_,) in self.clubs.by_key:
                self._club(id_, name, aliases)
        tables: dict[str, list[db.Row]] = {}
        for item in self.sheet.standings:
            try:
                line = catalog_files.standing_of(item)
                group = self._standing_group(line)
                tables.setdefault(group["id"], []).append(
                    {"entry_id": self._standing_entry(group, line), "on": line["on"], **{k: line[k] for k in catalog_files.STANDING_NUMBERS}}
                )
            except Bad as exc:
                self.sheet.warn(None, None, f"Una línea de la clasificación se deja fuera: {exc.message}")
        by_id = {g["id"]: g for g in self.groups.by_key.values()}
        for group_id, lines in tables.items():
            on = max((x["on"] for x in lines if x["on"]), default=self.meta["consulted_at"])
            table = [{k: v for k, v in x.items() if k != "on"} for x in sorted(lines, key=lambda x: x["position"])]
            self.groups.change(by_id[group_id], {"standings": table, "standings_on": on})

    def _standing_group(self, line: db.Row) -> db.Row:
        """Lo que la línea no dice no descarta: con un solo grupo en el archivo no hace falta repetirlo en cada una."""

        def fits(key: tuple[str, str], facts: db.Row) -> bool:
            if line["group_id"]:
                return key[1] == line["group_id"] and line["season"] in ("", key[0])
            return all(
                not line[k] or words(line[k]) == words(facts[name]) for k, name in (("season", "season"), ("competition", "competition"), ("group", "name"))
            )

        found = [f["placed"] for key, f in self.facts.items() if "placed" in f and fits(key, f)]
        if len(found) != 1:
            raise Bad("group", f"no se sabe de qué grupo es «{line['team']}».")
        return found[0]

    def _standing_entry(self, group: db.Row, line: db.Row) -> str:
        full = full_name(line["team"], line["club"], line["letter"])
        if line["team_id"]:
            found = [e for (g, key), e in self.entries.by_key.items() if (g, key) == (group["id"], line["team_id"])]
        else:
            found = [e for (g, _), e in self.entries.by_key.items() if g == group["id"] and words(self._full(e)) == words(full)]
        if len(found) != 1:
            raise Bad("team", f"«{full or line['team_id']}» no es uno de los equipos del grupo.")
        return found[0]["id"]

    def _absences(self) -> None:
        """Encuentros de los grupos del archivo que ya no salen en él. Se conservan, señalados."""
        groups = {x["placed"]["id"] for x in self.facts.values() if "placed" in x}
        gone = [f for f in self.fixtures.by_key.values() if f["group_id"] in groups and f["id"] not in self.claimed and not f["missing_since"]]
        if gone and self.sheet.format == "ics":  # es el calendario de un equipo: de los demás partidos del grupo no dice nada
            sides = [{f["home_entry_id"], f["away_entry_id"]} for f in self.fixtures.by_key.values() if f["id"] in self.claimed]
            own = set.intersection(*sides) if sides else set()
            gone = [f for f in gone if len(own) == 1 and own & {f["home_entry_id"], f["away_entry_id"]}]
        if gone and self.errors:
            self.sheet.warn(None, None, "Hay filas con errores, así que no se señala ningún encuentro como desaparecido.")
            return
        pair = lambda f: (f["group_id"], f["home_entry_id"], f["away_entry_id"])  # noqa: E731
        fresh = {pair(f) for f in self.fixtures.new.values()}
        if twins := [f["id"] for f in gone if pair(f) in fresh]:
            n = db.one(self.conn, "SELECT count(*) AS n FROM catalog_match_links WHERE fixture_id IN (SELECT value FROM json_each(?))", (twins,))["n"]
            self.sheet.warn(
                None,
                None,
                f"{'1 encuentro que ya no sale tiene' if len(twins) == 1 else f'{len(twins)} encuentros que ya no salen tienen'} otro nuevo entre los mismos equipos, "
                "con otro identificador o en otra jornada. Si son los mismos, saldrán dos veces"
                + (f", y {'tu partido vinculado se queda' if n == 1 else f'tus {n} partidos vinculados se quedan'} en el antiguo." if n else "."),
            )
        for f in gone:
            self.fixtures.change(f, {"missing_since": self.snapshot_id})
            self.missing.append(f["id"])
            self.fixtures.seen.discard(f["id"])  # su última foto sigue siendo la anterior

    # ── Resultado ──
    @property
    def errors(self) -> list[db.Row]:
        return [e for r in self.sheet.records for e in r.errors]

    @property
    def mixed(self) -> str | None:
        """Datos de prueba y datos de verdad no comparten fuente."""
        if self.source is None or bool(self.source["is_synthetic"]) == self.meta["is_synthetic"]:
            return None
        ours, theirs = ("de prueba", "reales") if self.meta["is_synthetic"] else ("reales", "de prueba")
        return f"Este archivo trae datos {ours} y la fuente «{self.source['name']}» los tiene {theirs}. Usa otro nombre de proveedor para no mezclarlos."

    @property
    def stats(self) -> db.Row:
        states = [s for s, _ in self.outcome.values()]
        return {
            "rows": len(self.sheet.records),
            **{k: states.count(k) for k in ("new", "updated", "unchanged")},
            "missing": len(self.missing),
            "skipped": sum(1 for r in self.sheet.records if r.errors),
        }

    @property
    def already(self) -> bool:
        """El mismo archivo, con los mismos datos completados, y todo está ya como él dice."""
        if self.source is None or any(t.new or t.patches for t in (self.clubs, self.groups, self.entries, self.fixtures)):
            return False
        return any(
            s["defaults"] == self.defaults
            for s in db.rows(self.conn, "SELECT defaults FROM catalog_snapshots WHERE source_id=? AND sha256=?", (self.source_id, self.digest))
        )

    def save(self) -> None:
        stamp, meta = now_iso(), self.meta
        texts = {"name": meta["provider_name"], "reference_url": meta["reference_url"], "permission_note": meta["permission_note"]}
        if self.source:
            if not meta["named"]:
                del texts["name"]
            db.update(self.conn, "catalog_sources", self.source_id, {**{k: v for k, v in texts.items() if v}, "last_attempt_at": stamp, "last_error": None})
        else:
            db.insert(
                self.conn,
                "catalog_sources",
                {"id": self.source_id, "provider": meta["provider"], **texts, "is_synthetic": meta["is_synthetic"], "last_attempt_at": stamp},
            )
        db.insert(
            self.conn,
            "catalog_snapshots",
            {
                "id": self.snapshot_id,
                "source_id": self.source_id,
                "version": meta["version"],
                "consulted_at": meta["consulted_at"],
                "reference_url": meta["reference_url"],
                "filename": self.filename,
                "format": self.sheet.format,
                "sha256": self.digest,
                "defaults": self.defaults,
                "stats": self.stats,
            },
        )
        for table in (self.clubs, self.groups, self.entries, self.fixtures):
            table.write(self.source_id, self.snapshot_id, stamp)
        _follow_dates(self.conn, [id_ for id_, patch in self.fixtures.patches.items() if "date" in patch])

    def view(self) -> db.Row:
        """`CatalogPreview` de types.ts."""
        rows = []
        for n, record in enumerate(self.sheet.records):
            d = record.data
            status, changes = ("error", []) if record.errors else self.outcome.get(n, ("new", []))
            score = None if d.get("score_home") is None or d.get("score_away") is None else f"{d['score_home']}–{d['score_away']}"
            rows.append(
                {
                    "row": record.row,
                    "status": status,
                    "season": d["season"],
                    "competition": d["competition"],
                    "group": d["group"],
                    "matchday": d.get("matchday"),
                    "date": d.get("date"),
                    "time": d.get("time"),
                    "home": d["home"]["full"],
                    "away": d["away"]["full"],
                    "fixture_status": d.get("status") or "scheduled",
                    "score": score,
                    "changes": changes,
                }
            )
        if len(rows) > SHOWN_ROWS:  # primero lo que hay que mirar
            order = ("error", "updated", "new", "unchanged")
            rows = sorted(sorted(rows, key=lambda r: order.index(r["status"]))[:SHOWN_ROWS], key=lambda r: r["row"])
        found: dict[str, db.Row] = {}
        for record in self.sheet.records:
            if not record.errors:
                d = record.data
                g = found.setdefault(
                    (d["season"], group_key(d)), {"season": d["season"], "competition": d["competition"], "group": d["group"], "entries": set(), "n_fixtures": 0}
                )
                g["entries"] |= {entry_key(d["home"]), entry_key(d["away"])}
                g["n_fixtures"] += 1
        groups = [{**{k: v for k, v in g.items() if k != "entries"}, "n_entries": len(g["entries"])} for g in found.values()]
        errors = [{"row": None, "field": None, "message": self.mixed}] if self.mixed else []
        return {
            "format": self.sheet.format,
            "is_synthetic": self.meta["is_synthetic"],
            "source": {
                "provider": self.meta["provider"],
                "name": self.meta["provider_name"] or (self.source or {}).get("name", ""),
                "known": self.source is not None,
            },
            "version": self.meta["version"],
            "consulted_at": self.meta["consulted_at"],
            "needs": self.sheet.needs,
            "stats": self.stats,
            "groups": sorted(groups, key=lambda g: (g["season"], natural(g["competition"]), natural(g["group"]))),
            "rows": rows,
            "errors": [*errors, *self.errors][:SHOWN_ROWS],
            "warnings": self.sheet.warnings[:SHOWN_ROWS],
            "dropped_columns": self.sheet.dropped,
            "already_imported": not self.sheet.needs and self.already,
        }


def _follow_dates(conn: sqlite3.Connection, fixture_ids: list[str]) -> None:
    """La fecha de un partido sin vídeo sigue a la del calendario mientras sea la que se copió de él. Con vídeo, o si la persona la ha
    cambiado, es el día que ella dice: se queda, y la diferencia se enseña."""
    for link in db.rows(
        conn,
        """SELECT l.id, l.match_id, l.filled, m.date, f.date AS new_date FROM catalog_match_links l
            JOIN matches m ON m.id=l.match_id JOIN catalog_fixtures f ON f.id=l.fixture_id
            WHERE f.id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM video_assets a WHERE a.match_id=m.id)""",
        (fixture_ids,),
    ):
        if "date" in link["filled"] and link["filled"]["date"] == link["date"] != link["new_date"]:
            matches.update(conn, link["match_id"], {"date": link["new_date"]})
            db.update(conn, "catalog_match_links", link["id"], {"filled": {**link["filled"], "date": link["new_date"]}})


# ── Entradas ─────────────────────────────────────────────────────────────────────────────────


def preview(conn: sqlite3.Connection, filename: str, content: str, defaults: db.Row | None = None) -> db.Row:
    """Qué cambiaría. No escribe nada."""
    sheet = catalog_files.read(filename, content, defaults)
    with db.snapshot(conn):
        return Plan(conn, sheet, filename, content, defaults).view()


def run(
    conn: sqlite3.Connection, filename: str, content: str, defaults: db.Row | None = None, *, skip_invalid: bool = False, provider: str | None = None
) -> db.Row:
    """Todo o nada. `provider`: la única fuente que se acepta, para que una actualización no escriba en otra."""
    sheet = catalog_files.read(filename, content, defaults)
    if sheet.needs:
        names = _listed([catalog_files.label(k) for k in sheet.needs])
        raise AppError("faltan_datos", f"El archivo no dice {names}. Complétalo antes de importar.", {"needs": sheet.needs}, status=422)
    if provider and sheet.meta["provider"] != provider:
        raise AppError("otra_fuente", "La respuesta es de otra fuente distinta.", status=502)
    with db.tx(conn):
        plan = Plan(conn, sheet, filename, content, defaults)
        if plan.mixed:
            raise Conflict("fuente_mezclada", plan.mixed)
        errors, stats = plan.errors, plan.stats
        if errors and not skip_invalid:
            n = stats["skipped"]
            raise AppError(
                "filas_no_validas",
                f"{'Hay 1 fila' if n == 1 else f'Hay {n} filas'} con errores y no se ha guardado nada. Corrige el archivo o importa solo las que valen.",
                {"errors": errors[:100], "skipped": n},
                status=422,
            )
        if stats["skipped"] == stats["rows"]:
            raise AppError("sin_filas_validas", "Ninguna fila se puede importar. Revisa los errores del archivo.", {"errors": errors[:100]}, status=422)
        already = plan.already
        if not already:
            plan.save()
            log.info("calendario %s: foto %s, %s", plan.source_id, plan.snapshot_id, " ".join(f"{k}={v}" for k, v in stats.items()))
        elif plan.source["last_error"]:
            db.update(conn, "catalog_sources", plan.source_id, {"last_error": None})
        return {"source": catalog.source(conn, plan.source_id), "stats": stats, "already_imported": already}


def _listed(names: list[str]) -> str:
    quoted = [f"«{n}»" for n in names]
    return quoted[0] if len(quoted) == 1 else f"{', '.join(quoted[:-1])} ni {quoted[-1]}"


def refresh(conn: sqlite3.Connection, source_id: str) -> db.Row:
    """Pide la última foto al proveedor y la importa como cualquier archivo. Si falla, el catálogo se queda como estaba y consta el intento."""
    source = db.get(conn, "catalog_sources", source_id)
    service = catalog.PROVIDERS.get(source["kind"])
    if service is None:
        raise Conflict(
            "fuente_de_archivo",
            "Este calendario viene de un archivo: no se actualiza solo. Descarga el archivo nuevo e impórtalo; "
            "se cambia lo que haya cambiado y no se duplica nada.",
        )
    last = db.one(conn, "SELECT defaults FROM catalog_snapshots WHERE source_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1", (source_id,))
    try:
        filename, content = service.fetch(source)
        run(conn, filename, content, {**(last["defaults"] if last else {}), "provider": source["provider"]}, provider=source["provider"])
    except Exception as exc:
        known = (
            exc
            if isinstance(exc, AppError)
            else from_system(exc)
            or AppError("fuente_no_disponible", "La fuente no responde. Vuelve a intentarlo más tarde o importa el archivo a mano.", status=502)
        )
        db.update(conn, "catalog_sources", source_id, {"last_attempt_at": now_iso(), "last_error": {"code": known.code, "message": known.message}})
        log.warning("calendario %s: actualización fallida (%s, %s)", source_id, known.code, type(exc).__name__)
        raise AppError(
            known.code, f"{known.message} El calendario que ya tenías sigue igual.", known.detail, status=502 if known.status in (409, 422) else known.status
        ) from exc
    db.update(conn, "catalog_sources", source_id, {"last_attempt_at": now_iso(), "last_error": None})
    return catalog.source(conn, source_id)
