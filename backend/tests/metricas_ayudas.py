"""Atajos para sembrar partidos con cuentas hechas a mano en las pruebas de métricas.

En `make.match` la 1ª parte ocupa 60–2760 s de vídeo y la 2ª 3600–6300 s. `at(1, 10)` es el minuto 10 de la 1ª parte.
"""

from __future__ import annotations

from types import SimpleNamespace

import numpy as np

from entrelineas import db
from entrelineas.domain import events
from entrelineas.metrics import engine
from entrelineas.vision import samples


def at(half: int, minute: float) -> float:
    return (60.0 if half == 1 else 3600.0) + minute * 60


class Match:
    """Un partido sembrado, con su jugador principal y la forma corta de etiquetar, revisar y preguntar."""

    def __init__(self, conn, seeded: SimpleNamespace, player: db.Row, **participation):
        self.conn, self.s, self.player = conn, seeded, player
        self.id, self.asset = seeded.match["id"], seeded.asset["id"]
        self.home, self.away = seeded.home["id"], seeded.away["id"]
        if player["team_id"] in (self.home, self.away) or participation:
            db.insert(conn, "participations", {"match_id": self.id, "player_id": player["id"], "team_id": participation.pop("team_id", self.home), **participation})

    def tag(self, type_: str, t: float, outcome: str | None = None, *, who: str | None = "", team: str | None = None, xy: tuple | None = None, to: tuple | None = None,
            receiver: str | None = None, **data) -> db.Row:
        """Etiqueta por el mismo camino que la aplicación."""
        body = {"type": type_, "t": t, "asset_id": data.pop("asset_id", self.asset), "outcome": outcome, "attrs": data.pop("attrs", {}), **data}
        if team:
            body["team_id"] = team
        else:
            body["player_id"] = self.player["id"] if who == "" else who
        if xy:
            body |= {"field_x": xy[0], "field_y": xy[1]}
        if to:
            body |= {"field_end_x": to[0], "field_end_y": to[1]}
        if receiver:
            body["participants"] = [{"player_id": receiver, "role": "receiver"}]
        return events.create(self.conn, self.id, body)

    def review(self, a: float, b: float, *families: str, scope: str = "player", team: str | None = None, asset: str | None = None) -> db.Row:
        return db.insert(self.conn, "review_coverage", {"match_id": self.id, "asset_id": asset or self.asset, "scope": scope, "player_id": self.player["id"] if scope == "player" else None,
                                                        "team_id": team if scope == "team" else None, "families": list(families) or ["*"], "t_start": a, "t_end": b})

    def review_all(self, *families: str, **kw) -> None:
        self.review(at(1, 0), at(1, 45), *families, **kw)
        self.review(at(2, 0), at(2, 45), *families, **kw)

    def ask(self, *ids: str, **query):
        """Un MetricValue, o un dict por id si se piden varios."""
        if "team_id" not in query and not query.pop("everyone", False):
            query.setdefault("player_id", self.player["id"])
        found = {m["id"]: m for m in engine.compute(self.conn, {"match_ids": [self.id], "metric_ids": list(ids) or None, **query})["metrics"]}
        return found[ids[0]] if len(ids) == 1 else found


def match_with_player(conn, make, *, project_id=None, player=None, stints=None, minutes=None, role="midfielder", **match) -> Match:
    seeded = make.match(project_id, **match)
    player = player or make.player(seeded.project_id, "Pablo Soler", role=role, team_id=seeded.home["id"])
    extra = {"role": role, "minutes_declared": minutes}
    if stints is not None:
        extra["stints"] = [{"period_id": getattr(seeded, half)["id"], "start_s": a, "end_s": b, "role": None} for half, a, b in stints]
    return Match(conn, seeded, player, **extra)


FULL = (("h1", 0, None), ("h2", 0, None))     # jugó los 90


# ── Trayectorias ─────────────────────────────────────────────────────────────────────────────


def calibrate(m: Match, asset: str | None = None, a: float = 0.0, b: float = 6600.0) -> None:
    """Calibración estática en que la imagen es el campo visto desde arriba: (0, 0) y (1, 1) son dos esquinas opuestas."""
    length, width = m.s.match["field_length_m"], m.s.match["field_width_m"]
    db.insert(m.conn, "calibrations", {"match_id": m.id, "asset_id": asset or m.asset, "t_start": a, "t_end": b, "t_ref": a, "points": [], "status": "valid",
                                       "h": [[length, 0, 0], [0, width, 0], [0, 0, 1]], "field_length_m": length, "field_width_m": width})


def track(m: Match, t: np.ndarray, x: np.ndarray, y: np.ndarray, *, player: str | None = "", team: str | None = None, asset: str | None = None, cls: str = "player") -> None:
    """Pista con los pies en (x, y) metros del campo, a nombre de `player` si se da."""
    asset, player = asset or m.asset, m.player["id"] if player == "" else player
    length, width = m.s.match["field_length_m"], m.s.match["field_width_m"]
    run = db.one(m.conn, "SELECT * FROM analysis_runs WHERE asset_id=?", (asset,)) or db.insert(m.conn, "analysis_runs", {
        "match_id": m.id, "asset_id": asset, "kind": "tracking", "profile": "prueba", "config_hash": "x", "t_start": 0.0, "t_end": 6600.0, "status": "done", "is_active": True})
    row = db.insert(m.conn, "tracks", {"run_id": run["id"], "match_id": m.id, "asset_id": asset, "cls": cls, "t_start": float(t[0]), "t_end": float(t[-1]), "n": len(t), "team_id": team})
    w, h = .02, .05
    samples.write_track(m.conn, row["id"], samples.make_samples(t, np.c_[x / length - w / 2, y / width - h, np.full(len(t), w), np.full(len(t), h)], .9))
    if player:
        db.insert(m.conn, "identity_links", {"match_id": m.id, "asset_id": asset, "track_id": row["id"], "player_id": player, "t_start": float(t[0]), "t_end": float(t[-1]) + 1e-6})


def circle(t: np.ndarray, speed: float, radius: float = 20.0, centre: tuple[float, float] = (52.5, 34.0)) -> tuple[np.ndarray, np.ndarray]:
    angle = speed * (t - t[0]) / radius
    return centre[0] + radius * np.cos(angle), centre[1] + radius * np.sin(angle)
