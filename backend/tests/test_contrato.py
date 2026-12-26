"""Las rutas que usa la interfaz existen en la API, con el mismo método."""

from __future__ import annotations

import re
from pathlib import Path

from entrelineas.api.app import create_app

CLIENT = Path(__file__).resolve().parents[2] / "frontend" / "src" / "api" / "client.ts"
EXTRA = [("POST", "/matches/{}/assets"), ("GET", "/assets/{}/play"), ("GET", "/assets/{}/poster"), ("GET", "/assets/{}/sprite"), ("GET", "/assets/{}/frames"),
         ("GET", "/assets/{}/frame"), ("GET", "/matches/{}/events/export"), ("GET", "/matches/{}/stats.csv"), ("GET", "/exports/{}/file"), ("GET", "/backups/{}")]


def test_rutas_del_cliente_existen(settings):
    text = CLIENT.read_text(encoding="utf-8")
    wanted = {(m, re.sub(r"\$\{[^}]+\}", "{}", p)) for m, p in re.findall(r"http(?:<.*?>)?\('([A-Z]+)', `([^`]+)`", text)} | set(EXTRA)
    spec = create_app(settings).openapi()["paths"]
    have = {(m.upper(), re.sub(r"\{[^}]+\}", "{}", p.removeprefix("/api"))) for p, ops in spec.items() for m in ops}
    missing = sorted(wanted - have)
    assert len(wanted) > 100
    assert not missing, f"faltan {len(missing)} rutas: {missing}"
