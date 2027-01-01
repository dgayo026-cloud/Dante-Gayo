"""Salud, formatos, equipo y trabajos."""

from __future__ import annotations

import time

from entrelineas import db
from entrelineas.errors import PROGRAM
from entrelineas.jobs import core

OLD = "2020-01-01T00:00:00.000Z"


def test_salud_de_los_procesos(client, conn, make):
    def workers():
        r = client.get("/api/health").json()
        assert r["ok"] and r["schema"] >= 1 and r["free_gb"] > 0
        return {w["lane"]: (w["alive"], w["busy"]) for w in r["workers"]}

    mid = make.match().match["id"]
    idle = dict.fromkeys(core.LANES, (True, False))
    assert workers() == idle
    job = db.insert(conn, "jobs", {"kind": "tracking", "match_id": mid, "status": "queued"})["id"]
    assert workers()["analysis"] == (True, False), "recién encolado: aún no ha dado tiempo"
    conn.execute("UPDATE jobs SET updated_at=? WHERE id=?", (OLD, job))
    assert workers() == idle | {"analysis": (False, False)}, "nadie lo recoge: el proceso está parado"
    first = db.insert(conn, "jobs", {"kind": "ingest", "match_id": mid, "status": "running", "heartbeat_at": time.time()})["id"]
    conn.execute("UPDATE jobs SET depends_on=? WHERE id=?", (first, job))
    assert workers() == idle | {"media": (True, True)}, "esperar a otro trabajo no es estar parado"
    db.update(conn, "jobs", first, {"heartbeat_at": time.time() - 600})
    assert workers()["media"][1] is False


def test_formatos(client):
    formats = {f["id"]: f for f in client.get("/api/meta/formats").json()}
    assert set(formats) == {"F11", "F7", "sala", "custom"}
    assert formats["F11"]["length_m"] == 105 and formats["F11"]["periods"][1][0] == "H2"


def test_equipo(client):
    r = client.get("/api/meta/hardware")
    assert r.status_code == 200 and {"providers", "cpu_count", "memory_gb", "platform", "models", "profiles"} <= set(r.json())


def test_trabajos(client, conn, make):
    m = make.match()
    mid = m.match["id"]
    a = db.insert(conn, "jobs", {"kind": "tracking", "match_id": mid, "asset_id": m.asset["id"], "status": "queued"})["id"]
    b = db.insert(conn, "jobs", {"kind": "ingest", "match_id": mid, "status": "error", "attempts": 3, "error": {"code": "x", "message": "Falló."}})["id"]
    db.insert(conn, "jobs", {"kind": "ingest", "status": "done"})
    found = client.get("/api/jobs", params={"match_id": mid}).json()
    assert [j["id"] for j in found] == [a, b] and "worker_id" not in found[0] and found[1]["error"]["message"] == "Falló."
    assert len(client.get("/api/jobs").json()) == 3
    assert [j["id"] for j in client.get("/api/jobs", params={"status": ["queued", "running"]}).json()] == [a]
    assert client.post(f"/api/jobs/{a}/cancel").json()["status"] == "canceled"
    assert client.post(f"/api/jobs/{b}/retry").json()["status"] == "queued"
    assert client.get(f"/api/jobs/{b}").json()["status"] == "queued" and client.get("/api/jobs/job_no").status_code == 404


def test_el_archivo_de_doble_clic_se_puede_ejecutar():
    """Sin el permiso, el Mac lo abre como texto o dice que no se puede. El nombre va sin tildes: el Mac y Git las escriben distinto."""
    [path] = PROGRAM.glob("*.command")
    assert path.name.isascii() and path.stat().st_mode & 0o111 == 0o111
    assert path.read_bytes().startswith(b"#!/bin/zsh -l\n") and b"\r" not in path.read_bytes()
