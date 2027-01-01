"""Subir, importar por ruta, servir por tramos, sincronizar cámaras y borrar, a través de la API."""

from __future__ import annotations

import dataclasses
import os
import socket
import threading
import time

import cv2
import numpy as np
import pytest
import uvicorn
from fastapi.testclient import TestClient
from media_ayudas import codes, fields, ingest, new_match

from entrelineas import db
from entrelineas.api.app import create_app
from entrelineas.jobs import core
from entrelineas.media import service
from entrelineas.synth.coded import cfr, read_stamp, write_coded_video


@pytest.fixture
def video(tmp_path):
    return write_coded_video(tmp_path / "importar" / "v.mp4", cfr(2, 25), beeps=[1])


def test_subir_preparar_y_reproducir(client, conn, settings, video):
    mid = new_match(conn)["id"]
    r = client.post(f"/api/matches/{mid}/assets", params={"filename": "C:\\Vídeos\\Mi partido ñ.MP4", "label": "Grada"}, content=video.read_bytes())
    assert r.status_code == 201, r.text
    a = r.json()
    assert set(a) == fields("VideoAsset")
    assert (a["filename"], a["label"], a["storage"], a["status"], a["play_url"]) == ("Mi partido ñ.MP4", "Grada", "copied", "pending", None)
    row = db.get(conn, "video_assets", a["id"])
    assert row["original_path"] == f"media/{mid}/{a['id']}/original.mp4" and not list(settings.tmp_dir.iterdir())

    core.run_pending(conn, settings, "media")
    a = client.get(f"/api/assets/{a['id']}").json()
    assert a["status"] == "ready" and a["play_source"] == "proxy" and a["n_frames"] == 50
    frames = np.frombuffer(client.get(a["frames_url"]).content, "<f8")
    assert np.allclose(frames, np.arange(50) / 25)
    assert client.get(a["poster_url"]).headers["content-type"] == "image/jpeg"
    sheet = cv2.imdecode(np.frombuffer(client.get(a["sprite"]["url"]).content, np.uint8), cv2.IMREAD_COLOR)
    s = a["sprite"]
    assert sheet.shape[:2] == (s["rows"] * s["tile_h"], s["cols"] * s["tile_w"]) and s["count"] == 2
    jpg = client.get(f"/api/assets/{a['id']}/frame", params={"t": 1.02})
    img = cv2.imdecode(np.frombuffer(jpg.content, np.uint8), cv2.IMREAD_COLOR)
    assert img.shape == (360, 640, 3) and read_stamp(img) == 25


def test_reproduccion_por_tramos(client, conn, settings, video):
    a = ingest(conn, settings, video)
    url, body = f"/api/assets/{a['id']}/play", settings.resolve(a["proxy"]["path"]).read_bytes()
    whole = client.get(url)
    assert whole.status_code == 200 and whole.content == body and whole.headers["accept-ranges"] == "bytes" and whole.headers["content-type"] == "video/mp4"
    part = client.get(url, headers={"Range": "bytes=100-199"})
    assert part.status_code == 206 and part.content == body[100:200] and part.headers["content-range"] == f"bytes 100-199/{len(body)}"
    assert client.get(url, headers={"Range": "bytes=-50"}).content == body[-50:]
    assert client.get(url, headers={"Range": f"bytes={len(body) - 10}-"}).content == body[-10:]
    outside = client.get(url, headers={"Range": f"bytes={len(body)}-"})
    assert outside.status_code == 416 and outside.headers["content-range"] == f"bytes */{len(body)}"
    same = client.get(url, headers={"Range": "bytes=0-9", "If-Range": whole.headers["etag"]})
    changed = client.get(url, headers={"Range": "bytes=0-9", "If-Range": '"otro"'})
    assert same.status_code == 206 and changed.status_code == 200 and changed.content == body


def test_lo_que_no_es_video_no_deja_rastro(client, conn, settings):
    mid = new_match(conn)["id"]
    r = client.post(f"/api/matches/{mid}/assets", params={"filename": "partido.mp4"}, content=b"<html>no soy un video</html>" * 50)
    assert r.status_code == 422 and r.json()["error"]["code"] == "no_es_video"
    assert client.post(f"/api/matches/{mid}/assets", params={"filename": "vacio.mp4"}, content=b"").json()["error"]["code"] == "archivo_vacio"
    assert not list(settings.tmp_dir.iterdir()) and not list(settings.media_dir.iterdir())
    assert db.rows(conn, "SELECT id FROM video_assets") == [] and db.rows(conn, "SELECT id FROM jobs") == []


def test_limite_de_tamano_con_y_sin_anunciarlo(conn, settings, video):
    mid = new_match(conn)["id"]
    small = dataclasses.replace(settings, max_upload_bytes=10_000)
    with TestClient(create_app(small)) as c:
        data = video.read_bytes()
        assert c.post(f"/api/matches/{mid}/assets", params={"filename": "v.mp4"}, content=data).status_code == 413
        chunks = (data[i:i + 4000] for i in range(0, len(data), 4000))  # sin Content-Length
        r = c.post(f"/api/matches/{mid}/assets", params={"filename": "v.mp4"}, content=chunks)
        assert r.status_code == 413 and "límite" in r.json()["error"]["message"]
    assert not list(settings.tmp_dir.iterdir())


def test_sin_espacio_se_avisa_antes_de_empezar(client, conn, settings, video, monkeypatch):
    monkeypatch.setattr(service.shutil, "disk_usage", lambda _: type("U", (), {"free": 1000})())
    r = client.post(f"/api/matches/{new_match(conn)['id']}/assets", params={"filename": "v.mp4"}, content=video.read_bytes())
    assert r.status_code == 507 and r.json()["error"]["code"] == "sin_espacio"


def test_subida_interrumpida_no_deja_restos(conn, settings):
    mid = new_match(conn)["id"]
    server = uvicorn.Server(uvicorn.Config(create_app(settings), host="127.0.0.1", port=0, log_level="critical"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        while not server.started:
            time.sleep(0.02)
        port = server.servers[0].sockets[0].getsockname()[1]
        with socket.create_connection(("127.0.0.1", port)) as s:
            s.sendall(f"POST /api/matches/{mid}/assets?filename=v.mp4 HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 50000000\r\n\r\n".encode() + b"x" * 5_000_000)
            for _ in range(100):  # el archivo temporal existe mientras se sube
                if any(f.stat().st_size for f in settings.tmp_dir.glob("subida-*.part")):
                    break
                time.sleep(0.02)
            else:
                pytest.fail("la subida no llegó a escribirse")
        for _ in range(100):
            if not list(settings.tmp_dir.iterdir()):
                break
            time.sleep(0.02)
        assert not list(settings.tmp_dir.iterdir())
    finally:
        server.should_exit = True
        thread.join(5)
    assert db.rows(conn, "SELECT id FROM video_assets") == []


# ── Importar por ruta ────────────────────────────────────────────────────────────────────────


def test_importar_por_ruta_copiando_o_enlazando(client, conn, settings, video):
    mid = new_match(conn)["id"]
    copied = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(video), "storage": "copied"}).json()
    linked = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": f'"{video}"', "storage": "linked", "label": "Disco"}).json()
    assert [j["status"] for j in core.run_pending(conn, settings, "media") if j["kind"] == "ingest"] == ["done", "done"]
    assert (copied["ord"], linked["ord"], linked["label"], linked["filename"]) == (0, 1, "Disco", "v.mp4")
    a, b = (db.get(conn, "video_assets", x["id"]) for x in (copied, linked))
    assert a["sha256"] == b["sha256"] and service.original_path(settings, a) != video and service.original_path(settings, b) == video.resolve()

    folder_a, folder_b = service.home(settings, a), service.home(settings, b)
    for x in (a, b):
        assert client.delete(f"/api/assets/{x['id']}").status_code == 204
    assert not folder_a.exists() and not folder_b.exists() and video.is_file()  # el enlazado no se toca
    assert client.get(f"/api/assets/{a['id']}").status_code == 404


def test_solo_desde_las_carpetas_permitidas(client, conn, tmp_path, video):
    mid = new_match(conn)["id"]
    outside = write_coded_video(tmp_path / "privado.mp4", cfr(1, 25), audio=False)
    (tmp_path / "importar" / "enlace.mp4").symlink_to(outside)
    (tmp_path / "importar" / "bien.mp4").symlink_to(video)

    def attempt(path) -> tuple[int, str | None]:
        r = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(path), "storage": "linked"})
        return r.status_code, (r.json()["error"] or {}).get("code")

    inside = tmp_path / "importar"
    assert attempt(outside) == (403, "ruta_no_permitida")
    assert attempt(inside / "enlace.mp4") == (403, "ruta_no_permitida")
    assert attempt(inside / ".." / "privado.mp4") == (403, "ruta_no_permitida")
    assert attempt("v.mp4") == (403, "ruta_no_permitida")
    assert attempt("/etc/no-existe.mp4") == (403, "ruta_no_permitida")
    assert attempt(inside / "no-esta.mp4") == (404, "ruta_no_encontrada")
    assert attempt(inside) == (404, "ruta_no_encontrada")
    assert attempt(inside / "bien.mp4")[0] == 201


def test_carpetas_de_videos_anadidas_en_ajustes(client, conn, settings, tmp_path):
    """Quien no es técnico no puede tocar una variable de entorno: la carpeta se añade desde la propia aplicación."""
    url, fixed = "/api/system/import-dirs", {"path": str(tmp_path / "importar"), "fixed": True, "exists": True}
    assert client.get(url).json() == {"dirs": [fixed]}
    disk = tmp_path / "disco" / "partidos"
    disk.mkdir(parents=True)
    video = write_coded_video(disk / "ida.mp4", cfr(1, 25), audio=False)
    mid = new_match(conn)["id"]

    def bring(path):
        return client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(path), "storage": "linked"})

    error = bring(video).json()["error"]
    assert error["code"] == "ruta_no_permitida" and error["detail"] == {"suggested": str(disk)}
    assert "Ajustes" in error["message"] and "ENTRELINEAS" not in error["message"]
    assert bring(tmp_path / "nada" / "ida.mp4").json()["error"]["detail"] == {"suggested": None}, "una carpeta que no existe no se propone"

    own = {"path": str(disk), "fixed": False, "exists": True}
    assert client.put(url, json={"paths": [f'"{disk}/"', str(disk), fixed["path"]]}).json() == {"dirs": [fixed, own]}, "sin repetir, y las fijas no se guardan como añadidas"
    assert bring(video).status_code == 201
    with TestClient(create_app(settings)) as again:         # la aplicación se cierra y se vuelve a abrir
        assert again.get(url).json() == {"dirs": [fixed, own]}

    # Un disco sin enchufar no impide cambiar las demás, y al quitar la carpeta deja de valer.
    os.rename(tmp_path / "disco", tmp_path / "guardado")
    other = tmp_path / "otra"
    other.mkdir()
    r = client.put(url, json={"paths": [str(disk), str(other)]})
    assert r.status_code == 200 and [(d["path"], d["exists"]) for d in r.json()["dirs"][1:]] == [(str(disk), False), (str(other), True)]
    assert client.put(url, json={"paths": []}).json() == {"dirs": [fixed]}
    os.rename(tmp_path / "guardado", tmp_path / "disco")
    assert bring(video).status_code == 403


def test_carpetas_de_videos_que_no_se_admiten(client, conn, settings, tmp_path):
    file = tmp_path / "suelto.mp4"
    file.write_bytes(b"x")
    (tmp_path / "atajo").symlink_to(settings.data_dir)
    good = tmp_path / "buena"
    good.mkdir()
    for bad, words in (("/", "disco entero"), (settings.data_dir, "guarda sus datos"), (settings.media_dir, "guarda sus datos"), (tmp_path / "atajo", "guarda sus datos"),
                       (file, "es un archivo"), (tmp_path / "nada", "No hay ninguna carpeta"), ("Videos", "ruta completa"), ("", "ruta completa"), ("/tmp/\x00", "ninguna carpeta"), ("/" + "x" * 5000, "ninguna carpeta")):
        r = client.put("/api/system/import-dirs", json={"paths": [str(good), str(bad)]})
        assert r.status_code == 422 and r.json()["error"]["code"] == "carpeta_no_valida" and words in r.json()["error"]["message"], bad
    assert len(client.get("/api/system/import-dirs").json()["dirs"]) == 1, "si una no vale no se guarda ninguna"

    # Permitir la carpeta que contiene la de datos (la personal, casi siempre) no deja enlazar lo que ya es de la aplicación.
    assert client.put("/api/system/import-dirs", json={"paths": [str(tmp_path)]}).status_code == 200
    inside = settings.media_dir / "otro.mp4"
    inside.write_bytes(b"x")
    r = client.post(f"/api/matches/{new_match(conn)['id']}/assets/from-path", json={"path": str(inside), "storage": "linked"})
    assert r.status_code == 403 and r.json()["error"]["detail"] == {"suggested": None}


# ── Segunda cámara ───────────────────────────────────────────────────────────────────────────


def test_sincronizar_segunda_camara(client, conn, make):
    m = make.match()
    ref, cam = m.asset, make.asset(m.match["id"], 3000.0, ord=1)

    def sync(points, ref_id=ref["id"]):
        return client.patch(f"/api/assets/{cam['id']}", json={"sync_ref_asset_id": ref_id, "sync_points": [{"t_this": a, "t_ref": b} for a, b in points]})

    one = sync([(10, 70)]).json()
    assert (one["sync_offset_s"], one["sync_drift"]) == (60, 0)
    # t_ref = t · 1,0001 + 60: en 2000 s se han separado 0,2 s.
    two = sync([(2010, 2070.201), (10, 70.001)]).json()
    assert two["sync_drift"] == pytest.approx(1e-4, abs=1e-9) and two["sync_offset_s"] == pytest.approx(60.0, abs=1e-6)
    assert [p["t_this"] for p in two["sync_points"]] == [10, 2010]

    assert sync([(10, 70), (110, 175)]).json()["error"]["code"] == "desfase_absurdo"       # 100 s contra 105 s
    assert sync([(10, 70), (110, 20)]).json()["error"]["code"] == "desfase_absurdo"        # orden invertido
    assert sync([(10, 70), (12, 72)]).json()["error"]["code"] == "puntos_muy_juntos"
    assert sync([(10, 9000)]).json()["error"]["code"] == "punto_fuera"
    assert sync([(10, 70)], cam["id"]).json()["error"]["code"] == "referencia_no_valida"
    assert sync([(10, 70)], make.match().asset["id"]).status_code == 404                   # vídeo de otro partido
    third = make.asset(m.match["id"], 100.0, ord=2)
    chained = client.patch(f"/api/assets/{third['id']}", json={"sync_ref_asset_id": cam["id"], "sync_points": [{"t_this": 1, "t_ref": 1}]})
    assert chained.json()["error"]["code"] == "referencia_encadenada"

    kept = client.get(f"/api/assets/{cam['id']}").json()
    assert kept["sync_offset_s"] == pytest.approx(60.0)  # un intento rechazado no cambia nada
    before = db.get(conn, "matches", m.match["id"])["revision"]
    assert client.patch(f"/api/assets/{cam['id']}", json={"label": "Fondo"}).json()["label"] == "Fondo"
    assert db.get(conn, "matches", m.match["id"])["revision"] == before
    off = client.patch(f"/api/assets/{cam['id']}", json={"sync_ref_asset_id": None}).json()
    assert (off["sync_ref_asset_id"], off["sync_offset_s"], off["sync_points"]) == (None, None, [])
    assert db.get(conn, "matches", m.match["id"])["revision"] == before + 1


def test_borrar_con_un_trabajo_en_marcha(client, conn, settings, video):
    row = service.register_asset(conn, settings, new_match(conn)["id"], video, filename="v.mp4", storage="linked")
    job = core.claim_next(conn, "prueba", ("ingest",))
    assert client.delete(f"/api/assets/{row['id']}").status_code == 204
    done = core.run_claimed(conn, settings, job)  # el proceso termina limpio aunque el vídeo ya no exista
    assert done["status"] == "canceled" and not service.home(settings, row).exists()


def test_volver_a_preparar(client, conn, settings, video):
    a = ingest(conn, settings, video)
    first = client.get(f"/api/assets/{a['id']}").json()["play_url"]
    job = client.post(f"/api/assets/{a['id']}/process").json()
    assert set(job) == fields("Job") and job["status"] == "queued" and job["kind"] == "ingest"
    assert client.post(f"/api/assets/{a['id']}/process").json()["id"] == job["id"]  # pulsar dos veces no duplica
    core.run_pending(conn, settings, "media")
    again = client.get(f"/api/assets/{a['id']}").json()
    assert again["status"] == "ready" and again["play_url"] != first
    assert codes(settings.resolve(db.get(conn, "video_assets", a["id"])["proxy"]["path"])) == list(range(50))


def test_volver_a_preparar_repite_la_copia_que_no_cupo(client, conn, settings, video, monkeypatch):
    """El original todavía está donde estaba: no hace falta traerlo otra vez, que dejaría un vídeo roto de más."""
    mid = new_match(conn)["id"]
    a = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(video), "storage": "copied"}).json()
    with monkeypatch.context() as full:
        full.setattr(service.shutil, "disk_usage", lambda _: type("U", (), {"free": 1000})())
        core.run_pending(conn, settings, "media")
    broken = client.get(f"/api/assets/{a['id']}").json()
    assert (broken["status"], broken["error"]["code"]) == ("error", "sin_espacio")

    away = video.rename(video.with_name("otro sitio.mp4"))
    r = client.post(f"/api/assets/{a['id']}/process")
    assert r.status_code == 409 and r.json()["error"]["code"] == "original_no_encontrado"       # aquí sí: ni copia ni original
    away.rename(video)
    assert client.post(f"/api/assets/{a['id']}/process").status_code == 202
    core.run_pending(conn, settings, "media")
    (only,) = client.get(f"/api/matches/{mid}").json()["assets"]
    assert (only["id"], only["status"], only["error"]) == (a["id"], "ready", None) and video.is_file()
    assert codes(settings.resolve(db.get(conn, "video_assets", a["id"])["original_path"])) == list(range(50))
    # Ya copiado, volver a prepararlo no depende de que aquel archivo siga ahí.
    video.unlink()
    assert client.post(f"/api/assets/{a['id']}/process").status_code == 202
    assert [j["status"] for j in core.run_pending(conn, settings, "media")] == ["done"]
