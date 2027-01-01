"""Medidas de los trabajos y estimación de lo que falta."""

import os
import time

import pytest

from entrelineas import db
from entrelineas.domain.matches import job_view
from entrelineas.jobs import core, meter


@pytest.fixture
def work(conn, settings, monkeypatch):
    """Registra un trabajo de mentira en el carril de análisis y lo ejecuta."""
    monkeypatch.setitem(core.LANES, "analysis", ("prueba",))

    def run(func):
        monkeypatch.setitem(core.load_registry(), "prueba", core.JobSpec("prueba", "analysis", func))
        core.enqueue(conn, "prueba")
        return core.run_pending(conn, settings, "analysis")[-1]
    return run


def past(conn, stages, video_s=600.0, **extra):
    """Un trabajo parecido ya acabado."""
    data = {"stages": [{"name": n, "s": s, "reused": False} for n, s in stages.items()], "video_s": video_s, "wall_s": sum(stages.values()),
            "hardware": meter.hardware(), "profile": "rapido", **extra}
    return db.insert(conn, "jobs", {"kind": "tracking", "status": "done", "attempts": 1, "metrics": data, "finished_at": f"2026-01-01T00:00:{len(stages):02d}Z", "payload": {}})


def waiting(conn, video_s=1200.0, **extra):
    return db.insert(conn, "jobs", {"kind": "tracking", "status": "queued", "payload": {"profile": "rapido"}, "metrics": {"video_s": video_s}, **extra})


def test_cada_etapa_con_su_tiempo_y_el_total(work, conn):
    def func(ctx):
        ctx.measure(video_s=12.5, profile="rapido")
        with ctx.stage("mirar", 0, .8):
            time.sleep(.05)
        with ctx.stage("guardar", .8, 1):
            ctx.progress(.5)
        return {}
    m = work(func)["metrics"]
    assert [(s["name"], s["reused"]) for s in m["stages"]] == [("mirar", False), ("guardar", False)]
    assert .05 <= m["stages"][0]["s"] < 1 and m["wall_s"] >= sum(s["s"] for s in m["stages"])
    assert (m["video_s"], m["profile"], m["hardware"]) == (12.5, "rapido", meter.hardware()) and "now" not in m
    assert m["peak_rss_mb"] > 10


def test_reintentar_suma_y_no_abarata(work, conn, settings):
    """Falla en la segunda etapa; al reintentar, la primera no se repite pero su tiempo sigue contando."""
    fail = [True]

    def func(ctx):
        with ctx.stage("mirar", 0, .8) as done:
            if not done:
                time.sleep(.06)
        with ctx.stage("guardar", .8, 1):
            if fail.pop() if fail else False:
                raise RuntimeError("a medias")
        return {}
    first = work(func)
    assert first["status"] == "error" and [s["name"] for s in first["metrics"]["stages"]] == ["mirar", "guardar"]
    core.retry(conn, first["id"])
    second = core.run_pending(conn, settings, "analysis")[0]
    assert second["status"] == "done" and second["metrics"]["stages"][0]["s"] >= .06 and second["metrics"]["wall_s"] > first["metrics"]["wall_s"]


def test_lo_que_falta_sale_de_trabajos_parecidos(conn):
    # 600 s de vídeo: 60 s buscando planos y 540 detectando. A 1200 s le tocan 120 + 1080.
    past(conn, {"planos": 60, "deteccion": 540})
    row = waiting(conn)
    assert meter.remaining(conn, row) == 1200 and job_view(row, conn)["eta_s"] == 1200 and job_view(row)["eta_s"] is None
    # Con la primera etapa hecha y la segunda empezada (un 5 %: aún no hay ritmo propio), falta el 95 % de 1080.
    row = db.update(conn, "jobs", row["id"], {"status": "running", "stages_done": ["planos"], "progress": .03 + .87 * .05,
                                              "metrics": {"video_s": 1200.0, "now": {"stage": "deteccion", "from": .03, "to": .9, "t0": time.time() - 9000, "f0": 0.0}}})
    assert meter.remaining(conn, row) == pytest.approx(1026, abs=1)
    # Con la mitad hecha en 300 s manda su propio ritmo: otros 300.
    row = db.update(conn, "jobs", row["id"], {"progress": .03 + .87 * .5, "metrics": {**row["metrics"], "now": {**row["metrics"]["now"], "t0": time.time() - 300}}})
    assert meter.remaining(conn, row) == pytest.approx(300, abs=2)
    # Reanudado al 30 %: el ritmo se mide desde ahí, no desde cero. Un 20 % en 100 s, falta el 50 %.
    row = db.update(conn, "jobs", row["id"], {"metrics": {**row["metrics"], "now": {**row["metrics"]["now"], "t0": time.time() - 100, "f0": .3}}})
    assert meter.remaining(conn, row) == pytest.approx(250, abs=3)
    assert "now" not in job_view(row, conn)["metrics"]


def test_lo_ya_mirado_no_se_cuenta_ni_acelera(conn):
    """Diez minutos mirados en medio de otros diez, a 2 s por segundo de vídeo: al acabar de buscar planos faltan 600 × 2."""
    past(conn, {"planos": 60, "deteccion": 1200})
    now = {"stage": "planos", "from": 0, "to": .03, "todo": {"deteccion": 600.0}}
    row = db.update(conn, "jobs", waiting(conn)["id"], {"status": "running", "metrics": {"video_s": 1200.0, "now": now}})
    assert meter.remaining(conn, row) == 120 + 1200
    # La etapa empieza con la mitad hecha. Con un 2 % más aún no hay ritmo propio; con un 6 % (más de una décima de lo que faltaba), sí: 300 s, a este paso quedan 2200.
    now = {**now, "stage": "deteccion", "from": .03, "to": .9, "t0": time.time() - 300, "f0": .5}
    at = lambda done: meter.remaining(conn, db.update(conn, "jobs", row["id"], {"stages_done": ["planos"], "progress": .03 + .87 * done, "metrics": {"video_s": 1200.0, "now": now}}))  # noqa: E731
    assert [at(.5), at(.52), at(.56)] == [1200, pytest.approx(1152, abs=1), pytest.approx(2200, abs=5)]
    now["f0"] = 1.0
    assert at(1.0) == 0


def test_a_medias_se_acuerda_de_lo_que_queda(work, conn):
    """Lo que le queda por mirar se guarda al cancelar, para decirlo en la cola al reanudar; acabado, no deja rastro."""
    def func(ctx, left=300.0):
        ctx.measure(video_s=1200.0, profile="rapido")
        ctx.meter.expect("deteccion", left)
        with ctx.stage("deteccion", 0, 1):
            if left:
                raise core.Canceled
        return {}
    row = work(func)
    past(conn, {"deteccion": 1200})
    conn.execute("UPDATE jobs SET kind='tracking' WHERE id=?", (row["id"],))
    assert row["status"] == "canceled" and meter.remaining(conn, core.retry(conn, row["id"])) == 600
    conn.execute("DELETE FROM jobs")
    assert "now" not in work(lambda ctx: func(ctx, 0.0))["metrics"]


def test_sin_nada_parecido_no_se_inventa(conn):
    row = waiting(conn)
    assert meter.remaining(conn, row) is None
    past(conn, {"deteccion": 600}, hardware="Otro equipo")          # llegó en una copia de seguridad de otro ordenador
    past(conn, {"deteccion": 600}, profile="basico")
    past(conn, {"deteccion": 5}, reused=True)                       # aprovechó lo ya visto: no dice lo que cuesta mirar
    assert meter.remaining(conn, row) is None
    past(conn, {"deteccion": 600})
    assert meter.remaining(conn, row) == 1200
    assert meter.remaining(conn, db.update(conn, "jobs", row["id"], {"cancel_requested": True})) is None


def test_primero_los_de_la_misma_resolucion(conn):
    past(conn, {"deteccion": 600}, resolution="1920x1080")
    past(conn, {"deteccion": 6000}, resolution="3840x2160")
    row = waiting(conn, metrics={"video_s": 600.0, "resolution": "1920x1080"})
    assert meter.remaining(conn, row) == 600


def test_en_cola_cuenta_lo_que_hay_delante(conn):
    past(conn, {"deteccion": 600})
    first, second = waiting(conn, 600.0, created_at="2026-01-01T00:00:00Z"), waiting(conn, 1200.0, created_at="2026-01-02T00:00:00Z")
    assert (meter.remaining(conn, first), meter.remaining(conn, second)) == (600, 1800)
    db.insert(conn, "jobs", {"kind": "calibration_motion", "status": "queued", "payload": {}, "created_at": "2026-01-01T00:00:01Z"})
    assert meter.remaining(conn, second) is None        # delante hay algo que no se sabe cuánto tarda


def test_la_memoria_incluye_los_programas_que_lanza():
    assert meter.memory_mb(os.getpid()) > 10 and meter.memory_mb(2**22 + 1) is None


def test_el_informe_no_nombra_partidos_y_avisa_si_no_hay_nada(conn, make):
    assert "Todavía" in meter.report(conn)
    m = make.match()
    row = past(conn, {"planos": 30, "deteccion": 3720}, peak_rss_mb=512.4, bytes_out=2_000_000, resolution="1920x1080")
    db.update(conn, "jobs", row["id"], {"match_id": m.match["id"]})
    text = meter.report(conn)
    assert "| tracking | rapido | — | 1920x1080 | 10,0 | 1 h 2 min | 375,0 | 512 | 2 | planos 30,0 s, deteccion 1 h 2 min |" in text
    assert m.match["title"] not in text and m.match["id"] not in text


def test_la_orden_medidas_no_crea_ni_actualiza_nada(tmp_path, monkeypatch, capsys, conn, settings):
    from entrelineas import cli, config
    empty = config.Settings(data_dir=tmp_path / "sin-abrir")
    monkeypatch.setattr(config, "get_settings", lambda: empty)
    assert cli.main(["medidas"]) == 0 and "Todavía no hay medidas" in capsys.readouterr().out
    assert not empty.data_dir.exists()
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    db.insert(conn, "jobs", {"kind": "tracking", "status": "done", "metrics": {"video_s": 60, "wall_s": 180, "stages": [{"name": "mirando", "s": 180}]}})
    assert cli.main(["medidas"]) == 0 and "3 min 0 s" in capsys.readouterr().out
