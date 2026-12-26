"""Lo que leen informes, patrones y asistente de uno o varios partidos: eventos, secuencias, clips y nombres."""

from __future__ import annotations

import sqlite3
from functools import cached_property

from .. import db
from ..clocks import Timeline
from ..domain import events as events_mod
from ..domain.text import fold
from ..metrics import criteria as criteria_mod
from ..metrics.scope import sequences_of


class Source:
    def __init__(self, conn: sqlite3.Connection, match_ids: list[str]):
        self.conn = conn
        self.match_ids = list(dict.fromkeys(match_ids))
        self.matches = [db.get(conn, "matches", m) for m in self.match_ids]
        self.titles = {m["id"]: m["title"] for m in self.matches}
        self.project_id: str = self.matches[0]["project_id"]
        self.criteria = criteria_mod.for_project(conn, self.project_id)
        self.timelines = {m: Timeline.load(conn, m) for m in self.match_ids}

    @cached_property
    def all_events(self) -> list[db.Row]:
        """Eventos sin rechazar, por partido, vídeo e instante."""
        return events_mod.load(self.conn, match_ids=self.match_ids)

    @cached_property
    def events(self) -> list[db.Row]:
        """Solo los que cuentan: confirmados, dentro de juego y fuera de repeticiones."""
        return [e for e in self.all_events if e["counts"]]

    @cached_property
    def sequences(self) -> list[db.Row]:
        """Las mismas secuencias que cuentan las métricas, con su reloj: guardadas o marcadas como Fase con inicio y fin."""
        found = []
        for m in self.matches:
            saved = db.rows(self.conn, "SELECT * FROM sequences WHERE match_id=?", (m["id"],))
            own = {"home": m["home_team_id"], "away": m["away_team_id"]}.get(m["own_side"])
            for s in sequences_of(saved, [e for e in self.events if e["match_id"] == m["id"]], own):
                found.append({**s, "clock": self.timelines[m["id"]].locate(s["asset_id"], s["t_start"]).as_dict()})
        return found

    def clips(self, ids: list[str]) -> list[db.Row]:
        """Clips que siguen existiendo, en el orden pedido y con su reloj."""
        found = {c["id"]: c for c in db.rows(self.conn, "SELECT * FROM clips WHERE id IN (SELECT value FROM json_each(?))", (ids,))}
        out = []
        for c in (found[i] for i in ids if i in found):
            timeline = self.timelines.get(c["match_id"]) or Timeline.load(self.conn, c["match_id"])
            out.append({**c, "clock": timeline.locate(c["asset_id"], c["t_start"]).as_dict()})
        return out

    @cached_property
    def recorded_min(self) -> dict[str, float]:
        """Minutos de juego grabados y observables de cada partido."""
        from ..metrics import engine

        return {m: engine.exposure(self.conn, m)["recorded_min"] for m in self.match_ids}


def tagged(source: Source, tag: str) -> tuple[list[db.Row], list[db.Row]]:
    """(eventos, secuencias) con una etiqueta, sin distinguir tildes ni mayúsculas.

    Un evento que está dentro de una secuencia con la misma etiqueta es la misma aparición y no se repite.
    """
    wanted = fold(tag)
    sequences = [s for s in source.sequences if wanted in map(fold, s["tags"])]
    events = [e for e in source.events if wanted in map(fold, e["tags"]) and not any(_inside(e, s) for s in sequences)]
    return events, sequences


def _inside(e: db.Row, s: db.Row) -> bool:
    return e["id"] in s["event_ids"] or (e["asset_id"] == s["asset_id"] and s["t_start"] <= e["t"] < s["t_end"])
