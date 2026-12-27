"""De un archivo cualquiera a un vídeo reproducible: mismos fotogramas, mismos instantes y avisos comprensibles."""

from __future__ import annotations

import json
import os
import signal
import struct
import subprocess
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from media_ayudas import beeps, codes, ffmpeg, flashes, ingest, new_match

from entrelineas import db
from entrelineas.errors import AppError
from entrelineas.jobs import core
from entrelineas.media import clip, index, probe, proxy, service, stills
from entrelineas.media.probe import NotUsable
from entrelineas.synth.coded import cfr, read_stamp, vfr, write_coded_video

CASES = {
    "25 fps": (cfr(4, 25), {}),
    "30 fps": (cfr(4, 30), {}),
    "50 fps": (cfr(4, 50), {}),
    "29,97 fps": (cfr(4, 30000 / 1001), {}),
    "variable": (vfr(4), {}),
    "movil vertical 90": (vfr(4, 2), {"size": (360, 640), "rotation": 90}),
    "girado 180": (cfr(4, 25), {"rotation": 180}),
    "girado 270": (cfr(4, 25), {"size": (360, 640), "rotation": 270}),
    "vertical sin girar": (cfr(4, 25), {"size": (360, 640)}),
    "panoramico 2,39": (cfr(4, 25), {"size": (1720, 720)}),
    "sin audio": (cfr(4, 25), {"audio": False}),
    "empieza en 1,48 s": (vfr(4, 5), {"start_offset": 1.48}),
}


@pytest.mark.parametrize("name", CASES)
def test_la_copia_tiene_los_mismos_fotogramas_en_los_mismos_instantes(conn, settings, tmp_path, name):
    times, options = CASES[name]
    src = write_coded_video(tmp_path / "v.mp4", times, beeps=[1, 3], **options)
    a = ingest(conn, settings, src)
    idx = service.load_times(settings, a)
    copy = settings.resolve(a["proxy"]["path"])

    assert a["status"] == "ready" and a["error"] is None
    assert np.allclose(idx, np.array(times) - times[0], atol=1e-9)
    assert codes(copy) == list(range(len(times)))
    assert np.allclose(proxy.read_back(copy, proxy.timescale(a)), idx, atol=1e-9)  # absolutos: el primero está en 0
    assert a["proxy"]["verified"] and a["proxy"]["max_drift_s"] < 1e-6
    size = options.get("size", (640, 360))
    assert (a["width"], a["height"], a["rotation"]) == (*size, options.get("rotation", 0))
    assert a["is_vfr"] is ("vfr" in name or name in ("variable", "movil vertical 90", "empieza en 1,48 s"))
    assert a["proxy"]["height"] <= 720 and a["proxy"]["width"] % 2 == a["proxy"]["height"] % 2 == 0
    if options.get("audio", True):
        assert beeps(copy) == pytest.approx([1 - times[0], 3 - times[0]], abs=0.01)
        assert flashes(copy) == pytest.approx(beeps(copy), abs=0.08)  # el destello espera al siguiente fotograma


def test_fotograma_del_original_es_el_que_se_ve_en_ese_instante(conn, settings, tmp_path):
    times = vfr(3, 4)
    a = ingest(conn, settings, write_coded_video(tmp_path / "v.mov", times, (360, 640), rotation=90, start_offset=0.7))
    src, idx = service.original_path(settings, a), service.load_times(settings, a)

    def code_at(t: float, width: int | None = None):
        img = cv2.imdecode(np.frombuffer(stills.original_frame(src, a, idx, t, width), np.uint8), cv2.IMREAD_COLOR)
        assert img.shape[:2] == ((640, 360) if width is None else (320, 180))
        return read_stamp(img)

    for k in (0, 1, 17, 40, len(times) - 1):
        assert code_at(idx[k]) == k
        if k + 1 < len(times):
            assert code_at((idx[k] + idx[k + 1]) / 2) == k  # entre dos fotogramas se sigue viendo el anterior
    assert code_at(1e6) == len(times) - 1
    assert code_at(idx[9], 180) == 9


def test_frecuencia_variable_se_mide_no_se_cree():
    tick = 1 / 600
    movil = np.round(np.arange(300) / 29.97 / tick) * tick          # alterna 20 y 21 unidades
    assert index.describe(movil, tick)["is_vfr"] is False
    con_salto = np.delete(np.arange(300) / 25, 150)                 # un fotograma perdido
    facts = index.describe(con_salto, 1 / 90000)
    assert facts["is_vfr"] is True and facts["n_frames"] == 299 and facts["duration_s"] == 12.0


def _patch_edit_list(path: Path, start_ticks: int, keep: float) -> None:
    """Reescribe la lista de edición como hace un móvil al recortar: empieza más tarde y dura menos, sin tocar los datos."""
    data = bytearray(path.read_bytes())
    at = data.find(b"elst") + 12
    duration, media_time, rate = struct.unpack(">IiI", data[at:at + 12])
    data[at:at + 12] = struct.pack(">IiI", round(duration * keep), media_time + start_ticks, rate)
    path.write_bytes(data)


def test_video_recortado_en_el_movil_solo_cuenta_lo_que_se_ve(conn, settings, tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(6, 30), audio=False)
    _patch_edit_list(src, 90_000, 1 / 3)  # de 1 s a 3 s
    a = ingest(conn, settings, src)
    assert a["status"] == "ready" and a["n_frames"] == 60 and a["duration_s"] == pytest.approx(2.0)
    assert codes(settings.resolve(a["proxy"]["path"])) == list(range(30, 90))


def test_mkv_pasa_por_el_mismo_camino(conn, settings, tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(3, 25))
    ffmpeg("-i", src, "-c", "copy", tmp_path / "v.mkv")
    a = ingest(conn, settings, tmp_path / "v.mkv")
    assert a["status"] == "ready" and codes(settings.resolve(a["proxy"]["path"])) == list(range(75))


def test_webm(conn, settings, tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(2, 25), (320, 180), beeps=[1])
    ffmpeg("-i", src, "-c:v", "libvpx", "-deadline", "realtime", "-b:v", "2M", "-c:a", "libopus", tmp_path / "v.webm")
    a = ingest(conn, settings, tmp_path / "v.webm")
    copy = settings.resolve(a["proxy"]["path"])
    assert a["status"] == "ready" and codes(copy) == list(range(50)) and beeps(copy) == pytest.approx([1.0], abs=0.012)


# ── Videocámaras: MTS/M2TS y AVI ─────────────────────────────────────────────────────────────


TS = ("-c:v", "libx264", "-bf", "2", "-sc_threshold", "0", "-c:a", "ac3", "-f", "mpegts")
CAMERAS = {
    # MPEG-TS empieza siempre a contar en 1,4 s o más. Con un fotograma clave cada 8 s, su búsqueda aproximada cae a mitad de grupo.
    "00001.MTS": ("-g", "12", "-x264-params", "interlaced=1:open-gop=1", *TS),
    "avchd.m2ts": ("-g", "200", "-output_ts_offset", "3600", *TS[:-2], "-mpegts_m2ts_mode", "1", *TS[-2:]),
    "dvd.ts": ("-c:v", "mpeg2video", "-q:v", "3", "-g", "12", "-bf", "2", "-c:a", "mp2", "-f", "mpegts"),
    "camara.AVI": ("-c:v", "mjpeg", "-q:v", "3", "-pix_fmt", "yuvj420p", "-c:a", "pcm_s16le"),
    "divx.avi": ("-c:v", "mpeg4", "-q:v", "3", "-g", "50", "-c:a", "pcm_s16le"),
}


@pytest.mark.parametrize("name", CAMERAS)
def test_videocamara_se_prepara_y_se_corta_exacta(conn, settings, tmp_path, name):
    base = write_coded_video(tmp_path / "v.mp4", cfr(14, 25), (320, 180), beeps=[1.0, 7.0, 13.0])
    ffmpeg("-i", base, *CAMERAS[name], tmp_path / name)
    a = ingest(conn, settings, tmp_path / name)
    idx, copy = service.load_times(settings, a), settings.resolve(a["proxy"]["path"])
    assert a["status"] == "ready" and a["proxy"]["verified"] and not a["is_vfr"], a["error"]
    assert np.allclose(idx, np.arange(350) / 25, atol=1e-6) and codes(copy) == list(range(350))
    assert beeps(copy) == pytest.approx([1.0, 7.0, 13.0], abs=0.012)
    assert a["probe"]["interlaced"] is (name == "00001.MTS")
    for t0, t1 in ((0.0, 0.8), (6.5, 8.2), (12.9, 25.0)):
        out = tmp_path / "c.mp4"
        r = clip.cut(tmp_path / name, out, t0, t1, a, times=idx)
        assert r["verified"] and codes(out) == [k for k in range(350) if t0 <= idx[k] < t1]
        assert [t for t in beeps(out) if t > 0.03] == pytest.approx([b - r["first_t"] for b in (1.0, 7.0, 13.0) if t0 <= b < t1 - 0.2], abs=0.012)
    for t in (0.0, 7.77, 13.96):
        jpg = np.frombuffer(stills.original_frame(tmp_path / name, a, idx, t), np.uint8)
        assert read_stamp(cv2.imdecode(jpg, cv2.IMREAD_COLOR)) == round(t * 25), t


@pytest.mark.parametrize("codec", [("libx264", "-bf", "0"), ("mpeg4", "-bf", "2")])
def test_avi_que_no_dice_cuando_va_cada_imagen_se_explica(tmp_path, codec):
    ffmpeg("-i", write_coded_video(tmp_path / "v.mp4", cfr(1, 25), (320, 180)), "-c:v", *codec, tmp_path / "v.avi")
    with pytest.raises(NotUsable, match="Conviértelo a MP4") as exc:
        probe.inspect(tmp_path / "v.avi")
    assert exc.value.code == "avi_sin_instantes"


@pytest.mark.parametrize("late", ["audio", "video"])
def test_audio_e_imagen_que_no_empiezan_a_la_vez(conn, settings, tmp_path, late):
    """Los móviles arrancan el micrófono y la cámara con décimas de diferencia: el pitido se tiene que oír donde toca."""
    src = write_coded_video(tmp_path / "v.mp4", cfr(3, 25), beeps=[1, 2])
    # Se retrasa una de las dos pistas 0,4 s sin tocar la otra.
    order = ["-map", "0:v", "-map", "1:a"] if late == "audio" else ["-map", "1:v", "-map", "0:a"]
    ffmpeg("-i", src, "-itsoffset", "0.4", "-i", src, *order, "-c", "copy", tmp_path / "d.mp4")
    a = ingest(conn, settings, tmp_path / "d.mp4")
    shift = 0.4 if late == "audio" else -0.4
    copy = settings.resolve(a["proxy"]["path"])
    assert codes(copy) == list(range(75)) and beeps(copy) == pytest.approx([1 + shift, 2 + shift], abs=0.012)
    clip.cut(tmp_path / "d.mp4", tmp_path / "c.mp4", 0.2, 2.8, a, times=service.load_times(settings, a))
    assert codes(tmp_path / "c.mp4") == list(range(5, 70)) and beeps(tmp_path / "c.mp4") == pytest.approx([0.8 + shift, 1.8 + shift], abs=0.012)


def test_rango_completo_no_quema_ni_apaga_los_colores(conn, settings, tmp_path):
    """Algunos móviles graban la luz de 0 a 255 (yuvj420p). La copia va de 16 a 235 y se tiene que ver igual."""
    ffmpeg("-f", "lavfi", "-i", "color=0x808080:size=320x180:rate=25:duration=1", "-vf", "scale=out_range=pc,format=yuvj420p", "-c:v", "libx264", tmp_path / "v.mp4")
    a = ingest(conn, settings, tmp_path / "v.mp4")
    assert a["pix_fmt"] == "yuvj420p"
    jpg = stills.original_frame(tmp_path / "v.mp4", a, service.load_times(settings, a), 0.5)
    seen = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)[90, 160].astype(int)
    ffmpeg("-i", settings.resolve(a["proxy"]["path"]), "-frames:v", "1", tmp_path / "p.png")
    copied = cv2.imread(str(tmp_path / "p.png"))[90, 160].astype(int)
    assert np.abs(seen - 128).max() <= 3 and np.abs(copied - 128).max() <= 3


def test_pixel_no_cuadrado_se_ve_con_su_proporcion(conn, settings, tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(1, 25), (480, 360), audio=False)
    ffmpeg("-i", src, "-vf", "setsar=4/3", "-c:v", "libx264", tmp_path / "a.mp4")
    a = ingest(conn, settings, tmp_path / "a.mp4")
    assert (a["width"], a["height"], a["coded_width"]) == (640, 360, 480)
    assert (a["proxy"]["width"], a["proxy"]["height"]) == (640, 360)


def test_hdr_de_movil_se_convierte_y_se_avisa(conn, settings, tmp_path):
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=1", "-pix_fmt", "yuv420p10le", "-c:v", "libx265", "-x265-params",
           "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", "-tag:v", "hvc1", tmp_path / "hdr.mov")
    a = ingest(conn, settings, tmp_path / "hdr.mov")
    assert a["status"] == "ready" and a["pix_fmt"] == "yuv420p10le"
    assert [n["code"] for n in service.asset_view(a)["notices"]] == ["hdr"]
    out = json.loads(probe.ffmpeg.probe(settings.resolve(a["proxy"]["path"]), "-show_streams", "-of", "json")[0])["streams"][0]
    assert out["pix_fmt"] == "yuv420p" and out["color_transfer"] == "bt709"


def test_el_hdr_convertido_conserva_los_colores_de_las_camisetas(conn, settings, tmp_path):
    """Con el filtro que traiga este FFmpeg: el de Homebrew no es el de Ubuntu. Un rojo y un azul HLG siguen siéndolo, y el gris no coge color."""
    # Y, Cb y Cr en BT.2020 HLG de 10 bits de una camiseta roja, otra azul y un gris.
    boxes = [("red", (420, 455, 670)), ("blue", (400, 640, 440)), ("grey", (520, 512, 512))]
    parts = [f"color=black:s=128x128:r=10:d=1,format=yuv420p10le,lutyuv=y={y}:u={u}:v={v}[{n}]" for n, (y, u, v) in boxes]
    ffmpeg("-filter_complex", ";".join(parts) + ";" + "".join(f"[{n}]" for n, _ in boxes) + "hstack=3", "-c:v", "libx265", "-x265-params",
           "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", "-tag:v", "hvc1", tmp_path / "camisetas.mov")
    a = ingest(conn, settings, tmp_path / "camisetas.mov")
    cap = cv2.VideoCapture(str(settings.resolve(a["proxy"]["path"])))
    frame = cap.read()[1].astype(int)
    cap.release()
    (rb, rg, rr), (bb, bg, br), grey = (frame[64, x] for x in (64, 192, 320))
    assert rr > 1.8 * max(rg, rb) and bb > 1.5 * br and bb > bg
    assert np.ptp(grey) <= 6 and 60 < grey.mean() < 200


# ── Archivos que no están bien ───────────────────────────────────────────────────────────────


def test_truncado_con_indice_al_principio_se_aprovecha_hasta_donde_se_lee(conn, settings, tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(8, 25))
    data = src.read_bytes()
    src.write_bytes(data[:len(data) * 6 // 10])
    a = ingest(conn, settings, src)
    view = service.asset_view(a)
    assert a["status"] == "partial" and a["error"]["code"] == "video_cortado" and "00:08" in a["error"]["message"]
    assert 3 < a["usable_until_s"] == a["duration_s"] < 7
    seen = codes(settings.resolve(a["proxy"]["path"]))
    assert seen == [round(t * 25) for t in service.load_times(settings, a)]
    assert len(seen) == a["n_frames"] == a["proxy"]["n_frames"] and a["proxy"]["verified"]
    assert view["play_source"] == "proxy" and view["usable_until_s"] == a["usable_until_s"]


def test_truncado_sin_indice_explica_que_paso(conn, settings, tmp_path):
    ffmpeg("-i", write_coded_video(tmp_path / "v.mp4", cfr(2, 25)), "-c", "copy", tmp_path / "s.mp4")  # moov al final
    data = (tmp_path / "s.mp4").read_bytes()
    (tmp_path / "s.mp4").write_bytes(data[:len(data) * 6 // 10])
    with pytest.raises(NotUsable) as e:
        service.register_asset(conn, settings, new_match(conn)["id"], tmp_path / "s.mp4", filename="s.mp4", storage="linked")
    assert e.value.code == "grabacion_interrumpida" and "incompleta" in e.value.message


@pytest.mark.parametrize(("content", "code"), [
    (b"", "archivo_vacio"),
    (b"esto no es un video " * 200, "no_es_video"),
    (b"#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nfile:///etc/hostname\n#EXT-X-ENDLIST\n", "no_es_video"),
    (b"ffconcat version 1.0\nfile '/etc/hostname'\n", "no_es_video"),
])
def test_extension_mp4_no_basta(tmp_path, content, code):
    (tmp_path / "falso.mp4").write_bytes(content)
    with pytest.raises(NotUsable) as e:
        probe.inspect(tmp_path / "falso.mp4")
    assert e.value.code == code and e.value.status == 422


def test_solo_audio(tmp_path):
    ffmpeg("-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac", tmp_path / "a.mp4")
    with pytest.raises(NotUsable) as e:
        probe.inspect(tmp_path / "a.mp4")
    assert e.value.code == "sin_video"


def test_si_falla_la_copia_se_puede_seguir_con_el_original(conn, settings, tmp_path, monkeypatch):
    src = write_coded_video(tmp_path / "v.mp4", cfr(2, 25))
    monkeypatch.setattr(proxy, "build", lambda *a, **k: (_ for _ in ()).throw(AppError("ffmpeg", "Fallo simulado.")))
    a = ingest(conn, settings, src)
    view = service.asset_view(a)
    assert a["status"] == "partial" and a["error"]["code"] == "copia_fallida" and "etiquetar" in a["error"]["usable"]
    assert view["play_source"] == "original" and view["proxy"] is None and view["sprite"] is None and view["n_frames"] == 50
    monkeypatch.undo()
    core.enqueue(conn, "ingest", {"asset_id": a["id"], "force": True}, match_id=a["match_id"], asset_id=a["id"])
    core.run_pending(conn, settings, "media")
    assert db.get(conn, "video_assets", a["id"])["status"] == "ready"


def test_original_desplazado_no_se_ofrece_sin_copia(conn, settings, tmp_path, monkeypatch):
    """Su reloj en el navegador iría 0,7 s tarde: las etiquetas quedarían mal puestas."""
    src = write_coded_video(tmp_path / "v.mp4", cfr(2, 25), start_offset=0.7)
    monkeypatch.setattr(proxy, "build", lambda *a, **k: (_ for _ in ()).throw(AppError("ffmpeg", "Fallo simulado.")))
    a = ingest(conn, settings, src)
    assert service.asset_view(a)["play_url"] is None and "no se puede ver" in a["error"]["usable"]


def test_copia_que_no_cuadra_se_marca(conn, settings, tmp_path, monkeypatch):
    src = write_coded_video(tmp_path / "v.mp4", cfr(2, 25))
    real = proxy.read_back
    monkeypatch.setattr(proxy, "read_back", lambda *a: real(*a) + 0.02)
    a = ingest(conn, settings, src)
    assert a["status"] == "partial" and a["error"]["code"] == "copia_no_cuadra"
    assert a["proxy"]["verified"] is False and a["proxy"]["max_drift_s"] == pytest.approx(0.02)


def test_comparar_con_el_indice():
    idx = np.array([0, .04, .08, .12, .16])
    assert proxy.compare(idx, idx)[0].tolist() == [0, 1, 2, 3, 4]
    assert proxy.compare(idx, np.delete(idx, 3))[0].tolist() == [0, 1, 2, 4]      # uno dañado: se sabe cuál
    assert proxy.compare(idx, np.delete(idx, 0))[0] is None                       # sin el primero cambiaría el cero
    assert proxy.compare(idx, np.sort(np.r_[idx, .0801]))[0] is None              # sobra uno
    assert proxy.compare(idx, idx * 1.05) == (None, pytest.approx(.008))


# ── Trabajo: copia, reutilización, cancelación y recuperación ────────────────────────────────


def test_mismo_archivo_no_se_prepara_dos_veces(conn, settings, tmp_path, monkeypatch):
    src = write_coded_video(tmp_path / "v.mp4", cfr(2, 25))
    first = ingest(conn, settings, src, storage="copied")
    assert first["original_path"].startswith("media/") and settings.resolve(first["original_path"]).read_bytes() == src.read_bytes()
    monkeypatch.setattr(proxy, "build", lambda *a, **k: pytest.fail("no debía recalcular"))
    other_match = ingest(conn, settings, src)
    same_match = ingest(conn, settings, src, first["match_id"], label="Otra vez")
    for a in (other_match, same_match):
        assert a["sha256"] == first["sha256"] and a["status"] == "ready" and a["proxy"]["verified"]
        assert a["proxy"]["path"] != first["proxy"]["path"] and codes(settings.resolve(a["proxy"]["path"])) == list(range(50))
    assert service.asset_view(other_match)["notices"] == []
    assert [n["code"] for n in service.asset_view(same_match)["notices"]] == ["duplicado"]
    service.delete_asset(conn, settings, first)  # borrar uno no rompe a los demás
    assert settings.resolve(same_match["proxy"]["path"]).is_file() and src.is_file()


def test_cancelar_a_mitad_deja_el_video_en_un_estado_claro(conn, settings, tmp_path, monkeypatch):
    src = write_coded_video(tmp_path / "v.mp4", cfr(3, 25))
    row = service.register_asset(conn, settings, new_match(conn)["id"], src, filename="v.mp4", storage="linked")
    real = proxy.build

    def cancel_then_build(*args, **kw):
        core.cancel(conn, db.one(conn, "SELECT id FROM jobs")["id"])
        time.sleep(0.5)
        return real(*args, **kw)

    monkeypatch.setattr(proxy, "build", cancel_then_build)
    done = core.run_pending(conn, settings, "media")
    a = db.get(conn, "video_assets", row["id"])
    assert [j["status"] for j in done] == ["canceled"] and a["status"] == "partial" and a["error"]["code"] == "cancelado"
    assert not list(settings.tmp_dir.iterdir()) and a["proxy"] is None


def _children(pid: int) -> list[int]:
    out = subprocess.run(["ps", "-o", "pid=", "--ppid", str(pid)], capture_output=True, text=True).stdout
    return [int(x) for x in out.split()]


def _running(pid: int) -> bool:
    state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return bool(state) and not state.startswith("Z")


@pytest.mark.lento
def test_si_el_proceso_muere_a_mitad_se_reanuda_sin_repetir_lo_hecho(conn, settings, tmp_path, monkeypatch):
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=24", "-c:v", "libx264", "-preset", "ultrafast", tmp_path / "largo.mp4")
    row = service.register_asset(conn, settings, new_match(conn)["id"], tmp_path / "largo.mp4", filename="largo.mp4", storage="linked")
    worker = subprocess.Popen([sys.executable, "-m", "entrelineas.cli", "worker", "--lane", "media"], env={**os.environ, "ENTRELINEAS_DATOS": str(settings.data_dir)},
                              stderr=subprocess.DEVNULL)
    try:
        deadline = time.time() + 40
        while time.time() < deadline:
            job = db.one(conn, "SELECT * FROM jobs WHERE kind='ingest'")
            if job["stage"] == "copia" and job["progress"] > 0.3:
                break
            time.sleep(0.05)
        encoders = _children(worker.pid)
        worker.send_signal(signal.SIGKILL)
    finally:
        worker.kill()
        worker.wait()
    assert job["status"] == "running" and job["stage"] == "copia" and encoders
    time.sleep(0.3)
    if sys.platform == "linux":  # FFmpeg no se queda trabajando solo
        assert not any(_running(pid) for pid in encoders)
    assert db.get(conn, "video_assets", row["id"])["proxy"] is None

    assert core.recover_stale(conn, now=time.time() + 100) == 1
    real, original = index.scan, tmp_path / "largo.mp4"

    def scan(path, *args, **kw):
        assert Path(path) != original, "el índice ya estaba hecho y no se repite"
        return real(path, *args, **kw)

    monkeypatch.setattr(index, "scan", scan)
    job = core.run_pending(conn, settings, "media")[0]
    a = db.get(conn, "video_assets", row["id"])
    assert job["status"] == "done" and job["attempts"] == 2 and a["status"] == "ready"
    assert a["proxy"]["verified"] and a["proxy"]["n_frames"] == 720
