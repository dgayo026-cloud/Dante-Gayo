"""Trabajos de visión de principio a fin: guardar, cancelar, reanudar, reutilizar y no tocar lo confirmado.

El detector se sustituye por uno que lee el número de fotograma escrito en la imagen y contesta con la verdad: así se prueba el
trabajo sin mezclar los errores de detección, que se miden en bench/vision_eval.py.
"""

from __future__ import annotations

import shutil
import time
from types import SimpleNamespace

import numpy as np
import pytest

from entrelineas import db
from entrelineas.jobs import core, meter
from entrelineas.media import service
from entrelineas.synth.coded import cfr, read_stamp, write_coded_video
from entrelineas.synth.scenarios import Insert, Scenario, build
from entrelineas.vision import jobs, profiles, teams
from entrelineas.vision import samples as smp
from entrelineas.vision.detect import find_grass, to_detections

SMALL = {"pan": "fixed", "hfov_deg": 74, "zoom_swing": 0, "width_px": 640, "height_px": 360}
SECONDS = 6.0


class TruthDetector:
    model = {"name": "Verdad", "version": "1", "source": "pruebas", "license": "-", "sha256": ""}

    def __init__(self, clip):
        self.clip, self.frames, self.on_frame, self.grass = clip, [], None, None

    def reset(self):
        self.grass = None

    def detect(self, img):
        i = read_stamp(img)
        self.frames.append(i)
        if self.on_frame:
            self.on_frame(len(self.frames))
        self.grass = find_grass(img)
        truth = self.clip.frames[i]
        if truth is None:
            return smp.empty(smp.DETECTION)
        h, w = img.shape[:2]
        corners = lambda b: np.c_[b[:, :2], b[:, :2] + b[:, 2:]] * (w, h, w, h)  # noqa: E731
        out = [to_detections(corners(truth.boxes[truth.visible > .4]), .9, smp.PERSON, img.shape)]
        if truth.ball_visible:
            out.append(to_detections(corners(np.array([truth.ball])), .8, smp.BALL, img.shape))
        return np.concatenate(out)


@pytest.fixture(scope="module")
def clip(synth_dir):
    return build(Scenario("trabajos", "Pequeño, para probar los trabajos", duration=SECONDS, seed=7, camera=SMALL, audio=False), synth_dir)


def import_clip(conn, settings, make, clip):
    """El partido con los colores verdaderos y el vídeo importado por la vía normal."""
    m = make.match(periods=False)
    db.update(conn, "teams", m.home["id"], {"color_primary": "#cd3c28"})
    db.update(conn, "teams", m.away["id"], {"color_primary": "#e1e1e1"})
    asset = service.register_asset(conn, settings, m.match["id"], clip.path, filename="v.mp4", storage="linked", origin="synthetic")
    core.run_pending(conn, settings)
    m.asset = db.get(conn, "video_assets", asset["id"])
    assert m.asset["status"] == "ready", m.asset["error"]
    return m


@pytest.fixture
def lab(conn, settings, make, clip, monkeypatch):
    m = import_clip(conn, settings, make, clip)
    detector = TruthDetector(clip)
    monkeypatch.setattr(profiles, "build_detector", lambda config, s=None: detector)
    monkeypatch.setattr(jobs, "CHUNK_S", 2.0)

    def track(expect="done", **payload):
        core.enqueue(conn, "tracking", {"asset_id": m.asset["id"], "profile": "basico", **payload}, match_id=m.match["id"], asset_id=m.asset["id"])
        (job,) = core.run_pending(conn, settings, "analysis")
        assert job["status"] == expect, job["error"]
        return job

    def runs(status=None):
        return db.rows(conn, "SELECT * FROM analysis_runs WHERE asset_id=? AND kind='tracking' AND (? IS NULL OR status=?) ORDER BY created_at, id", (m.asset["id"], status, status))

    def tracks(run_id, cls=None):
        return db.rows(conn, "SELECT * FROM tracks WHERE run_id=? AND (? IS NULL OR cls=?) ORDER BY t_start, id", (run_id, cls, cls))
    return SimpleNamespace(conn=conn, settings=settings, m=m, clip=clip, detector=detector, track=track, runs=runs, tracks=tracks)


def everything(lab, run_id) -> np.ndarray:
    """Todas las muestras de un análisis, ordenadas, para comparar dos ejecuciones."""
    s = np.concatenate([smp.read_track(lab.conn, t["id"]) for t in lab.tracks(run_id)])
    return np.sort(s, order=["t", "x", "y"])


def pieces(lab):
    return sorted(service.home(lab.settings, lab.m.asset).glob("analisis/visto-*/*.npz"), key=lambda p: int(p.name.partition("-")[0]))


def test_no_se_analiza_un_enlazado_que_ahora_es_otro_video(lab, tmp_path):
    """Con otro partido en la misma ruta saldrían pistas y cortes de un vídeo que no es el etiquetado."""
    path = shutil.copyfile(lab.clip.path, tmp_path / "importar" / "partido.mp4")
    db.update(lab.conn, "video_assets", lab.m.asset["id"], {"original_path": str(path), "linked_mtime_ns": path.stat().st_mtime_ns})
    write_coded_video(path, cfr(2, 25))
    assert lab.track("error")["error"]["code"] == "original_cambiado" and not lab.runs("done")
    core.enqueue(lab.conn, "cuts", {"asset_id": lab.m.asset["id"], "force": True}, match_id=lab.m.match["id"], asset_id=lab.m.asset["id"])
    (cuts,) = core.run_pending(lab.conn, lab.settings, "cuts")
    assert (cuts["status"], cuts["error"]["code"]) == ("error", "original_cambiado")


def test_un_seguimiento_completo(lab):
    job = lab.track()
    (run,) = lab.runs()
    assert run["id"] == job["result"]["run_id"] and run["status"] == "done" and run["is_active"]
    assert (run["t_start"], run["profile"], run["model"]["name"]) == (0.0, "basico", "Verdad") and run["t_end"] == pytest.approx(SECONDS, abs=.05)
    assert run["stats"]["frames"] == 60 and run["stats"]["cuts"] == [] and run["stats"]["decode_errors"] == 0      # 6 s a 10 Hz
    assert run["stats"]["compute_s"] > 0 and run["stats"]["video_s"] == pytest.approx(SECONDS, abs=.05)
    assert len(pieces(lab)) == 3
    medido = job["metrics"]
    assert medido["video_s"] == pytest.approx(SECONDS, abs=.05) and (medido["profile"], medido["detector"], medido["reused"]) == ("basico", "Verdad", False)
    assert [s["name"] for s in medido["stages"]] == job["stages_done"] and sum(s["s"] for s in medido["stages"]) <= medido["wall_s"]
    assert medido["bytes_out"] == sum(p.stat().st_size for p in pieces(lab))

    rows = lab.tracks(run["id"])
    assert sum(t["n"] for t in rows if t["cls"] == "ball") > 45
    # Cada muestra de una persona está donde está alguien de verdad en ese fotograma.
    for tr in rows:
        s = smp.read_track(lab.conn, tr["id"])
        assert len(s) == tr["n"] and s["t"][0] == tr["t_start"] and s["t"][-1] == tr["t_end"]
        if tr["cls"] == "ball":
            continue
        for q in s[(s["flags"] & smp.INTERPOLATED) == 0]:
            truth = lab.clip.frames[lab.clip.frame_index(float(q["t"]) + 1e-3)]
            assert np.abs(truth.boxes[:, :2] - (q["x"], q["y"])).max(1).min() < 1e-3
    # Equipos: por color declarado, y ninguna pista del equipo equivocado.
    teams = {t["team_id"] for t in rows if t["cls"] == "player"}
    assert teams == {lab.m.home["id"], lab.m.away["id"]}
    for tr in (t for t in rows if t["cls"] == "player"):
        q = smp.read_track(lab.conn, tr["id"])[0]
        truth = lab.clip.frames[lab.clip.frame_index(float(q["t"]) + 1e-3)]
        who = int(truth.ids[np.abs(truth.boxes[:, :2] - (q["x"], q["y"])).max(1).argmin()])
        assert tr["team_id"] == (lab.m.home if who < 11 else lab.m.away)["id"]
        assert 0 < tr["team_conf"] < 1 and tr["color"]["cluster"] >= 0
    assert [t["cls"] for t in rows if t["cls"] == "referee"]


def test_cancelar_conserva_lo_hecho_y_reanudar_termina_igual(lab):
    reference = lab.track(config={"hz": 10.0})["result"]["run_id"]
    before = everything(lab, reference)
    conn = lab.conn
    conn.execute("UPDATE analysis_runs SET config_hash='otro' WHERE id=?", (reference,))    # que no se reutilice, ni lo que se vio
    for p in pieces(lab):
        p.unlink()

    lab.detector.frames.clear()

    def cancel_at_30(n):          # a mitad del segundo trozo de 2 s (20 fotogramas cada uno)
        if n == 30:
            conn.execute("UPDATE jobs SET cancel_requested=1 WHERE status='running'")
            time.sleep(.45)       # el trabajo mira si lo han cancelado cada 0,4 s
    lab.detector.on_frame = cancel_at_30
    job = lab.track(expect="canceled")
    half = lab.runs("canceled")[0]
    assert not lab.tracks(half["id"]) and [r["id"] for r in lab.runs() if r["is_active"]] == [reference]            # el de antes sigue en servicio
    assert len(pieces(lab)) == 1

    lab.detector.on_frame = None
    lab.detector.frames.clear()
    core.retry(conn, job["id"])
    (job,) = core.run_pending(conn, lab.settings, "analysis")
    assert job["status"] == "done" and job["result"]["run_id"] == half["id"]
    # No se repite el primer trozo: solo un segundo de calentamiento (10 fotogramas) y los 40 que faltaban.
    assert len(lab.detector.frames) == 50 and min(lab.detector.frames) == 25
    after = everything(lab, half["id"])
    assert db.get(conn, "analysis_runs", half["id"])["stats"]["resumed_chunks"] == 1
    assert len(after) == len(before)
    for k in ("t", "x", "y", "w", "h", "flags"):
        assert after[k] == pytest.approx(before[k])


def test_lo_ya_analizado_se_reutiliza_y_lo_distinto_lo_sustituye(lab):
    first = lab.track()["result"]
    seen = len(lab.detector.frames)
    again = lab.track()["result"]
    assert again["reused"] and again["run_id"] == first["run_id"] and len(lab.detector.frames) == seen and len(lab.runs()) == 1
    other = lab.track(config={"tracker": "sort"})["result"]
    assert not other["reused"]
    assert [(r["id"], r["status"], bool(r["is_active"])) for r in lab.runs()] == [(first["run_id"], "superseded", False), (other["run_id"], "done", True)]
    # Volver a pedir el primero lo recupera sin calcular nada.
    seen = len(lab.detector.frames)
    back = lab.track()["result"]
    assert back["reused"] and back["run_id"] == first["run_id"] and len(lab.detector.frames) == seen
    assert [r["id"] for r in lab.runs() if r["is_active"]] == [first["run_id"]]


def test_volver_a_un_perfil_no_deja_ratos_del_otro(lab):
    """Detallado entero, rápido en un trozo y otra vez detallado entero: el trozo vuelve a estar en detallado, sin mirar otra vez el vídeo."""
    first = lab.track()["result"]["run_id"]
    lab.track(t_start=2.0, t_end=4.0, config={"hz": 5.0})
    looked = len(lab.detector.frames)
    back = lab.track()["result"]
    assert not back["reused"] and back["run_id"] != first and len(lab.detector.frames) == looked
    (active,) = [r for r in lab.runs() if r["is_active"]]
    t = np.unique(np.round(everything(lab, active["id"])["t"], 3))
    assert active["config"]["hz"] == 10 and [int(((t >= a) & (t < a + 2)).sum()) for a in (0, 2, 4)] == [20, 20, 20]
    assert lab.track()["result"] == {**lab.track()["result"], "run_id": active["id"], "reused": True}


def test_volver_a_unas_camisetas_no_deja_ratos_con_los_equipos_de_las_otras(lab):
    first = lab.track()["result"]["run_id"]
    was = db.get(lab.conn, "teams", lab.m.home["id"])["color_primary"]
    db.update(lab.conn, "teams", lab.m.home["id"], {"color_primary": "#1040c0"})
    lab.track(t_start=2.0, t_end=4.0)
    db.update(lab.conn, "teams", lab.m.home["id"], {"color_primary": was})
    looked = len(lab.detector.frames)
    back = lab.track()["result"]
    assert not back["reused"] and back["run_id"] != first
    assert len(lab.detector.frames) == looked + 30      # solo el trozo en el que empezó el rato suelto, con su segundo de calentamiento


def test_cambiar_el_color_declarado_vuelve_a_buscar_los_equipos(lab):
    """El color declarado decide qué dos grupos son los equipos: con otro, lo ya analizado no sirve. Cambiar de lado los mismos dos, sí."""
    first = lab.track()["result"]["run_id"]
    home, away = lab.m.home["id"], lab.m.away["id"]
    ours, theirs = (db.get(lab.conn, "teams", i)["color_primary"] for i in (home, away))
    for team, color in ((home, theirs), (away, ours)):
        db.update(lab.conn, "teams", team, {"color_primary": color})
    assert lab.track()["result"]["run_id"] == first
    db.update(lab.conn, "teams", home, {"color_primary": "#1040c0"})
    looked = len(lab.detector.frames)
    job = lab.track()
    # Es otro análisis, pero el vídeo no se vuelve a mirar: los colores ya estaban vistos.
    assert not job["result"]["reused"] and job["metrics"]["reused"] and len(lab.detector.frames) == looked


def test_ampliar_el_rato_no_repite_lo_ya_visto_y_da_lo_mismo(lab):
    """Diez minutos primero y la parte entera después: solo se miran los trozos nuevos y el del borde, y sale lo mismo que de una vez."""
    whole = everything(lab, lab.track()["result"]["run_id"])
    lab.conn.execute("UPDATE analysis_runs SET config_hash='otro'")
    for p in pieces(lab):
        p.unlink()
    lab.track(t_start=1.0, t_end=4.0)       # trozos 1-2 y 2-4
    lab.detector.frames.clear()
    job = lab.track()
    assert [p.name for p in pieces(lab)] == ["0-2000.npz", "1000-2000.npz", "2000-4000.npz", f"4000-{round(SECONDS * 1000)}.npz"]
    assert job["metrics"]["reused"] and len(lab.detector.frames) == 20 + 10 + 20      # 0-2 entero, y 4-6 con su segundo de calentamiento
    after = everything(lab, job["result"]["run_id"])
    assert len(after) == len(whole)
    for k in ("t", "x", "y", "w", "h", "flags"):
        assert after[k] == pytest.approx(whole[k], abs=1e-4)


def test_lo_que_falta_cuenta_solo_lo_que_queda_por_mirar(lab, monkeypatch):
    """Con ratos ya vistos en medio: ni se cuentan como pendientes al empezar, ni pasar por ellos hace creer que se va muy deprisa.
    El reloj avanza un segundo por fotograma mirado, así que lo que falta de verdad se sabe contando."""
    conn, clock, said = lab.conn, [1000.0], []
    fake = SimpleNamespace(time=lambda: clock[0], monotonic=lambda: clock[0])
    monkeypatch.setattr(core, "time", fake)
    monkeypatch.setattr(meter, "time", fake)
    monkeypatch.setattr(jobs, "CHUNK_S", 1.0)
    monkeypatch.setattr(jobs, "WARM_UP_S", .2)
    left = lambda: meter.remaining(conn, db.one(conn, "SELECT * FROM jobs WHERE kind='tracking' ORDER BY created_at DESC, rowid DESC LIMIT 1"))  # noqa: E731

    def look(n):
        said.append(left())
        clock[0] += 1
    lab.detector.on_frame = look
    lab.track(t_start=1.0, t_end=5.0)       # el rato de prueba: de él sale el ritmo, 10 s por segundo de vídeo
    said.clear()
    known, before = jobs._known_cuts, []
    monkeypatch.setattr(jobs, "_known_cuts", lambda *args: before.append(left()) or known(*args))
    job = lab.track()
    # De 6 s se miran 3: los dos primeros (el segundo era el principio de otro rato) y el último. Cada vez que se salta, 2 fotogramas de calentamiento.
    assert len(said) == 32 and before == [pytest.approx(20, abs=3)]
    assert said == [pytest.approx(32 - i, abs=6.5) for i in range(32)]      # con tan pocos fotogramas, uno de más o de menos se nota
    assert job["metrics"]["reused"] and job["message"] == "Terminado"


def test_reanudar_sigue_contando_desde_donde_iba(lab):
    """Cancelado tras el primer trozo de tres: en la cola ya se sabe que faltan dos, y el avance no vuelve a empezar de cero."""
    conn = lab.conn

    def cancel(n):
        if n == 30:
            conn.execute("UPDATE jobs SET cancel_requested=1 WHERE status='running'")
            time.sleep(.45)
    lab.detector.on_frame = cancel
    job = lab.track(expect="canceled")
    db.insert(conn, "jobs", {"kind": "tracking", "status": "done", "attempts": 1, "payload": {}, "finished_at": "2026-01-01T00:00:00Z",
                             "metrics": {"stages": [{"name": "deteccion", "s": 1000, "reused": False}], "video_s": 100, "hardware": meter.hardware(), "profile": "basico"}})
    assert meter.remaining(conn, core.retry(conn, job["id"])) == pytest.approx(10 * (SECONDS - 2), abs=1)
    seen = []
    lab.detector.on_frame = lambda n: seen.append(db.get(conn, "jobs", job["id"]))
    core.run_pending(conn, lab.settings, "analysis")
    assert seen[0]["progress"] == pytest.approx(.03 + .87 / 3, abs=.01) and seen[0]["message"] == "Buscando jugadores y balón: 00:02 de 00:06"


def test_cada_trabajo_apunta_el_disco_que_escribe_el(lab):
    size = lambda *names: sum(p.stat().st_size for p in pieces(lab) if p.name in names)  # noqa: E731
    assert lab.track(t_end=2.0)["metrics"]["bytes_out"] == size("0-2000.npz") > 0
    assert lab.track(t_start=2.0, t_end=4.0)["metrics"]["bytes_out"] == size("2000-4000.npz")
    assert lab.track(t_end=2.0, config={"tracker": "sort"})["metrics"]["bytes_out"] == 0       # todo estaba visto

    # Al reanudar se suma lo del primer intento, igual que el tiempo.
    def cancel(n):
        if n == seen + 40:      # a 8 Hz, en el tercer trozo
            lab.conn.execute("UPDATE jobs SET cancel_requested=1 WHERE status='running'")
            time.sleep(.45)
    seen = len(lab.detector.frames)
    lab.detector.on_frame = cancel
    job = lab.track(expect="canceled", config={"hz": 8.0})
    half = job["metrics"]["bytes_out"]
    lab.detector.on_frame = None
    core.retry(lab.conn, job["id"])
    (job,) = core.run_pending(lab.conn, lab.settings, "analysis")
    folder = max({p.parent for p in pieces(lab)}, key=lambda p: p.stat().st_mtime)
    assert 0 < half < job["metrics"]["bytes_out"] == sum(p.stat().st_size for p in folder.iterdir())


def test_un_trozo_danado_o_de_otros_planos_se_mira_otra_vez(lab):
    lab.track()
    lab.conn.execute("UPDATE analysis_runs SET config_hash='otro'")
    first, second, _ = pieces(lab)
    first.write_bytes(first.read_bytes()[:200])
    with np.load(second) as z:
        data = dict(z)
    np.savez_compressed(second, **{**data, "breaks": np.array([3.0])})
    lab.detector.frames.clear()
    job = lab.track()
    assert job["status"] == "done" and len(lab.detector.frames) == 40 and lab.runs("done")[-1]["stats"]["resumed_chunks"] == 1


def test_un_fallo_a_medias_no_toca_el_analisis_activo(lab):
    good = lab.track(t_end=2.0)["result"]["run_id"]

    def boom(n):
        raise RuntimeError("fallo del detector")
    lab.detector.on_frame = boom
    job = lab.track(expect="error")
    assert "fallo del detector" in job["error"]["detail"]
    assert [(r["id"], r["status"]) for r in lab.runs() if r["is_active"]] == [(good, "done")]
    assert lab.runs("error") and lab.tracks(good)


def test_analizar_otro_rato_suma_y_respeta_lo_confirmado(lab, make):
    conn = lab.conn
    first = lab.track(t_start=0.0, t_end=4.0)["result"]["run_id"]
    crossing = [t for t in lab.tracks(first) if t["cls"] == "player" and t["t_start"] < .1 and t["t_end"] > 3.8]
    mine, loose = crossing[0], crossing[1]
    player = make.player(lab.m.project_id, "J", team_id=mine["team_id"])
    link = db.insert(conn, "identity_links", {"match_id": lab.m.match["id"], "asset_id": lab.m.asset["id"], "track_id": mine["id"], "player_id": player["id"],
                                              "t_start": mine["t_start"], "t_end": mine["t_end"], "status": "confirmed", "source": "user"})
    kept = smp.read_track(conn, mine["id"]).copy()

    second = lab.track(t_start=2.0, t_end=6.0)["result"]["run_id"]
    run = db.get(conn, "analysis_runs", second)
    assert run["is_active"] and (run["t_start"], run["stats"]["ranges"]) == (0.0, [[0.0, run["t_end"]]])
    # Lo confirmado está intacto: misma pista, mismas muestras, misma asociación.
    assert db.get(conn, "identity_links", link["id"]) == link and (smp.read_track(conn, mine["id"]) == kept).all()
    # Las pistas sueltas que cruzaban los 2 s se quedan con su parte de antes; no hay dos cajas para la misma persona.
    early = [t for t in lab.tracks(second) if t["t_end"] < 2.0]
    assert early and all(t["end_reason"] in ("end", "exit", "occlusion", "lost") for t in early)
    q = smp.read_track(conn, loose["id"])[5]
    copies = [t["id"] for t in lab.tracks(second) if len(s := smp.read_track(conn, t["id"], q["t"] - .01, q["t"] + .01)) and abs(s["x"][0] - q["x"]) < 1e-4 and abs(s["y"][0] - q["y"]) < 1e-4]
    assert len(copies) == 1
    # Pedir otra vez el primer rato no recalcula: ya está dentro del activo.
    seen = len(lab.detector.frames)
    assert lab.track(t_start=0.0, t_end=4.0)["result"]["run_id"] == second and len(lab.detector.frames) == seen


def test_repetir_un_rato_no_cambia_de_equipo_al_resto(lab, monkeypatch):
    """El número de cada grupo de color depende de cuánta gente se ve en el trozo: el 0 de un análisis puede ser el rival del 0 de otro."""
    conn, classify = lab.conn, teams.classify
    first = lab.track()["result"]["run_id"]
    before = {t["id"]: t["team_id"] for t in lab.tracks(first, "player")}

    def renumbered(info, seconds, kits):
        labels, groups = classify(info, seconds, kits)
        for x in labels:
            x.cluster = None if x.cluster is None else len(groups) - 1 - x.cluster
        return labels, [{**g, "cluster": len(groups) - 1 - g["cluster"]} for g in groups]
    monkeypatch.setattr(teams, "classify", renumbered)
    second = lab.track(t_start=2.0, t_end=4.0)["result"]["run_id"]
    shirts = {}
    for t in lab.tracks(second, "player"):
        shirts.setdefault("roja" if t["color"]["rgb"][0] > t["color"]["rgb"][2] + 60 else "blanca", set()).add(t["team_id"])
        assert before.get(t["id"], t["team_id"]) == t["team_id"]
    assert [t for t in lab.tracks(second, "player") if t["t_end"] <= 2.0] and shirts == {"roja": {lab.m.home["id"]}, "blanca": {lab.m.away["id"]}}
    # Si la persona dice que era al revés, cambia el vídeo entero y no solo el último trozo.
    db.update(conn, "teams", lab.m.home["id"], {"color_primary": "#e1e1e1"})
    db.update(conn, "teams", lab.m.away["id"], {"color_primary": "#cd3c28"})
    revision = db.get(conn, "matches", lab.m.match["id"])["revision"]
    teams.remap(conn, second)
    assert db.get(conn, "matches", lab.m.match["id"])["revision"] == revision + 1, "las métricas de equipo ya calculadas dejan de valer"
    assert {t["team_id"] for t in lab.tracks(second, "player") if t["color"]["rgb"][0] > t["color"]["rgb"][2] + 60} == {lab.m.away["id"]}


def test_lo_excluido_por_la_persona_no_se_analiza(lab):
    db.insert(lab.conn, "segments", {"match_id": lab.m.match["id"], "asset_id": lab.m.asset["id"], "kind": "excluded", "t_start": 2.0, "t_end": 4.0, "source": "user", "review_status": "confirmed"})
    run = lab.track()["result"]["run_id"]
    s = everything(lab, run)
    assert not ((s["t"] >= 2.0) & (s["t"] < 4.0)).any() and (s["t"] < 2).any() and (s["t"] >= 4).any()
    assert not [f for f in lab.detector.frames if 50 <= f < 75]                             # 2–4 s: fotogramas 50 a 99 a 25 fps
    assert not [t for t in lab.tracks(run) if t["t_start"] < 2 and t["t_end"] >= 4]         # nadie cruza el hueco


def test_sin_modelo_falla_antes_de_dejar_nada(conn, settings, make, clip):
    m = import_clip(conn, settings, make, clip)
    core.enqueue(conn, "tracking", {"asset_id": m.asset["id"], "profile": "detallado"}, match_id=m.match["id"], asset_id=m.asset["id"])
    (job,) = core.run_pending(conn, settings, "analysis")
    assert job["status"] == "error" and job["error"]["code"] == "falta_modelo"
    assert not db.rows(conn, "SELECT id FROM analysis_runs WHERE kind='tracking'")


def test_planos_y_propuestas_de_principio_a_fin(conn, settings, make, synth_dir, monkeypatch):
    sc = Scenario("trabajos_cortes", "Con un primer plano", duration=8.0, seed=7, camera=SMALL, audio=False, inserts=(Insert(3, 2, "closeup"),))
    clip = build(sc, synth_dir)
    m = import_clip(conn, settings, make, clip)                       # importar ya encola y ejecuta la búsqueda de planos
    (run,) = db.rows(conn, "SELECT * FROM analysis_runs WHERE kind='cuts'")
    assert run["is_active"] and run["stats"]["cuts"] == pytest.approx([3.0, 5.0])
    (seg,) = db.rows(conn, "SELECT * FROM segments WHERE source='auto'")
    assert (seg["kind"], seg["review_status"]) == ("closeup", "proposed") and (seg["t_start"], seg["t_end"]) == pytest.approx((3.0, 5.0))

    monkeypatch.setattr(profiles, "build_detector", lambda config, s=None: TruthDetector(clip))
    where = {"match_id": m.match["id"], "asset_id": m.asset["id"]}
    done = {}
    for kind in ("tracking", "proposals"):
        core.enqueue(conn, kind, {"asset_id": m.asset["id"]}, **where)
        (done[kind],) = core.run_pending(conn, settings, "analysis")
        assert done[kind]["status"] == "done", done[kind]["error"]
    # Nadie atraviesa el primer plano.
    rows = db.rows(conn, "SELECT * FROM tracks WHERE run_id=?", (done["tracking"]["result"]["run_id"],))
    assert rows and not [t for t in rows if t["t_start"] < 3 and t["t_end"] >= 5]
    assert {t["end_reason"] for t in rows if 2.85 < t["t_end"] < 3} == {"cut"} and {t["start_reason"] for t in rows if t["t_start"] == 5.0} == {"cut"}
    assert db.one(conn, "SELECT status FROM analysis_runs WHERE kind='proposals' AND is_active=1")["status"] == "done"


@pytest.mark.lento
def test_movimiento_de_camara_de_una_calibracion(conn, settings, make, synth_dir):
    from entrelineas.synth.demo import calibration_points
    from entrelineas.vision import calibration
    clip = build(Scenario("trabajos_paneo", "Paneo corto", duration=5.0, seed=7, audio=False), synth_dir)
    m = import_clip(conn, settings, make, clip)
    points = calibration_points(clip.frames[clip.frame_index(2.5)], clip.world)
    row = calibration.create(conn, settings, m.asset["id"], {"t_ref": 2.5, "t_start": 0.0, "t_end": 5.0, "compensate_motion": True, "points": points})
    (job,) = core.run_pending(conn, settings, "analysis")
    assert job["status"] == "done", job["error"]
    assert db.get(conn, "calibrations", row["id"])["status"] in ("valid", "low_quality")
    # A 2 s del fotograma calibrado, los pies caen donde están los jugadores en el campo.
    truth = clip.frames[clip.frame_index(4.5)]
    ok = (truth.visible > .9) & (truth.ids < 22)
    feet = truth.boxes[ok][:, :2] + truth.boxes[ok][:, 2:] * (.5, 1)
    got = calibration.field_at(conn, m.asset["id"], 4.5, feet.tolist())
    errors = [float(np.hypot(*(np.array(g) - p))) for g, p in zip(got, clip.world.at(4.5)[0][truth.ids[ok]], strict=True) if g is not None]
    assert len(errors) > 5 and np.median(errors) < 1.0
