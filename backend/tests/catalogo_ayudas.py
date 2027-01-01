"""Un calendario pequeño e inventado para las pruebas: cuatro equipos, dos de ellos con «Juvenil A»."""

from __future__ import annotations

import json
from pathlib import Path

from entrelineas import db
from entrelineas.domain import catalog, catalog_import

SAMPLE = Path(__file__).resolve().parents[2] / "docs" / "ejemplos"
HEAD = {"proveedor": "sintetico-pruebas", "nombre_proveedor": "Pruebas (sintético)", "version_foto": "1", "consultado_el": "2026-12-01", "sintetico": True}


def match(home: str = "C.E. Cabrils", away: str = "C.F. Vallserena", day: int = 1, date: str | None = "2026-10-03", **extra) -> dict:
    """Un encuentro del Juvenil. `home` y `away` son clubes; el equipo se llama «Juvenil A» salvo que se diga."""
    return {
        "temporada": "2026-27",
        "rama": "Mixt",
        "disciplina": "F11",
        "competicion_original": "Lliga Juvenil (sintètica)",
        "tipo_competicion": "liga",
        "categoria": "Juvenil",
        "division": "Primera",
        "grupo": "Grup 1",
        "jornada": day,
        "fecha": date,
        "hora": "18:00",
        "club_local": home,
        "equipo_local": "Juvenil A",
        "club_visitante": away,
        "equipo_visitante": "Juvenil A",
        "campo": "Camp Municipal",
        **extra,
    }


def file(*matches: dict, **head) -> str:
    return json.dumps({**HEAD, **head, "encuentros": list(matches)}, ensure_ascii=False)


def load(conn, *matches: dict, skip_invalid: bool = False, **head) -> dict:
    return catalog_import.run(conn, "calendario.json", file(*matches, **head), skip_invalid=skip_invalid)


def fixture(conn, project_id: str, **query) -> dict:
    """El único encuentro que cumple la consulta, con la forma de la API."""
    found = catalog.fixtures(conn, project_id, **query)["fixtures"]
    assert len(found) == 1, found
    return found[0]


def entry(conn, project_id: str, q: str) -> dict:
    found = catalog.entries(conn, project_id, {}, q=q)["entries"]
    assert len(found) == 1, [(e["club_name"], e["name"]) for e in found]
    return found[0]


CATALOG = (
    "catalog_sources",
    "catalog_clubs",
    "catalog_groups",
    "catalog_entries",
    "catalog_fixtures",
    "catalog_snapshots",
    "catalog_team_links",
    "catalog_match_links",
)


def dump(conn, *tables: str) -> dict:
    return {t: db.rows(conn, f"SELECT * FROM {t} ORDER BY id") for t in tables or CATALOG}
