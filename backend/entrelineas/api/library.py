"""Biblioteca: proyectos, equipos, jugadores, partidos y quién jugó cada uno."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field

from .. import db, journal
from ..domain import matches, people, sharing
from ..domain.text import matches_words
from ..errors import AppError, Conflict
from .deps import Cfg, Conn, Read

router = APIRouter(tags=["biblioteca"])
Role = Literal["goalkeeper", "centre_back", "full_back", "midfielder", "winger", "forward", "other"]
Side = Literal["home", "away"]


class Patch(BaseModel):
    """Edición parcial: solo cuenta lo que llega. Un null en un campo obligatorio se toma como «sin cambios»."""

    def given(self, *nullable: str) -> dict[str, Any]:
        return {k: v for k, v in self.model_dump(include=self.model_fields_set).items() if v is not None or k in nullable}


# ── Proyectos ────────────────────────────────────────────────────────────────────────────────


class ProjectPatch(Patch):
    name: str | None = Field(None, min_length=1)
    notes: str | None = None
    settings: dict[str, Any] | None = None


class NewProject(ProjectPatch):
    name: str = Field(min_length=1)


@router.get("/projects")
def list_projects(conn: Conn) -> list[dict]:
    with db.tx(conn):
        found = db.rows(conn, "SELECT * FROM projects ORDER BY created_at, id")
        return found or [db.insert(conn, "projects", {"name": "Mi fútbol"})]


@router.post("/projects", status_code=201)
def create_project(conn: Conn, body: NewProject) -> dict:
    return db.insert(conn, "projects", _project_settings(body.given(), {}))


@router.patch("/projects/{project_id}")
def update_project(conn: Conn, project_id: str, body: ProjectPatch) -> dict:
    with db.tx(conn):
        old = db.get(conn, "projects", project_id)
        new = db.update(conn, "projects", project_id, _project_settings(body.given(), old["settings"]))
        if (old["settings"] or {}).get("criteria") != (new["settings"] or {}).get("criteria"):
            from ..vision import calibration

            calibration.reassess(conn, project_id)
        return new


def _project_settings(data: dict, old: dict) -> dict:
    """Los ajustes se fusionan por apartados, para que guardar los atajos no borre los criterios."""
    if "settings" in data:
        merged = {k: v for k, v in {**old, **data["settings"]}.items() if v is not None}
        if merged.get("criteria"):
            from ..metrics import criteria

            merged["criteria"] = criteria.validate(merged["criteria"])
        data["settings"] = merged
    return data


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(conn: Conn, cfg: Cfg, project_id: str) -> None:
    sharing.delete_project(conn, cfg, project_id)


# ── Equipos ──────────────────────────────────────────────────────────────────────────────────


class TeamPatch(Patch):
    name: str | None = Field(None, min_length=1)
    short_name: str | None = None
    color_primary: str | None = None
    color_secondary: str | None = None
    is_own: bool | None = None
    notes: str | None = None


class NewTeam(TeamPatch):
    project_id: str
    name: str = Field(min_length=1)


TEAM_NULLABLE = ("color_primary", "color_secondary")


def _team(conn, team_id: str) -> dict:
    db.get(conn, "teams", team_id)
    return db.one(conn, f"{matches.TEAMS_SQL} WHERE t.id=?", (team_id,))


@router.get("/teams")
def list_teams(conn: Read, project_id: str) -> list[dict]:
    db.get(conn, "projects", project_id)
    return db.rows(conn, f"{matches.TEAMS_SQL} WHERE t.project_id=? ORDER BY t.is_own DESC, t.name", (project_id,))


@router.post("/teams", status_code=201)
def create_team(conn: Conn, body: NewTeam) -> dict:
    db.get(conn, "projects", body.project_id)
    return _team(conn, db.insert(conn, "teams", body.given(*TEAM_NULLABLE))["id"])


@router.patch("/teams/{team_id}")
def update_team(conn: Conn, team_id: str, body: TeamPatch) -> dict:
    db.get(conn, "teams", team_id)
    db.update(conn, "teams", team_id, body.given(*TEAM_NULLABLE))
    return _team(conn, team_id)


@router.delete("/teams/{team_id}", status_code=204)
def delete_team(conn: Conn, team_id: str, force: bool = False) -> None:
    n = _team(conn, team_id)["n_matches"]
    if n and not force:
        raise Conflict("equipo_en_uso", f"Este equipo sale en {n} {'partido' if n == 1 else 'partidos'}. Cámbialo antes en ellos para no perder a quién pertenece cada acción.", {"n_matches": n})
    with db.tx(conn):
        used = db.rows(conn, "SELECT id FROM matches WHERE ? IN (home_team_id, away_team_id)", (team_id,))
        db.delete(conn, "teams", team_id)
        for m in used:
            journal.bump(conn, m["id"])


# ── Jugadores ────────────────────────────────────────────────────────────────────────────────


class PlayerPatch(Patch):
    team_id: str | None = None
    name: str | None = Field(None, min_length=1)
    default_number: int | None = Field(None, ge=0, le=999)
    role: Role | None = None
    position_label: str | None = None
    dominant_foot: Literal["left", "right", "both"] | None = None
    is_me: bool | None = None
    notes: str | None = None


class NewPlayer(PlayerPatch):
    project_id: str
    name: str = Field(min_length=1)


PLAYER_NULLABLE = ("team_id", "default_number", "role", "dominant_foot")
PLAYERS_SQL = people.PLAYERS_SQL


def _save_player(conn, project_id: str, player_id: str | None, data: dict) -> dict:
    with db.tx(conn):
        if data.get("team_id") and db.get(conn, "teams", data["team_id"])["project_id"] != project_id:
            raise AppError("otro_proyecto", "Ese equipo es de otro proyecto.", status=422)
        if data.get("is_me"):  # «yo» es una sola persona por proyecto
            conn.execute("UPDATE players SET is_me=0 WHERE project_id=? AND is_me=1", (project_id,))
        if player_id:
            people.update(conn, db.get(conn, "players", player_id), data)      # los partidos anteriores conservan los datos de entonces
        else:
            player_id = db.insert(conn, "players", data)["id"]
        return people.view(conn, player_id)


@router.get("/players")
def list_players(conn: Read, project_id: str, team_id: str | None = None, q: str | None = None) -> list[dict]:
    db.get(conn, "projects", project_id)
    found = db.rows(conn, f"{PLAYERS_SQL} WHERE p.project_id=:project AND (:team IS NULL OR p.team_id=:team) ORDER BY p.is_me DESC, p.name, p.default_number",
                    {"project": project_id, "team": team_id})
    return [p for p in found if matches_words(q, p["name"], p["position_label"], p["team_name"], p["default_number"])] if q else found


@router.post("/players", status_code=201)
def create_player(conn: Conn, body: NewPlayer) -> dict:
    db.get(conn, "projects", body.project_id)
    return _save_player(conn, body.project_id, None, body.given(*PLAYER_NULLABLE))


@router.patch("/players/{player_id}")
def update_player(conn: Conn, player_id: str, body: PlayerPatch) -> dict:
    return _save_player(conn, db.get(conn, "players", player_id)["project_id"], player_id, body.given(*PLAYER_NULLABLE))


@router.delete("/players/{player_id}", status_code=204)
def delete_player(conn: Conn, player_id: str, force: bool = False) -> None:
    db.get(conn, "players", player_id)
    n = db.one(conn, "SELECT count(*) AS n FROM events WHERE player_id=?", (player_id,))["n"]
    if n and not force:
        raise Conflict("jugador_en_uso", f"Este jugador tiene {n} {'evento' if n == 1 else 'eventos'}. Si lo borras, esas acciones se quedan sin protagonista.", {"n_events": n})
    with db.tx(conn):
        used = db.rows(conn, """SELECT match_id FROM events WHERE player_id=:p UNION SELECT match_id FROM participations WHERE player_id=:p
            UNION SELECT match_id FROM identity_links WHERE player_id=:p""", {"p": player_id})
        # Como participante secundario solo consta dentro de una lista: se quita también de ahí.
        for e in db.rows(conn, "SELECT id, participants FROM events WHERE EXISTS (SELECT 1 FROM json_each(participants) WHERE json_extract(value,'$.player_id')=?)", (player_id,)):
            db.update(conn, "events", e["id"], {"participants": [x for x in e["participants"] if x["player_id"] != player_id]})
        db.delete(conn, "players", player_id)
        for m in used:
            journal.bump(conn, m["match_id"])


# ── Partidos ─────────────────────────────────────────────────────────────────────────────────


class Kit(BaseModel):
    shirt: str | None = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")
    keeper: str | None = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")


class Kits(BaseModel):
    home: Kit = Kit()
    away: Kit = Kit()


class MatchPatch(Patch):
    kind: Literal["match", "training", "free"] | None = None
    title: str | None = None
    date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    season: str | None = None
    competition: str | None = None
    competition_kind: Literal["", "league", "cup", "friendly"] | None = None
    group_name: str | None = None
    matchday: int | None = Field(None, ge=0, le=999)
    reference_url: str | None = Field(None, max_length=2000, pattern=r"^(?i)(https?://\S+)?$")     # se abre con un clic: nada de `javascript:` ni `file:`
    kits: Kits | None = None
    venue: str | None = None
    format: Literal["F11", "F7", "sala", "custom"] | None = None
    field_length_m: float | None = Field(None, gt=5, le=150)
    field_width_m: float | None = Field(None, gt=5, le=120)
    field_source: Literal["default", "declared", "measured"] | None = None
    home_team_id: str | None = None
    away_team_id: str | None = None
    home_team_name: str | None = None
    away_team_name: str | None = None
    own_side: Side | None = None
    score_home: int | None = Field(None, ge=0)
    score_away: int | None = Field(None, ge=0)
    main_player_id: str | None = None
    camera_kind: Literal["", "stand_fixed", "stand_pan", "phone", "broadcast", "drone", "other"] | None = None
    starts_off_camera: bool | None = None
    clock_convention: Literal["continuous", "per_period"] | None = None
    tags: list[str] | None = None
    notes: str | None = None
    review_state: Literal["open", "ready"] | None = None


class NewMatch(MatchPatch):
    project_id: str
    title: str


MATCH_NULLABLE = ("date", "field_length_m", "field_width_m", "home_team_id", "away_team_id", "own_side", "score_home", "score_away", "main_player_id", "matchday")


DAY = r"^\d{4}-\d{2}-\d{2}$"


class MatchFilters(BaseModel):
    # Un filtro mal escrito tiene que fallar: ignorarlo enseñaría todos los partidos como si estuvieran filtrados.
    model_config = ConfigDict(extra="forbid")

    project_id: str | None = None
    season: str | None = None
    team_id: str | None = None
    rival_id: str | None = None
    player_id: str | None = None
    tag: str | None = None
    status: str | None = None
    kind: str | None = None                 # partido, entrenamiento o vídeo suelto
    q: str | None = None
    competition: str | None = None
    group: str | None = None
    competition_kind: Literal["league", "cup", "friendly"] | None = None
    date_from: str | None = Field(None, alias="from", pattern=DAY)
    date_to: str | None = Field(None, alias="to", pattern=DAY)
    format: Literal["F11", "F7", "sala", "custom"] | None = None


@router.get("/matches")
def list_matches(conn: Read, filters: Annotated[MatchFilters, Query()]) -> list[dict]:
    return matches.search(conn, **filters.model_dump())


@router.post("/matches", status_code=201)
def create_match(conn: Conn, body: NewMatch) -> dict:
    return matches.detail(conn, matches.create(conn, body.given(*MATCH_NULLABLE)))


@router.get("/matches/{match_id}")
def get_match(conn: Read, match_id: str) -> dict:
    return matches.detail(conn, match_id)


@router.patch("/matches/{match_id}")
def update_match(conn: Conn, match_id: str, body: MatchPatch) -> dict:
    given = body.given(*MATCH_NULLABLE)
    kits = given.pop("kits", None)
    matches.update(conn, match_id, given)
    if kits is not None:        # recoloca lo ya analizado, y se puede deshacer
        from ..vision import shirts

        shirts.set_kits(conn, match_id, kits)
    if {"field_length_m", "field_width_m", "format"} & set(given):   # las posiciones se miden sobre estas dimensiones
        from ..domain import locations

        locations.refresh(conn, match_id)
    return matches.detail(conn, match_id)


@router.delete("/matches/{match_id}", status_code=204)
def delete_match(conn: Conn, cfg: Cfg, match_id: str) -> None:
    sharing.delete_match(conn, cfg, match_id)


# ── Participaciones ──────────────────────────────────────────────────────────────────────────


class Stint(BaseModel):
    period_id: str
    start_s: float
    end_s: float | None = None
    role: Role | None = None
    number: int | None = Field(None, ge=0, le=999)


class ParticipationPatch(Patch):
    team_id: str | None = None
    number: int | None = None
    role: Role | None = None
    position_label: str | None = None
    starter: bool | None = None
    played: bool | None = None
    minutes_declared: float | None = None
    stints: list[Stint] | None = None
    notes: str | None = None


class NewParticipation(ParticipationPatch):
    player_id: str | None = None
    player_name: str | None = None


PARTICIPATION_NULLABLE = ("team_id", "number", "role", "starter", "played", "minutes_declared")


@router.post("/matches/{match_id}/participations", status_code=201)
def add_participation(conn: Conn, match_id: str, body: NewParticipation) -> dict:
    return matches.add_participation(conn, match_id, body.given())


@router.patch("/participations/{participation_id}")
def update_participation(conn: Conn, participation_id: str, body: ParticipationPatch) -> dict:
    return matches.update_participation(conn, participation_id, body.given(*PARTICIPATION_NULLABLE))


@router.delete("/participations/{participation_id}", status_code=204)
def delete_participation(conn: Conn, participation_id: str) -> None:
    row = db.get(conn, "participations", participation_id)
    with journal.change(conn, row["match_id"], "Quitar jugador del partido") as ch:
        ch.delete("participations", participation_id)
