"""Clips, colecciones y exportaciones a través de la API, con vídeos de verdad."""

from __future__ import annotations

from types import SimpleNamespace
from urllib.parse import unquote

import numpy as np
import pytest
from media_ayudas import beeps, codes, fields, ingest

from entrelineas import db, journal
from entrelineas.jobs import core
from entrelineas.synth.coded import cfr, vfr, write_coded_video


@pytest.fixture
def seeded(conn, make):
    """Partido sembrado sin archivos: un vídeo de 6600 s con la 1ª parte desde 60 s y la 2ª desde 3600 s."""
    m = make.match()
    m.player = make.player(m.project_id, "Mediocentro", is_me=True)
    return m


def event(conn, m, t, type_="pass", **kw):
    family = {"pass": "possession", "reception": "possession", "recovery": "defence"}.get(type_, "possession")
    row = {"match_id": m.match["id"], "asset_id": m.asset["id"], "type": type_, "family": family, "t": t, "team_id": m.home["id"], "player_id": m.player["id"],
           "source": "manual", "review_status": "confirmed", **kw}
    return db.insert(conn, "events", row)


# ── Crear, corregir, buscar ──────────────────────────────────────────────────────────────────


def test_clip_completo_y_recortado_al_video(client, conn, seeded):
    m = seeded
    e = event(conn, m, 3612.0)
    body = {"match_id": m.match["id"], "asset_id": m.asset["id"], "t_start": 3607, "t_end": 3617, "event_id": e["id"], "player_id": m.player["id"]}
    clip = client.post("/api/clips", json=body)
    assert clip.status_code == 201, clip.text
    clip = clip.json()
    assert set(clip) == fields("Clip")
    assert clip["clock"]["label"] == "45:07" and clip["match_title"] == "Local – Visitante" and clip["event"]["id"] == e["id"] and clip["exports"] == []
    assert clip["title"].endswith("· 45:12") and clip["render"] == {} and clip["event_ids"] == [e["id"]]
    edge = client.post("/api/clips", json={**body, "event_id": None, "t_start": -3, "t_end": 5}).json()
    assert (edge["t_start"], edge["t_end"], edge["title"]) == (0, 5, "Clip · vídeo 00:00")
    assert client.post("/api/clips", json={**body, "t_start": 6590, "t_end": 6700}).json()["t_end"] == 6600
    assert client.post("/api/clips", json={**body, "t_start": 6700, "t_end": 6710}).json()["error"]["code"] == "rango_no_valido"
    assert client.post("/api/clips", json={**body, "t_start": 10, "t_end": 10}).json()["error"]["code"] == "rango_no_valido"
    assert client.post("/api/clips", json={**body, "event_id": "evt_no"}).status_code == 404


def test_corregir_y_filtrar(client, conn, seeded, make):
    m = seeded
    base = {"match_id": m.match["id"], "asset_id": m.asset["id"]}
    late, early = (client.post("/api/clips", json={**base, "t_start": t, "t_end": t + 5}).json() for t in (900, 100))
    changed = client.patch(f"/api/clips/{late['id']}", json={"title": "Giro", "favorite": True, "tags": ["perfil"], "render": {"aspect": "9:16"}, "t_end": 910}).json()
    assert (changed["title"], changed["favorite"], changed["tags"], changed["render"], changed["t_start"], changed["t_end"]) == ("Giro", True, ["perfil"], {"aspect": "9:16"}, 900, 910)
    assert client.patch(f"/api/clips/{late['id']}", json={"title": " "}).json()["error"]["code"] == "falta_titulo"
    assert client.patch(f"/api/clips/{late['id']}", json={"t_start": 950}).json()["error"]["code"] == "rango_no_valido"
    assert client.patch(f"/api/clips/{late['id']}", json={"player_id": make.player(make.project()["id"])["id"]}).status_code == 404

    def ids(**q):
        return [c["id"] for c in client.get("/api/clips", params=q).json()]

    assert ids(match_id=m.match["id"]) == ids(project_id=m.project_id) == [early["id"], late["id"]]
    assert ids(match_id=m.match["id"], favorite=True) == [late["id"]]
    assert ids(ids=[late["id"], early["id"]]) == [late["id"], early["id"]]          # con lista, el orden de la lista
    assert client.get("/api/clips").json()["error"]["code"] == "falta_filtro"
    assert client.delete(f"/api/clips/{late['id']}").status_code == 204 and ids(match_id=m.match["id"]) == [early["id"]]


def test_clips_desde_eventos_con_margenes(client, conn, seeded):
    m = seeded
    a, b = event(conn, m, 100.0), event(conn, m, 2.0)                               # el segundo, pegado al principio
    fixed = event(conn, m, 500.0, clip_start=480.0, clip_end=530.0)                 # rango puesto a mano
    episode = event(conn, m, 700.0, t_end=704.0)
    r = client.post("/api/clips/from-events", json={"event_ids": [e["id"] for e in (episode, a, fixed, b)]}).json()
    assert r["collection_id"] is None
    assert [(c["t_start"], c["t_end"]) for c in r["clips"]] == [(0, 7), (95, 105), (480, 530), (695, 709)]  # 5 s antes y 5 s después
    again = client.post("/api/clips/from-events", json={"event_ids": [a["id"]]}).json()
    assert again["clips"][0]["id"] == r["clips"][1]["id"]                            # no se duplica
    wider = client.post("/api/clips/from-events", json={"event_ids": [a["id"]], "before_s": 8, "after_s": 2}).json()["clips"][0]
    assert (wider["t_start"], wider["t_end"]) == (92, 102)
    db.update(conn, "projects", m.project_id, {"settings": {"criteria": {"clip_before_s": 3, "clip_after_s": 4}}})
    own = client.post("/api/clips/from-events", json={"event_ids": [a["id"]]}).json()["clips"][0]
    assert (own["t_start"], own["t_end"]) == (97, 104)


def test_fusionar_solapes_conserva_los_eventos(client, conn, seeded):
    m = seeded
    a, b, c = event(conn, m, 100.0, "recovery"), event(conn, m, 107.0, "pass"), event(conn, m, 117.0, "pass")
    body = {"event_ids": [c["id"], b["id"], a["id"]], "merge_overlaps": True, "collection_name": "Para el entrenador"}
    r = client.post("/api/clips/from-events", json=body).json()
    joined, alone = r["clips"]                                                      # 95–105 y 102–112 se pisan; 112–122 solo toca
    assert (joined["t_start"], joined["t_end"], joined["event_ids"]) == (95, 112, [a["id"], b["id"]])
    assert (alone["t_start"], alone["event_ids"]) == (112, [c["id"]]) and "event_ids" not in joined["render"]
    assert [x["id"] for x in client.get("/api/clips", params={"event_id": b["id"]}).json()] == [joined["id"]]
    kept = client.patch(f"/api/clips/{joined['id']}", json={"render": {"audio": "mute"}}).json()
    assert kept["render"] == {"audio": "mute"} and kept["event_ids"] == [a["id"], b["id"]]
    detail = client.get(f"/api/collections/{r['collection_id']}").json()
    assert detail["name"] == "Para el entrenador" and [i["clip"]["id"] for i in detail["items"]] == [joined["id"], alone["id"]]
    assert (detail["n_items"], detail["duration_s"]) == (2, 27)
    added = client.post("/api/clips/from-events", json={"event_ids": [a["id"], b["id"]], "merge_overlaps": True, "collection_id": r["collection_id"]}).json()
    assert added["collection_id"] == r["collection_id"] and client.get(f"/api/collections/{r['collection_id']}").json()["n_items"] == 2


def test_orden_cronologico_entre_videos(client, conn, seeded, make):
    """La segunda cámara va 60 s por detrás del vídeo principal: su segundo 40 es el 100 del partido."""
    m = seeded
    cam = make.asset(m.match["id"], 3000.0, ord=1, sync_ref_asset_id=m.asset["id"], sync_offset_s=60.0)
    late, first, middle = event(conn, m, 200.0), event(conn, m, 80.0), event(conn, m, 40.0, asset_id=cam["id"])
    r = client.post("/api/clips/from-events", json={"event_ids": [late["id"], middle["id"], first["id"]], "merge_overlaps": True}).json()
    assert [c["event_id"] for c in r["clips"]] == [first["id"], middle["id"], late["id"]]


def test_eventos_sin_video(client, conn, seeded):
    m = seeded
    note = event(conn, m, 100.0, asset_id=None, period_id=m.h1["id"])
    assert client.post("/api/clips/from-events", json={"event_ids": [note["id"]]}).json()["error"]["code"] == "eventos_sin_video"
    r = client.post("/api/clips/from-events", json={"event_ids": [note["id"], event(conn, m, 90.0)["id"]]}).json()
    assert len(r["clips"]) == 1
    assert client.post("/api/clips/from-events", json={"event_ids": ["evt_no"]}).status_code == 404


def test_colecciones(client, conn, seeded, make):
    m = seeded
    a, b, c = (client.post("/api/clips", json={"match_id": m.match["id"], "asset_id": m.asset["id"], "t_start": t, "t_end": t + 4}).json()["id"] for t in (10, 20, 30))
    k = client.post("/api/collections", json={"project_id": m.project_id, "name": "Mejores", "clip_ids": [a, b]})
    assert k.status_code == 201 and set(k.json()) == fields("Collection") | fields("CollectionDetail")
    url = f"/api/collections/{k.json()['id']}"
    r = client.put(f"{url}/items", json={"items": [{"clip_id": c, "comment": "Aquí giro"}, {"clip_id": a, "comment": "Mal perfil"}]}).json()
    assert [(i["clip"]["id"], i["comment"]) for i in r["items"]] == [(c, "Aquí giro"), (a, "Mal perfil")]
    r = client.put(f"{url}/items", json={"items": [{"clip_id": a}, {"clip_id": b}, {"clip_id": c}]}).json()  # reordenar no borra comentarios
    assert [(i["clip"]["id"], i["comment"]) for i in r["items"]] == [(a, "Mal perfil"), (b, ""), (c, "Aquí giro")]
    foreign = make.match()
    other = db.insert(conn, "clips", {"match_id": foreign.match["id"], "asset_id": foreign.asset["id"], "title": "x", "t_start": 0, "t_end": 1})
    assert client.put(f"{url}/items", json={"items": [{"clip_id": other["id"]}]}).json()["error"]["code"] == "clip_desconocido"
    assert client.get(url).json()["n_items"] == 3
    assert client.patch(url, json={"name": "Selección", "kind": "best"}).json()["name"] == "Selección"
    client.delete(f"/api/clips/{b}")
    assert [i["clip"]["id"] for i in client.get(url).json()["items"]] == [a, c]
    row = client.get("/api/collections", params={"project_id": m.project_id}).json()
    assert [(x["name"], x["n_items"], x["duration_s"]) for x in row] == [("Selección", 2, 8)] and set(row[0]) == fields("Collection")
    assert client.delete(url).status_code == 204 and client.get(f"/api/clips/{a}").status_code == 405
    assert len(client.get("/api/clips", params={"match_id": m.match["id"]}).json()) == 2


def test_guardar_una_coleccion_que_otra_ventana_ha_cambiado(client, seeded):
    """La lista viaja entera: guardar la que se leyó antes borraría el clip que se añadió en la otra ventana."""
    m = seeded
    a, b = (client.post("/api/clips", json={"match_id": m.match["id"], "asset_id": m.asset["id"], "t_start": t, "t_end": t + 4}).json()["id"] for t in (10, 20))
    read = client.post("/api/collections", json={"project_id": m.project_id, "name": "Mejores", "clip_ids": [a]}).json()
    url = f"/api/collections/{read['id']}"
    added = client.put(f"{url}/items", json={"items": [{"clip_id": a}, {"clip_id": b}], "expected_updated_at": read["updated_at"]})
    assert added.status_code == 200 and added.json()["updated_at"] > read["updated_at"], "cambiar los clips es cambiar la colección"
    late = client.put(f"{url}/items", json={"items": [{"clip_id": a, "comment": "x"}], "expected_updated_at": read["updated_at"]})
    assert late.status_code == 409 and late.json()["error"]["code"] == "coleccion_cambiada" and "no se ha guardado nada" in late.json()["error"]["message"]
    assert client.get(url).json() == added.json()
    assert client.put(f"{url}/items", json={"items": [{"clip_id": b}], "expected_updated_at": added.json()["updated_at"]}).json()["n_items"] == 1
    assert client.put(f"{url}/items", json={"items": [{"clip_id": a}]}).status_code == 200, "sin decir qué se leyó, se guarda como siempre"


# ── Exportar ─────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def filmed(client, conn, settings, tmp_path, make):
    """Dos partidos con vídeos distintos, ya preparados, y un clip en cada uno."""
    one, two = make.match(periods=False), None
    two = db.insert(conn, "matches", {"project_id": one.project_id, "title": "Atlético Ñ – Rival", "date": "2031-05-01"})
    db.delete(conn, "video_assets", one.asset["id"])
    a = ingest(conn, settings, write_coded_video(tmp_path / "a.mp4", cfr(5, 25), beeps=[1, 3]), one.match["id"])
    b = ingest(conn, settings, write_coded_video(tmp_path / "b.mp4", vfr(4, 8), (180, 320), rotation=90, audio=False, start_offset=0.3), two["id"])
    clips = [client.post("/api/clips", json={"match_id": x["match_id"], "asset_id": x["id"], "t_start": 1, "t_end": 2.5, "title": t}).json()
             for x, t in ((a, "Recepción: giro y pase"), (b, "Pérdida"))]
    return SimpleNamespace(project_id=one.project_id, a=a, b=b, clips=clips, paths=(tmp_path / "a.mp4", tmp_path / "b.mp4"))


def finished(client, conn, settings, item: dict) -> dict:
    core.run_pending(conn, settings, "export")
    return client.get(f"/api/exports/{item['id']}").json()


def test_exportar_un_clip_y_descargarlo(client, conn, settings, filmed):
    clip = filmed.clips[0]
    item = client.post(f"/api/clips/{clip['id']}/export", json={})
    assert item.status_code == 202, item.text
    item = item.json()
    assert set(item) == fields("ExportItem") and item["status"] == "pending" and item["url"] is None and item["kind"] == "clip"
    assert client.post(f"/api/clips/{clip['id']}/export", json={}).json()["id"] == item["id"]  # pulsar dos veces no repite
    assert client.get(f"/api/exports/{item['id']}/file").json()["error"]["code"] == "exportacion_pendiente"
    done = finished(client, conn, settings, item)
    assert done["status"] == "done" and done["stale"] is False and done["error"] is None
    assert done["result"] == {"n_frames": 38, "expected_frames": 38, "first_t": 1.0, "last_t": pytest.approx(2.48), "duration_s": 1.5, "verified": True}

    path = settings.resolve(db.get(conn, "exports", item["id"])["path"])
    assert path.parent == settings.exports_dir and path.name.startswith("recepcion-giro-y-pase-") and codes(path) == list(range(25, 63))
    r = client.get(done["url"])
    assert r.content == path.read_bytes() and r.headers["content-type"] == "video/mp4" and done["size_bytes"] == len(r.content)
    assert unquote(r.headers["content-disposition"]) == "attachment; filename*=utf-8''Recepción. giro y pase.mp4"
    assert client.get(done["url"], headers={"Range": "bytes=0-99"}).status_code == 206
    assert client.get("/api/clips", params={"ids": clip["id"]}).json()[0]["exports"][0]["id"] == item["id"]

    assert client.delete(f"/api/exports/{item['id']}").status_code == 204
    assert not path.exists() and filmed.paths[0].is_file() and client.get(f"/api/exports/{item['id']}").status_code == 404


def test_exportacion_anticuada(client, conn, settings, filmed):
    clip = filmed.clips[0]

    def stale(item) -> bool:
        return client.get(f"/api/exports/{item['id']}").json()["stale"]

    first = finished(client, conn, settings, client.post(f"/api/clips/{clip['id']}/export", json={}).json())
    client.patch(f"/api/clips/{clip['id']}", json={"title": "Otro título", "comment": "nota", "favorite": True})
    assert not stale(first)                                     # nada de eso sale en el archivo
    client.patch(f"/api/clips/{clip['id']}", json={"t_end": 2.0})
    assert stale(first)
    second = client.post(f"/api/clips/{clip['id']}/export", json={}).json()
    assert second["id"] != first["id"] and not stale(second)
    journal.bump(conn, clip["match_id"])                        # se corrigió algo del partido
    assert stale(second)
    assert client.get(first["url"]).status_code == 200          # lo ya exportado sigue ahí


def test_montaje_entre_partidos(client, conn, settings, filmed):
    one, two = filmed.clips
    k = client.post("/api/collections", json={"project_id": filmed.project_id, "name": "Resumen / mayo", "clip_ids": [one["id"], two["id"]]}).json()
    item = client.post(f"/api/collections/{k['id']}/export", json={"titles": True}).json()
    done = finished(client, conn, settings, item)
    assert done["status"] == "done" and done["kind"] == "montage" and done["match_id"] is None, done["error"]
    assert set(done["source_revisions"]) == {filmed.a["match_id"], filmed.b["match_id"]}
    path = settings.resolve(db.get(conn, "exports", item["id"])["path"])
    seen = codes(path)
    cards = seen.index(25)
    assert seen[cards:cards + 38] == list(range(25, 63)) and done["result"]["verified"]
    assert done["result"]["n_frames"] == done["result"]["expected_frames"] == len(seen)
    assert beeps(path) == pytest.approx([2.0], abs=0.012)        # tras dos segundos de rótulo empieza el clip con su pitido
    for match_id in (filmed.a["match_id"], filmed.b["match_id"]):
        assert [x["id"] for x in client.get("/api/exports", params={"match_id": match_id}).json()] == [item["id"]]
    assert unquote(client.get(done["url"]).headers["content-disposition"]).endswith("Resumen mayo.mp4")
    empty = client.post("/api/collections", json={"project_id": filmed.project_id, "name": "Vacía"}).json()
    assert client.post(f"/api/collections/{empty['id']}/export", json={}).json()["error"]["code"] == "coleccion_vacia"


def test_exportar_vertical_mudo_y_con_dibujos(client, conn, settings, filmed):
    clip = filmed.clips[0]
    db.insert(conn, "annotations", {"match_id": clip["match_id"], "asset_id": clip["asset_id"], "kind": "pause", "t_start": 1.4, "t_end": 1.44,
                                    "geometry": {"hold_s": 1}, "style": {}, "text": ""})
    render = {"aspect": "1:1", "audio": "mute", "annotations": True, "highlight": "circle"}
    done = finished(client, conn, settings, client.post(f"/api/clips/{clip['id']}/export", json={"render": render}).json())
    path = settings.resolve(db.get(conn, "exports", done["id"])["path"])
    assert done["status"] == "done", done["error"]
    assert done["params"]["render"] == render and done["result"]["n_frames"] == 38 + 25 and beeps(path) is None
    assert "marcador" in done["result"]["notes"][0]               # sin pista confirmada no se inventa un marcador
    assert done["stale"] is False


def test_errores_al_exportar(client, conn, settings, filmed):
    one, two = filmed.clips
    filmed.paths[0].rename(filmed.paths[0].with_suffix(".fuera"))
    r = client.post(f"/api/clips/{one['id']}/export", json={})
    assert r.status_code == 409 and r.json()["error"]["code"] == "original_no_encontrado"
    item = client.post(f"/api/clips/{two['id']}/export", json={}).json()
    core.cancel(conn, item["job_id"])
    view = client.get(f"/api/exports/{item['id']}").json()
    assert view["status"] == "error" and view["error"]["code"] == "cancelado"
    core.retry(conn, item["job_id"])                              # reintentar desde el panel de trabajos la revive
    assert finished(client, conn, settings, item)["status"] == "done"
    pending = client.post(f"/api/clips/{two['id']}/export", json={"render": {"audio": "mute"}}).json()
    client.delete(f"/api/exports/{pending['id']}")
    assert [j["status"] for j in core.run_pending(conn, settings, "export")] == [] and len(list(settings.exports_dir.iterdir())) == 1


def test_seguir_a_un_jugador_con_pistas_reales(client, conn, settings, filmed, make):
    """Con `vision.paths` de verdad: una pista confirmada mueve el encuadre; una propuesta, no."""
    from entrelineas.vision import samples as smp

    clip, player = filmed.clips[0], make.player(filmed.project_id)
    run = db.insert(conn, "analysis_runs", {"match_id": clip["match_id"], "asset_id": clip["asset_id"], "kind": "tracking", "profile": "rapido", "config": {}, "config_hash": "x",
                                            "model": {}, "t_start": 0, "t_end": 5, "status": "done", "is_active": True, "stats": {}})
    track = db.insert(conn, "tracks", {"run_id": run["id"], "asset_id": clip["asset_id"], "match_id": clip["match_id"], "cls": "player", "t_start": 0, "t_end": 4.9, "n": 50,
                                       "excluded": False})
    t = np.arange(0, 5, 0.1)
    smp.write_track(conn, track["id"], smp.make_samples(t, np.c_[np.full(50, 0.8), np.full(50, 0.4), np.full(50, 0.05), np.full(50, 0.2)]))
    link = db.insert(conn, "identity_links", {"asset_id": clip["asset_id"], "match_id": clip["match_id"], "track_id": track["id"], "player_id": player["id"], "t_start": 0, "t_end": 4.9,
                                              "status": "proposed", "source": "auto"})
    render = {"aspect": "9:16", "follow_player_id": player["id"]}
    guess = finished(client, conn, settings, client.post(f"/api/clips/{clip['id']}/export", json={"render": render}).json())
    assert guess["status"] == "done" and len(guess["result"]["notes"]) == 1
    db.update(conn, "identity_links", link["id"], {"status": "confirmed"})
    journal.bump(conn, clip["match_id"])
    sure = finished(client, conn, settings, client.post(f"/api/clips/{clip['id']}/export", json={"render": render}).json())
    assert sure["id"] != guess["id"] and sure["result"]["notes"] == [] and sure["result"]["verified"]


def test_exportacion_que_falla_no_deja_restos_y_dice_por_que(client, conn, settings, filmed, monkeypatch):
    from entrelineas.media import clip as clip_module
    from entrelineas.media import ffmpeg

    def broken(src, dst, *_, **__):
        dst.write_bytes(b"a medias")
        raise ffmpeg.FfmpegError("av_interleaved_write_frame(): No space left on device", 1)

    monkeypatch.setattr(clip_module, "cut", broken)
    item = client.post(f"/api/clips/{filmed.clips[0]['id']}/export", json={}).json()
    failed = finished(client, conn, settings, item)
    assert failed["status"] == "error" and failed["error"]["code"] == "sin_espacio" and failed["url"] is None
    assert not list(settings.exports_dir.iterdir()) and not list(settings.tmp_dir.iterdir())
