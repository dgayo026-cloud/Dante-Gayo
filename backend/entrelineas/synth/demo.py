"""Partido de demostración: vídeo sintético, etiquetado con la verdad de la simulación.

Sirve para probar la aplicación sin vídeo propio. No acredita la calidad del análisis en un vídeo real de grada.
Estructura del vídeo: calentamiento, 1ª parte de 80 s, descanso, 2ª parte de 80 s con el sentido de ataque invertido.
La primera parte queda etiquetada y revisada entera; la segunda, a medias, para que se vea la diferencia entre un cero
observado, un dato parcial y uno pendiente.
"""

from __future__ import annotations

import hashlib
import shutil
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np

from .. import db
from ..config import Settings, get_settings
from ..geometry import apply_h
from .coded import VideoWriter, cfr
from .render import Camera, FrameTruth, Renderer
from .world import World, simulate

HALF_S, WARMUP_S, BREAK_S, FPS = 80.0, 4.0, 5.0, 25.0
SEEDS = (7, 24)
TAG = "demostración"
ROLES = ["goalkeeper", "full_back", "centre_back", "centre_back", "full_back", "midfielder", "midfielder", "midfielder", "winger", "forward", "winger"]
LABELS = ["portero", "lateral", "central", "central", "lateral", "mediocentro", "interior", "interior", "extremo", "delantero", "extremo"]
NUMBERS = [1, 3, 4, 5, 2, 8, 6, 10, 11, 9, 7]
ME = 5  # índice del mediocentro local


@dataclass
class DemoTruth:
    halves: list[World]
    starts: list[float]       # inicio de cada parte en tiempo de vídeo
    duration: float


def _render_part(args: tuple[int, float, float, str]) -> None:
    """Dibuja un trozo en su propio proceso. Los tiempos de cada trozo empiezan en 0."""
    half, before, after, path = args
    r = Renderer(_world(half), Camera(shake_px=.4, seed=half + 1))
    with VideoWriter(Path(path), 1280, 720, nominal_fps=FPS, audio=False, bframes=0) as out:
        for t in cfr(before + HALF_S + after, FPS):
            out.write(r.frame(float(np.clip(t - before, 0, HALF_S)))[0], t)


def _world(half: int) -> World:
    return simulate(HALF_S, seed=SEEDS[half], home_attacks_right=half == 0, focus=ME, focus_weight=9.0)


def truth() -> DemoTruth:
    return DemoTruth([_world(0), _world(1)], [WARMUP_S, WARMUP_S + HALF_S + BREAK_S], WARMUP_S + 2 * HALF_S + BREAK_S + 2)


@lru_cache(maxsize=2)
def _renderer(half: int) -> Renderer:
    return Renderer(_world(half), Camera(shake_px=.4, seed=half + 1))


def frame_truth(tr: DemoTruth, half: int, t_video: float) -> FrameTruth:
    return _renderer(half).frame(t_video - tr.starts[half])[1]


def render_video(dst: Path) -> Path:
    """Genera el vídeo (o reutiliza el ya generado) uniendo las dos partes y añadiendo audio."""
    from ..media.ffmpeg import run  # misma vía controlada que el resto de la aplicación
    if dst.is_file():
        return dst
    dst.parent.mkdir(parents=True, exist_ok=True)
    work = dst.parent / f".{dst.stem}"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir()
    jobs = [(0, WARMUP_S, 0.0, str(work / "a.mp4")), (1, BREAK_S, 2.0, str(work / "b.mp4"))]
    with ProcessPoolExecutor(2) as pool:
        list(pool.map(_render_part, jobs))
    (work / "lista.txt").write_text("file 'a.mp4'\nfile 'b.mp4'\n")
    tmp = work / "demo.mp4"
    run(["-f", "concat", "-safe", "0", "-i", str(work / "lista.txt"), "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.015:sample_rate=48000",
         "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", "-movflags", "+faststart", str(tmp)])
    tmp.replace(dst)
    shutil.rmtree(work, ignore_errors=True)
    return dst


def _body(ev, world: World) -> str:
    """Orientación de la recepción según de dónde llega el balón respecto al ataque."""
    passer = world.at(ev.t - .4)[0][ev.other]
    sign = 1 if (ev.team == 0) == world.home_attacks_right else -1
    angle = np.degrees(np.arctan2(abs(passer[1] - ev.y), (ev.x - passer[0]) * sign))
    return "back" if angle < 40 else "half_turn" if angle < 110 else "facing"


def seed_events(conn, match_id: str, asset_id: str, tr: DemoTruth, teams: list[str], players: list[str], tagged_until: list[float]) -> int:
    """Convierte la verdad en eventos confirmados, hasta `tagged_until` segundos de cada parte."""
    from .. import journal
    from ..domain import events as ev_domain
    n = 0
    with journal.change(conn, match_id, "Etiquetas de demostración", author="demo") as ch:
        for half, (world, start) in enumerate(zip(tr.halves, tr.starts, strict=True)):
            items = [e for e in world.events if e.t < tagged_until[half] and (e.type != "carry" or e.player == ME)]
            made: dict[int, str] = {}
            for i, e in enumerate(items):
                data = {"type": e.type, "asset_id": asset_id, "t": round(start + e.t, 3), "team_id": teams[e.team], "player_id": players[e.player],
                        "field_x": round(e.x, 2), "field_y": round(e.y, 2), "location_source": "manual", "source": "import", "review_status": "confirmed"}
                if e.type in ("pass", "reception", "carry", "shot"):
                    data["outcome"] = e.outcome
                if e.type == "carry":
                    data["t_end"] = round(start + e.t_end, 3)
                if e.end_x is not None and e.type in ("pass", "carry"):
                    data["field_end_x"], data["field_end_y"] = (round(float(np.clip(v, 0, m)), 2) for v, m in ((e.end_x, world.length), (e.end_y, world.width)))
                if e.type == "pass" and e.other is not None:
                    data["participants"] = [{"player_id": players[e.other], "role": "receiver" if e.outcome == "success" else "interceptor"}]
                if e.type == "reception":
                    following = next((x for x in items[i + 1:] if x.player == e.player and x.type in ("pass", "carry", "shot", "loss")), None)
                    attrs = {"pressure": e.attrs["pressure"], "body": _body(e, world)}
                    if following is not None and following.type in ("carry", "shot", "loss"):
                        attrs["next_action"] = following.type
                    elif following is not None:
                        gain = (following.end_x - following.x) * (1 if (e.team == 0) == world.home_attacks_right else -1)
                        attrs["next_action"] = "pass_forward" if gain > 3 else "pass_back" if gain < -3 else "pass_side"
                    data["attrs"] = attrs
                if e.type == "loss":
                    own_third = (e.x < world.length / 3) == ((e.team == 0) == world.home_attacks_right)
                    data["attrs"] = {"loss_context": e.attrs["loss_context"], "danger": bool(own_third)}
                row = ev_domain.create(conn, match_id, data, author="demo", change=ch)
                made[id(e)] = row["id"]
                n += 1
                if e.type == "reception":
                    source = next((p for p in reversed(items[:i]) if p.type == "pass" and p.outcome == "success" and p.other == e.player), None)
                    if source is not None and id(source) in made:
                        ch.insert("event_links", {"from_id": row["id"], "to_id": made[id(source)], "kind": "reception_of_pass"})
            for a, b, state, team, player in world.control:
                if b <= tagged_until[half] and b - a > .05:
                    ch.insert("control_intervals", {"asset_id": asset_id, "t_start": start + a, "t_end": start + b, "state": state,
                                                    "team_id": None if team is None else teams[team], "player_id": None if player is None else players[player]})
            ch.insert("review_coverage", {"asset_id": asset_id, "scope": "all", "families": ["*"], "t_start": start, "t_end": start + tagged_until[half]})
    return n


def calibration_points(ft: FrameTruth, world: World, fmt: str = "F11") -> list[dict]:
    """Referencias visibles en un fotograma, como las marcaría una persona (con medio píxel de error)."""
    from ..geometry import FORMATS
    from ..vision.calibration import references
    rng = np.random.default_rng(5)
    out = []
    for ref in references(FORMATS[fmt], world.length, world.width):
        x, y = apply_h(ft.h_field_to_img, np.array([ref["field"]]))[0]
        if .02 < x < .98 and .06 < y < .98:
            out.append({"name": ref["name"], "img": [float(x + rng.normal(0, .5 / 1280)), float(y + rng.normal(0, .5 / 720))], "field": ref["field"], "use": "fit"})
    for i, p in enumerate(out):
        if len(out) >= 6 and i % 3 == 2:
            p["use"] = "check"
    return out


def create_demo(settings: Settings | None = None, analyse: bool = True) -> int:
    from ..jobs import core
    settings = settings or get_settings()
    settings.ensure_dirs()
    conn = db.connect(settings.db_path)
    db.migrate(conn)
    if made := db.one(conn, "SELECT id FROM matches WHERE tags LIKE ?", (f'%"{TAG}"%',)):
        if not analyse or _analysed(conn, made["id"]):
            print("La demostración ya existe. Ábrela desde Partidos o bórrala para volver a crearla.")
            return 0
        print("La demostración se quedó a medias. La termino: tarda un par de minutos…", flush=True)
        core.finish_match(conn, settings, made["id"])
        seed_analysis(conn, settings, made["id"])
        print("Listo. Ábrela desde Partidos.")
        return 0
    print("Generando el partido de demostración. Dura unos minutos: crea el vídeo y luego lo analiza como si fuera tuyo…", flush=True)
    source = Path(__file__).with_name("render.py").read_bytes() + Path(__file__).with_name("world.py").read_bytes()
    video = render_video(settings.data_dir / "demo" / f"partido-sintetico-{hashlib.sha256(source).hexdigest()[:8]}.mp4")
    match_id = seed_match(conn, settings, video)
    print("Preparando el vídeo…", flush=True)
    core.finish_match(conn, settings, match_id)
    if analyse:
        print("Siguiendo jugadores con el detector básico…", flush=True)
        seed_analysis(conn, settings, match_id)
    print(f"Listo. Partido {match_id}. Ejecuta `make abrir` y entra en http://127.0.0.1:{settings.port}")
    conn.close()
    return 0


def _analysed(conn, match_id: str) -> bool:
    """Lo último que se hace antes de proponer jugadas es decir quién es el jugador en el seguimiento."""
    return bool(db.one(conn, "SELECT 1 AS x FROM identity_links l JOIN tracks t ON t.id=l.track_id JOIN video_assets a ON a.id=t.asset_id WHERE a.match_id=? LIMIT 1", (match_id,)))


def seed_match(conn, settings: Settings, video: Path) -> str:
    from ..media.service import register_asset
    tr = truth()
    project = db.one(conn, "SELECT * FROM projects ORDER BY created_at LIMIT 1") or db.insert(conn, "projects", {"name": "Mi fútbol"})
    pid = project["id"]
    teams = [db.insert(conn, "teams", {"project_id": pid, "name": name, "short_name": short, "color_primary": colour, "is_own": own})["id"]
             for name, short, colour, own in (("Rojos (sintético)", "ROJ", "#cd3c28", True), ("Blancos (sintético)", "BLA", "#e1e1e1", False))]
    match = db.insert(conn, "matches", {
        "project_id": pid, "title": "Partido sintético de demostración", "date": "2026-01-10", "season": "2025-26", "competition": "Demostración",
        "format": "F11", "field_length_m": 105.0, "field_width_m": 68.0, "field_source": "declared", "home_team_id": teams[0], "away_team_id": teams[1],
        "own_side": "home", "camera_kind": "stand_pan", "tags": [TAG],
        "notes": "Vídeo generado por ordenador con dos partes de 80 segundos. Sirve para probar la aplicación, no para medir su precisión en un partido real."})
    mid = match["id"]
    players = []
    for team in (0, 1):
        for i in range(11):
            name = f"{LABELS[i].capitalize()} {NUMBERS[i]} {'rojo' if team == 0 else 'blanco'}"
            p = db.insert(conn, "players", {"project_id": pid, "team_id": teams[team], "name": name, "default_number": NUMBERS[i], "role": ROLES[i], "position_label": LABELS[i]})
            players.append(p["id"])
            db.insert(conn, "participations", {"match_id": mid, "player_id": p["id"], "team_id": teams[team], "number": NUMBERS[i], "role": ROLES[i],
                                               "position_label": LABELS[i], "starter": True, "minutes_declared": round(2 * HALF_S / 60, 3)})
    db.update(conn, "matches", mid, {"main_player_id": players[ME]})
    asset = register_asset(conn, settings, mid, video, filename="partido-sintetico.mp4", storage="copied", origin="synthetic",
                           origin_note="Generado por entrelineas.synth con verdad conocida", label="Cámara de grada")
    for half, start in enumerate(tr.starts):
        p = db.insert(conn, "periods", {"match_id": mid, "kind": f"H{half + 1}", "name": f"{half + 1}ª parte", "ord": half + 1, "nominal_s": HALF_S,
                                        "duration_s": HALF_S, "clock_start_s": half * HALF_S, "home_attacks": "right" if half == 0 else "left"})
        db.insert(conn, "segments", {"match_id": mid, "asset_id": asset["id"], "period_id": p["id"], "kind": "play", "t_start": start, "t_end": start + HALF_S, "period_start_s": 0.0})
    seed_events(conn, mid, asset["id"], tr, teams, players, [HALF_S, 45.0])
    return mid


def _true_spans(conn, asset_id: str, tr: DemoTruth, half: int, step: float = .2, min_s: float = .6) -> list[tuple[str, float, float]]:
    """Tramos de pista en los que la caja seguida es de verdad la del mediocentro."""
    from ..vision import paths
    start = tr.starts[half]
    times = np.arange(start, start + HALF_S, step)
    tracks = [x for x in paths.window_tracks(conn, asset_id, start, start + HALF_S) if x["cls"] == "player"]
    boxes = np.stack([paths.boxes_at(x["samples"], times) for x in tracks]) if tracks else np.zeros((0, len(times), 4))
    owner: list[int | None] = []
    for k, t in enumerate(times):
        ft = frame_truth(tr, half, float(t))
        hit = np.where(ft.ids == ME)[0]
        best = None
        if len(hit) and len(tracks):
            b, m = boxes[:, k], ft.boxes[hit[0]]
            iw = np.minimum(b[:, 0] + b[:, 2], m[0] + m[2]) - np.maximum(b[:, 0], m[0])
            ih = np.minimum(b[:, 1] + b[:, 3], m[1] + m[3]) - np.maximum(b[:, 1], m[1])
            inter = np.nan_to_num(np.clip(iw, 0, None) * np.clip(ih, 0, None))
            iou = np.nan_to_num(inter / (b[:, 2] * b[:, 3] + m[2] * m[3] - inter))
            if iou.max() > .3:
                best = int(iou.argmax())
        owner.append(best)
    spans, i = [], 0
    while i < len(times):
        j = i
        while j + 1 < len(times) and owner[j + 1] == owner[i]:
            j += 1
        if owner[i] is not None and times[j] - times[i] >= min_s:
            x = tracks[owner[i]]
            spans.append((x["id"], max(float(times[i]), x["t_start"]), min(float(times[j]) + step, x["t_end"])))
        i = j + 1
    return spans


def seed_analysis(conn, settings: Settings, match_id: str) -> None:
    """Seguimiento, calibración y propuestas, con los mismos trabajos que lanza la interfaz.

    En la primera parte, la identidad del mediocentro queda corregida con la verdad de la simulación, como tras una revisión
    completa. En la segunda solo hay un clic cada 12 s, así que el seguimiento puede haberse ido a un compañero entre medias.
    """
    from ..jobs import core
    from ..vision import calibration, identity
    tr = truth()
    match = db.get(conn, "matches", match_id)
    asset = db.one(conn, "SELECT * FROM video_assets WHERE match_id=?", (match_id,))
    aid, me = asset["id"], match["main_player_id"]
    for half, start in enumerate(tr.starts):
        if db.one(conn, "SELECT 1 AS x FROM calibrations WHERE asset_id=? AND t_start=?", (aid, start)):
            continue        # se está terminando una que quedó a medias
        t_ref = start + HALF_S / 2
        calibration.create(conn, settings, aid, {"t_ref": t_ref, "t_start": start, "t_end": start + HALF_S, "compensate_motion": True,
                                                 "points": calibration_points(frame_truth(tr, half, t_ref), tr.halves[half]), "notes": "Referencias de demostración"})
    if not db.one(conn, "SELECT 1 AS x FROM tracks WHERE asset_id=? LIMIT 1", (aid,)):
        core.enqueue(conn, "tracking", {"asset_id": aid, "profile": "basico", "t_start": tr.starts[0], "t_end": tr.duration}, match_id=match_id, asset_id=aid)
    core.finish_match(conn, settings, match_id)
    for row in db.rows(conn, "SELECT kind, status, message FROM jobs WHERE match_id=? AND status<>'done'", (match_id,)):
        print(f"  aviso: {row['kind']} terminó en {row['status']}: {row['message']}")
    start = tr.starts[1]
    for t in np.arange(start + 1, start + HALF_S - 1, 12.0):
        ft = frame_truth(tr, 1, float(t))
        hit = np.where(ft.ids == ME)[0]
        if not len(hit) or ft.visible[hit[0]] < .6:
            continue
        x, y, w, h = ft.boxes[hit[0]]
        found = identity.pick(conn, aid, float(t), float(x + w / 2), float(y + h / 2))
        if found["track"] and not any(ln["player_id"] == me and ln["status"] == "confirmed" for ln in found["track"]["links"]):
            identity.link(conn, aid, {"track_id": found["track"]["id"], "player_id": me})
    # Después de los clics: un clic nombra el tramo entero, que puede venir de antes del descanso.
    for track_id, a, b in _true_spans(conn, aid, tr, 0):
        identity.link(conn, aid, {"track_id": track_id, "player_id": me, "t_start": a, "t_end": b})
    core.enqueue(conn, "proposals", {"asset_id": aid}, match_id=match_id, asset_id=aid)
    core.finish_match(conn, settings, match_id)
