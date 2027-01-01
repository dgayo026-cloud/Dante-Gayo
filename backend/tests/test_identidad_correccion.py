"""Asociar, dividir, excluir y deshacer identidades; conservarlas al repetir un análisis."""

from __future__ import annotations

import pytest
from verdad import make_view, seed_players, seed_run

from entrelineas import db, intervals, journal
from entrelineas.errors import AppError
from entrelineas.vision import identity, paths, samples

ME = 5


@pytest.fixture(scope="module")
def view():
    return make_view(20)


@pytest.fixture
def scene(conn, make, view):
    """Los 22 jugadores de verdad; al mediocentro se le pierde entre 6 y 7,5 s."""
    m = make.match(periods=False)
    m.players = seed_players(conn, make, m)
    m.seeded = seed_run(conn, m, view, holes={ME: [(6.0, 7.5)]})
    m.me, m.aid, m.mid = m.players[ME], m.asset["id"], m.match["id"]
    return m


def _confirmed(conn, player_id):
    return [(ln["track_id"], round(ln["t_start"], 2), round(ln["t_end"], 2)) for ln in
            db.rows(conn, "SELECT * FROM identity_links WHERE player_id=? AND status='confirmed' ORDER BY t_start", (player_id,))]


def _click(conn, view, aid, t, k=ME):
    x, y, w, h = view.boxes(t)[0][k]
    return identity.pick(conn, aid, t, x + w / 2, y + h / 2)


def test_clic_en_la_imagen_da_la_pista(conn, scene, view):
    first, second = scene.seeded.tracks[ME]
    assert _click(conn, view, scene.aid, 3.0)["track"]["id"] == first["id"]
    assert _click(conn, view, scene.aid, 9.0)["track"]["id"] == second["id"]
    assert _click(conn, view, scene.aid, 6.8)["track"] is None or _click(conn, view, scene.aid, 6.8)["track"]["id"] not in (first["id"], second["id"])
    assert identity.pick(conn, scene.aid, 3.0, .999, .001) == {"track": None, "box": None}


def test_asociar_toda_la_pista_y_ruta_con_hueco_explicado(conn, scene):
    first, second = scene.seeded.tracks[ME]
    for tr in (first, second):
        identity.link(conn, scene.aid, {"track_id": tr["id"], "player_id": scene.me})
    path, = paths.player_paths(conn, scene.mid, scene.me)
    assert [s["track_id"] for s in path["spans"]] == [first["id"], second["id"]]
    assert [g["reason"] for g in path["gaps"]] == ["occlusion"]
    assert path["gaps"][0]["t_start"] == pytest.approx(5.92, abs=.09) and path["gaps"][0]["t_end"] == pytest.approx(7.52, abs=.09)
    assert path["visible_s"] == pytest.approx(19.9 - 1.6, abs=.2) and path["reliable_s"] == path["visible_s"]
    assert path["calibrated_s"] == 0.0


def test_fiable_descuenta_lo_interpolado_y_visible_las_repeticiones(conn, scene):
    tr = scene.seeded.tracks[ME][0]
    s = samples.read_track(conn, tr["id"])
    s["flags"][(s["t"] >= 2.0) & (s["t"] < 3.0)] |= samples.INTERPOLATED
    samples.write_track(conn, tr["id"], s)
    identity.link(conn, scene.aid, {"track_id": tr["id"], "player_id": scene.me})
    before = paths.player_paths(conn, scene.mid, scene.me)[0]
    assert before["visible_s"] - before["reliable_s"] == pytest.approx(1.08, abs=.1)
    db.insert(conn, "segments", {"match_id": scene.mid, "asset_id": scene.aid, "kind": "replay", "t_start": 4.0, "t_end": 5.0})
    after = paths.player_paths(conn, scene.mid, scene.me)[0]
    assert before["visible_s"] - after["visible_s"] == pytest.approx(1.0, abs=.01)


def test_dos_analisis_del_mismo_tramo_no_cuentan_doble(conn, scene, view):
    tr = scene.seeded.tracks[ME][0]
    identity.link(conn, scene.aid, {"track_id": tr["id"], "player_id": scene.me})
    alone = paths.player_paths(conn, scene.mid, scene.me)[0]["visible_s"]
    other = seed_run(conn, scene, view, only=[ME], ball=False, t1=5.0)
    # Escrita directamente, como la dejaría una copia antigua: las dos asociaciones se pisan.
    db.insert(conn, "identity_links", {"match_id": scene.mid, "asset_id": scene.aid, "track_id": other.tracks[ME][0]["id"], "player_id": scene.me, "t_start": 0.0, "t_end": 4.9})
    path, = paths.player_paths(conn, scene.mid, scene.me)
    assert path["visible_s"] == pytest.approx(alone, abs=.2)
    spans = [(s["t_start"], s["t_end"]) for s in path["spans"] if s["status"] == "confirmed"]
    assert sum(b - a for a, b in spans) == pytest.approx(intervals.total(spans))


def test_vista_previa_de_rango_conflictos_y_eventos(conn, scene):
    mine, other = scene.seeded.tracks[ME][1], scene.seeded.tracks[6][0]
    rival = scene.players[6]
    ev = db.insert(conn, "events", {"match_id": scene.mid, "asset_id": scene.aid, "type": "reception", "family": "participation", "t": 9.0, "source": "auto",
                                    "review_status": "proposed", "evidence": {"track_id": mine["id"]}})
    free = identity.preview(conn, scene.aid, {"track_id": mine["id"], "player_id": scene.me})
    assert (free["t_start"], free["t_end"]) == (mine["t_start"], mine["t_end"]) and free["conflicts"] == [] and free["affected_events"] == 1
    identity.link(conn, scene.aid, {"track_id": mine["id"], "player_id": rival, "t_start": 12.0})
    assert db.get(conn, "events", ev["id"])["player_id"] is None  # la recepción es de antes del rango asociado
    # Otro jugador en esa pista:
    clash = identity.preview(conn, scene.aid, {"track_id": mine["id"], "player_id": scene.me})["conflicts"]
    assert [(c["player_id"], c["track_id"]) for c in clash] == [(rival, mine["id"])] and clash[0]["player_name"]
    # Pulsando en t = 9 se propone solo la parte libre:
    near = identity.preview(conn, scene.aid, {"track_id": mine["id"], "player_id": scene.me, "t": 9.0})
    assert near["t_end"] == 12.0 and near["conflicts"] == []
    # El mismo jugador, a la vez en otra pista:
    twice = identity.preview(conn, scene.aid, {"track_id": other["id"], "player_id": rival})["conflicts"]
    assert [(c["player_id"], c["track_id"]) for c in twice] == [(rival, mine["id"])]
    # Al aplicarlo manda la última decisión y nadie queda en dos sitios a la vez.
    identity.link(conn, scene.aid, {"track_id": other["id"], "player_id": rival})
    assert _confirmed(conn, rival) == [(other["id"], round(other["t_start"], 2), round(other["t_end"], 2))]
    journal.undo(conn, scene.mid)
    assert _confirmed(conn, rival) == [(mine["id"], 12.0, round(mine["t_end"], 2))]


def _announced_and_changed(conn, scene, body):
    """Lo que anuncia la vista previa y lo que cambia al guardar justo eso. Después se deshace."""
    who = lambda: {e["id"]: (e["player_id"], e["participants"]) for e in db.rows(conn, "SELECT * FROM events")}  # noqa: E731
    pre, before = identity.preview(conn, scene.aid, body), who()
    identity.link(conn, scene.aid, {**body, "t_start": pre["t_start"], "t_end": pre["t_end"]})
    after = who()
    journal.undo(conn, scene.mid)
    assert who() == before and pre["affected_events"] == len(pre["affected_ids"])
    return set(pre["affected_ids"]), {k for k in before if before[k] != after[k]}


def test_la_vista_previa_anuncia_justo_las_jugadas_que_cambian(conn, scene):
    """También las de la otra pista en la que estaba el jugador, que se quedan sin él; y ninguna que se vaya a quedar igual."""
    mine, other = scene.seeded.tracks[ME][1], scene.seeded.tracks[6][0]
    add = lambda t, tr, **kw: db.insert(conn, "events", {"match_id": scene.mid, "asset_id": scene.aid, "type": "pass", "family": "pass", "t": t, "source": "auto",  # noqa: E731
                                                         "review_status": "proposed", "evidence": {"track_id": tr["id"]}, **kw})["id"]
    lost = {add(8.0 + i / 2, mine) for i in range(12)}
    # La aplicación propone que esa pista es suya, pero sus jugadas aún no son de nadie: decir que no es él no cambia ninguna.
    guess = db.insert(conn, "identity_links", {"match_id": scene.mid, "asset_id": scene.aid, "track_id": mine["id"], "player_id": scene.me, "t_start": mine["t_start"], "t_end": mine["t_end"],
                                               "status": "proposed", "source": "auto"})
    is_me, is_not_me = ({"track_id": mine["id"], "player_id": scene.me, "status": status} for status in ("confirmed", "rejected"))
    assert _announced_and_changed(conn, scene, is_not_me) == (set(), set())
    assert _announced_and_changed(conn, scene, is_me) == (lost, lost)
    db.delete(conn, "identity_links", guess["id"])

    identity.link(conn, scene.aid, is_me)
    assert _announced_and_changed(conn, scene, is_me) == (set(), set())                            # ya era él
    assert _announced_and_changed(conn, scene, is_not_me) == (lost, lost)
    won = {add(9.1, other), add(9.6, other)}
    received = add(10.1, scene.seeded.tracks[7][0], evidence={"track_id": scene.seeded.tracks[7][0]["id"], "other_track_id": other["id"], "other_t": 10.9, "other_role": "receiver"})
    add(10.3, other, review_status="confirmed", player_id=scene.players[6])                        # la persona ya dijo de quién es
    there = {"track_id": other["id"], "player_id": scene.me}
    assert _announced_and_changed(conn, scene, there) == (lost | won | {received},) * 2
    # En un tramo, solo lo de dentro.
    inside = {i for i in lost | won if 8.9 < db.get(conn, "events", i)["t"] < 10.2}
    assert len(inside) == 5 and _announced_and_changed(conn, scene, {**there, "t_start": 8.9, "t_end": 10.2}) == (inside, inside)


def test_decir_quien_recibe_completa_el_pase_dado_justo_antes(conn, scene):
    """El pase sale medio segundo antes del tramo que se señala. Y una jugada dejada para luego sigue sin revisar: también cambia."""
    mine, passer = scene.seeded.tracks[ME][1], scene.seeded.tracks[6][0]
    for status in ("proposed", "deferred"):
        e = db.insert(conn, "events", {"match_id": scene.mid, "asset_id": scene.aid, "type": "pass", "family": "pass", "t": 9.5, "source": "auto", "review_status": status,
                                       "evidence": {"track_id": passer["id"], "other_track_id": mine["id"], "other_t": 10.3, "other_role": "receiver"}})
        body = {"track_id": mine["id"], "player_id": scene.me, "t_start": 10.0, "t_end": 12.0}
        assert _announced_and_changed(conn, scene, body) == ({e["id"]},) * 2, status
        identity.link(conn, scene.aid, body)
        assert db.get(conn, "events", e["id"])["participants"] == [{"player_id": scene.me, "role": "receiver"}]
        journal.undo(conn, scene.mid)
        db.delete(conn, "events", e["id"])


def test_dividir_excluir_y_deshacer(conn, scene):
    tr = scene.seeded.tracks[ME][1]
    ln = identity.link(conn, scene.aid, {"track_id": tr["id"], "player_id": scene.me})
    whole = _confirmed(conn, scene.me)
    kept = identity.split(conn, ln["id"], 12.0, "before")
    assert [(k["t_start"], k["t_end"], k["status"]) for k in kept] == [(tr["t_start"], 12.0, "confirmed")]
    assert db.one(conn, "SELECT t_start, t_end FROM identity_links WHERE status='rejected'") == {"t_start": 12.0, "t_end": tr["t_end"]}
    # Lo descartado no se le vuelve a proponer.
    issues = identity.refresh(conn, scene.aid)
    assert not db.rows(conn, "SELECT id FROM identity_links WHERE status='proposed' AND track_id=? AND t_end>12", (tr["id"],))
    assert any(i["kind"] == "identity_lost" and i["at"] == pytest.approx(12.0, abs=.1) for i in issues)
    assert journal.undo(conn, scene.mid)["label"] == "Dividir una pista"
    assert _confirmed(conn, scene.me) == whole
    both = identity.split(conn, ln["id"], 12.0, "both")
    assert [b["t_start"] for b in both] == [tr["t_start"], 12.0] and len(paths.player_paths(conn, scene.mid, scene.me)[0]["spans"]) == 1 + len(
        db.rows(conn, "SELECT id FROM identity_links WHERE status='proposed'"))
    journal.undo(conn, scene.mid)
    # Excluir un rango del medio deja dos tramos.
    identity.link(conn, scene.aid, {"track_id": tr["id"], "player_id": scene.me, "t_start": 10.0, "t_end": 11.0, "status": "rejected"})
    assert [(a, b) for _, a, b in _confirmed(conn, scene.me)] == [(round(tr["t_start"], 2), 10.0), (11.0, round(tr["t_end"], 2))]
    with pytest.raises(AppError) as exc:
        identity.split(conn, ln["id"], 500.0)
    assert exc.value.code == "corte_fuera"


def test_quitar_una_asociacion_suelta_sus_propuestas(conn, scene):
    tr = scene.seeded.tracks[ME][0]
    make_event = lambda **kw: db.insert(conn, "events", {"match_id": scene.mid, "asset_id": scene.aid, "type": "pass", "family": "pass", "t": 3.0, "source": "auto", **kw})  # noqa: E731
    open_ = make_event(review_status="proposed", evidence={"track_id": tr["id"]})
    reviewed = make_event(review_status="corrected", player_id=scene.players[7], evidence={"track_id": tr["id"]})
    ln = identity.link(conn, scene.aid, {"track_id": tr["id"], "player_id": scene.me})
    assert db.get(conn, "events", open_["id"])["player_id"] == scene.me
    assert db.get(conn, "events", reviewed["id"])["player_id"] == scene.players[7]  # lo corregido a mano no se pisa
    identity.unlink(conn, ln["id"])
    assert db.get(conn, "events", open_["id"])["player_id"] is None
    journal.undo(conn, scene.mid)
    assert db.get(conn, "events", open_["id"])["player_id"] == scene.me and len(_confirmed(conn, scene.me)) == 1


def test_oclusion_corregida_sobrevive_a_un_analisis_nuevo(conn, scene, view):
    """Criterio de la fase 2: corregir una oclusión y conservar la corrección al recalcular."""
    first, second = scene.seeded.tracks[ME]
    identity.link(conn, scene.aid, {"track_id": first["id"], "player_id": scene.me, "t_end": 5.0})
    identity.link(conn, scene.aid, {"track_id": second["id"], "player_id": scene.me, "t_end": 12.0})
    decided = _confirmed(conn, scene.me)
    visible = paths.player_paths(conn, scene.mid, scene.me)[0]["visible_s"]

    new = seed_run(conn, scene, view)  # el análisis nuevo no pierde al jugador en ningún momento
    got = identity.propose_after_run(conn, new.run["id"])
    assert got["moved"] == 0 and _confirmed(conn, scene.me) == decided
    path, = paths.player_paths(conn, scene.mid, scene.me)
    assert path["visible_s"] == pytest.approx(visible)
    # Solo se propone en lo que faltaba, sobre la pista nueva de esa misma persona y sin confirmar nada.
    fresh = new.tracks[ME][0]["id"]
    proposed = [s for s in path["spans"] if s["status"] == "proposed"]
    assert proposed and {s["track_id"] for s in proposed} == {fresh}
    assert not intervals.intersect([(s["t_start"] + .01, s["t_end"] - .01) for s in proposed], [(a, b) for _, a, b in decided])
    # En la ventana del editor no salen dos cajas encima de la misma persona.
    shown = [t["id"] for t in paths.window_tracks(conn, scene.aid, 3.0, 4.0)]
    assert first["id"] in shown and fresh not in shown

    moved = identity.propose_after_run(conn, new.run["id"], replace_confirmed=True)
    assert moved["moved"] == 2
    assert [t for t, *_ in _confirmed(conn, scene.me)] == [fresh, fresh]
    trace = db.rows(conn, "SELECT reason FROM identity_links WHERE player_id=? AND status='confirmed'", (scene.me,))
    assert all(r["reason"]["moved_from"] and r["reason"]["overlap"] > .9 for r in trace)
    assert paths.player_paths(conn, scene.mid, scene.me)[0]["visible_s"] == pytest.approx(visible, abs=.3)
    assert journal.undo(conn, scene.mid)["label"] == "Trasladar identidades al análisis nuevo"
    assert _confirmed(conn, scene.me) == decided


def test_marcas_a_mano_solo_se_unen_si_estan_cerca(conn, make, view):
    m = make.match(periods=False)
    me = seed_players(conn, make, m)[ME]
    aid = m.asset["id"]

    def box(t):
        return {"t": t, **dict(zip("xywh", (float(v) for v in view.boxes(t)[0][ME]), strict=True))}
    track = identity.manual_track(conn, aid, me, [box(2.0), box(3.0), box(10.0)])
    assert track["t_start"] == 10.0 and track["n"] == 1  # la marca suelta es su propio tramo
    path, = paths.player_paths(conn, m.match["id"], me)
    assert path["visible_s"] == pytest.approx(1.0) and path["reliable_s"] == 0.0  # entre marcas es interpolación
    s = path["samples"]
    assert set(s["flags"][np_isin(s["t"], [2.0, 3.0, 10.0])]) == {samples.MANUAL}
    assert set(s["flags"][~np_isin(s["t"], [2.0, 3.0, 10.0])]) == {samples.MANUAL | samples.INTERPOLATED}
    # Una marca nueva cerca de las anteriores las alarga, y deshacer vuelve a lo de antes.
    longer = identity.manual_track(conn, aid, me, [box(4.5)])
    assert (longer["t_start"], longer["t_end"]) == (2.0, 4.5)
    assert paths.player_paths(conn, m.match["id"], me)[0]["visible_s"] == pytest.approx(2.5)
    journal.undo(conn, m.match["id"])
    assert paths.player_paths(conn, m.match["id"], me)[0]["visible_s"] == pytest.approx(1.0)
    with pytest.raises(AppError):
        identity.manual_track(conn, aid, me, [{"t": 1.0, "x": 1.2, "y": .5, "w": .1, "h": .1}])


def test_errores_claros(conn, scene, make):
    tr = scene.seeded.tracks[ME][0]
    ball = scene.seeded.tracks[-1][0]
    stranger = make.player(make.project()["id"], "De otro sitio")
    for body, code in (({"track_id": ball["id"], "player_id": scene.me}, "pista_del_balon"), ({"track_id": tr["id"], "player_id": stranger["id"]}, "jugador_de_otro_proyecto"),
                       ({"track_id": tr["id"], "player_id": scene.me, "t_start": 400, "t_end": 500}, "rango_vacio")):
        with pytest.raises(AppError) as exc:
            identity.link(conn, scene.aid, body)
        assert exc.value.code == code
    assert not journal.history(conn, scene.mid)


def np_isin(t, values):
    import numpy as np
    return np.isin(np.round(t, 4), values)


def test_un_clic_nuevo_no_propone_llevarse_lo_ya_confirmado(conn, scene, view):
    """La pista nueva pisa en el tiempo a otra ya confirmada del mismo jugador: el rango sugerido empieza donde aquella acaba."""
    first = scene.seeded.tracks[ME][0]
    identity.link(conn, scene.aid, {"track_id": first["id"], "player_id": scene.me})
    long = seed_run(conn, scene, view, only=[ME], ball=False, t0=3.0).tracks[ME][0]
    after = identity.preview(conn, scene.aid, {"track_id": long["id"], "player_id": scene.me, "t": 9.0})
    assert after["t_start"] == pytest.approx(first["t_end"], abs=.01) and after["conflicts"] == []
    # Si el clic cae justo en lo confirmado, la persona lo está corrigiendo: se le enseña el rango entero y el choque.
    inside = identity.preview(conn, scene.aid, {"track_id": long["id"], "player_id": scene.me, "t": 4.0})
    assert inside["t_start"] == pytest.approx(3.0, abs=.01) and [c["track_id"] for c in inside["conflicts"]] == [first["id"]]
