from __future__ import annotations

import os
import tempfile
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from entrelineas import db
from entrelineas.api.app import create_app
from entrelineas.config import Settings


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    s = Settings(data_dir=tmp_path / "datos", import_dirs=(tmp_path / "importar",))
    s.ensure_dirs()
    (tmp_path / "importar").mkdir()
    conn = db.connect(s.db_path)
    db.migrate(conn)
    conn.close()
    return s


@pytest.fixture
def conn(settings: Settings):
    c = db.connect(settings.db_path)
    yield c
    c.close()


@pytest.fixture
def client(settings: Settings):
    with TestClient(create_app(settings), raise_server_exceptions=False) as c:
        yield c


@pytest.fixture(scope="session")
def synth_dir() -> Path:
    """Vídeos sintéticos compartidos entre sesiones de prueba. La clave del nombre incluye los parámetros."""
    path = Path(os.environ.get("ENTRELINEAS_SINTETICO", Path(tempfile.gettempdir()) / "entrelineas-sintetico"))
    path.mkdir(parents=True, exist_ok=True)
    return path


@pytest.fixture
def make(conn):
    """Atajos para sembrar la base sin pasar por la API ni por archivos de vídeo."""

    def project(**kw):
        return db.insert(conn, "projects", {"name": "Prueba", **kw})

    def team(project_id, name="Equipo", **kw):
        return db.insert(conn, "teams", {"project_id": project_id, "name": name, **kw})

    def player(project_id, name="Jugador", **kw):
        return db.insert(conn, "players", {"project_id": project_id, "name": name, **kw})

    def asset(match_id, duration=6000.0, **kw):
        return db.insert(conn, "video_assets", {
            "match_id": match_id, "filename": "prueba.mp4", "original_path": f"media/{match_id}/prueba.mp4", "status": "ready",
            "duration_s": duration, "width": 1280, "height": 720, "fps_avg": 25.0, "is_vfr": False, "n_frames": int(duration * 25), **kw})

    def match(project_id=None, *, periods=True, **kw):
        """Partido F11 con dos equipos, un vídeo de 100 min y dos partes: 1ª en 60–2760 s, 2ª en 3600–6300 s de vídeo."""
        pid = project_id or project()["id"]
        home, away = team(pid, "Local", is_own=True), team(pid, "Visitante")
        m = db.insert(conn, "matches", {"project_id": pid, "title": "Local – Visitante", "home_team_id": home["id"], "away_team_id": away["id"],
                                        "own_side": "home", "field_length_m": 105.0, "field_width_m": 68.0, "field_source": "declared", **kw})
        a = asset(m["id"], duration=6600.0)
        out = SimpleNamespace(project_id=pid, home=home, away=away, match=m, asset=a, h1=None, h2=None)
        if periods:
            out.h1 = db.insert(conn, "periods", {"match_id": m["id"], "kind": "H1", "name": "1ª parte", "ord": 1, "nominal_s": 2700, "clock_start_s": 0, "home_attacks": "right"})
            out.h2 = db.insert(conn, "periods", {"match_id": m["id"], "kind": "H2", "name": "2ª parte", "ord": 2, "nominal_s": 2700, "clock_start_s": 2700, "home_attacks": "left"})
            for p, a0 in ((out.h1, 60.0), (out.h2, 3600.0)):
                db.insert(conn, "segments", {"match_id": m["id"], "asset_id": a["id"], "period_id": p["id"], "kind": "play", "t_start": a0, "t_end": a0 + 2700, "period_start_s": 0.0})
        return out

    return SimpleNamespace(project=project, team=team, player=player, asset=asset, match=match)
