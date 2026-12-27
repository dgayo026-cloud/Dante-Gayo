"""Detectores, modelos y perfiles. Las imágenes dibujadas prueban las reglas; la calidad en vídeo real no se prueba aquí."""

from __future__ import annotations

import hashlib
import threading
import time
from dataclasses import replace
from functools import partial
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from entrelineas.errors import AppError
from entrelineas.jobs import core
from entrelineas.synth.coded import stamp
from entrelineas.synth.scenarios import short
from entrelineas.vision import detect, models, profiles
from entrelineas.vision import samples as smp

GREEN, RED, WHITE, NAVY = (60, 125, 70), (40, 60, 205), (235, 235, 235), (90, 40, 30)
W, H = 960, 540


def pitch() -> np.ndarray:
    """Césped con bandas y algo de ruido, y una franja de grada gris arriba."""
    img = np.zeros((H, W, 3), np.uint8)
    img[:] = GREEN
    for x in range(0, W, 160):
        img[:, x:x + 80] = (56, 116, 64)
    img[:90] = (95, 90, 88)
    return cv2.add(img, np.random.default_rng(1).integers(0, 6, img.shape, np.uint8))


def player(img: np.ndarray, x: int, foot: int, shirt=RED) -> list[float]:
    """Persona de pie, más grande cuanto más abajo pisa. Devuelve su caja normalizada."""
    h = round(24 + .07 * foot)
    w = round(h * .36)
    cv2.rectangle(img, (x - w // 2, foot - round(h * .84)), (x + w // 2, foot - round(h * .45)), shirt, -1)
    cv2.rectangle(img, (x - w // 2 + 1, foot - round(h * .45)), (x + w // 2 - 1, foot - round(h * .28)), NAVY, -1)
    for dx in (-w // 4, w // 4):
        cv2.rectangle(img, (x + dx - 2, foot - round(h * .28)), (x + dx + 2, foot), (110, 150, 200), -1)
    cv2.circle(img, (x, foot - round(h * .92)), round(h * .08), (110, 150, 200), -1)
    return [(x - w / 2) / W, (foot - h) / H, w / W, h / H]


def boxes(d: np.ndarray, cls: int) -> np.ndarray:
    return np.stack([d[k][d["cls"] == cls] for k in "xywh"], 1).astype(float)


def iou(a, b) -> float:
    (ax, ay, aw, ah), (bx, by, bw, bh) = a, b
    inter = max(0, min(ax + aw, bx + bw) - max(ax, bx)) * max(0, min(ay + ah, by + bh) - max(ay, by))
    return inter / (aw * ah + bw * bh - inter)


# ── Básico ───────────────────────────────────────────────────────────────────────────────────


def test_encuentra_a_los_jugadores_y_no_las_lineas_ni_las_sombras_ni_el_rotulo():
    img = pitch()
    # Las líneas miden 12 cm: entre 2 y 4 píxeles donde un jugador mide de 30 a 62.
    cv2.line(img, (0, 200), (W, 260), WHITE, 2)                                  # pasa por los pies de un jugador
    cv2.ellipse(img, (480, 330), (150, 60), 0, 0, 360, WHITE, 3)                 # círculo central: sus lados son casi verticales
    cv2.fillPoly(img, [np.array([[700, 90], [702, 90], [644, H], [640, H]])], WHITE)   # medio campo, vertical en la imagen
    for x, y in ((250, 420), (840, 300)):                                        # sombras: césped más oscuro, sin nadie encima
        cv2.ellipse(img, (x, y), (26, 7), 0, 0, 360, tuple(int(c * .6) for c in GREEN), -1)
    stamp(img, 12345)
    truth = [player(img, x, y, shirt=s) for x, y, s in ((120, 300, RED), (300, 330, WHITE), (560, 240, RED), (780, 420, WHITE), (90, 470, RED), (880, 200, WHITE))]
    det = detect.BasicDetector()
    for _ in range(8):                                                           # con unas decenas de personas aprende la escala
        out = det.detect(img)
    found = boxes(out, smp.PERSON)
    assert len(found) == len(truth)
    for box in truth:
        assert max(iou(box, f) for f in found) > .55


def test_el_balon_es_blanco_redondo_y_no_un_punto_del_campo_ni_una_media():
    img = pitch()
    for x, y in ((120, 300), (300, 330), (560, 240), (780, 420), (90, 470), (880, 200)):
        player(img, x, y)
    white_socks = (640, 480)
    player(img, *white_socks, shirt=WHITE)
    cv2.rectangle(img, (633, 468), (647, 480), WHITE, -1)
    cv2.circle(img, (420, 400), 3, (245, 245, 245), -1)
    det = detect.BasicDetector()
    for _ in range(8):
        out = det.detect(img)
    (ball,) = boxes(out, smp.BALL)
    assert (ball[0] + ball[2] / 2) * W == pytest.approx(420.5, abs=1.5) and (ball[1] + ball[3] / 2) * H == pytest.approx(400.5, abs=1.5)
    assert det.detect(np.full((H, W, 3), 120, np.uint8)).size == 0               # sin césped no se busca nada


@pytest.mark.lento
def test_sobre_video_sintetico_encuentra_a_casi_todos(synth_dir):
    from entrelineas.bench import vision_eval
    row = vision_eval.evaluate(short("fijo", 4.0), "basico", ("dos_etapas",), folder=synth_dir)[0]
    assert row["prec_personas"] > .85 and row["sens_jugador"] > .8
    assert row["idf1"] > .75 and row["equipo_acierto"] == 1.0


# ── YOLOX: lo que hay alrededor de la red ────────────────────────────────────────────────────


def test_letterbox_conserva_proporcion_y_rellena_con_gris():
    img = np.full((100, 200, 3), 10, np.uint8)
    blob, scale = detect.letterbox(img, 416)
    assert blob.shape == (1, 3, 416, 416) and blob.dtype == np.float32
    assert scale == pytest.approx(2.08)
    assert blob[0, :, :208].max() == 10 and blob[0, :, 208:].min() == 114        # sin normalizar: 0..255


def test_decodificacion_de_rejillas_a_mano():
    n = 52 * 52 + 26 * 26 + 13 * 13                                              # 416 px a pasos 8, 16 y 32
    raw = np.zeros((n, 85), np.float32)
    out = detect.decode_yolox(raw, 416)
    # Celda (fila 1, columna 2) de la rejilla de paso 8: centro (2·8, 1·8), tamaño e⁰·8.
    assert out[52 + 2, :4].tolist() == [16, 8, 8, 8]
    # Primera celda de la rejilla de paso 32, con desplazamiento 0,5 y logaritmo del tamaño ln 2.
    raw[52 * 52 + 26 * 26, :4] = (.5, .5, np.log(2), np.log(2))
    assert detect.decode_yolox(raw, 416)[52 * 52 + 26 * 26, :4] == pytest.approx([16, 16, 64, 64])


def test_mosaicos_cubren_todo_y_no_repiten_a_quien_cae_en_el_borde():
    for length, view in ((1280, 640), (720, 640), (1920, 416), (300, 640)):
        at = detect.tile_origins(length, min(view, length), .2)
        assert at[0] == 0 and at[-1] + min(view, length) == length
        assert all(b - a <= view * .8 + 1 for a, b in zip(at, at[1:], strict=False))
    # La misma persona entera en un mosaico y cortada por la mitad en el vecino; y otra distinta pegada a ella.
    whole, half, other = [100, 50, 120, 100], [100, 50, 111, 100], [119, 50, 139, 100]
    keep = detect.merge_boxes(np.array([half, whole, other], float), np.array([.9, .8, .7]), np.array([True, False, False]), .5)
    assert sorted(keep.tolist()) == [1, 2]


@pytest.mark.modelo
@pytest.mark.parametrize("model_id", list(models.MODELS))
def test_la_red_carga_y_responde_con_una_imagen(model_id):
    from entrelineas.config import get_settings
    if not models.is_installed(model_id, get_settings()):
        pytest.skip("modelo sin descargar")
    det = detect.YoloxDetector(detect.YoloxConfig(model_id), get_settings())
    assert det.model["license"] == "Apache-2.0"
    out = det.detect(pitch())
    assert out.dtype == smp.DETECTION and (out["conf"] <= 1).all()


# ── Modelos ──────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def server():
    """Servidor local que hace de sitio de descarga."""
    files = SimpleNamespace(body=b"", cut=False)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", str(len(files.body)))
            self.end_headers()
            self.wfile.write(files.body[:len(files.body) // 2] if files.cut else files.body)

        def log_message(self, *_):
            pass
    http = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=http.serve_forever, daemon=True).start()
    files.url = f"http://127.0.0.1:{http.server_port}/m.onnx"
    yield files
    http.shutdown()


def fake_model(monkeypatch, url: str, body: bytes) -> str:
    spec = replace(models.MODELS["yolox_tiny"], url=url, sha256=hashlib.sha256(body).hexdigest(), size_bytes=len(body))
    monkeypatch.setitem(models.MODELS, "yolox_tiny", spec)
    return "yolox_tiny"


def test_descarga_verificada_y_de_una_vez(settings, server, monkeypatch):
    body = np.random.default_rng(0).bytes(300_000)
    server.body = body
    mid = fake_model(monkeypatch, server.url, body)
    assert not models.is_installed(mid, settings)
    seen = []
    path = models.download(mid, settings, on_progress=seen.append)
    assert path.read_bytes() == body and models.is_installed(mid, settings) and seen[-1] == 1.0
    server.body = b""
    assert models.download(mid, settings) == path                                # ya está: ni se conecta


@pytest.mark.parametrize("fault", ["alterado", "cortado", "sin_red"])
def test_una_descarga_mala_no_deja_nada(settings, server, monkeypatch, fault):
    body = bytes(200_000)
    mid = fake_model(monkeypatch, "http://127.0.0.1:9/m.onnx" if fault == "sin_red" else server.url, body)
    server.body, server.cut = (b"x" + body[1:] if fault == "alterado" else body), fault == "cortado"
    with pytest.raises(AppError) as err:
        models.download(mid, settings)
    assert not list(settings.models_dir.iterdir())
    if fault == "sin_red":                                                       # dice qué hacer a mano
        assert "yolox_tiny.onnx" in err.value.message and "github.com" in err.value.message or server.url.split(":")[0] in err.value.message


def test_los_modelos_se_descargan_desde_la_aplicacion(settings, conn, client, server, monkeypatch):
    body = np.random.default_rng(1).bytes(120_000)
    server.body = body
    for mid in models.MODELS:
        monkeypatch.setitem(models.MODELS, mid, replace(models.MODELS[mid], url=server.url, sha256=hashlib.sha256(body).hexdigest(), size_bytes=len(body)))
    asked = client.post("/api/system/models")
    assert asked.status_code == 202 and asked.json()["kind"] == "models"
    assert client.post("/api/system/models").json()["id"] == asked.json()["id"], "pulsar dos veces no descarga dos veces"
    done, = core.run_pending(conn, settings, "media")
    assert done["status"] == "done" and done["result"] == {"installed": list(models.MODELS)}
    assert all(p["available"] for p in client.get("/api/meta/hardware").json()["profiles"]) and profiles.default(settings) == "rapido"
    client.post("/api/system/models")                                             # con todo instalado no hace nada
    assert core.run_pending(conn, settings, "media")[0]["result"] == {"installed": []}


def test_si_la_descarga_falla_el_trabajo_dice_por_que(settings, conn, client, monkeypatch):
    fake_model(monkeypatch, "http://127.0.0.1:9/m.onnx", b"x" * 1000)
    client.post("/api/system/models")
    job, = core.run_pending(conn, settings, "media")
    assert job["status"] == "error" and job["error"]["code"] == "sin_descarga" and not list(settings.models_dir.iterdir())


def test_los_arboles_y_el_talud_de_detras_no_son_campo():
    """Visto en vídeo real: el verde del fondo entraba en la zona del campo y el detector buscaba jugadores en los tejados."""
    img = np.full((720, 1280, 3), (205, 200, 195), np.uint8)
    green, rng = (45, 140, 80), np.random.default_rng(3)
    cv2.rectangle(img, (0, 150), (1280, 235), (40, 120, 70), -1)                  # talud
    for x in range(20, 1280, 60):
        cv2.fillConvexPoly(img, np.array([[x, 40 + x % 7 * 6], [x - 26, 160], [x + 26, 160]]), (38, 95, 55))
    cv2.rectangle(img, (0, 236), (1280, 258), (60, 60, 150), -1)                  # pista de atletismo
    cv2.rectangle(img, (0, 259), (1280, 720), green, -1)
    for x, y in rng.integers((40, 300), (1240, 700), (20, 2)):
        cv2.rectangle(img, (int(x), int(y) - 40), (int(x) + 16, int(y)), (200, 60, 30), -1)
    region = detect.find_grass(img).region
    assert not region[:250].any(), "árboles, talud y pista quedan fuera"
    assert (region[275:710, 10:1270] > 0).mean() > .99, "y el campo entero, dentro"


@pytest.mark.parametrize(("width", "line"), [(1280, 10), (1920, 15)])
def test_la_linea_de_medio_campo_no_parte_el_campo(width, line):
    """Visto en vídeo real: con la línea de abajo arriba, se perdía a todos los jugadores de un lado."""
    h = width * 9 // 16
    img = np.full((h, width, 3), (205, 200, 195), np.uint8)
    cv2.rectangle(img, (0, h // 4), (width, h), (45, 140, 80), -1)
    cv2.line(img, (int(.52 * width), h // 4), (int(.44 * width), h), (235, 240, 238), line)
    region = detect.find_grass(img).region
    assert (region[int(.3 * h):-10, 10:-10] > 0).mean() > .99
    assert not region[:int(.23 * h)].any()


def test_sin_modelo_se_explica_y_el_basico_sigue_disponible(settings):
    with pytest.raises(AppError) as err:
        models.load_session("yolox_s", settings)
    assert err.value.code == "falta_modelo" and "Básico" in err.value.message
    assert profiles.default(settings) == "basico"
    by_id = {p["id"]: p for p in profiles.available(settings)}
    assert by_id["basico"]["available"] and by_id["basico"]["unavailable_reason"] is None
    assert not by_id["detallado"]["available"] and "36 MB" in by_id["detallado"]["unavailable_reason"]
    assert [p["id"] for p in profiles.available(settings) if p["recommended"]] == ["rapido"]
    path = models.path_of("yolox_s", settings)
    path.write_bytes(b"otro archivo")
    with pytest.raises(AppError) as err:
        models.load_session("yolox_s", settings)
    assert err.value.code in ("modelo_alterado", "falta_modelo")


def test_hardware_con_la_forma_del_contrato(settings, conn):
    info = models.hardware_info(settings, conn)
    assert set(info) == {"providers", "cpu_count", "memory_gb", "platform", "models", "profiles"}
    assert "CPUExecutionProvider" in info["providers"]
    assert {m["id"] for m in info["models"]} == {"yolox_tiny", "yolox_s"} and all(m["license"] == "Apache-2.0" and not m["installed"] for m in info["models"])
    assert all(set(p) == {"id", "label", "description", "recommended", "available", "unavailable_reason", "config", "cost"} for p in info["profiles"])


def test_ajustes_de_perfil_validados():
    assert profiles.resolve("basico", {"hz": 5, "tracker": "sort"}) == {**profiles.PROFILES["basico"].config, "hz": 5.0, "tracker": "sort"}
    bad = partial(pytest.raises, AppError)
    for overrides in ({"hz": 0}, {"hz": "10"}, {"detector": "yolox_s"}, {"tracker": "magia"}, {"ball": 1}, {"otra": 1}):
        with bad() as err:
            profiles.resolve("basico", overrides)
        assert err.value.code == "ajuste_no_valido"
    with bad():
        profiles.resolve("inventado")


# ── Muestras ─────────────────────────────────────────────────────────────────────────────────


def test_muestras_empaquetadas_y_leidas_por_rango(conn, make):
    from entrelineas import db
    m = make.match()
    run = db.insert(conn, "analysis_runs", {"match_id": m.match["id"], "asset_id": m.asset["id"], "kind": "tracking", "config_hash": "x", "t_start": 0, "t_end": 60})
    t = np.arange(600) / 10
    s = smp.make_samples(t, np.c_[t / 100, t * 0 + .5, t * 0 + .02, t * 0 + .1])
    track = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": m.match["id"], "asset_id": m.asset["id"], "cls": "player", "t_start": 0, "t_end": 59.9, "n": 600})
    smp.write_track(conn, track["id"], s)
    assert db.one(conn, "SELECT count(*) AS n FROM track_chunks WHERE track_id=?", (track["id"],))["n"] == 3   # 60 s en trozos de 20
    assert (smp.read_track(conn, track["id"]) == s).all()
    part = smp.read_track(conn, track["id"], 19.95, 20.15)
    assert part["t"].tolist() == [20.0, 20.1] and part["x"] == pytest.approx([.2, .201])


@pytest.mark.parametrize(("fallo", "usa"), [(None, "CoreML"), ("distinto", "CPU"), ("lento", "CPU"), ("no_arranca", "CPU"), ("no_calcula", "CPU")])
def test_la_aceleradora_solo_se_usa_si_da_lo_mismo_que_la_cpu_y_no_tarda_mas(monkeypatch, fallo, usa):
    class Session:
        def __init__(self, name):
            self.name = name

        def get_inputs(self):
            return [SimpleNamespace(name="images")]

        def run(self, _, feed):
            fast = self.name == "CoreML"
            if fast and fallo == "no_calcula":
                raise RuntimeError("operación sin soporte")
            time.sleep(.03 if not fast else .09 if fallo == "lento" else .002)
            return [feed["images"][:, 0, :4, :4] / 255 + (.2 if fast and fallo == "distinto" else .001 if fast else 0)]

    def session(path, *names):
        if names[0].startswith("CoreML") and fallo == "no_arranca":
            raise RuntimeError("no arranca")
        return Session(names[0].removesuffix("ExecutionProvider"))

    monkeypatch.setattr(models, "providers", lambda: ("CoreMLExecutionProvider", "CPUExecutionProvider"))
    monkeypatch.setattr(models, "_session", session)
    assert models._best_session(Path("x.onnx"), 32).name == usa
