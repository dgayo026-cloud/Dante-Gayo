"""IDs estables, legibles y sin información personal."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime

_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"  # Crockford en minúsculas

PREFIX = {
    "projects": "prj", "teams": "tea", "players": "pla", "matches": "mat", "participations": "par",
    "video_assets": "vid", "periods": "per", "segments": "seg", "review_coverage": "cov",
    "taxonomies": "tax", "events": "evt", "event_links": "lnk", "event_sightings": "sig",
    "control_intervals": "ctl", "sequences": "seq", "analysis_runs": "run", "tracks": "trk",
    "identity_links": "idl", "calibrations": "cal", "review_items": "rev", "annotations": "ann",
    "clips": "clp", "collections": "col", "collection_items": "cit", "objectives": "obj",
    "rival_patterns": "pat", "reports": "rep", "exports": "exp", "jobs": "job", "change_groups": "chg",
    "catalog_sources": "src", "catalog_snapshots": "snp", "catalog_clubs": "clb", "catalog_groups": "grp", "catalog_entries": "ent",
    "catalog_fixtures": "fix", "catalog_team_links": "tel", "catalog_match_links": "mal", "player_merges": "mrg",
}


def new_id(table: str) -> str:
    return f"{PREFIX[table]}_{''.join(secrets.choice(_ALPHABET) for _ in range(14))}"


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
