"""Patrones de rival: observaciones guardadas por la persona, con la frecuencia calculada desde su etiqueta.

Frecuencia = apariciones de la etiqueta en eventos y secuencias confirmados de los partidos observados de ese equipo.
Sin etiqueta no hay nada que contar, así que se cuentan los clips de ejemplo enlazados al patrón.
"""

from __future__ import annotations

import sqlite3
from typing import Any, NamedTuple

from .. import db
from ..errors import AppError
from .refs import PHASES, Ref, clip_ref, event_refs, sequence_ref
from .source import Source, tagged


class Observed(NamedTuple):
    """Apariciones de un patrón en un conjunto de partidos."""

    refs: list[Ref]
    match_ids: list[str]            # partidos en los que aparece


def observe(source: Source, pattern: db.Row) -> Observed:
    if pattern["tag"]:
        events, sequences = tagged(source, pattern["tag"])
        found, refs = [*sequences, *events], [*map(sequence_ref, sequences), *event_refs(events)]
    else:
        found = [c for c in source.clips(pattern["clip_ids"]) if c["match_id"] in source.titles]
        refs = [clip_ref(c, f"{c['clock']['label']} · {c['title']}") for c in found]
    order = {m: i for i, m in enumerate(source.match_ids)}
    refs.sort(key=lambda r: (order[r["match_id"]], r["asset_id"] or "", r["t"]))
    return Observed(refs, sorted({x["match_id"] for x in found}, key=order.get))


def of_team(conn: sqlite3.Connection, team_id: str) -> list[db.Row]:
    return db.rows(conn, "SELECT * FROM rival_patterns WHERE team_id=? ORDER BY created_at, id", (team_id,))


def fingerprint(conn: sqlite3.Connection, team_id: str | None) -> dict[str, str]:
    """Para saber si los patrones han cambiado desde que se calculó un informe."""
    return {p["id"]: p["updated_at"] for p in of_team(conn, team_id or "")}


def observed_matches(conn: sqlite3.Connection, team_id: str) -> list[str]:
    """Partidos en los que juega el equipo, del más antiguo al más reciente."""
    return [r["id"] for r in db.rows(conn, "SELECT id FROM matches WHERE home_team_id=? OR away_team_id=? ORDER BY date, created_at, id", (team_id, team_id))]


def views(conn: sqlite3.Connection, team_id: str, patterns: list[db.Row] | None = None) -> list[dict[str, Any]]:
    """RivalPattern de types.ts. Un partido sin vídeo con juego marcado no está observado."""
    db.get(conn, "teams", team_id)
    patterns = of_team(conn, team_id) if patterns is None else patterns
    match_ids = observed_matches(conn, team_id)
    source = Source(conn, match_ids) if match_ids else None
    minutes = [m for m in source.recorded_min.values() if m > 0] if source else []
    out = []
    for p in patterns:
        seen = observe(source, p) if source else Observed([], [])
        out.append({**p, "clip_ids": _alive(conn, p["clip_ids"]), "counter_clip_ids": _alive(conn, p["counter_clip_ids"]),
                    "frequency": len(seen.refs), "n_matches": len(seen.match_ids), "matches_observed": len(minutes), "observed_min": sum(minutes)})
    return out


def _alive(conn: sqlite3.Connection, clip_ids: list[str]) -> list[str]:
    found = {r["id"] for r in db.rows(conn, "SELECT id FROM clips WHERE id IN (SELECT value FROM json_each(?))", (clip_ids,))}
    return [c for c in clip_ids if c in found]


def check_clips(conn: sqlite3.Connection, project_id: str, clip_ids: list[str]) -> list[str]:
    """Los clips existen y son de este proyecto. Sin repetidos."""
    clip_ids = list(dict.fromkeys(clip_ids))
    found = {r["id"] for r in db.rows(conn, """SELECT c.id FROM clips c JOIN matches m ON m.id=c.match_id
        WHERE m.project_id=? AND c.id IN (SELECT value FROM json_each(?))""", (project_id, clip_ids))}
    if missing := [c for c in clip_ids if c not in found]:
        raise AppError("clip_desconocido", "Alguno de los clips elegidos ya no existe o es de otro proyecto.", missing)
    return clip_ids


def check_phase(phase: str | None) -> str | None:
    if phase and phase not in PHASES:
        raise AppError("fase_desconocida", f"No existe la fase «{phase}».", {"opciones": list(PHASES)})
    return phase or None
