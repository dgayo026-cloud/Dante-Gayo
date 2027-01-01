"""Vida de un informe: crear, editar el texto, recalcular y exportar.

* Un informe sin exportar se recalcula en su sitio. Uno exportado no se toca: el recálculo crea la versión siguiente
  de la misma serie, y tanto la fila como el archivo anterior quedan como estaban.
* Los textos editados se guardan aparte del contenido calculado, por frase o sección. Al recalcular pasan a la versión
  nueva los de frases que siguen existiendo. Si el texto calculado de una de esas frases cambió, su clave se anota en
  `params.review_edits`: la persona decide si su redacción sigue siendo cierta.
"""

from __future__ import annotations

import hashlib
import os
import sqlite3
from typing import Any

from .. import db
from ..config import Settings
from ..domain.text import slug
from ..errors import AppError, Conflict
from ..ids import new_id, now_iso
from ..metrics import criteria
from . import build, patterns, render

# ── Vistas ───────────────────────────────────────────────────────────────────────────────────


def view(conn: sqlite3.Connection, row: db.Row) -> dict[str, Any]:
    """Report de types.ts."""
    versions = db.rows(conn, "SELECT id, version, created_at FROM reports WHERE series_id=? ORDER BY version DESC", (row["series_id"],))
    return {**row, "stale": is_stale(conn, row), "versions": versions}


def is_stale(conn: sqlite3.Connection, row: db.Row) -> bool:
    """¿Han cambiado los datos, los criterios o los patrones con los que se calculó?"""
    revisions = _revisions(conn, row["match_ids"])
    if revisions != row["source_revisions"] and _fingerprint(conn, row["match_ids"]) != row["params"].get("source_data"):
        return True
    if criteria.for_project(conn, row["project_id"])["version"] != row["content"]["criteria_version"]:
        return True
    return row["kind"] == "rival" and row["params"].get("source_patterns") != patterns.fingerprint(conn, row["team_id"])


# De dónde salen las cifras y las frases. La revisión del partido sube también con lo que no las mueve: un dibujo, una nota, un asunto aplazado.
_SOURCES = ("matches", "video_assets", "periods", "segments", "participations", "events", "review_coverage", "control_intervals", "sequences", "identity_links",
            "calibrations", "analysis_runs", "tracks")
_APART = {"notes", "revision", "review_state", "created_at", "updated_at", "updated_by",     # quién lo tocó por última vez cambia con una nota
          "competition_kind", "group_name", "matchday", "reference_url", "auto_start_s", "implied"}
# Columnas que llegaron después y sí pueden mover una cifra. Vacías no cuentan: actualizar la aplicación no caduca los informes de antes.
_LATER = {"kits", "played"}
_ASSET = ("id", "ord", "origin", "duration_s", "usable_until_s", "sync_ref_asset_id", "sync_offset_s", "sync_drift")     # lo demás es del archivo, no del partido


def _fingerprint(conn: sqlite3.Connection, match_ids: list[str]) -> dict[str, str]:
    """Huella por partido de los datos que lee un informe. Solo se compara si la revisión ha cambiado."""
    def table(name: str, where: str, value: str) -> bytes:
        columns = _ASSET if name == "video_assets" else [r["name"] for r in conn.execute(f"PRAGMA table_info({name})") if r["name"] not in _APART]
        row = " || ".join([f"json_array({', '.join(c for c in columns if c not in _LATER)})",
                           *(f"CASE WHEN coalesce({c}, '') IN ('', '{{}}') THEN '' ELSE json_quote({c}) END" for c in columns if c in _LATER)])
        return "\n".join(r["row"] for r in conn.execute(f"SELECT {row} AS row FROM {name} WHERE {where} ORDER BY id", (value,))).encode()

    out = {}
    apart = {"matches": "id=?1", "teams": "id IN (SELECT home_team_id FROM matches WHERE id=?1 UNION SELECT away_team_id FROM matches WHERE id=?1)",
             "players": "id IN (SELECT player_id FROM participations WHERE match_id=?1)"}
    for m in match_ids:
        if db.find(conn, "matches", m):
            out[m] = hashlib.sha256(b"\0".join(table(name, apart.get(name, "match_id=?1"), m) for name in (*_SOURCES, "teams", "players"))).hexdigest()
    return out


def _revisions(conn: sqlite3.Connection, match_ids: list[str]) -> dict[str, int]:
    return {m: r["revision"] for m in match_ids if (r := db.one(conn, "SELECT revision FROM matches WHERE id=?", (m,)))}


def listing(conn: sqlite3.Connection, project_id: str, *, match_id: str | None = None, player_id: str | None = None, kind: str | None = None) -> list[dict[str, Any]]:
    """La última versión de cada serie; las demás van en `versions`."""
    rows = db.rows(conn, """
        SELECT * FROM reports r WHERE project_id=:project AND version=(SELECT max(version) FROM reports WHERE series_id=r.series_id)
          AND (:match IS NULL OR EXISTS (SELECT 1 FROM json_each(r.match_ids) WHERE value=:match))
          AND (:player IS NULL OR player_id=:player) AND (:kind IS NULL OR kind=:kind)
        ORDER BY updated_at DESC""", {"project": project_id, "match": match_id, "player": player_id, "kind": kind})
    return [view(conn, r) for r in rows]


# ── Crear y recalcular ───────────────────────────────────────────────────────────────────────


def create(conn: sqlite3.Connection, project_id: str, kind: str, match_ids: list[str], *,
           player_id: str | None = None, team_id: str | None = None, title: str | None = None) -> dict[str, Any]:
    db.get(conn, "projects", project_id)
    match_ids = list(dict.fromkeys(match_ids))
    matches = [db.get(conn, "matches", m) for m in match_ids]
    if any(m["project_id"] != project_id for m in matches):
        raise AppError("partido_de_otro_proyecto", "Alguno de los partidos elegidos es de otro proyecto.")
    if not matches:
        raise AppError("sin_partidos", "Elige al menos un partido para el informe.")
    if kind == "individual":
        player_id = player_id or _only({m["main_player_id"] for m in matches})
        if player_id is None:
            raise AppError("falta_jugador", "Elige de qué jugador es el informe.")
        if db.get(conn, "players", player_id)["project_id"] != project_id:
            raise AppError("jugador_de_otro_proyecto", "Ese jugador es de otro proyecto.")
    else:
        player_id = None
        team_id = team_id or (build.own_team(conn, matches) if kind == "team" else None)
        if team_id is None:
            raise AppError("falta_equipo", "Elige de qué equipo es el informe.")
        if any(team_id not in (m["home_team_id"], m["away_team_id"]) for m in matches):
            raise AppError("equipo_ajeno", f"{db.get(conn, 'teams', team_id)['name']} no juega en todos los partidos elegidos.")
    subject = db.get(conn, "players", player_id)["name"] if player_id else db.get(conn, "teams", team_id)["name"]
    where = matches[0]["title"] if len(matches) == 1 else f"{len(matches)} partidos"
    row = {"project_id": project_id, "kind": kind, "match_ids": match_ids, "player_id": player_id, "team_id": team_id,
           "title": (title or "").strip() or f"{subject} · {where}", "edits": {}, "params": {}}
    with db.tx(conn):
        new = db.insert(conn, "reports", {**row, "series_id": new_id("reports"), "version": 1, **_calculate(conn, row)})
    return view(conn, new)


def _only(values: set[str | None]) -> str | None:
    values = values - {None}
    return values.pop() if len(values) == 1 else None


def _calculate(conn: sqlite3.Connection, row: db.Row) -> db.Row:
    """Columnas que dependen de los datos actuales."""
    params = {k: v for k, v in row["params"].items() if k not in ("source_patterns", "review_edits")} | {"source_data": _fingerprint(conn, row["match_ids"])}
    if row["kind"] == "rival":
        params["source_patterns"] = patterns.fingerprint(conn, row["team_id"])
    return {"content": build.build(conn, row["kind"], row["match_ids"], row["player_id"], row["team_id"]),
            "source_revisions": _revisions(conn, row["match_ids"]), "params": params}


def recalculate(conn: sqlite3.Connection, report_id: str) -> dict[str, Any]:
    with db.tx(conn):
        old = db.get(conn, "reports", report_id)
        alive = [m for m in old["match_ids"] if db.find(conn, "matches", m)]
        if not alive:
            raise Conflict("sin_partidos", "Los partidos de este informe se han borrado, así que no se puede recalcular. La versión guardada sigue disponible.")
        subject = old["player_id"] if old["kind"] == "individual" else old["team_id"]
        if subject is None:
            who = "El jugador" if old["kind"] == "individual" else "El equipo"
            raise Conflict("sin_protagonista", f"{who} de este informe ya no existe, así que no se puede recalcular. La versión guardada sigue disponible.")
        base = {**old, "match_ids": alive}
        fresh = _calculate(conn, base)
        fresh["edits"], fresh["params"]["review_edits"] = carry_edits(old, fresh["content"])
        if not old["exported"]:
            row = db.update(conn, "reports", report_id, {"match_ids": alive, **fresh})
        else:
            last = db.one(conn, "SELECT max(version) AS v FROM reports WHERE series_id=?", (old["series_id"],))["v"]
            keep = ("series_id", "project_id", "kind", "title", "player_id", "team_id")
            row = db.insert(conn, "reports", {**{k: old[k] for k in keep}, "match_ids": alive, "version": last + 1, "exported": False, **fresh})
        return view(conn, row)


# ── Textos editados ──────────────────────────────────────────────────────────────────────────


def texts(content: dict[str, Any]) -> dict[str, str]:
    """Todo lo editable de un contenido y su texto calculado: {"statement:<id>": …, "section:<id>": …}.

    Una sección sin texto propio admite un comentario de la persona, que se imprime bajo su título.
    """
    out = {}
    for section in content["sections"]:
        out[f"section:{section['id']}"] = section.get("text") or ""
        out.update({f"statement:{s['id']}": s["text"] for s in section.get("statements") or []})
    return out


def carry_edits(old: db.Row, content: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """(textos que siguen teniendo frase, claves cuyo dato calculado ha cambiado desde la edición)."""
    before, now = texts(old["content"]), texts(content)
    edits = {k: v for k, v in old["edits"].items() if k in now}
    hidden = [k for k in old["edits"].get("hidden") or [] if k in now]
    changed = {k for k in edits if before.get(k) != now[k]} | {k for k in old["params"].get("review_edits") or [] if k in edits}
    if hidden:
        edits["hidden"] = hidden
    return edits, sorted(changed)


def patch(conn: sqlite3.Connection, report_id: str, *, title: str | None = None, edits: dict[str, Any] | None = None) -> dict[str, Any]:
    with db.tx(conn):
        row = db.get(conn, "reports", report_id)
        new: db.Row = {}
        if title is not None:
            if not title.strip():
                raise AppError("titulo_vacio", "El informe necesita un título.")
            new["title"] = title.strip()
        if edits is not None:
            editable = texts(row["content"])
            unknown = [k for k in edits if k != "hidden" and k not in editable]
            if unknown:
                raise AppError("texto_desconocido", "Ese texto ya no está en el informe. Vuelve a abrirlo y repite el cambio.", unknown, status=409)
            if any(not isinstance(v, str) for k, v in edits.items() if k != "hidden") or not isinstance(edits.get("hidden", []), list):
                raise AppError("texto_no_valido", "Los textos editados tienen que ser texto.")
            # Un texto igual al calculado o vacío no es una edición: se vuelve al original.
            new["edits"] = {k: v for k, v in edits.items() if k == "hidden" and v or k != "hidden" and v.strip() and v != editable[k]}
            pending = [k for k in row["params"].get("review_edits") or [] if new["edits"].get(k) == row["edits"].get(k)]
            new["params"] = {**row["params"], "review_edits": pending}
        return view(conn, db.update(conn, "reports", report_id, new))


# ── Exportar ─────────────────────────────────────────────────────────────────────────────────


def export(conn: sqlite3.Connection, settings: Settings, report_id: str, base_url: str = "") -> dict[str, Any]:
    """Escribe el informe como HTML imprimible en la carpeta de exportaciones y lo registra."""
    report = view(conn, db.get(conn, "reports", report_id))
    only = report["match_ids"][0] if len(report["match_ids"]) == 1 else None
    export_id = new_id("exports")
    relative = f"{settings.exports_dir.name}/{_file_name(report, export_id)}"
    data = render.to_html(conn, report, base_url=base_url).encode("utf-8")
    target, tmp = settings.data_dir / relative, settings.tmp_dir / f"{export_id}.html"
    tmp.write_bytes(data)
    os.replace(tmp, target)
    try:
        with db.tx(conn):
            row = db.insert(conn, "exports", {
                "id": export_id, "project_id": report["project_id"], "match_id": only if only and db.find(conn, "matches", only) else None,
                "kind": "report_html", "title": report["title"], "status": "done", "path": relative, "size_bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(), "source_revisions": report["source_revisions"],
                "params": {"report_id": report_id, "version": report["version"], "exported_at": now_iso()}})
            conn.execute("UPDATE reports SET exported=1 WHERE id=?", (report_id,))
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    return row


def _file_name(report: dict[str, Any], export_id: str) -> str:
    name = slug(f"informe {report['title']}").replace("_", "-")[:60].strip("-")
    return f"{name}-v{report['version']}-{export_id[-6:]}.html"
