"""La segunda mirada al balón: qué ventanas se miran, y que solo añade candidatos."""

from types import SimpleNamespace

import numpy as np
import pytest

from entrelineas.errors import AppError
from entrelineas.vision import jobs, models, profiles
from entrelineas.vision import samples as smp
from entrelineas.vision.focus import BallFocus, FocusConfig
from entrelineas.vision.motion import Pair

W, H, HZ, SIDE = 1920, 1080, 8.0, 288
IMG = np.zeros((H, W, 3), np.uint8)
STILL = Pair(np.eye(3), .9)


def dets(*items):
    """(clase, centro x, centro y, seguridad) -> DETECTION. Un balón mide 12 px."""
    out = np.zeros(len(items), smp.DETECTION)
    for i, (cls, x, y, conf) in enumerate(items):
        w, h = (12 / W, 12 / H) if cls == smp.BALL else (24 / W, 70 / H)
        out[i] = (0, cls, x - w / 2, y - h / 2, w, h, conf)
    return out


class Scene:
    """Un balón que las ventanas ven siempre que cae dentro, y que los mosaicos ven solo en los fotogramas de `seen`."""

    def __init__(self, where, seen, config=None, conf=.3, people=()):
        self.where, self.seen, self.conf, self.people, self.asked = where, set(seen), conf, list(people), []
        self.focus = BallFocus(self.look, config)

    def look(self, img, x, y, side):
        self.asked.append((self.i, x, y))
        cx, cy = self.where(self.i)
        inside = x <= cx * W < x + side and y <= cy * H < y + side
        return dets((smp.BALL, cx, cy, self.conf)) if inside else smp.empty(smp.DETECTION)

    def run(self, n, pair=STILL):
        out = []
        for self.i in range(n):
            ball = [(smp.BALL, *self.where(self.i), .5)] if self.i in self.seen else []
            out.append(self.focus.step(IMG, dets(*ball, *self.people), (pair(self.i) if callable(pair) else pair) if self.i else None, self.i / HZ))
        return out


def test_sigue_al_balon_donde_los_mosaicos_dejan_de_verlo():
    s = Scene(lambda i: (.2 + .015 * i, .5), seen=range(4))
    out = s.run(30)
    assert [len(d) for d in out] == [0] * 4 + [1] * 26              # mientras los mosaicos lo ven no se gasta ninguna ventana
    assert len(s.asked) == s.focus.windows == 26 and all(d["cls"].tolist() == [smp.BALL] for d in out[4:])


def test_la_ventana_se_desplaza_con_la_camara():
    """La cámara gira y el balón está quieto en el campo: la predicción va con el encuadre, no con el píxel donde se vio."""
    pan = Pair(np.array([[1, 0, -.05], [0, 1, 0], [0, 0, 1.0]]), .9)
    s = Scene(lambda i: (.8 - .05 * i, .5), seen=[0], config=FocusConfig(static_s=99))
    out = s.run(10, pair=pan)
    assert [len(d) for d in out] == [0] + [1] * 9
    centers = np.array([x + SIDE / 2 for _, x, _ in s.asked])
    assert centers == pytest.approx([(.8 - .05 * i) * W for i in range(1, 10)], abs=2)


def test_si_no_se_ve_se_deja_de_buscar_y_un_corte_borra_el_rastro():
    nowhere = lambda i: (.5, .5) if i < 3 else (.05, .05)                                     # noqa: E731  desaparece
    s = Scene(nowhere, seen=range(3), config=FocusConfig(hold_s=1.0, crowd=0))
    s.run(40)
    assert {i for i, *_ in s.asked} == set(range(3, 11))                                       # un segundo a 8 Hz
    s = Scene(lambda i: (.5 + .01 * i, .5), seen=range(3), config=FocusConfig(crowd=0))
    s.run(20, pair=lambda i: Pair(np.eye(3), .1 if i == 5 else .9))
    assert max(i for i, *_ in s.asked) == 4


def test_una_mancha_quieta_no_se_queda_la_ventana():
    s = Scene(lambda i: (.5, .5), seen=[0], config=FocusConfig(crowd=0))
    s.run(60)
    assert {i for i, *_ in s.asked} == set(range(1, 14)) and not s.focus.trails                # al segundo y medio se suelta


def test_sin_rastro_mira_donde_hay_mas_gente():
    crowd = [(smp.PERSON, .70 + .01 * k, .6, .9) for k in range(6)]
    s = Scene(lambda i: (.73, .62), seen=[], people=[(smp.PERSON, .1, .5, .9), *crowd])
    first = s.run(1)[0]
    assert len(first) == 1 and s.focus.trails
    (_, x, y), = s.asked
    assert x <= .73 * W < x + SIDE and y <= .62 * H < y + SIDE


def test_no_repite_lo_que_ya_estaba_y_puede_traer_lo_dudoso():
    """Lo dudoso (por debajo de `trust`) se devuelve para que decida el seguimiento, pero no mueve la ventana."""
    s = Scene(lambda i: (.3 + .02 * i, .5), seen=range(4), conf=.05)
    out = s.run(8)
    assert [len(d) for d in out] == [0] * 4 + [1] * 4 and all(d["conf"][0] == pytest.approx(.05) for d in out[4:])
    assert s.focus.trails[0].seen == pytest.approx(3 / HZ)
    # Dos rastros cuyo entorno contiene la misma pelota: sale una vez.
    s = Scene(lambda i: (.5, .5), seen=[], config=FocusConfig(static_s=99))
    s.i = 0
    s.focus.step(IMG, dets((smp.BALL, .45, .5, .5), (smp.BALL, .55, .5, .5)), None, 0.0)
    s.i = 1
    assert len(s.focus.step(IMG, dets(), STILL, 1 / HZ)) == 1 and len(s.asked) == 2


def test_un_encuadre_degenerado_suelta_el_rastro():
    """Una cámara mal estimada puede llevar el punto al infinito: cortaba el análisis entero al abrir la ventana."""
    broken = Pair(np.array([[1.0, 0, 0], [0, 1, 0], [-2, 0, 1]]), .9)      # en x = 0,5 divide entre cero
    s = Scene(lambda i: (.5, .5), seen=[0], config=FocusConfig(crowd=0))
    with np.errstate(all="ignore"):
        out = s.run(4, pair=lambda i: broken if i == 1 else STILL)
    assert [len(d) for d in out] == [0] * 4 and not s.asked and not s.focus.trails


def test_solo_se_usa_si_se_pide(monkeypatch):
    """Apagada no consta en la configuración, así que lo analizado antes se sigue reutilizando."""
    assert all("ball_focus" not in profiles.resolve(p) for p in profiles.PROFILES)
    with pytest.raises(AppError):
        profiles.resolve("basico", {"ball_focus": True})
    monkeypatch.setattr(models, "load_session", lambda *_: SimpleNamespace(get_inputs=lambda: [SimpleNamespace(name="x")], get_providers=lambda: ["CPUExecutionProvider"]))
    assert profiles.build_detector(profiles.resolve("rapido")).focus is None
    detector = profiles.build_detector(profiles.resolve("rapido", {"ball_focus": True}))
    assert isinstance(detector.focus, BallFocus)


def test_lo_que_encuentra_la_ventana_entra_en_el_analisis():
    """Los mosaicos ven el balón solo al principio; con la ventana, la pista llega hasta el final."""
    where = lambda t: (.2 + .1 * t, .5)                                                      # noqa: E731

    class Tiles:
        grass, model, n = None, {}, 0

        def reset(self):
            if self.focus:
                self.focus.reset()

        def detect(self, img):
            self.n += 1
            return dets(*([(smp.BALL, *where((self.n - 1) / HZ), .5)] if self.n <= 4 else []))

    def look(img, x, y, side):
        cx, cy = where((tiles.n - 1) / HZ)
        return dets((smp.BALL, cx, cy, .3)) if x <= cx * W < x + side and y <= cy * H < y + side else smp.empty(smp.DETECTION)

    frames = [SimpleNamespace(t=i / HZ, img=IMG) for i in range(24)]
    camera = SimpleNamespace(step=lambda img: STILL, mask=lambda boxes: None, reset=lambda: None)
    for focus, n in ((None, 4), (BallFocus(look), 24)):
        tiles = Tiles()
        tiles.focus = focus
        seen = jobs.observe(SimpleNamespace(read=lambda a, b: iter(frames)), tiles, camera, 0, 3, np.zeros(0))
        assert len(seen.dets) == n == seen.count.sum() and np.allclose(seen.dets["t"], [f.t for f in frames[:n]])
