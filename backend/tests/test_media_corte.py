"""Corte exacto y composición: el fotograma pedido, en su instante, con su sonido y con el dibujo en su sitio."""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import av
import numpy as np
import pytest
from media_ayudas import beeps, codes, ffmpeg, flashes
from PIL import Image

from entrelineas.errors import AppError
from entrelineas.media import draw, index, probe, proxy, render
from entrelineas.media.clip import cut
from entrelineas.synth.coded import cfr, read_stamp, vfr, write_coded_video
from entrelineas.vision.samples import make_samples


def opened(path: Path) -> tuple[dict, np.ndarray]:
    info = probe.inspect(path)
    return info, index.read_times(path, info)


CASES = {
    "25 fps": (cfr(4, 25), {}),
    "30 fps": (cfr(4, 30), {}),
    "50 fps": (cfr(4, 50), {}),
    "59,94 fps": (cfr(4, 60000 / 1001), {}),
    "variable, girado 90, empieza en 0,7 s": (vfr(4, 3), {"size": (180, 320), "rotation": 90, "start_offset": 0.7}),
    "girado 180": (cfr(4, 25), {"rotation": 180}),
    "girado 270": (cfr(4, 25), {"size": (180, 320), "rotation": 270}),
    "panoramico 2,39": (cfr(4, 25), {"size": (516, 216)}),
    "sin audio": (vfr(4, 9), {"audio": False}),
}


@pytest.mark.parametrize("name", CASES)
def test_corte_exacto(tmp_path, name):
    times, options = CASES[name]
    options = {"size": (320, 180), **options}
    src = write_coded_video(tmp_path / "v.mp4", times, beeps=[1, 2, 3], **options)
    info, idx = opened(src)
    end = float(idx[-1]) + 0.04
    # Al principio, al final (pasándose), en medio, con los límites justo en dos fotogramas, y entero.
    for a, b in ((0.0, 0.8), (2.7, end + 5), (0.93, 2.41), (float(idx[20]), float(idx[55])), (0.0, end)):
        wanted = [k for k, t in enumerate(idx) if a <= t < b]
        out = tmp_path / "c.mp4"
        r = cut(src, out, a, b, info, times=idx)
        assert codes(out) == wanted
        assert (r["n_frames"], r["expected_frames"], r["verified"]) == (len(wanted), len(wanted), True)
        assert (r["first_t"], r["last_t"]) == (idx[wanted[0]], idx[wanted[-1]])
        written = proxy.read_back(out, proxy.timescale(info))
        assert np.allclose(written, idx[wanted] - idx[wanted[0]], atol=1e-9)
        with av.open(str(out)) as c:
            assert (c.streams.video[0].codec_context.width, c.streams.video[0].codec_context.height) == options["size"]
        if options.get("audio", True):
            # Un pitido en el borde queda partido y su inicio ya no se puede medir: se miran los que entran enteros.
            inside = [t for t in (x - times[0] for x in (1, 2, 3)) if a + 0.05 < t < min(b, end) - 0.15]
            heard = [t for t in beeps(out) if t > 0.03]
            assert heard[:len(inside)] == pytest.approx([t - idx[wanted[0]] for t in inside], abs=0.01)
        else:
            assert beeps(out) is None


@pytest.mark.parametrize("audio", [True, False])
def test_el_ultimo_fotograma_no_se_pierde(tmp_path, audio):
    """De 1,0 a 2,5 s a 25 fps son los fotogramas 25 a 62: con FFmpeg 7.1 el 62 estaba en el archivo, pero ningún reproductor lo enseñaba."""
    src = write_coded_video(tmp_path / "v.mp4", cfr(5, 25), beeps=[1, 3], audio=audio)
    info, idx = opened(src)
    r = cut(src, tmp_path / "c.mp4", 1.0, 2.5, info, times=idx)
    assert (r["n_frames"], r["verified"], r["last_t"]) == (38, True, pytest.approx(2.48))
    assert codes(tmp_path / "c.mp4") == list(range(25, 63))


def test_la_duracion_del_ultimo_fotograma_la_pone_la_aplicacion(tmp_path):
    """La causa del fotograma perdido: esa duración quedaba a lo que adivinara cada versión de FFmpeg, y la 7.1 la deja en cero.

    Con un par de fotogramas más juntos que el resto, FFmpeg supone 50 por segundo (20 ms); el índice dice que un fotograma dura 40."""
    src = write_coded_video(tmp_path / "v.mp4", sorted([*cfr(3, 25), 0.42, 0.46]), audio=False)
    info, idx = opened(src)
    cut(src, tmp_path / "c.mp4", 1.0, 2.5, info, times=idx)
    proxy.build(src, tmp_path / "p.mp4", info, idx)
    for name, last in (("c.mp4", 1.48), ("p.mp4", 2.96)):
        out = json.loads(proxy.ffmpeg.probe(tmp_path / name, "-show_entries", "packet=pts_time,duration_time", "-of", "json")[0])["packets"][-1]
        assert (float(out["pts_time"]), float(out["duration_time"])) == (pytest.approx(last, abs=1e-6), pytest.approx(0.04, abs=1e-6)), name


@pytest.fixture
def como_ffmpeg_7(monkeypatch):
    """Hace que cualquier versión se comporte como FFmpeg 7: `setpts` borra lo que dura cada fotograma y la frecuencia del vídeo."""
    knows = "strip_fps" in subprocess.run([proxy.ffmpeg.tool("ffmpeg"), "-hide_banner", "-h", "filter=setpts"], capture_output=True, text=True).stdout
    forget, real = ":strip_fps=1" if knows else ",interleave=nb_inputs=1", proxy.ffmpeg.run
    monkeypatch.setattr(proxy.ffmpeg, "run", lambda args, **kw: real([re.sub(r"(?<!a)setpts=[^,]+", lambda m: m[0] + forget, a) for a in args], **kw))


@pytest.mark.parametrize("fps", [25, 30, 50])
@pytest.mark.parametrize("version", ["la instalada", "como la 7"])
def test_el_ultimo_fotograma_tambien_se_ve(tmp_path, request, version, fps):
    """Con FFmpeg 7.1.6, de 1,0 a 2,5 s salían 37 fotogramas y no 38: el último estaba escrito con duración 0, fuera de la lista de edición."""
    if version == "como la 7":
        request.getfixturevalue("como_ffmpeg_7")
    src = write_coded_video(tmp_path / "v.mp4", cfr(5, fps), beeps=[1, 3])
    info, idx = opened(src)
    scale, step = proxy.timescale(info), 1 / fps

    def written(path: Path) -> list[tuple[float, float]]:
        rows = [x.split(",") for x in probe.ffmpeg.probe(path, "-select_streams", "v:0", "-show_entries", "packet=pts,duration,flags", "-of", "csv=p=0")[0].split()]
        assert not any("D" in flags for *_, flags in rows), "hay fotogramas escritos que ningún reproductor enseña"
        return [(int(pts) / scale, int(length) / scale) for pts, length, _ in rows]

    for a, b in ((1.0, 2.5), (1.0, 1.0 + step / 2), (1.0, 5.0)):  # el caso que falló, un solo fotograma y hasta el final
        wanted = [k for k, t in enumerate(idx) if a <= t < b]
        r = cut(src, tmp_path / "c.mp4", a, b, info, times=idx)
        assert codes(tmp_path / "c.mp4") == wanted and wanted[0] == fps
        assert (r["n_frames"], r["expected_frames"], r["verified"]) == (len(wanted), len(wanted), True)
        assert np.allclose(written(tmp_path / "c.mp4"), [(idx[k] - idx[wanted[0]], step) for k in wanted], atol=1e-4)
    proxy.build(src, tmp_path / "p.mp4", info, idx)
    assert codes(tmp_path / "p.mp4") == list(range(5 * fps))
    assert np.allclose(written(tmp_path / "p.mp4"), [(t, step) for t in idx], atol=1e-4)


def test_sonido_e_imagen_siguen_juntos_tras_cortar(tmp_path):
    """El destello se ve en el fotograma que cubre el instante del pitido: como mucho un fotograma después."""
    src = write_coded_video(tmp_path / "v.mp4", cfr(8, 25), beeps=[2, 4, 6], start_offset=1.2)
    info, idx = opened(src)
    out = tmp_path / "c.mp4"
    cut(src, out, 0.31, 6.5, info, times=idx)
    seen, heard = flashes(out), beeps(out)
    assert len(seen) == len(heard) == 3
    assert all(-0.005 <= s - h <= 0.045 for s, h in zip(seen, heard, strict=True))


def test_dimensiones_impares(tmp_path):
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=321x181:rate=25:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv444p", tmp_path / "v.mp4")
    info, idx = opened(tmp_path / "v.mp4")
    r = cut(tmp_path / "v.mp4", tmp_path / "c.mp4", 0.2, 0.8, info, times=idx)
    assert r["verified"] and r["n_frames"] == 15
    out, _ = opened(tmp_path / "c.mp4")
    assert out["width"] % 2 == out["height"] % 2 == 0 and abs(out["width"] - 321) == abs(out["height"] - 181) == 1


def test_clip_sin_fotogramas_se_explica(tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(1, 10), audio=False)
    info, idx = opened(src)
    with pytest.raises(AppError) as e:
        cut(src, tmp_path / "c.mp4", 0.51, 0.55, info, times=idx)
    assert e.value.code == "clip_vacio"


def test_metadatos_legibles_y_sin_posicion(tmp_path):
    src = write_coded_video(tmp_path / "v.mp4", cfr(1, 25), audio=False)
    ffmpeg("-i", src, "-c", "copy", "-metadata", "location=+40.0-003.0/", tmp_path / "gps.mp4")
    info, idx = opened(tmp_path / "gps.mp4")
    cut(tmp_path / "gps.mp4", tmp_path / "c.mp4", 0, 1, info, times=idx, title="Recepción · 63:12", comment="0.00–1.00 s")
    tags = json.loads(probe.ffmpeg.probe(tmp_path / "c.mp4", "-show_format", "-of", "json")[0])["format"]["tags"]
    assert tags["title"] == "Recepción · 63:12" and tags["comment"] == "0.00–1.00 s" and not any("location" in k for k in tags)


# ── Composición ──────────────────────────────────────────────────────────────────────────────

GREEN, RED = (40, 80, 45), (220, 40, 40)


@pytest.fixture(scope="module")
def field(tmp_path_factory) -> tuple[Path, dict, np.ndarray]:
    """6 s a 25 fps con un cuadrado rojo que va de x=0,1 a x=0,88, siempre con los pies en y=0,7."""
    path = tmp_path_factory.mktemp("campo") / "v.mp4"

    def player(img, k, t):
        x = round((0.1 + 0.13 * t) * 640)
        img[200:252, x - 8:x + 8] = RED[::-1]  # el dibujo sintético trabaja en BGR

    write_coded_video(path, cfr(6, 25), beeps=[1, 3], draw=player)
    return (path, *opened(path))


def track(*missing: tuple[float, float]) -> dict:
    """Ruta como la que da vision.paths, con las cajas exactas y sin muestras en los huecos."""
    t = np.arange(0, 6, 0.1)
    keep = ~np.any([(t > a) & (t < b) for a, b in missing], axis=0) if missing else np.ones(len(t), bool)
    s = make_samples(t, np.c_[0.1 + 0.13 * t - 0.0125, np.full(60, 200 / 360), np.full(60, 0.025), np.full(60, 52 / 360)])[keep]
    spans, start = [], 0.0
    for a, b in missing:
        spans, start = [*spans, (start, a)], b
    seen = [*spans, (start, 5.9)]
    return {"samples": s, "visible": seen, "reliable": seen}


def frames(path: Path) -> list[np.ndarray]:
    with av.open(str(path)) as c:
        return [f.to_ndarray(format="rgb24") for f in c.decode(video=0)]


def reds(img: np.ndarray) -> np.ndarray:
    px = img.astype(int)
    return np.argwhere((px[..., 0] > 150) & (px[..., 1] < 100) & (px[..., 2] < 100))


def compose(field, tmp_path, a=1.0, b=5.0, **shot) -> tuple[dict, Path]:
    out = tmp_path / "r.mp4"
    return render.compose([render.Shot(*field[:1], field[1], field[2], a, b, **shot)], out, tmp_path), out


def test_encuadre_vertical_sigue_al_jugador(field, tmp_path):
    r, out = compose(field, tmp_path, render={"aspect": "9:16", "follow_player_id": "x"}, path=track((2.0, 3.0)))
    images = frames(out)
    assert r["verified"] and r["notes"] == [] and len(images) == r["n_frames"] == 100
    assert images[0].shape == (360, 202, 3) or images[0].shape == (360, 204, 3)
    centres = np.array([reds(i)[:, 1].mean() for i in images])
    assert np.abs(centres - images[0].shape[1] / 2).max() < 14  # el jugador se queda centrado, también en el hueco
    assert np.abs(np.diff(centres)).max() < 4                    # sin tirones


def test_encuadre_por_claves_e_interpolado(field, tmp_path):
    keys = [{"t": 1.0, "cx": 0.3}, {"t": 5.0, "cx": 0.7}]
    _, out = compose(field, tmp_path, render={"aspect": "1:1", "crop": keys})
    images = frames(out)
    assert images[0].shape == (360, 360, 3)
    for k in (0, 50, 99):  # a los 3 s el centro pedido es 0,5: el jugador (0,49) sale casi en medio
        t = 1 + k / 25
        left = min(max(0, (0.3 + 0.1 * (t - 1)) * 640 - 180), 280)
        assert reds(images[k])[:, 1].mean() == pytest.approx((0.1 + 0.13 * t) * 640 - left - 0.5, abs=1.5)


def test_sin_pista_fiable_no_se_finge_que_sigue(field, tmp_path):
    r, out = compose(field, tmp_path, 1, 3, render={"aspect": "9:16", "follow_player_id": "x", "highlight": "circle"}, path=None)
    assert r["verified"] and len(r["notes"]) == 2 and "centro de la imagen" in r["notes"][0]
    r, _ = compose(field, tmp_path, 1, 5, render={"aspect": "9:16", "follow_player_id": "x"}, path=track((1.2, 4.9)))
    assert len(r["notes"]) == 1  # se le ve menos del 40 % del clip


def test_marcador_a_los_pies_y_oculto_en_los_huecos(field, tmp_path):
    _, out = compose(field, tmp_path, render={"highlight": "circle"}, path=track((2.0, 3.0)))
    images = frames(out)

    def ring(img):  # solo la franja de los pies: más arriba está el balón, de un color parecido
        px = img[235:270].astype(int)
        return np.argwhere((px[..., 1] > 170) & (px[..., 2] < 150)) + (235, 0)

    for k in (5, 60, 95):
        t = 1 + k / 25
        found = ring(images[k])
        y, x = (found.min(axis=0) + found.max(axis=0)) / 2
        assert (x, y) == (pytest.approx((0.1 + 0.13 * t) * 640, abs=2), pytest.approx(252, abs=2))
        assert np.ptp(found[:, 1]) == pytest.approx(2 * 0.2 * 52, abs=4)  # radio: un quinto de la altura del jugador
    assert all(len(ring(images[k])) == 0 for k in range(27, 49))  # de 2,08 s a 2,96 s no se le ve


def test_foco_oscurece_todo_menos_al_jugador(field, tmp_path):
    _, out = compose(field, tmp_path, 2, 3, render={"highlight": "spot"}, path=track())
    img = frames(out)[0].astype(int)
    assert img[300, 600, 1] == pytest.approx(GREEN[1] * 0.45, abs=6)
    x = round(0.36 * 640)
    assert img[226, x + 14, 1] == pytest.approx(GREEN[1], abs=8) and len(reds(img.astype(np.uint8))) > 500


def test_los_colores_no_cambian_al_pasar_por_el_dibujo(field, tmp_path):
    _, out = compose(field, tmp_path, 1, 2, render={"annotations": True})
    before, after = np.array(GREEN), frames(out)[3][300, 500].astype(int)
    assert np.abs(before - after).max() <= 6


TAGS = ("color_space", "color_transfer", "color_primaries")


@pytest.mark.parametrize(("size", "tags"), [((640, 360), ("bt470bg", "bt470bg", "bt470bg")), ((640, 360), ("bt709", "bt709", "bt709")), ((1280, 720), ("smpte170m", "smpte170m", "smpte170m")), ((640, 360), None)])
def test_el_clip_dibujado_declara_el_color_del_original(tmp_path, size, tags):
    src = write_coded_video(tmp_path / "v.mp4", cfr(1, 25), size)
    if tags:
        w, trc, prim = tags
        ffmpeg("-i", src, "-vf", f"scale=out_color_matrix={w.removesuffix('bg')}:out_range=tv,setparams=colorspace={w}:color_trc={trc}:color_primaries={prim}", "-c:v", "libx264", tmp_path / "t.mp4")
        src = tmp_path / "t.mp4"
    plain, drawn = tmp_path / "corte.mp4", tmp_path / "dibujo.mp4"
    info, idx = opened(src)
    cut(src, plain, 0, 1, info, times=idx)
    render.compose([render.Shot(src, info, idx, 0, 1, render={"title_card": True}, card=("Título",))], drawn, tmp_path)
    seen = [json.loads(proxy.ffmpeg.probe(x, "-select_streams", "v:0", "-show_entries", f"stream={','.join(TAGS)}", "-of", "json")[0])["streams"][0] for x in (src, plain, drawn)]
    assert seen[0] == seen[1] == seen[2] == (dict(zip(TAGS, tags, strict=True)) if tags else {})
    y, x = round(size[1] * 0.8), round(size[0] * 0.8)
    before, after = frames(src)[3][y, x].astype(int), frames(drawn)[-3][y, x].astype(int)
    assert np.abs(before - after).max() <= 6


def note(kind, geometry, a, b, text="", **style) -> dict:
    return {"kind": kind, "t_start": a, "t_end": b, "geometry": geometry, "style": style, "text": text}


def test_anotaciones_en_su_sitio_y_en_su_momento(field, tmp_path):
    drawn = [note("line", {"x1": .5, "y1": .3, "x2": .9, "y2": .3}, 2.0, 3.0, color="#ffffff", width=6),
             note("circle", {"x": .8, "y": .8, "rx": .05, "ry": .1}, 2.0, 3.0, color="#338ced")]
    r, out = compose(field, tmp_path, 1, 4, render={"annotations": True}, annotations=drawn)
    images = frames(out)
    assert r["verified"] and r["n_frames"] == 75
    lit = [k for k, i in enumerate(images) if i[108, 450].min() > 200]
    assert lit == list(range(25, 50))                            # [2,0, 3,0) s del vídeo
    assert images[30][108, 330].min() > 200 and images[30][108, 300].min() < 100 and images[30][118, 450].min() < 100
    x, y = round(.85 * 640), round(.8 * 360)                      # extremo derecho de la elipse
    assert images[30][y, x, 2] > 150 and images[30][y, round(.8 * 640), 2] < 100
    _, off = compose(field, tmp_path, 1, 4, render={"highlight": "none"}, annotations=drawn)
    assert all(i[108, 450].min() < 100 for i in frames(off))      # solo se dibujan si se piden


def test_pausa_congela_la_imagen_y_calla_el_sonido(field, tmp_path):
    pause = note("pause", {"hold_s": 1.0}, 2.0, 2.04)
    r, out = compose(field, tmp_path, 1, 4, render={"annotations": True}, annotations=[pause])
    assert r["verified"] and r["n_frames"] == r["expected_frames"] == 75 + 25 and r["duration_s"] == pytest.approx(4.0)
    assert codes(out) == [*range(25, 51), *[50] * 25, *range(51, 100)]
    written = proxy.read_back(out, render.TICKS)
    assert np.allclose(np.diff(written), 0.04, atol=2e-5)
    assert beeps(out) == pytest.approx([0.0, 3.0], abs=0.011)     # el de 3 s suena un segundo más tarde


@pytest.mark.parametrize(("kind", "geometry", "inside", "outside"), [
    ("cone", {"x": .5, "y": .5, "angle": 0, "spread": 60, "length": .2}, (.65, .5), (.35, .5)),
    ("cone", {"x": .5, "y": .5, "angle": 90, "spread": 60, "length": .2}, (.5, .75), (.5, .25)),
    ("arrow", {"x1": .1, "y1": .5, "x2": .5, "y2": .5}, (.3, .5), (.6, .5)),
    ("text", {"x": .2, "y": .5}, None, (.2, .6)),
])
def test_geometria_del_editor(kind, geometry, inside, outside):
    w, h = 400, 200
    canvas = np.zeros((h, w, 3), np.uint8)
    draw.blend(canvas, draw.annotation(note(kind, geometry, 0, 1, text="Señal ¡aquí!", color="#ffffff"), w, h))
    lit = canvas.max(axis=2) > 30
    assert lit.any() and not lit[round(outside[1] * h), round(outside[0] * w)]
    if inside:
        assert lit[round(inside[1] * h), round(inside[0] * w)]
    else:
        y, x = np.argwhere(lit).T
        assert x.min() >= .2 * w - 4 and y.min() < .5 * h  # arranca en x y se apoya en y


def test_curva_pasa_por_donde_en_el_editor():
    """Punto medio de una cuadrática: a mitad de camino entre la cuerda y el punto de control (curva · longitud)."""
    canvas = np.zeros((200, 400, 3), np.uint8)
    draw.blend(canvas, draw.annotation(note("line", {"x1": .25, "y1": .75, "x2": .75, "y2": .75}, 0, 1, color="#ffffff", width=3, curve=0.5), 400, 200))
    rows = np.flatnonzero(canvas[:, 200, 0] > 100)
    assert rows.mean() == pytest.approx(150 - 0.5 * 200 / 2, abs=1)


def test_montaje_de_videos_distintos(field, tmp_path):
    vertical = write_coded_video(tmp_path / "movil.mp4", vfr(3, 6), (180, 320), rotation=90, beeps=[1], start_offset=0.4)
    mute = write_coded_video(tmp_path / "mudo.mp4", cfr(2, 50), (320, 180), audio=False)
    shots = [render.Shot(field[0], field[1], field[2], 0.5, 3.5), render.Shot(vertical, *opened(vertical), 0.2, 1.7, card=("Señal", "Partido · 12:30")),
             render.Shot(mute, *opened(mute), 0.5, 1.0)]
    out = tmp_path / "m.mp4"
    r = render.compose(shots, out, tmp_path, title="Montaje")
    kept = [[k for k, t in enumerate(s.times) if s.t_start <= t < s.t_end] for s in shots]
    images, at = frames(out), proxy.read_back(out, render.TICKS)
    step = index.frame_step(shots[1].times)
    n_card = round(2 / step)
    assert r["verified"] and len(images) == r["n_frames"] == r["expected_frames"] == sum(map(len, kept)) + n_card
    assert {i.shape for i in images} == {(360, 640, 3)}           # el lienzo es el del clip que más dura
    assert (np.diff(at) > 0).all()

    first = [read_stamp(i[..., ::-1]) for i in images[:75]]
    assert first == kept[0]
    # El vertical entra entero, con bandas: 360 de alto son 202 o 203 de ancho en el centro.
    small = [np.asarray(Image.fromarray(i[:, 219:422]).resize((180, 320))) for i in images[75 + n_card:75 + n_card + len(kept[1])]]
    assert [read_stamp(i[..., ::-1]) for i in small] == kept[1]
    assert images[75 + n_card][180, 100].max() < 20
    last = [np.asarray(Image.fromarray(i).resize((320, 180))) for i in images[-len(kept[2]):]]
    assert [read_stamp(i[..., ::-1]) for i in last] == kept[2]

    # Pitidos: 1 s y 3 s del primero, que empieza en el fotograma de 0,52 s, y 1 s del vertical, tras su rótulo.
    assert beeps(out) == pytest.approx([0.48, 2.48, at[75 + n_card] + 1 - shots[1].times[kept[1][0]]], abs=0.012)


def test_lienzo_y_medidas_pares():
    def shot(w, h, seconds, **options):
        return render.Shot(Path("x"), {"width": w, "height": h, "probe": {"audio_stream": None}}, np.arange(0, 60, .04), 0, seconds, options)

    assert render.canvas([shot(3840, 2160, 5), shot(1080, 1920, 4)]) == (1920, 1080)
    assert render.canvas([shot(3840, 2160, 5)]) == (3840, 2160)
    assert render.canvas([shot(1280, 720, 5, aspect="9:16")]) in ((404, 720), (406, 720))
    assert render.canvas([shot(1080, 1920, 5, aspect="9:16")]) == (1080, 1920)
    assert render.canvas([shot(1080, 1920, 5, aspect="1:1")]) == (1080, 1080)
    assert render.canvas([shot(1721, 719, 5)]) == (1720, 720)
