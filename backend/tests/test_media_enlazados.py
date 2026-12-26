"""Vídeos enlazados: el archivo vive fuera y puede moverse, cambiar de nombre o ser sustituido por otro."""

import os
import shutil

import pytest
from media_ayudas import codes, ingest, new_match

from entrelineas import db
from entrelineas.errors import AppError
from entrelineas.jobs import core
from entrelineas.media import service
from entrelineas.synth.coded import cfr, write_coded_video


@pytest.fixture
def video(tmp_path):
    return write_coded_video(tmp_path / "importar" / "partido.mp4", cfr(2, 25), beeps=[1])


def _clip(client, asset):
    c = client.post("/api/clips", json={"match_id": asset["match_id"], "asset_id": asset["id"], "t_start": 0.2, "t_end": 1.0})
    assert c.status_code == 201, c.text
    return client.post(f"/api/clips/{c.json()['id']}/export", json={})


def _notices(client, asset):
    return [n["code"] for n in client.get(f"/api/assets/{asset['id']}").json()["notices"]]


def test_si_sobrescriben_el_archivo_no_sale_un_clip_de_otro_partido(client, conn, settings, tmp_path, video):
    a = ingest(conn, settings, video)
    assert _clip(client, a).status_code == 202 and _notices(client, a) == []
    other = write_coded_video(tmp_path / "otro.mp4", cfr(3, 25))
    shutil.copyfile(other, video)

    r = _clip(client, a)
    assert r.status_code == 409 and r.json()["error"]["code"] == "original_cambiado", r.text
    assert "ha cambiado desde que lo importaste" in r.json()["error"]["message"]
    assert client.get(f"/api/assets/{a['id']}/frame", params={"t": 0.5}).status_code == 409
    assert _notices(client, a) == ["original_cambiado"]
    # La copia de reproducción sigue siendo la del partido etiquetado.
    assert codes(settings.resolve(a["proxy"]["path"])) == list(range(50))

    # Un encargo ya en cola tampoco se cuela.
    queued = db.one(conn, "SELECT id FROM exports ORDER BY created_at LIMIT 1")["id"]
    core.run_pending(conn, settings, "media")
    assert client.get(f"/api/exports/{queued}").json()["status"] == "error"

    # Si el bueno es el nuevo, volver a preparar lo acepta y lo recuerda.
    assert client.post(f"/api/assets/{a['id']}/process").status_code == 202
    core.run_pending(conn, settings, "media")
    assert _notices(client, a) == ["original_cambiado"] and _clip(client, a).status_code == 202


def test_mismo_contenido_con_otra_fecha_sigue_valiendo(conn, settings, video):
    a = ingest(conn, settings, video)
    os.utime(video, (1, 1))
    assert service.original_path(settings, a) == video.resolve()
    data = bytearray(video.read_bytes())                 # mismo tamaño, otro contenido
    data[len(data) // 2] ^= 0xFF
    video.write_bytes(data)
    with pytest.raises(AppError) as e:
        service.original_path(settings, a)
    assert e.value.code == "original_cambiado"


def test_reimportar_un_enlazado_movido_lo_arregla_sin_duplicar(client, conn, settings, tmp_path, video):
    a = ingest(conn, settings, video)
    moved = tmp_path / "importar" / "Mis partidos" / "derbi.mp4"
    moved.parent.mkdir()
    video.rename(moved)
    assert _notices(client, a) == ["original_no_encontrado"]
    url = f"/api/matches/{a['match_id']}/assets"
    back = client.post(f"{url}/from-path", json={"path": str(moved), "storage": "linked"})
    assert back.status_code == 201 and back.json()["id"] == a["id"]
    assert (back.json()["status"], back.json()["filename"], back.json()["notices"]) == ("ready", "derbi.mp4", [])
    assert db.one(conn, "SELECT count(*) AS n FROM video_assets")["n"] == 1
    assert service.original_path(settings, db.get(conn, "video_assets", a["id"])) == moved.resolve()

    # Subirlo también vale: pasa a estar dentro de la carpeta de datos.
    body = moved.read_bytes()
    moved.unlink()
    up = client.post(url, params={"filename": "derbi.mp4"}, content=body).json()
    assert (up["id"], up["storage"], up["status"]) == (a["id"], "copied", "ready")
    assert service.original_path(settings, db.get(conn, "video_assets", a["id"])).read_bytes() == body


def test_reimportar_copiando_un_enlazado_movido(client, conn, settings, tmp_path, video):
    a = ingest(conn, settings, video)
    moved = video.with_name("otro nombre.mp4")
    video.rename(moved)
    r = client.post(f"/api/matches/{a['match_id']}/assets/from-path", json={"path": str(moved), "storage": "copied"}).json()
    assert r["id"] == a["id"]
    core.run_pending(conn, settings, "media")
    row = db.get(conn, "video_assets", a["id"])
    assert (row["storage"], row["status"], row["sha256"]) == ("copied", "ready", a["sha256"])
    assert service.original_path(settings, row).read_bytes() == moved.read_bytes()


def test_el_mismo_archivo_en_otro_partido_o_con_el_primero_en_su_sitio_es_otro_video(client, conn, settings, tmp_path, video):
    a = ingest(conn, settings, video)
    twin = shutil.copyfile(video, video.with_name("copia.mp4"))
    again = client.post(f"/api/matches/{a['match_id']}/assets/from-path", json={"path": str(twin), "storage": "linked"}).json()
    assert again["id"] != a["id"]
    video.unlink()
    elsewhere = client.post(f"/api/matches/{new_match(conn)['id']}/assets/from-path", json={"path": str(twin), "storage": "linked"}).json()
    assert elsewhere["id"] not in (a["id"], again["id"])
