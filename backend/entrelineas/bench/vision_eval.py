"""Medida de la detección y el seguimiento contra la verdad de los vídeos sintéticos, por escenario y por configuración.

Reglas que hacen que los números signifiquen algo:

* Todas las configuraciones de seguimiento reciben exactamente las mismas detecciones.
* Los parámetros se afinaron con los escenarios de `split='ajuste'`; los de `evaluacion` se miran aparte.
* Una persona cuenta si se ve al menos el 40 % de su cuerpo. Las tapadas no suman ni restan.
* Son figuras dibujadas. Esto acredita el flujo, las fórmulas y la comparación entre configuraciones, no la calidad en un vídeo
  real de grada. En especial, YOLOX se entrenó con fotos: su resultado aquí es solo un dato.
"""

from __future__ import annotations

import os
import platform
import resource
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import linear_sum_assignment

from ..config import Settings, get_settings
from ..synth.scenarios import SCENARIOS, Scenario, SynthClip, build, short
from ..vision import jobs, models, profiles
from ..vision import samples as smp
from ..vision.detect import Detector
from ..vision.frames import FrameReader
from ..vision.motion import CameraMotion, Pair
from ..vision.track import CONFIGS, TrackResult, fill_gaps

NOTE = ("Vídeo sintético con verdad conocida: compara configuraciones y comprueba el flujo. No mide la calidad en vídeo real de grada. "
        "YOLOX sobre figuras dibujadas es solo un dato: está entrenado con fotos.")
SEEN = .4                  # fracción visible del cuerpo a partir de la cual se exige verlo
MATCH_IOU = .5
ASPECT = 16 / 9            # el de todos los vídeos sintéticos
GAPS_S = (.2, .4, .6, .8, 1.0, 1.5)


def _folder() -> Path:
    return Path(os.environ.get("ENTRELINEAS_SINTETICO", Path(tempfile.gettempdir()) / "entrelineas-sintetico"))


# ── Medidas ──────────────────────────────────────────────────────────────────────────────────


def iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Cajas x, y, w, h: matriz (len(a), len(b))."""
    a, b = np.asarray(a, float).reshape(-1, 1, 4), np.asarray(b, float).reshape(1, -1, 4)
    inter = np.clip(np.minimum(a[..., :2] + a[..., 2:], b[..., :2] + b[..., 2:]) - np.maximum(a[..., :2], b[..., :2]), 0, None).prod(-1)
    return inter / np.maximum(a[..., 2:].prod(-1) + b[..., 2:].prod(-1) - inter, 1e-12)


def _boxes(s: np.ndarray) -> np.ndarray:
    return np.stack([s[k] for k in "xywh"], 1).astype(float)


def _ratio(a: float, b: float) -> float | None:
    return round(a / b, 3) if b else None


def score_detections(clip: SynthClip, seen: jobs.Observed) -> dict[str, Any]:
    """Precisión y sensibilidad por fotograma. El detector no distingue jugador de árbitro: la precisión es de personas."""
    n = dict.fromkeys(("found_player", "player", "found_ref", "ref", "wrong", "found_ball", "ball", "wrong_ball"), 0)
    errors, overlaps = [], []
    ends = np.cumsum(seen.count)
    for i, t in enumerate(seen.t):
        truth = clip.frames[clip.frame_index(t)]
        d = seen.dets[ends[i] - seen.count[i]:ends[i]]
        people, balls = _boxes(d[d["cls"] != smp.BALL]), _boxes(d[d["cls"] == smp.BALL])
        if truth is None:
            n["wrong"] += len(people)
            n["wrong_ball"] += len(balls)
            continue
        m = iou(truth.boxes, people)
        r, c = linear_sum_assignment(-m)
        ok = m[r, c] >= MATCH_IOU
        hit = np.zeros(len(truth.boxes), bool)
        hit[r[ok]] = True
        visible, referee = truth.visible >= SEEN, truth.ids == 2 * clip.n
        n["found_player"] += int((hit & visible & ~referee).sum())
        n["player"] += int((visible & ~referee).sum())
        n["found_ref"] += int((hit & visible & referee).sum())
        n["ref"] += int((visible & referee).sum())
        used = np.zeros(len(people), bool)
        used[c[ok]] = True
        excused = (m[~visible] >= .2).any(0) if (~visible).any() else np.zeros(len(people), bool)
        n["wrong"] += int((~used & ~excused).sum())
        overlaps += list(m[r[ok], c[ok]])
        q, p = truth.boxes[r[ok]], people[c[ok]]
        errors += list(np.hypot((q[:, 0] + q[:, 2] / 2 - p[:, 0] - p[:, 2] / 2) * ASPECT, q[:, 1] + q[:, 3] - p[:, 1] - p[:, 3]) / q[:, 3])
        near = _near_ball(truth, balls)
        if truth.ball_visible:
            n["ball"] += 1
            n["found_ball"] += int(near.any())
        n["wrong_ball"] += int((~near).sum())
    found = n["found_player"] + n["found_ref"]
    return {"prec_personas": _ratio(found, found + n["wrong"]), "sens_jugador": _ratio(n["found_player"], n["player"]), "sens_arbitro": _ratio(n["found_ref"], n["ref"]),
            "error_pie_alturas": round(float(np.median(errors)), 3) if errors else None, "iou_mediano": round(float(np.median(overlaps)), 3) if overlaps else None,
            "prec_candidatos_balon": _ratio(n["found_ball"], n["found_ball"] + n["wrong_ball"]), "sens_candidatos_balon": _ratio(n["found_ball"], n["ball"])}


def _near_ball(truth: Any, balls: np.ndarray) -> np.ndarray:
    """El balón ocupa unos pocos píxeles: se compara el centro (a menos de un diámetro), no el solape."""
    if truth is None or truth.ball is None or not truth.ball_visible or not len(balls):
        return np.zeros(len(balls), bool)
    x, y, w, h = truth.ball
    gap = (balls[:, :2] + balls[:, 2:] / 2 - (x + w / 2, y + h / 2)) * (ASPECT, 1)
    return np.hypot(gap[:, 0], gap[:, 1]) <= max(h, 4 / 720)


def score_tracks(clip: SynthClip, times: np.ndarray, people: list[TrackResult], labels: list[Any]) -> dict[str, Any]:
    """IDF1, cambios de identidad y tiempo bien seguido, sobre las personas visibles en cada fotograma analizado."""
    frame_of = np.searchsorted(times, np.concatenate([p.samples["t"] for p in people]) - .5 * np.median(np.diff(times))) if people else np.zeros(0, int)
    who = np.repeat(np.arange(len(people)), [len(p.samples) for p in people])
    rows = np.concatenate([_boxes(p.samples) for p in people]) if people else np.zeros((0, 4))
    n_ids = 2 * clip.n + 1
    overlap = np.zeros((n_ids, len(people)), int)
    n_truth = n_pred = covered = switches = crossed = breaks = 0
    last: dict[int, int] = {}                 # persona -> última pista que la siguió
    owner: dict[int, int] = {}                # pista -> última persona a la que siguió
    for i, t in enumerate(times):
        truth = clip.frames[clip.frame_index(t)]
        mine = np.flatnonzero(frame_of == i)
        if truth is None:
            n_pred += len(mine)
            last.clear()
            continue
        m = iou(truth.boxes, rows[mine])
        visible = truth.visible >= SEEN
        excused = (m[~visible] >= .2).any(0) if (~visible).any() else np.zeros(len(mine), bool)
        r, c = np.nonzero((m >= MATCH_IOU) & visible[:, None])
        np.add.at(overlap, (truth.ids[r], who[mine[c]]), 1)
        # Un predicho sobre alguien tapado no suma ni resta, salvo que siga también a alguien visible.
        ignored = excused & ~(m[visible] >= MATCH_IOU).any(0) if visible.any() else excused
        n_pred += int((~ignored).sum())
        n_truth += int(visible.sum())
        # Emparejamiento por fotograma, dando preferencia a quien ya la seguía.
        keep = np.array([[last.get(int(k)) == who[j] for j in mine] for k in truth.ids], bool).reshape(m.shape)
        a, b = linear_sum_assignment(-np.where(m >= MATCH_IOU, m + keep, 0))
        for x, y in zip(a, b, strict=True):
            if m[x, y] < MATCH_IOU or not visible[x]:
                continue
            person, track = int(truth.ids[x]), int(who[mine[y]])
            covered += 1
            if person in last and last[person] != track:
                breaks += 1
            if owner.get(track, person) != person:
                switches += 1                 # la pista ha saltado a otra persona: el error que ensucia los datos
                crossed += person // clip.n != owner[track] // clip.n      # y no es un compañero: rival o árbitro
            last[person], owner[track] = track, person
    r, c = linear_sum_assignment(-overlap)
    minutes = len(times) and float(times[-1] - times[0]) / 60
    out = {"idf1": _ratio(2 * int(overlap[r, c].sum()), n_truth + n_pred), "tiempo_bien_seguido": _ratio(covered, n_truth),
           "saltos_a_otro_min": round(switches / minutes, 1), "saltos_a_rival_min": round(crossed / minutes, 1),
           "en_otra_persona": _ratio(int((overlap.sum(0) - overlap.max(0)).sum()), int(overlap.sum())) if len(people) else None,
           "cortes_de_pista_min": round(breaks / minutes, 1), "pistas": len(people)}
    return out | _score_labels(clip, overlap, people, labels)


def _score_labels(clip: SynthClip, overlap: np.ndarray, people: list[TrackResult], labels: list[Any]) -> dict[str, Any]:
    """Equipo y árbitro, en tiempo de pista. El número de grupo no importa: vale el emparejamiento que mejor encaja."""
    if not people:
        return {"equipo_acierto": None, "equipo_sin_asignar": None, "prec_arbitro": None, "sens_arbitro_pista": None}
    person = overlap.argmax(0)
    weight = overlap.max(0)
    side = np.where(person == 2 * clip.n, -1, person // clip.n)
    keeper = np.isin(person, (0, clip.n))
    field = (side >= 0) & ~keeper & (weight > 0)
    team = np.array([-1 if lab.team is None else lab.team for lab in labels])
    said = field & (team >= 0)
    right = max(int(weight[said & (team == side)].sum()), int(weight[said & (team == 1 - side)].sum())) if said.any() else 0
    ref = np.array([lab.cls == "referee" for lab in labels])
    is_ref = (side == -1) & (weight > 0)
    return {"equipo_acierto": _ratio(right, int(weight[said].sum())), "equipo_sin_asignar": _ratio(int(weight[field & (team < 0)].sum()), int(weight[field].sum())),
            "prec_arbitro": _ratio(int(weight[ref & is_ref].sum()), int(weight[ref].sum())), "sens_arbitro_pista": _ratio(int(weight[ref & is_ref].sum()), int(weight[is_ref].sum()))}


def score_ball(clip: SynthClip, times: np.ndarray, balls: list[TrackResult]) -> dict[str, Any]:
    s = np.concatenate([b.samples for b in balls]) if balls else smp.empty()
    right = wrong = hidden = 0
    found: set[int] = set()
    for q in s:
        i = clip.frame_index(float(q["t"]) + 1e-3)
        truth = clip.frames[i]
        if _near_ball(truth, _boxes(q[None])).any():
            right += 1
            found.add(int(np.abs(times - q["t"]).argmin()))
        elif truth is None or not truth.ball_visible:
            hidden += 1
        else:
            wrong += 1
    visible = sum(1 for t in times if (f := clip.frames[clip.frame_index(t)]) is not None and f.ball_visible)
    return {"prec_balon": _ratio(right, right + wrong + hidden), "sens_balon": _ratio(len(found), visible), "balon_inventado": _ratio(hidden, len(s))}


# ── Huecos ───────────────────────────────────────────────────────────────────────────────────


def score_gaps(clip: SynthClip, hz: float = 10.0, *, compensated: bool = True) -> list[dict[str, Any]]:
    """Cuánto acierta el relleno de huecos: se borran trozos de la trayectoria verdadera y se comparan con lo rellenado.

    Es el límite superior: los extremos y el movimiento de cámara son exactos, así que solo mide cuánto se aparta la gente de la
    línea recta. Con él se elige `max_gap_s`."""
    picks = list(range(0, len(clip.times), max(1, round(clip.scenario.fps / hz))))
    frames, times = [clip.frames[i] for i in picks], np.array([clip.times[i] for i in picks])
    steps: list[Pair | None] = [None]
    for a, b in zip(frames, frames[1:], strict=False):
        steps.append(None if a is None or b is None or not compensated else Pair(b.h_field_to_img @ np.linalg.inv(a.h_field_to_img), 1.0))
    values: dict[float, list[float]] = {g: [] for g in GAPS_S}
    for person in range(2 * clip.n + 1):
        seen = [(i, f.boxes[j]) for i, f in enumerate(frames) if f is not None for j in np.flatnonzero((f.ids == person) & (f.visible > .9))]
        where = {i: box for i, box in seen}
        for gap in GAPS_S:
            k = round(gap * hz)
            for i in range(0, len(frames) - k, 3):
                inside = [where.get(j) for j in range(i, i + k + 1)]
                if any(q is None for q in inside) or any(times[i] < c <= times[i + k] for c in clip.cuts):
                    continue
                ends = smp.make_samples(times[[i, i + k]], [inside[0], inside[-1]])
                filled = fill_gaps(ends, times, gap + .05, steps)[1:-1]
                values[gap] += [float(iou(_boxes(q[None]), box)[0, 0]) for q, box in zip(filled, inside[1:-1], strict=True)]
    return [{"hueco_s": g, "casos": len(q), "iou_ok": _ratio(int((np.array(q) >= MATCH_IOU).sum()), len(q)), "iou_p5": round(float(np.percentile(q, 5)), 3) if q else None}
            for g, q in values.items()]


# ── Ejecución ────────────────────────────────────────────────────────────────────────────────


def watch(clip: SynthClip, detector: Detector, hz: float, max_width: int) -> tuple[jobs.Observed, float]:
    """Lo mismo que hace el trabajo de seguimiento, sin base de datos. Devuelve también los segundos que ha tardado."""
    t0 = time.perf_counter()
    with FrameReader(clip.path, hz=hz, max_width=max_width) as reader:
        seen = jobs.observe(reader, detector, CameraMotion(), 0.0, clip.scenario.duration, np.array(clip.cuts, float))
    return seen, time.perf_counter() - t0


def evaluate(sc: Scenario, profile: str = "basico", trackers: tuple[str, ...] = tuple(CONFIGS), settings: Settings | None = None, folder: Path | None = None) -> list[dict[str, Any]]:
    """Una fila por configuración de seguimiento, con las mismas detecciones."""
    clip = build(sc, folder or _folder())
    config = profiles.resolve(profile)
    seen, spent = watch(clip, profiles.build_detector(config, settings), config["hz"], config["max_width"])
    found = score_detections(clip, seen)
    rows = []
    for name in trackers:
        t0 = time.perf_counter()
        people, balls = jobs.link(seen, name, ASPECT)
        labels, _ = jobs.label(seen, people, len(seen.t) / config["hz"])
        spent_link = time.perf_counter() - t0
        rows.append({"escenario": sc.id, "reparto": sc.split, "detector": profile, "seguimiento": name, **found, **score_tracks(clip, seen.t, people, labels), **score_ball(clip, seen.t, balls),
                     "s_por_minuto": round((spent + spent_link) / sc.duration * 60, 1)})
    return rows


def _mean(rows: list[dict[str, Any]], key: str) -> float | None:
    values = [r[key] for r in rows if r[key] is not None]
    return round(float(np.mean(values)), 3) if values else None


def _compare(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    keys = ("idf1", "tiempo_bien_seguido", "saltos_a_otro_min", "saltos_a_rival_min", "en_otra_persona", "cortes_de_pista_min", "pistas")
    groups = dict.fromkeys((r["detector"], r["seguimiento"], r["reparto"]) for r in rows)
    return [{"detector": d, "seguimiento": s, "reparto": split, "escenarios": len(mine := [r for r in rows if (r["detector"], r["seguimiento"], r["reparto"]) == (d, s, split)]),
             **{k: _mean(mine, k) for k in keys}} for d, s, split in groups]


def run(quick: bool = False) -> dict[str, Any]:
    settings = get_settings()
    seconds = 6.0 if quick else 20.0
    ids = ["paneo", "reservado"] if quick else list(SCENARIOS)
    rows = []
    for id_ in ids:
        # Los insertos están en instantes fijos: ese escenario necesita su duración para enseñarlos.
        rows += evaluate(SCENARIOS[id_] if SCENARIOS[id_].inserts else short(id_, seconds), settings=settings)
    skipped = []
    for spec in models.MODELS.values():
        profile = next(p.id for p in profiles.PROFILES.values() if p.model_id == spec.id)
        if not models.is_installed(spec.id, settings):
            skipped.append(profile)
            continue
        for id_ in ("paneo",) if quick else ("paneo", "lejano", "reservado"):
            rows += evaluate(short(id_, 3.0 if quick else 8.0), profile, settings=settings)
    summary = _compare(rows)
    tuning = {r["seguimiento"]: r["idf1"] or 0 for r in summary if r["detector"] == "basico" and r["reparto"] == "ajuste"}
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 if platform.system() == "Linux" else 1024 * 1024)
    return {"filas": rows, "resumen": summary, "huecos": score_gaps(build(short("paneo", seconds), _folder())), "mejor_idf1_en_ajuste": max(tuning, key=tuning.get),
            "por_defecto": profiles.PROFILES["basico"].config["tracker"], "perfiles_sin_modelo": skipped, "memoria_max_mb": round(peak), "nota": NOTE}
