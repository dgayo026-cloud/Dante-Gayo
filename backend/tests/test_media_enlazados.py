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
    core.run_pending(conn, settings, "export")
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


def test_sin_copia_y_sin_original_se_pide_el_original(client, conn, settings, video):
    """Decir «vuelve a preparar el vídeo» no lleva a ninguna parte si no está el archivo del que se prepara."""
    a = ingest(conn, settings, video)

    def code() -> str:
        return client.get(f"/api/assets/{a['id']}/play").json()["error"]["code"]

    settings.resolve(a["proxy"]["path"]).unlink()
    assert code() == "archivo_perdido"
    video.rename(video.with_name("en otro sitio.mp4"))
    assert code() == "original_no_encontrado"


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


@pytest.mark.parametrize("way", ["copiar", "enlazar", "subir"])
def test_traer_el_video_tras_recuperar_una_copia_sin_videos(client, conn, settings, video, way):
    """La base recuerda el vídeo y las jugadas, pero «media» está vacía: al traer el archivo se conecta con lo que había y se vuelve a preparar."""
    a = ingest(conn, settings, video, storage="copied")
    e = client.post(f"/api/matches/{a['match_id']}/events", json={"asset_id": a["id"], "type": "pass", "t": 1.0}).json()
    shutil.rmtree(settings.media_dir)
    settings.ensure_dirs()
    url = f"/api/matches/{a['match_id']}/assets"
    if way == "subir":
        r = client.post(url, params={"filename": "partido.mp4"}, content=video.read_bytes())
    else:
        r = client.post(f"{url}/from-path", json={"path": str(video), "storage": {"copiar": "copied", "enlazar": "linked"}[way]})
    assert r.status_code == 201, r.text
    back = r.json()
    assert back["id"] == a["id"] and db.one(conn, "SELECT count(*) AS n FROM video_assets")["n"] == 1
    assert (back["status"], back["play_url"], back["poster_url"], back["frames_url"]) == ("pending", None, None, None), "mientras se prepara no se anuncia lo que falta"

    assert [j["status"] for j in core.run_pending(conn, settings, "media") if j["kind"] == "ingest"] == ["done"]
    row = db.get(conn, "video_assets", a["id"])
    assert (row["status"], row["storage"], row["sha256"], row["n_frames"]) == ("ready", "linked" if way == "enlazar" else "copied", a["sha256"], a["n_frames"])
    assert service.original_path(settings, row).read_bytes() == video.read_bytes()
    assert codes(settings.resolve(row["proxy"]["path"])) == list(range(50))
    view = client.get(f"/api/assets/{a['id']}").json()
    assert view["notices"] == [] and all(client.get(view[k]).status_code == 200 for k in ("play_url", "poster_url", "frames_url"))
    assert client.get(f"/api/events/{e['id']}").json()["asset_id"] == a["id"] and _clip(client, row).status_code == 202


def test_un_copiado_que_sigue_en_su_sitio_no_se_toca(client, conn, settings, tmp_path, video):
    """Solo se conecta el que ha perdido su original, y solo con el mismo contenido: mismo tamaño no basta."""
    a = ingest(conn, settings, video, storage="copied")
    url = f"/api/matches/{a['match_id']}/assets/from-path"
    assert client.post(url, json={"path": str(video), "storage": "linked"}).json()["id"] != a["id"]
    settings.resolve(a["original_path"]).unlink()
    data = bytearray(video.read_bytes())
    data[len(data) // 2] ^= 0xFF
    other = video.with_name("otro.mp4")
    other.write_bytes(data)
    assert client.post(url, json={"path": str(other), "storage": "linked"}).json()["id"] != a["id"]
    # Con la copia de reproducción en su sitio basta con apuntar dónde está el original: no hay nada que volver a preparar.
    core.run_pending(conn, settings, "media")
    back = client.post(url, json={"path": str(video), "storage": "linked"}).json()
    assert (back["id"], back["status"], back["storage"]) == (a["id"], "ready", "linked") and back["play_source"] == "proxy"
    assert not db.rows(conn, "SELECT id FROM jobs WHERE status='queued' AND kind='ingest'")


def test_el_mismo_archivo_en_otro_partido_o_con_el_primero_en_su_sitio_es_otro_video(client, conn, settings, tmp_path, video):
    a = ingest(conn, settings, video)
    twin = shutil.copyfile(video, video.with_name("copia.mp4"))
    again = client.post(f"/api/matches/{a['match_id']}/assets/from-path", json={"path": str(twin), "storage": "linked"}).json()
    assert again["id"] != a["id"]
    video.unlink()
    elsewhere = client.post(f"/api/matches/{new_match(conn)['id']}/assets/from-path", json={"path": str(twin), "storage": "linked"}).json()
    assert elsewhere["id"] not in (a["id"], again["id"])
