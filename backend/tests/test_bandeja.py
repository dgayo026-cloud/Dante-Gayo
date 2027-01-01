"""Bandeja de revisión: qué asuntos salen, en qué orden y qué pasa al responder, deshacer y repetir."""

from __future__ import annotations

import numpy as np
import pytest
from verdad import make_view, seed_players, seed_run

from entrelineas import db, journal
from entrelineas.errors import AppError, Conflict
from entrelineas.vision import identity, review, samples

ME = 5


@pytest.fixture(scope="module")
def view():
    return make_view(20)


@pytest.fixture
def scene(conn, make, view):
    """Los 22 de verdad y una parte de 20 s. Al jugador principal se le pierde entre 6 y 7,5 s."""
    m = make.match(periods=False)
    m.mid, m.aid = m.match["id"], m.asset["id"]
    period = db.insert(conn, "periods", {"match_id": m.mid, "kind": "H1", "name": "1ª parte", "ord": 1, "nominal_s": 2700, "clock_start_s": 0})
    db.insert(conn, "segments", {"match_id": m.mid, "asset_id": m.aid, "period_id": period["id"], "kind": "play", "t_start": 0, "t_end": 19.9, "period_start_s": 0.0})
    m.players = seed_players(conn, make, m)
    m.me = m.players[ME]
    db.update(conn, "matches", m.mid, {"main_player_id": m.me})
    m.seeded = seed_run(conn, m, view, holes={ME: [(6.0, 7.5)]})
    m.first, m.second = m.seeded.tracks[ME]
    return m


def _event(conn, m, t, *, player=None, team=None, type="pass", source="auto", confidence=.8, status="proposed", **kw):
    return db.insert(conn, "events", {"match_id": m.mid, "asset_id": m.aid, "type": type, "family": "pase", "t": t, "player_id": player, "team_id": team or m.home["id"], "source": source,
                                      "confidence": confidence if source == "auto" else None, "review_status": status, "taxonomy_version": 1,
                                      "evidence": {"reasons": ["El balón cambia de dueño"]} if source == "auto" else {}, **kw})


def _find(conn, m, kind, status="open"):
    return review.items(conn, m.mid, status, kind)


def _state(conn, m):
    """Todo lo que una respuesta puede cambiar, sin marcas de hora."""
    keep = lambda r: {k: v for k, v in r.items() if k != "updated_at"}  # noqa: E731
    return {t: [keep(r) for r in db.rows(conn, f"SELECT * FROM {t} WHERE match_id=? ORDER BY id", (m.mid,))] for t in ("events", "segments", "calibrations")} | {
        "identity_links": [keep(r) for r in db.rows(conn, "SELECT * FROM identity_links WHERE match_id=? AND status<>'proposed' ORDER BY id", (m.mid,))]}


# ── Qué sale y en qué orden ──────────────────────────────────────────────────────────────────


def test_manda_el_jugador_principal_y_la_formula_se_puede_rehacer_a_mano(conn, scene):
    mine = _event(conn, scene, 3.0, player=scene.me, confidence=.8)
    mate = _event(conn, scene, 5.0, player=scene.players[2], confidence=.8)
    rival = _event(conn, scene, 7.0, player=scene.players[15], team=scene.away["id"], confidence=.8)
    doubtful = _event(conn, scene, 9.0, player=scene.me, confidence=.4)
    got = {i["payload"]["event_id"]: i for i in _find(conn, scene, "event_proposal")}
    # Pase = 0,7. Jugador principal × 1; compañero × 0,6; rival × 0,35. La duda es lo que le falta a la confianza.
    assert [got[e["id"]]["impact"] for e in (mine, mate, rival)] == [.7, .42, .245]
    assert got[mine["id"]]["uncertainty"] == pytest.approx(.2) and got[doubtful["id"]]["uncertainty"] == pytest.approx(.6)
    order = [i["payload"]["event_id"] for i in _find(conn, scene, "event_proposal")]
    assert order == [doubtful["id"], mine["id"], mate["id"], rival["id"]]
    top = got[mine["id"]]
    assert top["title"] == "Pase de Local 6" and top["description"] == "El balón cambia de dueño."
    assert top["clock"]["label"] == "1ª parte · 00:03" or "00:03" in top["clock"]["label"]
    assert top["event"]["id"] == mine["id"] and top["event"]["type_label"] == "Pase"
    assert set(top["payload"]) == {"player_id", "event_id"}


def test_peso_alto_va_siempre_antes_que_peso_medio(conn, scene):
    """Lo que se enseña en cada asunto es el peso: la duda ordena dentro de él, no lo adelanta."""
    sure = _event(conn, scene, 3.0, player=scene.me, confidence=.95)                                 # 0,7: peso alto, casi sin dudas
    doubtful = _event(conn, scene, 7.0, player=scene.players[2], type="goal", confidence=.05)       # 0,6: peso medio, casi todo dudas
    assert [i["payload"]["event_id"] for i in _find(conn, scene, "event_proposal")] == [sure["id"], doubtful["id"]]


def test_miles_de_jugadas_juntas_no_multiplican_los_asuntos_y_se_puede_cancelar(conn, scene):
    for i in range(60):
        _event(conn, scene, 3.0 + i / 100, player=scene.me, source="manual", status="confirmed")
    assert len(_find(conn, scene, "duplicate")) <= 60 * review.MAX_TWINS                            # antes, todas las parejas: 1770

    class Stop(Exception):
        pass

    def cancel():
        raise Stop
    with pytest.raises(Stop):
        review.rebuild(conn, scene.mid, check=cancel)


def test_lo_manual_y_lo_ya_revisado_no_sale(conn, scene):
    _event(conn, scene, 3.0, player=scene.me, source="manual", status="confirmed")
    _event(conn, scene, 6.0, player=scene.me, status="confirmed")
    assert review.items(conn, scene.mid) == []


def test_perder_al_jugador_abre_un_asunto_con_su_motivo_y_sus_candidatos(conn, scene):
    identity.link(conn, scene.aid, {"track_id": scene.first["id"], "player_id": scene.me})
    items = [i for i in review.items(conn, scene.mid, "open") if i["kind"].startswith("identity")]
    assert items and all(i["payload"]["player_id"] == scene.me for i in items)
    candidates = {c["track_id"] for i in items for c in i["payload"].get("candidates", [])}
    assert scene.second["id"] in candidates
    assert all("Local 6" in i["title"] for i in items) and all(0 < i["impact"] <= 1 and 0 <= i["uncertainty"] <= 1 for i in items)


def test_tramos_detectados_y_eventos_dentro(conn, scene):
    db.insert(conn, "segments", {"match_id": scene.mid, "asset_id": scene.aid, "kind": "replay", "t_start": 8.0, "t_end": 14.0, "source": "auto", "review_status": "proposed", "confidence": .4})
    _event(conn, scene, 9.0, player=scene.me, source="manual", status="confirmed")
    cut, = _find(conn, scene, "cut")
    assert cut["title"] == "¿Es una repetición?" and "1 evento" in cut["description"] and cut["uncertainty"] == pytest.approx(.6)


def test_duplicado_entre_lo_manual_y_lo_automatico(conn, scene):
    auto = _event(conn, scene, 3.3, player=scene.me)
    manual = _event(conn, scene, 3.0, player=scene.me, source="manual", status="confirmed")
    _event(conn, scene, 3.1, player=scene.players[2], source="manual", status="confirmed")       # otro jugador: no es la misma
    _event(conn, scene, 3.1, player=scene.me, type="recovery", source="manual", status="confirmed")   # otra cosa: tampoco
    dup, = _find(conn, scene, "duplicate")
    assert dup["payload"]["event_ids"] == [manual["id"], auto["id"]], "primero el que conviene conservar"


def test_dos_eventos_enlazados_a_proposito_no_son_un_duplicado(conn, scene):
    a, b = (_event(conn, scene, t, player=scene.me, source="manual", status="confirmed") for t in (3.0, 3.2))
    assert len(_find(conn, scene, "duplicate")) == 1
    with journal.change(conn, scene.mid, "Enlazar") as ch:
        ch.insert("event_links", {"from_id": a["id"], "to_id": b["id"], "kind": "sequence"})
    assert _find(conn, scene, "duplicate") == []


def test_la_misma_jugada_desde_dos_camaras_sincronizadas(conn, make, scene):
    second = make.asset(scene.mid, sync_ref_asset_id=scene.aid, sync_offset_s=-10.0)
    a = _event(conn, scene, 3.0, player=scene.me, source="manual", status="confirmed")
    b = _event(conn, scene, 13.2, player=scene.me, source="manual", status="confirmed", asset_id=second["id"])      # 3,2 s en la de referencia
    _event(conn, scene, 3.0, player=scene.me, source="manual", status="confirmed", asset_id=second["id"])           # el mismo número, otro instante
    dup, = _find(conn, scene, "duplicate")
    assert set(dup["payload"]["event_ids"]) == {a["id"], b["id"]} and "desde dos cámaras" in dup["description"]


def test_la_misma_jugada_en_dos_videos_sin_sincronizar(conn, make, scene):
    """Un trozo y el partido completo: no se sabe cuánto hay entre los dos archivos, pero sí el minuto de cada uno."""
    clip = make.asset(scene.mid, 10.0)
    period = db.one(conn, "SELECT id FROM periods WHERE match_id=?", (scene.mid,))["id"]
    hand = {"player": scene.me, "source": "manual", "status": "confirmed"}
    a = _event(conn, scene, 7.0, **hand)
    b = _event(conn, scene, 3.4, **hand, asset_id=clip["id"])
    assert _find(conn, scene, "duplicate") == [], "sin minuto en el trozo no hay con qué compararlas"
    with journal.change(conn, scene.mid, "Marcar el trozo") as ch:
        ch.insert("segments", {"asset_id": clip["id"], "period_id": period, "kind": "play", "t_start": 0, "t_end": 10, "period_start_s": 5.0})
    _event(conn, scene, 7.0, **hand, asset_id=clip["id"])                            # el mismo segundo de archivo, otro minuto
    _event(conn, scene, 3.4, **hand, asset_id=clip["id"], type="recovery")           # otra cosa
    _event(conn, scene, 3.4, player=scene.players[2], source="manual", status="confirmed", asset_id=clip["id"])      # otro jugador
    dup, = _find(conn, scene, "duplicate")
    assert set(dup["payload"]["event_ids"]) == {a["id"], b["id"]} and "separadas 1,4 s en el reloj del partido, cada una en un vídeo" in dup["description"]
    assert "cámaras" not in dup["description"]
    review.resolve(conn, dup["id"], {"action": "merge"})
    left = db.rows(conn, "SELECT id FROM events WHERE type='pass' AND player_id=? AND t<>7.0 OR id=?", (scene.me, a["id"]))
    assert len(left) == 1 and db.one(conn, "SELECT count(*) AS n FROM event_sightings WHERE event_id=?", (left[0]["id"],))["n"] == 1


def test_en_el_mismo_video_manda_el_segundo_y_no_el_minuto(conn, make, scene):
    """Con más vídeos en el partido, dos jugadas de uno solo no se juntan por el reloj, que admite más margen."""
    make.asset(scene.mid, 10.0)
    for t in (3.0, 4.5):
        _event(conn, scene, t, player=scene.me, source="manual", status="confirmed")
    assert _find(conn, scene, "duplicate") == []


# ── Responder y deshacer ─────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(("action", "item_status", "event_status"), [("accept", "resolved", "confirmed"), ("reject", "dismissed", "rejected"), ("defer", "deferred", "deferred")])
def test_responder_una_propuesta_es_un_paso_y_deshacerlo_la_reabre(conn, scene, action, item_status, event_status):
    e = _event(conn, scene, 3.0, player=scene.me)
    item, = _find(conn, scene, "event_proposal")
    before, steps = _state(conn, scene), len(journal.history(conn, scene.mid))
    out = review.resolve(conn, item["id"], {"action": action})
    assert out["status"] == item_status and out["event"]["review_status"] == event_status
    assert len(journal.history(conn, scene.mid)) == steps + 1
    assert _find(conn, scene, "event_proposal") == []
    journal.undo(conn, scene.mid)
    assert _state(conn, scene) == before
    again, = _find(conn, scene, "event_proposal")
    assert again["id"] == item["id"] and again["event"]["id"] == e["id"]
    journal.redo(conn, scene.mid)
    assert _find(conn, scene, "event_proposal") == [] and len(_find(conn, scene, "event_proposal", item_status)) == 1


def test_corregir_cambia_los_datos_y_los_marca_como_corregidos(conn, scene):
    e = _event(conn, scene, 3.0, player=scene.me)
    item, = _find(conn, scene, "event_proposal")
    review.resolve(conn, item["id"], {"action": "correct", "patch": {"player_id": scene.players[3], "outcome": "intercepted"}})
    now = db.get(conn, "events", e["id"])
    assert (now["player_id"], now["outcome"], now["review_status"]) == (scene.players[3], "intercepted", "corrected")
    assert [i for i in review.items(conn, scene.mid, "open") if i["payload"].get("event_id") == e["id"]] == []


def test_reabrir_deja_los_datos_como_estaban_y_tambien_se_deshace(conn, scene):
    e = _event(conn, scene, 3.0, player=scene.me)
    item, = _find(conn, scene, "event_proposal")
    before = _state(conn, scene)
    review.resolve(conn, item["id"], {"action": "reject"})
    assert review.resolve(conn, item["id"], {"action": "reopen"})["status"] == "open"
    assert _state(conn, scene) == before
    journal.undo(conn, scene.mid)
    assert db.get(conn, "events", e["id"])["review_status"] == "rejected"
    assert [i["id"] for i in _find(conn, scene, "event_proposal", "dismissed")] == [item["id"]]
    with pytest.raises(Conflict):
        review.resolve(conn, item["id"], {"action": "reopen"}) and review.resolve(conn, item["id"], {"action": "reopen"})


def test_reabrir_no_pisa_lo_que_se_cambio_despues(conn, scene):
    e = _event(conn, scene, 3.0, player=scene.me)
    item, = _find(conn, scene, "event_proposal")
    review.resolve(conn, item["id"], {"action": "accept"})
    with journal.change(conn, scene.mid, "Editar") as ch:
        ch.update("events", e["id"], {"outcome": "intercepted"})
    with pytest.raises(Conflict, match="ha cambiado después"):
        review.resolve(conn, item["id"], {"action": "reopen"})
    assert db.get(conn, "events", e["id"])["outcome"] == "intercepted"


def test_fusionar_deja_uno_y_deshacer_devuelve_los_dos(conn, scene):
    auto, manual = _event(conn, scene, 3.3, player=scene.me), _event(conn, scene, 3.0, player=scene.me, source="manual", status="confirmed")
    item, = _find(conn, scene, "duplicate")
    before = _state(conn, scene)
    with pytest.raises(AppError):
        review.resolve(conn, item["id"], {"action": "merge", "keep_id": "evt_de_otro"})
    out = review.resolve(conn, item["id"], {"action": "merge", "keep_id": manual["id"]})
    assert out["status"] == "resolved"
    alive = [r["id"] for r in db.rows(conn, "SELECT id FROM events WHERE match_id=? AND review_status<>'rejected'", (scene.mid,))]
    assert alive == [manual["id"]] and review.items(conn, scene.mid, "open") == []
    journal.undo(conn, scene.mid)
    assert _state(conn, scene) == before
    assert {i["kind"] for i in review.items(conn, scene.mid, "open")} == {"duplicate", "event_proposal"}
    assert auto["id"] in _find(conn, scene, "duplicate")[0]["payload"]["event_ids"]


def test_son_distintas_no_se_vuelve_a_preguntar(conn, scene):
    for t in (3.0, 3.2):
        _event(conn, scene, t, player=scene.me, source="manual", status="confirmed")
    item, = _find(conn, scene, "duplicate")
    assert review.resolve(conn, item["id"], {"action": "reject"})["status"] == "dismissed"
    assert journal.history(conn, scene.mid)[0]["label"].startswith("Descartar")
    review.rebuild(conn, scene.mid)
    assert _find(conn, scene, "duplicate") == []
    journal.undo(conn, scene.mid)
    assert len(_find(conn, scene, "duplicate")) == 1


def _identity_item(conn, m, track_id):
    return next(i for i in review.items(conn, m.mid, "open") if i["kind"].startswith("identity") and track_id in [c["track_id"] for c in i["payload"].get("candidates", [])])


def test_decir_quien_es_cierra_el_hueco_y_quitarlo_lo_vuelve_a_abrir(conn, scene):
    identity.link(conn, scene.aid, {"track_id": scene.first["id"], "player_id": scene.me})
    item = _identity_item(conn, scene, scene.second["id"])
    out = review.resolve(conn, item["id"], {"action": "accept", "track_id": scene.second["id"]})
    assert out["status"] == "resolved"
    mine = db.rows(conn, "SELECT * FROM identity_links WHERE player_id=? AND status='confirmed' ORDER BY t_start", (scene.me,))
    assert [ln["track_id"] for ln in mine] == [scene.first["id"], scene.second["id"]]
    assert mine[1]["t_end"] == pytest.approx(scene.second["t_end"], abs=.1)
    assert [i for i in review.items(conn, scene.mid, "open") if i["kind"].startswith("identity") and scene.second["id"] in str(i["payload"])] == []
    identity.unlink(conn, mine[1]["id"])          # quitarla en el editor, no con deshacer
    assert _identity_item(conn, scene, scene.second["id"])


def test_no_es_el_no_reaparece_ni_tras_repetir_el_analisis(conn, scene, view):
    identity.link(conn, scene.aid, {"track_id": scene.first["id"], "player_id": scene.me})
    item = _identity_item(conn, scene, scene.second["id"])
    review.resolve(conn, item["id"], {"action": "reject"})
    for _ in range(2):
        review.rebuild(conn, scene.mid)
        assert item["id"] not in [i["id"] for i in review.items(conn, scene.mid, "open")]
        assert scene.second["id"] not in str([i["payload"].get("candidates") for i in review.items(conn, scene.mid, "open")])
    journal.undo(conn, scene.mid)
    assert _identity_item(conn, scene, scene.second["id"])


def test_es_otro_jugador(conn, scene):
    identity.link(conn, scene.aid, {"track_id": scene.first["id"], "player_id": scene.me})
    item = _identity_item(conn, scene, scene.second["id"])
    other = scene.players[7]
    review.resolve(conn, item["id"], {"action": "correct", "track_id": scene.second["id"], "player_id": other})
    links = db.rows(conn, "SELECT player_id, status FROM identity_links WHERE track_id=? AND status='confirmed'", (scene.second["id"],))
    assert [ln["player_id"] for ln in links] == [other]


def test_varios_candidatos_sin_elegir_no_se_decide_por_la_persona(conn, scene):
    identity.link(conn, scene.aid, {"track_id": scene.first["id"], "player_id": scene.me})
    item = _identity_item(conn, scene, scene.second["id"])
    row = db.get(conn, "review_items", item["id"])
    two = [row["payload"]["candidates"][0], {**row["payload"]["candidates"][0], "track_id": scene.seeded.tracks[3][0]["id"]}]
    db.update(conn, "review_items", item["id"], {"payload": {**row["payload"], "candidates": two}})
    before = _state(conn, scene)
    with pytest.raises(AppError) as err:
        review.resolve(conn, item["id"], {"action": "accept"})
    assert err.value.code == "falta_elegir" and _state(conn, scene) == before


def test_tramo_aceptado_o_descartado(conn, scene):
    seg = db.insert(conn, "segments", {"match_id": scene.mid, "asset_id": scene.aid, "kind": "closeup", "t_start": 8.0, "t_end": 10.0, "source": "auto", "review_status": "proposed", "confidence": .7})
    item, = _find(conn, scene, "cut")
    review.resolve(conn, item["id"], {"action": "accept"})
    assert db.get(conn, "segments", seg["id"])["review_status"] == "confirmed"
    journal.undo(conn, scene.mid)
    item, = _find(conn, scene, "cut")
    review.resolve(conn, item["id"], {"action": "reject"})
    assert db.get(conn, "segments", seg["id"])["review_status"] == "rejected" and _find(conn, scene, "cut") == []


def test_cruce_abre_un_asunto_sin_cambiar_a_nadie(conn, scene):
    """Dos compañeros iguales se cruzan: la identidad confirmada sigue como estaba y se pregunta quién es quién."""
    t = np.arange(0, 12, .08)
    ax, bx = .38 + .02 * t, .62 - .02 * t                                   # se encuentran en t = 6
    ids = []
    conn.execute("DELETE FROM tracks WHERE asset_id=?", (scene.aid,))
    for x in (ax, bx):
        row = db.insert(conn, "tracks", {"run_id": scene.seeded.run["id"], "match_id": scene.mid, "asset_id": scene.aid, "cls": "player", "t_start": 0.0, "t_end": float(t[-1]), "n": len(t),
                                         "team_id": scene.home["id"], "team_conf": .95, "color": {"rgb": [205, 60, 40], "cluster": 0}, "end_reason": "end"})
        samples.write_track(conn, row["id"], samples.make_samples(t, np.c_[x, np.full(len(t), .5), np.full(len(t), .03), np.full(len(t), .08)], .9))
        ids.append(row["id"])
    identity.link(conn, scene.aid, {"track_id": ids[0], "player_id": scene.me})
    item, = [i for i in review.items(conn, scene.mid, "open") if "se cruza" in i["title"]]
    assert item["kind"] == "identity_ambiguous" and {c["track_id"] for c in item["payload"]["candidates"]} == set(ids)
    assert item["t_start"] < 6.3 < item["t_end"] + 1
    assert [ln["track_id"] for ln in db.rows(conn, "SELECT track_id FROM identity_links WHERE player_id=? AND status='confirmed'", (scene.me,))] == [ids[0]]
    review.resolve(conn, item["id"], {"action": "correct", "track_id": ids[1]})
    mine = db.rows(conn, "SELECT track_id, t_start, t_end FROM identity_links WHERE player_id=? AND status='confirmed' ORDER BY t_start", (scene.me,))
    assert [ln["track_id"] for ln in mine] == ids and mine[0]["t_end"] == pytest.approx(6.0, abs=.8) == mine[1]["t_start"]
    assert not [i for i in review.items(conn, scene.mid, "open") if "se cruza" in i["title"] and set(ids) == {c["track_id"] for c in i["payload"]["candidates"]} and i["id"] == item["id"]]


# ── Por la API ───────────────────────────────────────────────────────────────────────────────


def test_api_de_la_bandeja(client, conn, scene):
    e = _event(conn, scene, 3.0, player=scene.me)
    items = client.get(f"/api/matches/{scene.mid}/review", params={"status": "open"}).json()
    assert [i["event"]["id"] for i in items] == [e["id"]]
    assert set(items[0]) == {"id", "match_id", "asset_id", "kind", "t_start", "t_end", "impact", "uncertainty", "status", "title", "description", "clock", "payload", "event"}
    r = client.post(f"/api/review/{items[0]['id']}/resolve", json={"action": "correct", "patch": {"outcome": "intercepted"}})
    assert r.status_code == 200 and r.json()["event"]["review_status"] == "corrected"
    client.post(f"/api/matches/{scene.mid}/undo")
    again = client.get(f"/api/matches/{scene.mid}/review", params={"status": "open"}).json()
    assert [i["id"] for i in again] == [items[0]["id"]] and again[0]["event"]["review_status"] == "proposed"
    bad = client.post(f"/api/review/{items[0]['id']}/resolve", json={"action": "merge"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "accion_no_valida"


def test_api_de_la_ventana_de_pistas(client, conn, scene):
    r = client.post(f"/api/assets/{scene.aid}/identity", json={"track_id": scene.first["id"], "player_id": scene.me, "t_start": 0, "t_end": 4.0})
    assert r.status_code == 201 and r.json()["player_name"] == "Local 6"
    win = client.get(f"/api/assets/{scene.aid}/track-window", params={"t_from": 0, "t_to": 10, "max_hz": 2}).json()
    mine = [t for t in win["tracks"] if t["id"] == scene.first["id"]]
    assert {t["identity"] for t in mine} >= {"confirmed"} and len(mine) == 2, "la misma pista, con y sin nombre"
    named = next(t for t in mine if t["identity"] == "confirmed")
    assert (named["player_name"], named["number"], named["team_id"]) == ("Local 6", 6, scene.home["id"])
    assert len({len(named[k]) for k in ("t", "x", "y", "w", "h", "conf", "flags")}) == 1
    # A 2 Hz en 4 s salen 8 muestras y además la última antes del cambio.
    assert named["t"][0] == 0 and named["t"][-1] == pytest.approx(4.0, abs=.081) and 8 <= len(named["t"]) <= 10
    unnamed = next(t for t in mine if t["identity"] != "confirmed")
    assert unnamed["t"][-1] == pytest.approx(5.92, abs=.09), "el último instante antes de perderlo se conserva"
    assert all(0 <= t < 10 for tr in win["tracks"] for t in tr["t"])
    gap = next(g for g in win["gaps"] if g["player_id"] == scene.me)
    assert gap["reason"] == "unlinked" and gap["t_start"] == pytest.approx(4.0, abs=.1)
    full = client.get(f"/api/assets/{scene.aid}/track-window", params={"t_from": 0, "t_to": 10}).json()
    assert sum(len(t["t"]) for t in full["tracks"]) > 4 * sum(len(t["t"]) for t in win["tracks"])
    assert client.get(f"/api/assets/{scene.aid}/track-window", params={"t_from": 5, "t_to": 5}).status_code == 422


def test_api_de_identidad_y_ruta(client, conn, scene, view):
    x, y, w, h = view.boxes(3.0)[0][ME]
    got = client.get(f"/api/assets/{scene.aid}/pick", params={"t": 3.0, "x": x + w / 2, "y": y + h / 2}).json()
    assert got["track"]["id"] == scene.first["id"]
    body = {"track_id": scene.first["id"], "player_id": scene.me}
    pre = client.post(f"/api/assets/{scene.aid}/identity/preview", json={**body, "t": 3.0}).json()
    assert set(pre) == {"t_start", "t_end", "seconds", "conflicts", "affected_events", "affected_ids"} and pre["seconds"] == pytest.approx(5.92, abs=.1)
    link = client.post(f"/api/assets/{scene.aid}/identity", json=body).json()
    path, = client.get(f"/api/matches/{scene.mid}/players/{scene.me}/path").json()
    assert set(path) == {"player_id", "asset_id", "spans", "gaps", "visible_s", "reliable_s", "calibrated_s"}
    assert path["visible_s"] == pytest.approx(5.92, abs=.1) and path["calibrated_s"] == 0
    kept, = client.post(f"/api/identity/{link['id']}/split", json={"t": 3.0, "keep": "before"}).json()
    assert kept["t_end"] == pytest.approx(3.0)
    assert client.patch(f"/api/identity/{kept['id']}", json={"t_end": 2.0}).json()["t_end"] == pytest.approx(2.0)
    assert client.delete(f"/api/identity/{kept['id']}").status_code == 204
    for _ in range(3):
        client.post(f"/api/matches/{scene.mid}/undo")
    path, = client.get(f"/api/matches/{scene.mid}/players/{scene.me}/path").json()
    assert path["visible_s"] == pytest.approx(5.92, abs=.1)


def test_api_de_pistas_analisis_y_marcas(client, conn, scene):
    tracks = client.get(f"/api/assets/{scene.aid}/tracks", params={"cls": "ball"}).json()
    assert tracks and {t["cls"] for t in tracks} == {"ball"}
    out = client.patch(f"/api/tracks/{scene.first['id']}", json={"excluded": True}).json()
    assert out["excluded"] is True and "links" in out
    assert client.patch(f"/api/tracks/{scene.second['id']}", json={"team_id": scene.away["id"]}).json()["team_id"] == scene.away["id"]
    assert client.get(f"/api/matches/{scene.mid}/runs").json()[0]["is_active"] is True
    boxes = [{"t": t, "x": .4 + t / 100, "y": .4, "w": .02, "h": .06} for t in (1.0, 2.0)]
    made = client.post(f"/api/assets/{scene.aid}/manual-track", json={"player_id": scene.me, "boxes": boxes})
    assert made.status_code == 201 and made.json()["links"][0]["player_id"] == scene.me
    body = {"kind": "tracking", "profile": "basico", "t_start": 0, "t_end": 10}
    job = client.post(f"/api/assets/{scene.aid}/analysis", json=body)
    assert job.status_code == 201 and job.json()["kind"] == "tracking" and job.json()["status"] in ("queued", "running", "error")
    assert client.post(f"/api/assets/{scene.aid}/analysis", json={**body, "t_start": 12}).status_code == 422
    assert client.post(f"/api/assets/{scene.aid}/analysis", json={**body, "profile": "inventado"}).status_code == 422


def test_api_de_calibracion_y_posiciones(client, conn, scene, view):
    refs = client.get(f"/api/matches/{scene.mid}/field-references").json()
    points = view.points(3.0, refs)
    pre = client.post(f"/api/assets/{scene.aid}/calibrations/preview", json={"t_ref": 3.0, "points": points}).json()
    assert pre["status"] == "valid" and pre["check_max_m"] < .05 and pre["overlay"]
    few = client.post(f"/api/assets/{scene.aid}/calibrations/preview", json={"t_ref": 3.0, "points": points[:3]}).json()
    assert few["status"] == "draft" and few["h"] is None and few["status_reason"]
    made = client.post(f"/api/assets/{scene.aid}/calibrations", json={"t_ref": 3.0, "t_start": 0, "t_end": 19.9, "points": points, "compensate_motion": False})
    assert made.status_code == 201
    client.post(f"/api/assets/{scene.aid}/identity", json={"track_id": scene.first["id"], "player_id": scene.me})
    got = client.get(f"/api/matches/{scene.mid}/positions", params={"asset_id": scene.aid, "t_from": 2, "t_to": 4, "player_id": scene.me, "hz": 5}).json()
    truth = np.array([view.world.at(p["t"])[0][ME] for p in got])
    error = np.linalg.norm(truth - [[p["x"], p["y"]] for p in got], axis=1)
    assert len(got) == 10 and error.max() < .1
    assert client.delete(f"/api/calibrations/{made.json()['id']}").status_code == 204
    assert client.get(f"/api/assets/{scene.aid}/calibrations").json() == []


def test_calibracion_dudosa_en_la_bandeja_y_no_usarla_la_borra(conn, client, scene, view):
    refs = client.get(f"/api/matches/{scene.mid}/field-references").json()
    points = view.points(3.0, refs)
    points[-1]["img"][0] += .06                                 # la comprobación no cuadra: 77 píxeles de error
    made = client.post(f"/api/assets/{scene.aid}/calibrations", json={"t_ref": 3.0, "t_start": 0, "t_end": 19.9, "points": points}).json()
    assert made["status"] == "low_quality"
    item, = _find(conn, scene, "low_calibration")
    assert item["payload"]["calibration_id"] == made["id"] and item["description"] == made["status_reason"]
    review.resolve(conn, item["id"], {"action": "accept"})
    assert _find(conn, scene, "low_calibration") == [] and db.find(conn, "calibrations", made["id"])
    journal.undo(conn, scene.mid)
    review.resolve(conn, item["id"], {"action": "reject"})
    assert db.find(conn, "calibrations", made["id"]) is None
    journal.undo(conn, scene.mid)
    assert db.find(conn, "calibrations", made["id"]) and len(_find(conn, scene, "low_calibration")) == 1
