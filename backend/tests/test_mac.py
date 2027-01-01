"""Lo que en un Mac va de otra manera: aquí se finge, porque las pruebas se ejecutan en Linux."""

from __future__ import annotations

import errno
import os
import shlex
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest
from media_ayudas import beeps, codes, ffmpeg, ingest, new_match, until

from entrelineas import backup, cli, db, errors
from entrelineas.errors import from_system
from entrelineas.jobs import core, meter, worker
from entrelineas.media import folders, probe, service
from entrelineas.media import jobs as media_jobs
from entrelineas.synth.coded import cfr, write_coded_video


@pytest.fixture
def mac(monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")


# ── Cerrar, dormir y despertar ───────────────────────────────────────────────────────────────


def _worker_children(pid: int) -> list[int]:
    return [int(x) for x in subprocess.run(["ps", "-o", "pid=", "--ppid", str(pid)], capture_output=True, text=True).stdout.split()]


def _alive(pid: int) -> bool:
    state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return bool(state) and not state.startswith("Z")


@pytest.mark.lento
@pytest.mark.parametrize("sig", [signal.SIGINT, signal.SIGHUP], ids=["Ctrl C", "cerrar la ventana"])
def test_cerrar_a_media_copia_para_ffmpeg_y_la_deja_en_cola(conn, settings, tmp_path, sig):
    """macOS no trae `setpriv`: si el proceso no lo para, FFmpeg sigue solo con el partido entero."""
    tools = tmp_path / "bin"
    tools.mkdir()
    for name in ("ffmpeg", "ffprobe", "nice"):
        (tools / name).symlink_to(shutil.which(name))
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=40", "-c:v", "libx264", "-preset", "ultrafast", tmp_path / "largo.mp4")
    row = service.register_asset(conn, settings, new_match(conn)["id"], tmp_path / "largo.mp4", filename="largo.mp4", storage="linked")
    p = subprocess.Popen([sys.executable, "-m", "entrelineas.cli", "worker", "--lane", "media"], stderr=subprocess.DEVNULL,
                         env={**os.environ, "ENTRELINEAS_DATOS": str(settings.data_dir), "PATH": str(tools)})
    try:
        deadline = time.time() + 40
        while time.time() < deadline:
            job = db.one(conn, "SELECT * FROM jobs WHERE kind='ingest'")
            if job["stage"] == "copia" and job["progress"] > 0.3:
                break
            time.sleep(0.05)
        encoders = _worker_children(p.pid)
        t0 = time.time()
        p.send_signal(sig)
        assert p.wait(6) == 0
    finally:
        p.kill()
        p.wait()
    assert encoders and time.time() - t0 < 5 and not any(_alive(pid) for pid in encoders)
    job = db.get(conn, "jobs", job["id"])
    assert (job["status"], job["attempts"], job["worker_id"]) == ("queued", 0, None) and "indice" in " ".join(job["stages_done"]), job
    a = db.get(conn, "video_assets", row["id"])
    assert a["status"] == "processing" and a["error"] is None, "cerrar no es un fallo del vídeo"
    assert backup._in_use(settings) == (True, False), "y se puede restaurar una copia en cuanto se ha cerrado"


def test_varios_avisos_de_cierre_seguidos_no_dejan_el_proceso_colgado(settings):
    """Ctrl Z y cerrar la ventana manda dos SIGHUP casi a la vez. Con un cerrojo en el manejador, el segundo se quedaba esperando al primero."""
    p = subprocess.Popen([sys.executable, "-m", "entrelineas.cli", "worker", "--lane", "media"], env={**os.environ, "ENTRELINEAS_DATOS": str(settings.data_dir)}, stderr=subprocess.DEVNULL)
    try:
        until(core.alive_file(settings, "media").is_file)
        for _ in range(3000):
            p.send_signal(signal.SIGHUP)
        assert p.wait(5) == 0
    finally:
        p.kill()
        p.wait()


def test_cerrar_con_el_resultado_ya_guardado_no_repite_el_trabajo(conn, settings, monkeypatch):
    def finished(ctx):
        core.closing.set()
        return {"ok": 1}
    monkeypatch.setitem(core.load_registry(), "ingest", core.JobSpec("ingest", "media", finished))
    core.enqueue(conn, "ingest")
    try:
        assert core.run_pending(conn, settings, limit=1)[0]["status"] == "done"
        path = settings.backups_dir / "copia.zip"
        monkeypatch.setattr(backup, "create", lambda **_kw: path.write_bytes(b"x") and path)
        monkeypatch.setattr(backup, "describe", lambda p: core.closing.set() or {"name": p.name})
        core.closing.clear()
        core.enqueue(conn, "backup", {"include_video": False})
        assert core.run_pending(conn, settings, limit=1)[0]["status"] == "done" and path.is_file()
    finally:
        core.closing.clear()


def test_terminar_un_partido_con_la_aplicacion_abierta_espera_a_sus_procesos(conn, settings, tmp_path):
    """`make demo` se pega en otra ventana: si los trabajos los hace la aplicación, no puede seguir como si ya estuvieran."""
    src = write_coded_video(tmp_path / "v.mp4", cfr(2, 25), (320, 180))
    p = subprocess.Popen([sys.executable, "-m", "entrelineas.cli", "worker", "--lane", "media"], env={**os.environ, "ENTRELINEAS_DATOS": str(settings.data_dir)}, stderr=subprocess.DEVNULL)
    try:
        until(lambda: core.running_lanes(settings))
        match = new_match(conn)["id"]
        row = service.register_asset(conn, settings, match, src, filename="v.mp4", storage="linked")
        conn.execute("DELETE FROM jobs WHERE kind<>'ingest'")
        core.finish_match(conn, settings, match)
        job = db.one(conn, "SELECT * FROM jobs WHERE kind='ingest'")
        assert job["status"] == "done" and job["worker_id"] == f"media-{p.pid}" and db.get(conn, "video_assets", row["id"])["status"] == "ready"
    finally:
        p.terminate()
        p.wait(10)
    core.enqueue(conn, "ingest", {"asset_id": row["id"]}, match_id=match, asset_id=row["id"])
    core.finish_match(conn, settings, match)
    assert db.rows(conn, "SELECT id FROM jobs WHERE status IN ('queued','running')") == [], "con la aplicación cerrada los hace quien espera"


def test_un_proceso_que_ya_no_existe_no_impide_restaurar(conn, settings, make):
    make.match()
    gone = subprocess.Popen(["true"])
    gone.wait()
    core.enqueue(conn, "ingest")
    core.claim_next(conn, f"media-{gone.pid}", core.LANES["media"])
    assert backup._in_use(settings) == (True, False)
    conn.execute("UPDATE jobs SET worker_id=?", (f"media-{os.getpid()}",))
    assert backup._in_use(settings) == (True, True)


def test_al_despertar_no_se_da_por_muerto_a_nadie(monkeypatch):
    slept = worker.Slept()
    assert not slept()
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() + 3600)      # la hora salta y el reloj del sistema no
    assert slept() and not slept()


def test_mientras_trabaja_no_deja_que_el_mac_se_duerma(conn, settings, monkeypatch, mac):
    calls = []

    class Keeper:
        def __init__(self, cmd, **_kw):
            calls.append(cmd)

        def terminate(self):
            calls.append("fuera")

        def wait(self):
            calls.append("recogido")

    monkeypatch.setattr(meter, "memory_mb", lambda pid=None: None)  # también lanza un programa, y aquí solo interesa este
    monkeypatch.setattr(core.subprocess, "Popen", Keeper)
    monkeypatch.setitem(core._REGISTRY, "ingest", core.JobSpec("ingest", "media", lambda ctx: calls.append("trabajo")))
    monkeypatch.setattr(core, "load_registry", lambda: core._REGISTRY)
    core.enqueue(conn, "ingest")
    assert core.run_pending(conn, settings)[0]["status"] == "done"
    assert calls == [["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())], "trabajo", "fuera", "recogido"]

    def missing(*_a, **_k):
        raise FileNotFoundError(2, "no está")
    monkeypatch.setattr(core.subprocess, "Popen", missing)
    core.enqueue(conn, "ingest")
    assert core.run_pending(conn, settings)[0]["status"] == "done", "sin esa orden se trabaja igual"


# ── Carpetas ─────────────────────────────────────────────────────────────────────────────────


def test_las_carpetas_se_pueden_escribir_como_las_ensena_el_finder(tmp_path, monkeypatch, mac):
    monkeypatch.setenv("HOME", str(tmp_path))
    (tmp_path / "Downloads").mkdir()
    for text in ("~/Descargas/ida.mp4", f"{tmp_path}/Descargas/ida.mp4", '"~/Descargas/ida.mp4"'):
        assert folders._written(text) == tmp_path / "Downloads" / "ida.mp4", text
    assert folders._written("~/Peli\u0301culas") == folders._written("~/Películas") == tmp_path / "Movies", "pegada, la tilde puede venir suelta"
    assert folders._written("~/Partidos/Descargas/a.mp4") == tmp_path / "Partidos" / "Descargas" / "a.mp4"
    assert folders._written("~") == tmp_path and folders._written("/Volumes/Disco/Descargas") == Path("/Volumes/Disco/Descargas")
    (tmp_path / "Descargas").mkdir()
    assert folders._written("~/Descargas/ida.mp4") == tmp_path / "Descargas" / "ida.mp4", "si existe de verdad, es esa"
    monkeypatch.setattr(sys, "platform", "linux")
    assert folders._written("~/Documentos/ida.mp4") == tmp_path / "Documentos" / "ida.mp4"


def test_una_carpeta_que_no_esta_se_dice_en_vez_de_mandar_a_ajustes(client, conn, tmp_path):
    r = client.post(f"/api/matches/{new_match(conn)['id']}/assets/from-path", json={"path": str(tmp_path / "nada" / "ida.mp4"), "storage": "linked"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "ruta_no_encontrada" and "conéctalo" in r.json()["error"]["message"]


def test_permiso_que_niega_macos_dice_donde_se_da(mac):
    denied = from_system(PermissionError(errno.EPERM, "Operation not permitted"))
    assert denied.status == 403 and "Privacidad y seguridad" in denied.message
    assert from_system(PermissionError(errno.EACCES, "Permission denied")) is None, "eso son permisos normales y el consejo no valdría"


def test_las_ordenes_que_se_ensenan_valen_en_cualquier_carpeta():
    folder = Path(errors.__file__).resolve().parents[1]
    r = subprocess.run(["sh", "-c", errors.command("--help").replace("uv run entrelineas", f"{sys.executable} -m entrelineas.cli")], cwd="/", capture_output=True, text=True)
    assert errors.command("copia").startswith(f"cd {folder} && uv run entrelineas") and r.returncode == 0 and "restaurar" in r.stdout


def test_base_danada_da_una_orden_que_se_puede_pegar(settings, monkeypatch):
    monkeypatch.setattr("entrelineas.config.get_settings", lambda: settings)
    assert "arrastra el archivo" in cli.damaged() and "<" not in cli.damaged()
    monkeypatch.setattr(backup, "listing", lambda _s: [{"name": "de casa (1).zip"}])
    order = next(line for line in cli.damaged().splitlines() if "pega:" in line).split("pega: ")[1]
    assert shlex.split(order)[-3:] == ["restaurar", "--forzar", "de casa (1).zip"]


# ── Vídeos del móvil y de la cámara ──────────────────────────────────────────────────────────


@pytest.mark.parametrize("spatial_first", [True, False])
def test_audio_espacial_de_iphone_no_deja_el_video_sin_copia(conn, settings, tmp_path, spatial_first):
    """La pista APAC se imita cambiando el nombre a una PCM: FFmpeg la reconoce y no la sabe leer, igual que la de verdad."""
    base = write_coded_video(tmp_path / "v.mp4", cfr(3, 25), (320, 180), beeps=[1.0])
    order = (("-map", "1:a", "-map", "0:a", "-c:a:0", "pcm_s16le", "-c:a:1", "aac") if spatial_first
             else ("-map", "0:a", "-map", "1:a", "-c:a:0", "aac", "-c:a:1", "pcm_s16le"))
    ffmpeg("-i", base, "-f", "lavfi", "-i", "sine=duration=3:sample_rate=48000", "-map", "0:v", *order, "-c:v", "copy", "-f", "mov", tmp_path / "IMG_1.MOV")
    data = (tmp_path / "IMG_1.MOV").read_bytes()
    tag = b"lpcm" if b"lpcm" in data else b"sowt"
    assert tag in data
    (tmp_path / "IMG_1.MOV").write_bytes(data.replace(tag, b"apac"))
    assert probe.inspect(tmp_path / "IMG_1.MOV")["probe"]["audio_stream"] == (2 if spatial_first else 1)
    a = ingest(conn, settings, tmp_path / "IMG_1.MOV")
    copy = settings.resolve(a["proxy"]["path"])
    assert a["status"] == "ready" and codes(copy) == list(range(75)) and beeps(copy) == pytest.approx([1.0], abs=0.03)


def test_entrelazado_en_dos_campos_no_cuenta_fotogramas_danados(conn, settings, tmp_path):
    a = service.register_asset(conn, settings, new_match(conn)["id"], write_coded_video(tmp_path / "v.mp4", cfr(1, 25)), filename="v.mp4", storage="linked")
    a = db.update(conn, "video_assets", a["id"], {"time_base_num": 1, "time_base_den": 90000, "probe": {"interlaced": True, "notices": []}})

    class Ctx:
        pass
    ctx = Ctx()
    ctx.conn = conn
    whole = np.arange(100) / 25
    assert media_jobs._drop_unreadable(ctx, a, whole, lost=100)["probe"]["notices"] == []
    notices = media_jobs._drop_unreadable(ctx, a, np.delete(whole, [40, 41, 70]), lost=103)["probe"]["notices"]
    assert len(notices) == 1 and "Hay 3 fotogramas" in notices[0]["message"]


# ── Privacidad ───────────────────────────────────────────────────────────────────────────────


def test_onnx_runtime_no_manda_datos_de_uso():
    env = {k: v for k, v in os.environ.items() if k != "ORT_DISABLE_TELEMETRY"}
    code = "import entrelineas.vision.models, os, sys; assert 'onnxruntime' in sys.modules; print(os.environ['ORT_DISABLE_TELEMETRY'])"
    assert subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True).stdout.strip() == "1"
