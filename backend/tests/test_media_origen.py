"""Origen del vídeo, inspección antes de importar y un partido que llega a trozos."""

from __future__ import annotations

import shutil

import numpy as np
import pytest
from media_ayudas import codes, ffmpeg, fields, ingest, new_match

from entrelineas import db
from entrelineas.clocks import Timeline
from entrelineas.jobs import core
from entrelineas.media import index
from entrelineas.synth.coded import cfr, vfr, write_coded_video


@pytest.fixture(autouse=True)
def folders(settings, tmp_path):
    for name in ("importar/completo", "otra"):
        (tmp_path / name).mkdir(parents=True, exist_ok=True)


def warned(body: dict) -> set[str]:
    return {w["code"] for w in body["warnings"]}


def test_origen_y_material_en_el_alta_y_al_corregirlo(client, conn, settings, tmp_path):
    video, mid = write_coded_video(tmp_path / "importar" / "v.mp4", cfr(1)), new_match(conn)["id"]
    up = client.post(f"/api/matches/{mid}/assets", params={"filename": "v.mp4", "recorded_with": "veo", "material": "full"}, content=video.read_bytes()).json()
    assert (up["recorded_with"], up["material"], up["origin"]) == ("veo", "full", "personal")
    linked = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(video), "storage": "linked", "recorded_with": "phone", "material": "part"}).json()
    assert (linked["recorded_with"], linked["material"]) == ("phone", "part")
    plain = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(video), "storage": "linked"}).json()
    assert (plain["recorded_with"], plain["material"]) == ("", ""), "si no se dice, no se supone"
    changed = client.patch(f"/api/assets/{plain['id']}", json={"recorded_with": "fixed"}).json()
    assert (changed["recorded_with"], changed["material"]) == ("fixed", "")
    assert client.patch(f"/api/assets/{plain['id']}", json={"material": "todo"}).status_code == 422
    assert client.post(f"/api/matches/{mid}/assets", params={"filename": "v.mp4", "recorded_with": "dron"}, content=b"x").status_code == 422


def test_inspeccionar_sin_importar(client, conn, settings, tmp_path):
    src = write_coded_video(tmp_path / "importar" / "partido ñ.mp4", cfr(4, 50), beeps=[1])
    r = client.post("/api/media/inspect", json={"path": str(src)})
    assert r.status_code == 200, r.text
    d = r.json()
    assert set(d) == fields("Inspection")
    assert (d["filename"], d["width"], d["height"], d["aspect"], d["codec"], d["rotation"], d["has_audio"]) == ("partido ñ.mp4", 640, 360, "16:9", "h264", 0, True)
    assert d["fps_avg"] == pytest.approx(50, abs=.01) and d["is_vfr"] is False and d["duration_s"] == pytest.approx(4, abs=.05) and d["start_s"] == 0
    # 14,0 MB por minuto a 1280 × 720 → a 640 × 360, la cuarta parte de imagen, 3,5 MB por minuto → 4 s, unos 233 kB.
    assert d["size_bytes"] == src.stat().st_size and d["derived_estimate_bytes"] == pytest.approx(233_333, rel=.02)
    assert d["free_bytes"] == pytest.approx(shutil.disk_usage(settings.data_dir).free, rel=.2)
    assert warned(d) == {"resolucion_baja"}
    assert db.rows(conn, "SELECT id FROM video_assets") == [] and db.rows(conn, "SELECT id FROM jobs") == [] and not list(settings.media_dir.rglob("*.*"))

    asset = ingest(conn, settings, src)
    after = client.get(f"/api/assets/{asset['id']}/inspection").json()
    assert set(after) == fields("Inspection")
    assert {k: after[k] for k in after if k not in ("free_bytes", "fps_avg", "derived_estimate_bytes")} == {k: d[k] for k in d if k not in ("free_bytes", "fps_avg", "derived_estimate_bytes")}


@pytest.mark.parametrize(("times", "fps", "variable"), [(cfr(3, 25), 25, False), (cfr(3, 60000 / 1001), 59.94, False), (vfr(6), None, True),
                                                        ([*cfr(12, 50), *(12 + i / 25 for i in range(200))], None, True)], ids=["25", "59,94", "variable", "cambia después"])
def test_inspeccion_mide_el_ritmo(client, tmp_path, times, fps, variable):
    src = write_coded_video(tmp_path / "importar" / "v.mp4", times, audio=False)
    d = client.post("/api/media/inspect", json={"path": str(src)}).json()
    assert d["is_vfr"] is variable
    assert d["fps_avg"] == pytest.approx(fps or (len(times) - 1) / (times[-1] - times[0]), rel=.02)
    assert "sin_audio" in warned(d) and d["has_audio"] is False


def test_avisos_de_la_inspeccion(client, conn, settings, tmp_path, monkeypatch):
    folder = tmp_path / "importar"
    upright = write_coded_video(folder / "movil.mp4", cfr(1), (360, 640), rotation=90)
    d = client.post("/api/media/inspect", json={"path": str(upright)}).json()
    assert (d["width"], d["height"], d["aspect"], d["rotation"]) == (360, 640, "9:16", 90) and "aspecto_raro" in warned(d)
    big = write_coded_video(folder / "grande.mp4", cfr(1), (1920, 1080))
    assert warned(client.post("/api/media/inspect", json={"path": str(big)}).json()) == set()
    mute = folder / "mudo.mp4"
    ffmpeg("-i", big, "-an", "-c", "copy", mute)
    told = client.post("/api/media/inspect", json={"path": str(mute)}).json()["warnings"]
    assert [w["code"] for w in told] == ["sin_audio"] and "puede ser que Veo" in told[0]["message"]

    usage = shutil.disk_usage(settings.data_dir)
    monkeypatch.setattr("entrelineas.media.inspection.shutil.disk_usage", lambda _: usage._replace(free=1024**3))
    tight = client.post("/api/media/inspect", json={"path": str(big)}).json()
    assert warned(tight) == {"no_cabe_copia"} and tight["free_bytes"] == 1024**3


def test_inspeccionar_solo_lo_permitido_y_solo_video(client, conn, tmp_path):
    outside = write_coded_video(tmp_path / "otra" / "v.mp4", cfr(1))
    assert client.post("/api/media/inspect", json={"path": str(outside)}).json()["error"]["code"] == "ruta_no_permitida"
    text = tmp_path / "importar" / "notas.mp4"
    text.write_text("esto no es un vídeo")
    r = client.post("/api/media/inspect", json={"path": str(text)})
    assert (r.status_code, r.json()["error"]["code"]) == (422, "no_es_video")


def test_inspeccion_de_un_video_que_aun_se_prepara(client, conn, settings, tmp_path):
    """Al volver de importar se abre el paso «Vídeo» y la preparación no ha empezado: los datos salen del archivo."""
    src, mid = write_coded_video(tmp_path / "importar" / "v.mp4", cfr(2, 25)), new_match(conn)["id"]
    a = client.post(f"/api/matches/{mid}/assets/from-path", json={"path": str(src), "storage": "linked"}).json()
    d = client.get(f"/api/assets/{a['id']}/inspection").json()
    assert a["status"] == "pending" and d["fps_avg"] == pytest.approx(25, abs=.01) and d["is_vfr"] is False and d["start_s"] == 0
    src.unlink()
    gone = client.get(f"/api/assets/{a['id']}/inspection").json()
    assert gone["fps_avg"] is None and gone["width"] == 640, "sin archivo queda lo que se supo al importarlo"


# ── Un partido que llega a trozos ────────────────────────────────────────────────────────────


def play(client, mid, asset_id, period_id, a, b, clock=None):
    r = client.post(f"/api/matches/{mid}/segments", json={"asset_id": asset_id, "period_id": period_id, "kind": "play", "t_start": a, "t_end": b, "period_start_s": clock})
    assert r.status_code == 201, r.text
    return r.json()


def exported(client, conn, settings, mid, asset, a, b) -> tuple[list[int], list[int]]:
    """Exporta [a, b). Devuelve los fotogramas que salen, leyendo el número dibujado, y los que tocan según el índice."""
    clip = client.post("/api/clips", json={"match_id": mid, "asset_id": asset["id"], "t_start": a, "t_end": b}).json()
    out = client.post(f"/api/clips/{clip['id']}/export", json={}).json()
    core.run_pending(conn, settings)
    row = db.get(conn, "exports", out["id"])
    assert row["status"] == "done", row["error"]
    times = index.load(settings.media_dir / mid / asset["id"] / "index.f64")
    return codes(settings.resolve(row["path"])), [i for i, t in enumerate(times) if a <= t < b]


def test_primero_un_trozo_y_despues_el_partido_entero(client, conn, settings, tmp_path):
    """Un «partido» de dos partes de 8 s. Llega antes el principio de la 2ª parte, enlazado y a frecuencia variable; luego el vídeo entero, a 25 fps.

    Entero: 1ª parte en 1–9 s, descanso, 2ª en 11–20 s (8 s y uno de añadido), con una repetición en 14–15 s.
    Trozo: empieza 0,5 s antes de la 2ª parte y dura 4 s, así que cubre 3,5 s de ella.
    """
    folder, mid = tmp_path / "importar", new_match(conn)["id"]
    h1, h2 = (client.post(f"/api/matches/{mid}/periods", json=p).json() for p in (
        {"kind": "H1", "name": "1ª parte", "nominal_s": 8}, {"kind": "H2", "name": "2ª parte", "nominal_s": 8, "clock_start_s": 8}))
    part = ingest(conn, settings, write_coded_video(folder / "partido.mp4", vfr(4), audio=False), mid, material="part")
    play(client, mid, part["id"], h2["id"], .5, 4)
    event = client.post(f"/api/matches/{mid}/events", json={"asset_id": part["id"], "type": "pass", "t": 2.0, "outcome": "success", "notes": "del primer vídeo"}).json()
    clip = client.post("/api/clips", json={"match_id": mid, "asset_id": part["id"], "t_start": 1.5, "t_end": 2.5, "event_id": event["id"]}).json()
    assert event["clock"]["period_s"] == pytest.approx(1.5)
    kept = db.get(conn, "events", event["id"]), db.get(conn, "clips", clip["id"])

    # Mismo nombre de archivo en otra carpeta, copiado: es otro vídeo del mismo partido.
    whole = ingest(conn, settings, write_coded_video(folder / "completo" / "partido.mp4", cfr(20, 25), beeps=[12]), mid, material="full", storage="copied")
    assert whole["id"] != part["id"] and [a["filename"] for a in client.get(f"/api/matches/{mid}").json()["assets"]] == ["partido.mp4"] * 2
    play(client, mid, whole["id"], h1["id"], 1, 9)
    play(client, mid, whole["id"], h2["id"], 11, 20)
    client.post(f"/api/matches/{mid}/segments", json={"asset_id": whole["id"], "kind": "replay", "t_start": 14, "t_end": 15})

    assert (db.get(conn, "events", event["id"]), db.get(conn, "clips", clip["id"])) == kept, "lo del primer vídeo sigue intacto"
    assert [e["id"] for e in client.get("/api/events", params={"match_id": mid}).json()["events"]] == [event["id"]], "y no aparece dos veces"
    # 2ª parte: el entero ve 0–9 s menos la repetición (3–4 s); el trozo, 0–3,5 s. Juntos 0–3,5 y 4–9: 8,5 s, no 8 + 3,5 = 11,5.
    recorded = Timeline.load(conn, mid).recorded()
    assert np.allclose(recorded[h1["id"]], [(0, 8)]) and np.allclose(recorded[h2["id"]], [(0, 3.5), (4, 9)])
    exposure = client.post("/api/metrics/query", json={"match_ids": [mid]}).json()["exposure"]
    assert exposure["recorded_min"] == pytest.approx(16.5 / 60, abs=.005)
    added = client.get(f"/api/matches/{mid}/locate", params={"asset_id": whole["id"], "t": 19.5}).json()
    assert added["period_s"] == 8.5 and "+" in added["label"], "el añadido de la 2ª parte se lee como tal"
    inside = client.post(f"/api/matches/{mid}/events", json={"asset_id": whole["id"], "type": "touch", "t": 14.5}).json()
    assert inside["clock"]["in_replay"] and not inside["counts"], "lo de una repetición no suma"
    for asset, a, b in ((part, 1.0, 2.5), (whole, 11.0, 12.5)):
        got, want = exported(client, conn, settings, mid, asset, a, b)
        assert got == want and len(want) > 30


def test_montaje_hecho_con_cortes_da_clips_exactos_y_no_da_minuto(client, conn, settings, tmp_path):
    """Tres trozos de un vídeo a 59,94 fps pegados en uno: los cortes caen dentro del clip y salen los mismos fotogramas."""
    folder = tmp_path / "importar"
    whole = write_coded_video(folder / "entero.mp4", cfr(9, 60000 / 1001), audio=False)
    cuts = "between(t,0,1.2)+between(t,4,5)+between(t,7,8.5)"
    ffmpeg("-i", whole, "-vf", f"select='{cuts}',setpts=N/(60000/1001)/TB", "-r", "60000/1001", "-crf", "12", folder / "montaje.mp4")
    mid = new_match(conn)["id"]
    a = ingest(conn, settings, folder / "montaje.mp4", mid, material="speedrun")
    h1 = client.post(f"/api/matches/{mid}/periods", json={"kind": "H1", "name": "1ª parte"}).json()
    play(client, mid, a["id"], h1["id"], 0, 1.2)
    play(client, mid, a["id"], h1["id"], 1.2, 2.2, 240)
    where = [client.get(f"/api/matches/{mid}/locate", params={"asset_id": a["id"], "t": t}).json()["label"] for t in (1, 2, 3)]
    assert where == ["vídeo 00:01", "04:00", "vídeo 00:03"]
    got, places = exported(client, conn, settings, mid, a, 1.0, 2.5)
    shown = codes(folder / "montaje.mp4")
    assert got == [shown[i] for i in places] and len(got) == 90 and max(np.diff(got)) > 100, "el salto del montaje está dentro del clip"


def test_dos_videos_iguales_en_el_mismo_partido_se_avisa_y_no_se_mezclan(client, conn, settings, tmp_path):
    src, mid = write_coded_video(tmp_path / "importar" / "v.mp4", cfr(2, 50)), new_match(conn)["id"]
    first = ingest(conn, settings, src, mid, recorded_with="veo", material="full")
    event = client.post(f"/api/matches/{mid}/events", json={"asset_id": first["id"], "type": "touch", "t": 1.0}).json()
    second = ingest(conn, settings, src, mid)
    shown = {a["id"]: a for a in client.get(f"/api/matches/{mid}").json()["assets"]}
    assert "duplicado" in {n["code"] for n in shown[second["id"]]["notices"]} and "duplicado" not in {n["code"] for n in shown[first["id"]]["notices"]}
    assert (shown[second["id"]]["recorded_with"], shown[second["id"]]["material"]) == ("", ""), "lo que dijo la persona de uno no se copia al otro"
    found = client.get("/api/events", params={"match_id": mid}).json()["events"]
    assert [(e["id"], e["asset_id"]) for e in found] == [(event["id"], first["id"])]


@pytest.mark.parametrize("url, ok", [("https://ejemplo.invalid/partido?t=1", True), ("HTTP://ejemplo.invalid", True), ("", True), (None, True),
                                     ("javascript:alert(1)", False), ("file:///etc/passwd", False), ("https://a b", False), (" https://ejemplo.invalid", False)])
def test_el_enlace_de_referencia_solo_puede_ser_web(client, make, url, ok):
    """Se abre con un clic desde la aplicación."""
    path = f"/api/matches/{make.match().match['id']}"
    r = client.patch(path, json={"reference_url": url})
    assert r.status_code == (200 if ok else 422), r.text
    assert (client.get(path).json()["reference_url"] or "") == ((url or "") if ok else "")
