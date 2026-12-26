"""Medidas con partidos reales grabados desde la grada y anotados: `entrelineas bench --caso real_deteccion --caso real_jugadas`.

En `reales/` está la anotación de cada vídeo con su origen y licencia; el vídeo no va en el repositorio. Se busca con el nombre
`<id>.webm` (o .mp4, .mkv, .mov) en la carpeta `ENTRELINEAS_VIDEOS_REALES` o en `videos-de-prueba`, dentro de tus datos.
Dos anotaciones pueden compartir vídeo: la segunda dice cuál en `archivo` y desde dónde en `desde_s`.
Para medir con un vídeo propio basta otra anotación con la misma forma, en la carpeta del vídeo: `<id>.json`.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import linear_sum_assignment

from ..config import get_settings
from ..vision import profiles, proposals
from ..vision.frames import FrameReader
from ..vision.samples import BALL, DETECTION

HERE = Path(__file__).parent / "reales"
SUFFIXES = (".webm", ".mp4", ".mkv", ".mov")
TOLERANCE_S = 1.0
IOU_OK, IOU_SAME = .5, .4
BALL_PX = 14                    # lo que se admite entre el centro del balón anotado y el detectado, en un vídeo de 1920 px de ancho


@dataclass
class RealClip:
    data: dict[str, Any]
    path: Path

    def __getattr__(self, name: str) -> Any:
        try:
            return self.data[name]
        except KeyError as e:
            raise AttributeError(name) from e


def folder() -> Path:
    return Path(os.environ.get("ENTRELINEAS_VIDEOS_REALES") or get_settings().data_dir / "videos-de-prueba")


def clips() -> tuple[list[RealClip], list[str]]:
    """Vídeos anotados que están en la carpeta y, aparte, lo que falta y de dónde se baja."""
    found, missing, where = [], [], folder()
    for note in sorted([*HERE.glob("*.json"), *(where.glob("*.json") if where.is_dir() else [])], key=lambda p: p.stem):
        data = json.loads(note.read_text())
        file = data.get("archivo", data["id"])
        path = next((where / f"{file}{s}" for s in SUFFIXES if (where / f"{file}{s}").is_file()), None)
        if path:
            found.append(RealClip(data, path))
        else:
            missing.append(f"{file}: baja la versión de 1080p desde {data.get('pagina') or 'su página'} y guárdala como {where / file}.webm")
    return found, list(dict.fromkeys(missing))


def name(clip: RealClip) -> str:
    return clip.data.get("archivo", clip.id)


def _clock(t: float) -> str:
    return f"{int(t) // 60}:{int(t) % 60:02d}"


# ── Jugadas ──────────────────────────────────────────────────────────────────────────────────


def plays(contacts: list[dict[str, Any]], pauses: list[list[float]]) -> list[dict[str, Any]]:
    """De quién toca el balón y cuándo, a pases, recepciones, pérdidas y recuperaciones, con las definiciones de la aplicación.

    Un toque suelto de un rival entre dos del mismo equipo es un desvío: el pase sigue siendo pase. Si después lo juega otro
    rival, la posesión cambió con aquel toque. Con el juego parado entre medias, o si no se sabe quién la tocó, no hay jugada."""
    out: list[dict[str, Any]] = []
    order = sorted(contacts, key=lambda c: c["t0"])

    def stopped(a: dict[str, Any], b: dict[str, Any]) -> bool:
        return any(p < b["t0"] and q > a["t1"] for p, q in pauses)

    last = None
    for c, after in zip(order, [*order[1:], None], strict=True):
        if c["equipo"] == "desconocido" or (last and stopped(last, c)):
            last = None
        if c["equipo"] == "desconocido":
            continue
        if last and c["equipo"] == last["equipo"]:
            out += [{"type": "pass", "t": last["t1"], "team_id": last["equipo"]}, {"type": "reception", "t": c["t0"], "team_id": c["equipo"]}]
        elif last:
            if c["tipo"] == "toque" and (after is None or after["equipo"] != c["equipo"] or stopped(c, after)):
                continue
            out += [{"type": "loss", "t": last["t1"], "team_id": last["equipo"]}, {"type": "recovery", "t": c["t0"], "team_id": c["equipo"]}]
        last = c
    return out


def jugadas(quick: bool) -> dict[str, Any] | None:
    """Analiza el tramo anotado por la misma vía que la aplicación y compara lo que propone con lo anotado."""
    from .run import Lab, core, db
    found, missing = clips()
    rows = []
    for clip in (c for c in found if c.data.get("contactos")):
        start = clip.data.get("desde_s", 0.0)
        end = min(clip.hasta_s, start + 30.0) if quick else clip.hasta_s
        truth = [e for e in plays(clip.contactos, clip.pausas) if start <= e["t"] <= end]
        with tempfile.TemporaryDirectory() as tmp:
            part = Path(tmp) / f"tramo{clip.path.suffix}"       # solo hace falta el principio; copiar conserva los tiempos
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(clip.path), "-t", str(end + 5), "-c", "copy", str(part)], check=True)
            for profile in _profiles(quick):
                lab = Lab()
                try:
                    got = lab.match(path=part, title=clip.id, teams=[(clip.equipos[s]["nombre"], clip.equipos[s]["color"]) for s in ("local", "visitante")])
                    ids = {"asset_id": got["asset"]["id"]}
                    t0 = time.perf_counter()
                    core.enqueue(lab.conn, "tracking", {**ids, "profile": profile, "t_start": start, "t_end": end}, match_id=got["match"]["id"], asset_id=ids["asset_id"])
                    core.enqueue(lab.conn, "proposals", ids, match_id=got["match"]["id"], asset_id=ids["asset_id"])
                    lab.run("analysis")
                    spent = time.perf_counter() - t0
                    side = dict(zip(got["teams"], ("local", "visitante"), strict=True))
                    # El pase que corta un rival se compara como pérdida: en la anotación no consta qué quería hacer quien la perdió.
                    pred = [{"type": e["type"], "t": e["t"], "player_id": None, "team_id": side.get(e["team_id"])}
                            for e in db.rows(lab.conn, "SELECT type, t, team_id, outcome FROM events WHERE source='auto' AND t BETWEEN ? AND ?", (start, end))
                            if e["type"] != "pass" or e["outcome"] == "success"]
                    res = proposals.evaluate(pred, truth, TOLERANCE_S)
                    hits = {k: v for k, v in res.items() if k.endswith(")")}
                    total = np.sum([[int(n) for n in v.split("/")] for v in hits.values()], 0)
                    rows.append({"video": name(clip), "tramo": f"{_clock(start)}–{_clock(end)}", "cámara": clip.camara, "reparto": clip.reparto, "perfil": profile, "todas (acierto/propuesto/real)": "/".join(map(str, total)),
                                 "precision": res["precision"], "recall": res["recall"], "f1": res["f1"], **hits, "min de cálculo por minuto": round(spent / (end - start), 1)})
                finally:
                    lab.close()
    return _done(rows, missing)


# ── Detección ────────────────────────────────────────────────────────────────────────────────


def deteccion(quick: bool) -> dict[str, Any] | None:
    """Jugadores y balón que ve cada detector en los fotogramas anotados, antes de seguir a nadie."""
    found, missing = clips()
    rows = []
    for clip in (c for c in found if c.data.get("fotogramas")):
        frames = clip.fotogramas[::4] if quick else clip.fotogramas
        for profile in _profiles(quick):
            total: dict[str, int] = {}
            for note, dets in zip(frames, _detect(clip.path, [f["t"] for f in frames], profile), strict=True):
                for k, v in score_frame(note, dets, *clip.tamano).items():
                    total[k] = total.get(k, 0) + v
            rows.append({"video": name(clip), "cámara": clip.camara, "reparto": clip.reparto, "perfil": profile, "fotogramas": len(frames), "personas del partido": total["personas"],
                         "vistas": total["vistas"], "% vistas": round(100 * total["vistas"] / max(1, total["personas"]), 1), "otras cajas por fotograma": round(total["otras"] / len(frames), 1),
                         "balón visto": f"{total['balon_visto']}/{total['balon']}", "balones falsos por fotograma": round(total["balon_falso"] / max(1, total["balon_claro"]), 1)})
    return _done(rows, missing)


def score_frame(note: dict[str, Any], dets: np.ndarray, width: int, height: int) -> dict[str, int]:
    """`note`: personas [x0, y0, x1, y1, papel], no_cuentan (asistentes, o dudas de quien anotó: ni acierto ni fallo) y balon."""
    people, balls = dets[dets["cls"] != BALL], dets[dets["cls"] == BALL]
    mine = np.c_[people["x"], people["y"], people["x"] + people["w"], people["y"] + people["h"]].astype(float) * (width, height, width, height)
    true = np.array([p[:4] for p in note["personas"]], float).reshape(-1, 4)
    skip = np.array(note["no_cuentan"], float).reshape(-1, 4)
    overlap = _iou(mine, true)
    i, j = linear_sum_assignment(-overlap)
    used = {int(a) for a, b in zip(i, j, strict=True) if overlap[a, b] >= IOU_OK}
    aside = _iou(mine, skip).max(1, initial=0.0) >= IOU_SAME
    out = {"personas": len(true), "vistas": len(used), "otras": sum(1 for k in range(len(mine)) if k not in used and not aside[k])}
    centers = np.c_[(balls["x"] + balls["w"] / 2) * width, (balls["y"] + balls["h"] / 2) * height]
    at = note["balon"]["xy"]
    near = np.hypot(*(centers - at).T) < BALL_PX * width / 1920 if at else np.zeros(len(centers), bool)
    clear = note["balon"]["estado"] != "dudoso"
    return out | {"balon": int(bool(at)), "balon_visto": int(near.any()), "balon_claro": int(clear), "balon_falso": int((~near).sum()) if clear else 0}


def _detect(path: Path, times: list[float], profile: str) -> list[np.ndarray]:
    """Detecciones en esos instantes. El Básico aprende del césped según avanza: se le dan antes 3 s, como en un análisis."""
    config = profiles.resolve(profile)
    detector = profiles.build_detector(config, get_settings())
    warm, step = (3.0 if profile == "basico" else 0.0), 1 / config["hz"] - .005
    out = []
    with FrameReader(path, hz=None, max_width=config["max_width"]) as reader:
        for t in times:
            detector.reset()
            last, best = -np.inf, (np.inf, np.empty(0, DETECTION))
            for frame in reader.read(max(0.0, t - warm), t + .05):
                if frame.t < t - .005 and frame.t - last < step:
                    continue
                last = frame.t
                found = detector.detect(frame.img)
                if abs(frame.t - t) < best[0]:
                    best = (abs(frame.t - t), found)
            out.append(best[1])
    return out


def _iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    if not len(a) or not len(b):
        return np.zeros((len(a), len(b)))
    inter = np.prod(np.clip(np.minimum(a[:, None, 2:], b[None, :, 2:]) - np.maximum(a[:, None, :2], b[None, :, :2]), 0, None), 2)
    area = [np.prod(q[:, 2:] - q[:, :2], 1) for q in (a, b)]
    return inter / (area[0][:, None] + area[1][None] - inter)


def _profiles(quick: bool) -> list[str]:
    ready = [p["id"] for p in profiles.available() if p["available"]]
    return [p for p in ready if p == profiles.default()] if quick else ready


def _done(rows: list[dict[str, Any]], missing: list[str]) -> dict[str, Any] | None:
    for line in missing:
        print(f"  falta {line}")
    return {"filas": rows} if rows else None
