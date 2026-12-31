"""Abrir y cerrar la aplicación, y fallos del equipo que no son del programa: se explican en español y no dejan rastros."""

from __future__ import annotations

import contextlib
import errno
import json
import os
import signal
import socket
import stat
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import ClassVar

import pytest
from media_ayudas import until

from entrelineas import cli, db, server
from entrelineas.config import Settings
from entrelineas.errors import AppError
from entrelineas.jobs import core


def _cli(*args: str, data, **kw) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-m", "entrelineas.cli", *args], env={**os.environ, "ENTRELINEAS_DATOS": str(data)}, capture_output=True, text=True, timeout=60, **kw)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# ── Abrir ────────────────────────────────────────────────────────────────────────────────────


def test_puerto_ocupado_se_explica_antes_de_tocar_nada(tmp_path):
    class Health(BaseHTTPRequestHandler):
        body = b'{"ok": true, "workers": []}'

        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(self.body)

        def log_message(self, *a):
            pass

    with HTTPServer(("127.0.0.1", 0), Health) as other:
        threading.Thread(target=other.serve_forever, daemon=True).start()
        port = other.server_address[1]
        r = _cli("serve", "--port", str(port), data=tmp_path / "datos")
        assert r.returncode == 1 and r.stderr.strip() == f"Entre Líneas ya está abierta en http://127.0.0.1:{port}. Ábrela en el navegador."
        assert not (tmp_path / "datos").exists(), "ni carpeta, ni base, ni procesos"
        Health.body = b"<h1>otra cosa</h1>"
        with pytest.raises(AppError, match="Otro programa está usando el puerto"):
            server.check_port("127.0.0.1", port)
        other.shutdown()
    server.check_port("127.0.0.1", _free_port())


@pytest.mark.skipif(os.name != "posix", reason="el navegador de mentira es un guion de shell")
def test_abre_el_navegador_cuando_ya_responde(tmp_path):
    from entrelineas.config import get_settings

    port, seen = _free_port(), tmp_path / "visto.txt"
    url = f"http://127.0.0.1:{port}"
    fake = tmp_path / "navegador"
    # Apunta la dirección y lo que contesta en ese mismo momento: si se abriera antes de tiempo, saldría vacío.
    fake.write_text(f"#!/bin/sh\n{{ echo \"$1\"; {sys.executable} -c 'import sys, urllib.request as u; print(u.build_opener(u.ProxyHandler({{}})).open(sys.argv[1] + \"/api/health\").status)' \"$1\"; }} >> '{seen}'\n")
    fake.chmod(0o755)
    env = {**os.environ, "ENTRELINEAS_DATOS": str(tmp_path / "datos"), "BROWSER": f"{fake} %s"}
    cmd = [sys.executable, "-m", "entrelineas.cli", "serve", "--navegador", "--sin-worker", "--port", str(port)]
    if get_settings().frontend_dist is None:
        r = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=30)
        assert r.returncode == 1 and "make instalar" in r.stderr
        return

    def visits(n):
        deadline = time.time() + 30
        while (not seen.exists() or seen.read_text().count("200") < n) and time.time() < deadline:
            time.sleep(.1)
        return seen.read_text().split()

    p = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        assert visits(1) == [url, "200"]
        again = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=30)       # abrirla otra vez la enseña, no falla
        assert again.returncode == 0 and "ya estaba abierta" in again.stdout and visits(2) == [url, "200"] * 2
    finally:
        p.send_signal(signal.SIGINT)
        out = p.communicate(timeout=20)[0]
    assert f"Entra con el navegador en  {url}" in out and "Traceback" not in out


def test_puerto_de_otro_programa_o_version_anterior_abierta(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("x")
    data, seen, served = tmp_path / "datos", [], []
    monkeypatch.setattr(server, "get_settings", lambda: Settings(data_dir=data, frontend_dist=dist))
    monkeypatch.setattr(server.webbrowser, "open", seen.append)
    monkeypatch.setattr(server.Server, "run", lambda self: served.append(self.config.port))

    class Other(BaseHTTPRequestHandler):
        body: ClassVar[bytes] = b"<h1>otra cosa</h1>"

        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(self.body)

        def log_message(self, *a):
            pass

    with HTTPServer(("127.0.0.1", 0), Other) as busy:
        threading.Thread(target=busy.serve_forever, daemon=True).start()
        port = busy.server_address[1]
        assert server.serve(port=port, browser=True, with_worker=False) == 0
        assert len(served) == 1 and port < served[0] <= port + 9, "se abre en uno de los siguientes sin que nadie tenga que elegirlo"
        with pytest.raises(AppError, match="uv run entrelineas serve --navegador --port"):
            server.serve(port=port, with_worker=False)

        def say(**kw):
            Other.body = json.dumps({"workers": [], "data_dir": str(data), **kw}).encode()

        say(code=server.LOADED)
        assert server.serve(port=port, browser=True) == 0 and seen == [f"http://127.0.0.1:{port}"]
        for old in ({}, {"code": server.LOADED - 60}):
            say(**old)
            with pytest.raises(AppError, match="No he podido cerrar"):
                server.serve(port=port, browser=True)
        assert len(seen) == 1 and len(served) == 1
        busy.shutdown()


@pytest.mark.lento
@pytest.mark.parametrize("paused", [False, True], ids=["versión anterior", "en pausa con Ctrl Z"])
def test_si_ya_estaba_abierta_y_no_vale_la_cierra_y_abre_la_nueva(tmp_path, monkeypatch, capsys, paused):
    """Dos juegos de procesos sobre los mismos datos no, y pedirle a la persona que busque la otra ventana, tampoco."""
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("x")
    settings = Settings(data_dir=tmp_path / "datos", frontend_dist=dist)
    monkeypatch.setattr(server, "get_settings", lambda: settings)
    served, port = [], _free_port()
    monkeypatch.setattr(server.Server, "run", lambda self: served.append(self.config.port))
    code = "import entrelineas.config as c; c.LOADED = 1; from entrelineas.server import serve; import sys; sys.exit(serve(port=int(sys.argv[2])))"
    old = subprocess.Popen([sys.executable, "-c", code, "entrelineas serve", str(port)], env={**os.environ, "ENTRELINEAS_DATOS": str(settings.data_dir)},
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        until(lambda: server._health("127.0.0.1", port) and len(core.running_lanes(settings)) == len(core.LANES))
        if paused:
            os.killpg(old.pid, signal.SIGSTOP)
        assert server.serve(port=port, browser=True, with_worker=False) == 0
        assert served == [port] and ("no responde" if paused else "versión anterior") in capsys.readouterr().out
        assert old.wait(5) is not None and core.running_lanes(settings) == []
    finally:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(old.pid, signal.SIGKILL)
        old.wait()
    core.alive_file(settings, "media").write_text(f"media-{os.getpid()}")
    assert server._ours(settings) is None, "un PID reutilizado por otro programa no se toca"


def test_sin_interfaz_compilada_lo_dice_y_no_abre_nada(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "get_settings", lambda: Settings(data_dir=tmp_path / "datos", frontend_dist=None))
    monkeypatch.setattr(server.webbrowser, "open", lambda url: pytest.fail("no hay nada que enseñar"))
    with pytest.raises(AppError, match="make instalar"):
        server.serve(port=_free_port(), browser=True)
    assert not (tmp_path / "datos").exists()


def test_se_calla_el_aviso_de_clases_repetidas_de_mac_y_solo_ese(monkeypatch, capfd):
    noise = "objc[7741]: Class AVFAudioReceiver is implemented in both /a/libavdevice.63.dylib (0x1) and /b/libavdevice.63.dylib (0x2). This may cause spurious casting failures.\n"

    def fake(name):
        os.write(2, (noise + f"otro aviso de {name}\n").encode())
        if name == "cv2":
            raise ImportError("no carga")

    monkeypatch.setattr(cli.importlib, "import_module", fake)
    with pytest.raises(ImportError, match="no carga"):
        cli.load_video_libraries()
    os.write(2, b"sigue saliendo\n")
    assert capfd.readouterr().err == "otro aviso de av\notro aviso de cv2\nsigue saliendo\n"


def test_carpeta_o_base_que_no_valen_se_explican(tmp_path):
    (tmp_path / "archivo").write_text("hola")
    r = _cli("migrate", data=tmp_path / "archivo")
    assert r.returncode == 1 and "ahí hay un archivo" in r.stderr and "Traceback" not in r.stderr
    (tmp_path / "rota").mkdir()
    junk = os.urandom(20000)
    (tmp_path / "rota" / "entrelineas.sqlite").write_bytes(junk)
    r = _cli("migrate", data=tmp_path / "rota")
    assert r.returncode == 1 and "está dañada" in r.stderr and "restaurar" in r.stderr and "Traceback" not in r.stderr
    assert (tmp_path / "rota" / "entrelineas.sqlite").read_bytes() == junk


def test_la_carpeta_de_datos_nace_privada(tmp_path):
    s = Settings(data_dir=tmp_path / "nueva" / "datos")
    s.ensure_dirs()
    assert stat.S_IMODE(s.data_dir.stat().st_mode) == 0o700 and s.tmp_dir.is_dir()


def test_al_arrancar_se_quitan_los_restos_y_se_respeta_lo_vivo(conn, settings, monkeypatch):
    alive = db.insert(conn, "jobs", {"kind": "ingest", "status": "queued"})["id"]
    dead = db.insert(conn, "jobs", {"kind": "ingest", "status": "error"})["id"]
    for name in (alive, dead, "job_deunabasederestaurada", "copia-xyz"):
        (settings.tmp_dir / name).mkdir()
        (settings.tmp_dir / name / "trozo").write_bytes(b"x")
    for path in (settings.tmp_dir / "subida-vieja.part", settings.tmp_dir / "subida-viva.part", settings.backups_dir / "a.zip.parcial", settings.backups_dir / "a.zip"):
        path.write_bytes(b"x")
        if "viva" not in path.name:
            os.utime(path, (1, 1))
    os.utime(settings.tmp_dir / "copia-xyz", (1, 1))
    core.sign_of_life(settings, "media")
    monkeypatch.setattr(server, "get_settings", lambda: settings)
    server.prepare()
    assert {p.name for p in settings.tmp_dir.iterdir()} == {alive, "subida-viva.part", "proceso-media.vivo"}
    assert [p.name for p in settings.backups_dir.iterdir()] == ["a.zip"]


@pytest.mark.lento
@pytest.mark.skipif(os.name != "posix", reason="grupos de procesos de POSIX")
def test_cerrar_con_ctrl_c_no_cuenta_errores(tmp_path):
    port, log = _free_port(), tmp_path / "salida.txt"
    with log.open("w") as out:
        p = subprocess.Popen([sys.executable, "-m", "entrelineas.cli", "serve", "--port", str(port)], env={**os.environ, "ENTRELINEAS_DATOS": str(tmp_path / "datos")},
                             stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        deadline = time.time() + 30
        while (log.read_text().count("listo") < 2 or not server._health("127.0.0.1", port)) and time.time() < deadline:
            time.sleep(0.2)
        open_tab = socket.create_connection(("127.0.0.1", port))       # una petición que nadie termina, como un vídeo en pausa
        open_tab.sendall(b"POST /api/matches/x/assets?filename=v.mp4 HTTP/1.1\r\nHost: localhost\r\nContent-Length: 9\r\n\r\nx")
        os.killpg(p.pid, signal.SIGINT)                                # Ctrl+C llega a la vez a la aplicación y a sus procesos
        assert p.wait(20) in (0, 130, -signal.SIGINT)                  # con el equipo muy cargado alguna vez sale 0: también es cerrar bien
        open_tab.close()
    finally:
        if p.poll() is None:
            os.killpg(p.pid, signal.SIGKILL)
    text = log.read_text()
    assert "listo" in text and "relanza" not in text and "Traceback" not in text and "ERROR" not in text, text


# ── En marcha ────────────────────────────────────────────────────────────────────────────────


def test_disco_lleno_y_base_ocupada_se_dicen(client, conn, make, monkeypatch):
    m = make.match()
    url, body = f"/api/matches/{m.match['id']}/events", {"asset_id": m.asset["id"], "type": "pass", "t": 100.0, "notes": "x" * 200_000}
    real = db.connect

    def full(path):
        c = real(path)
        c.execute(f"PRAGMA max_page_count = {c.execute('PRAGMA page_count').fetchone()['page_count'] + 2}")
        return c

    with monkeypatch.context() as mp:
        mp.setattr(db, "connect", full)
        r = client.post(url, json=body)
    assert r.status_code == 507 and r.json()["error"]["code"] == "sin_espacio" and "no se ha guardado" in r.json()["error"]["message"]
    assert db.rows(conn, "SELECT id FROM events") == [] and client.get(f"/api/matches/{m.match['id']}").json()["can_undo"] is False

    def impatient(path):
        c = real(path)
        c.execute("PRAGMA busy_timeout = 50")
        return c

    with monkeypatch.context() as mp, db.tx(conn):
        mp.setattr(db, "connect", impatient)
        r = client.post(url, json=body)
    assert r.status_code == 503 and r.json()["error"]["code"] == "ocupado"
    assert client.post(url, json=body).status_code == 201


def test_un_trabajo_sin_disco_dice_que_no_hay_sitio(conn, settings, monkeypatch):
    def boom(ctx):
        raise OSError(errno.ENOSPC, "No space left on device")
    monkeypatch.setitem(core._REGISTRY, "ingest", core.JobSpec("ingest", "media", boom))
    monkeypatch.setattr(core, "load_registry", lambda: core._REGISTRY)
    core.enqueue(conn, "ingest")
    assert core.run_pending(conn, settings)[0]["error"]["code"] == "sin_espacio"


def test_rutas_imposibles_y_sin_paginas_de_fuera(conn, make, settings, tmp_path):
    from dataclasses import replace

    from fastapi.testclient import TestClient

    from entrelineas.api.app import create_app

    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<p>Entre Líneas</p>")
    m = make.match()
    with TestClient(create_app(replace(settings, frontend_dist=dist)), raise_server_exceptions=False) as client:
        for path in ("~noexiste/v.mp4", "/tmp/\x00.mp4", "/" + "x" * 5000 + ".mp4"):
            r = client.post(f"/api/matches/{m.match['id']}/assets/from-path", json={"path": path, "storage": "linked"})
            assert (r.status_code, r.json()["error"]["code"]) in ((404, "ruta_no_encontrada"), (403, "ruta_no_permitida")), path[:20]
        assert client.get("/%00").status_code == 404
        assert client.get("/api/docs").status_code == 404 and client.get("/partido/x").text == "<p>Entre Líneas</p>"
