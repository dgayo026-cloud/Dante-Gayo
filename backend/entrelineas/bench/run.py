"""Benchmark reproducible: `make bench`, o `entrelineas bench --caso sincronia --rapido`.

Cada caso devuelve filas con su configuración, así que un mal resultado en un escenario no se esconde en una media.
Escribe docs/BENCHMARK.md (legible) y docs/benchmark.json (completo). El material es sintético y con verdad conocida: acredita
sincronía, fórmulas, flujo y comparación entre configuraciones. La calidad en un vídeo de grada solo la acredita un vídeo de
grada: de eso se ocupan los casos `real_*` (bench/real.py), que necesitan los vídeos bajados aparte.
"""

from __future__ import annotations

import json
import os
import platform
import resource
import shutil
import tempfile
import time
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

import numpy as np

from .. import db
from ..config import Settings, get_settings
from ..jobs import core
from ..synth import coded
from ..synth.scenarios import SCENARIOS, SynthClip, build, short
from . import real

ROOT = Path(__file__).resolve().parents[3]
GUIDE = Path(__file__).with_name("medir-tu-video.md")      # el final de docs/BENCHMARK.md, que se reescribe entero
SYNTH = Path(os.environ.get("ENTRELINEAS_SINTETICO", Path(tempfile.gettempdir()) / "entrelineas-sintetico"))


class Lab:
    """Carpeta de datos desechable con su base, para medir por la misma vía que usa la aplicación."""

    def __init__(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix="entrelineas-bench-"))
        # Los pesos ya descargados se reutilizan: medir no debe obligar a bajarlos otra vez.
        self.settings = Settings(data_dir=self.root)
        self.settings.ensure_dirs()
        models = get_settings().models_dir
        if models.is_dir() and any(models.iterdir()):
            shutil.rmtree(self.settings.models_dir, ignore_errors=True)
            self.settings.models_dir.symlink_to(models)
        self.conn = db.connect(self.settings.db_path)
        db.migrate(self.conn)
        self.project = db.insert(self.conn, "projects", {"name": "Benchmark"})["id"]

    def match(self, clip: SynthClip | None = None, path: Path | None = None, title: str = "caso",
              teams: Iterable[tuple[str, str]] = (("Rojos", "#cd3c28"), ("Blancos", "#e1e1e1"))) -> dict[str, Any]:
        """Importa el vídeo por el mismo servicio que la aplicación y espera a que termine la ingesta."""
        from ..media.service import register_asset
        w = clip.world if clip else None
        teams = [db.insert(self.conn, "teams", {"project_id": self.project, "name": n, "color_primary": c, "is_own": i == 0})["id"] for i, (n, c) in enumerate(teams)]
        m = db.insert(self.conn, "matches", {
            "project_id": self.project, "title": title, "format": "F11" if not clip or clip.n == 11 else "F7",
            "field_length_m": w.length if w else None, "field_width_m": w.width if w else None, "field_source": "declared" if w else "unknown",
            "home_team_id": teams[0], "away_team_id": teams[1], "own_side": "home"})
        players = [db.insert(self.conn, "players", {"project_id": self.project, "team_id": teams[k // clip.n], "name": f"J{k}"})["id"]
                   for k in range(2 * clip.n)] if clip else []
        t0 = time.perf_counter()
        source = path or clip.path
        asset = register_asset(self.conn, self.settings, m["id"], source, filename=f"caso{source.suffix}", storage="linked", origin="synthetic")
        self.run()
        asset = db.get(self.conn, "video_assets", asset["id"])
        if clip:
            p = db.insert(self.conn, "periods", {"match_id": m["id"], "kind": "H1", "name": "1ª parte", "ord": 1, "nominal_s": clip.scenario.duration,
                                                 "clock_start_s": 0, "home_attacks": "right" if w.home_attacks_right else "left"})
            db.insert(self.conn, "segments", {"match_id": m["id"], "asset_id": asset["id"], "period_id": p["id"], "kind": "play", "t_start": 0,
                                              "t_end": asset["duration_s"], "period_start_s": 0})
        return {"match": m, "asset": asset, "teams": teams, "players": players, "import_s": time.perf_counter() - t0}

    def run(self, lane: str | None = None) -> list[dict]:
        rows = core.run_pending(self.conn, self.settings, lane)
        for r in rows:
            if r["status"] != "done":
                raise RuntimeError(f"{r['kind']} terminó en {r['status']}: {r['message']} {r.get('error') or ''}")
        return rows

    def close(self) -> None:
        self.conn.close()
        shutil.rmtree(self.root, ignore_errors=True)


# ---------------------------------------------------------------- casos

def sincronia(quick: bool) -> dict[str, Any]:
    """¿Cada fotograma de la copia de reproducción y de cada clip es exactamente el que toca?"""
    from ..media.clip import cut
    secs = 6.0 if quick else 20.0
    variants: list[tuple[str, dict]] = [
        ("25 fps", dict(times=coded.cfr(secs, 25))),
        ("50 fps", dict(times=coded.cfr(secs, 50))),
        ("29,97 fps", dict(times=coded.cfr(secs, 30000 / 1001))),
        ("frecuencia variable", dict(times=coded.vfr(secs, 3))),
        ("vertical con rotación 90°", dict(times=coded.cfr(secs, 30), rotation=90)),
        ("rotación 180°", dict(times=coded.cfr(secs, 30), rotation=180)),
        ("empieza en 1,48 s", dict(times=coded.vfr(secs, 5), start_offset=1.48)),
        ("sin audio", dict(times=coded.cfr(secs, 25), audio=False)),
    ]
    rows = []
    lab = Lab()
    try:
        for label, kw in variants:
            src = lab.root / f"{len(rows)}.mp4"
            times = kw.pop("times")
            beeps = kw.pop("beeps", [1.0, 3.0])
            coded.write_coded_video(src, times, beeps=beeps, **kw)
            got = lab.match(path=src, title=label)
            asset = got["asset"]
            proxy = [c for _, c in coded.decode_codes(lab.settings.resolve(asset["proxy"]["path"]))]
            wrong_proxy = sum(a != b for a, b in zip(proxy, range(len(times)), strict=False)) + abs(len(proxy) - len(times))
            cuts, wrong, worst = 0, 0, 0.0
            rng = np.random.default_rng(1)
            spans = [(0.0, 1.5), (secs - 1.2, secs), *[(a := float(rng.uniform(.3, secs - 2.5)), a + float(rng.uniform(.4, 2.0))) for _ in range(3 if quick else 8)]]
            t0 = time.perf_counter()
            for a, b in spans:
                dst = lab.root / "corte.mp4"
                cut(src, dst, a, b, asset, audio=True)
                want = [i for i, t in enumerate(times) if a - 1e-6 <= t - times[0] < b - 1e-6]
                out = list(coded.decode_codes(dst))
                have = [c for _, c in out]
                cuts += 1
                wrong += have != want
                if have == want and have:
                    rel = np.array([times[i] for i in want]) - times[want[0]]
                    worst = max(worst, float(np.abs(np.array([t for t, _ in out]) - out[0][0] - rel).max()))
                dst.unlink()
            rows.append({"variante": label, "fotogramas": len(times), "fotogramas_mal_en_copia": wrong_proxy, "clips": cuts, "clips_mal": wrong,
                         "deriva_max_ms": round(worst * 1000, 2), "s_por_clip": round((time.perf_counter() - t0) / cuts, 2)})
    finally:
        lab.close()
    return {"filas": rows, "ok": all(r["fotogramas_mal_en_copia"] == 0 and r["clips_mal"] == 0 for r in rows)}


def seguimiento(quick: bool) -> dict[str, Any]:
    from . import vision_eval
    return vision_eval.run(quick)


def _truth_points(clip: SynthClip, t: float) -> tuple[np.ndarray, np.ndarray] | None:
    """Pies en la imagen (normalizados) y en el campo de los jugadores que se ven en `t`."""
    ft = clip.frames[clip.frame_index(t)]
    if ft is None:
        return None
    ok = (ft.visible > .8) & (ft.ids >= 0) & (ft.ids < 2 * clip.n)
    b = ft.boxes[ok]
    if not len(b):
        return None
    return np.c_[b[:, 0] + b[:, 2] / 2, b[:, 1] + b[:, 3]], clip.world.at(t)[0][ft.ids[ok]]


def calibracion(quick: bool) -> dict[str, Any]:
    """Error en metros de los pies proyectados, a distinta distancia temporal del fotograma calibrado."""
    from ..synth.demo import calibration_points
    from ..vision import calibration
    rows = []
    lab = Lab()
    try:
        for sid in (["fijo", "paneo"] if quick else ["fijo", "paneo", "movil", "lejano", "f7", "reservado"]):
            sc = short(sid, 12.0) if quick else SCENARIOS[sid]
            clip = build(sc, SYNTH)
            got = lab.match(clip, title=sid)
            t_ref = sc.duration / 2
            t0 = time.perf_counter()
            ft = clip.frames[clip.frame_index(t_ref)]
            points = calibration_points(ft, clip.world, fmt=got["match"]["format"])
            calibration.create(lab.conn, lab.settings, got["asset"]["id"], {
                "t_ref": t_ref, "t_start": 0.0, "t_end": got["asset"]["duration_s"], "compensate_motion": sc.camera.get("pan") != "fixed", "points": points})
            lab.run("analysis")
            errors: dict[str, list[float]] = {"≤1 s": [], "1–5 s": [], ">5 s": []}
            asked = answered = 0
            for t in np.arange(.2, sc.duration - .2, .4):
                pts = _truth_points(clip, float(t))
                if pts is None:
                    continue
                img, field = pts
                for got_xy, true_xy in zip(calibration.field_at(lab.conn, got["asset"]["id"], float(t), img.tolist()), field, strict=True):
                    asked += 1
                    if got_xy is None:
                        continue
                    answered += 1
                    d = abs(t - t_ref)
                    errors["≤1 s" if d <= 1 else "1–5 s" if d <= 5 else ">5 s"].append(float(np.hypot(*(np.array(got_xy) - true_xy))))
            row = {"escenario": sid, "reparto": sc.split, "referencias": len(points), "cobertura": round(answered / max(asked, 1), 3), "s": round(time.perf_counter() - t0, 1)}
            for k, v in errors.items():
                row[f"mediana {k}"] = round(float(np.median(v)), 2) if v else None
                row[f"p95 {k}"] = round(float(np.percentile(v, 95)), 2) if v else None
            rows.append(row)
    finally:
        lab.close()
    return {"filas": rows, "unidad": "metros"}


def eventos(quick: bool) -> dict[str, Any]:
    """Propuestas automáticas frente a los eventos verdaderos: con pistas perfectas y con cada detector ligero que se pueda usar."""
    from ..vision import profiles, proposals
    rows = []
    entries = {"pistas perfectas": None, "detector básico": "basico"}
    if not quick and any(p["id"] == "rapido" and p["available"] for p in profiles.available()):
        entries["detector rápido"] = "rapido"
    for sid in (["fijo", "paneo"] if quick else ["fijo", "paneo", "movil", "lejano", "noche", "sin_balon", "reservado", "reservado_fijo"]):
        sc = short(sid, 14.0) if quick else SCENARIOS[sid]
        clip = build(sc, SYNTH)
        for source, profile in entries.items():
            lab = Lab()
            try:
                got = lab.match(clip, title=sid)
                t0 = time.perf_counter()
                if profile:
                    core.enqueue(lab.conn, "tracking", {"asset_id": got["asset"]["id"], "profile": profile}, match_id=got["match"]["id"], asset_id=got["asset"]["id"])
                else:
                    seed_truth_tracks(lab, got, clip)
                core.enqueue(lab.conn, "proposals", {"asset_id": got["asset"]["id"]}, match_id=got["match"]["id"], asset_id=got["asset"]["id"])
                lab.run("analysis")
                pred = db.rows(lab.conn, "SELECT type, t, t_end, player_id, team_id FROM events WHERE match_id=? AND source='auto'", (got["match"]["id"],))
                truth = [{"type": e.type, "t": e.t, "t_end": e.t_end, "player_id": got["players"][e.player], "team_id": got["teams"][e.team]} for e in clip.events]
                for tol in (.5, 1.0):
                    res = proposals.evaluate(pred, truth, tol)
                    rows.append({"escenario": sid, "reparto": sc.split, "entrada": source, "tolerancia_s": tol, "s": round(time.perf_counter() - t0, 1), **res})
            finally:
                lab.close()
    return {"filas": rows}


def seed_truth_tracks(lab: Lab, got: dict, clip: SynthClip, hz: float = 12.5) -> None:
    """Guarda como análisis unas pistas idénticas a la verdad: aísla los errores del razonamiento de los del detector."""
    from ..vision import samples
    conn, aid, mid = lab.conn, got["asset"]["id"], got["match"]["id"]
    end = got["asset"]["duration_s"]
    run = db.insert(conn, "analysis_runs", {"match_id": mid, "asset_id": aid, "kind": "tracking", "profile": "verdad", "config_hash": "verdad",
                                            "t_start": 0.0, "t_end": end, "status": "done", "is_active": True})
    seen: dict[int, list[tuple]] = {}
    step = max(1, round(clip.scenario.fps / hz))
    for t, ft in list(zip(clip.times, clip.frames, strict=True))[::step]:
        if ft is None:
            continue
        for k, box, vis in zip(ft.ids, ft.boxes, ft.visible, strict=True):
            if 0 <= k < 2 * clip.n and vis > .4:
                seen.setdefault(int(k), []).append((t, *box))
        if ft.ball is not None:
            seen.setdefault(-1, []).append((t, *ft.ball))
    for k, items in seen.items():
        a = np.array(items, float)
        for part in np.split(a, np.flatnonzero(np.diff(a[:, 0]) > .5) + 1):  # quien sale de cuadro y vuelve es otra pista
            if len(part) < 2:
                continue
            row = db.insert(conn, "tracks", {"run_id": run["id"], "match_id": mid, "asset_id": aid, "cls": "ball" if k < 0 else "player",
                                             "t_start": part[0, 0], "t_end": part[-1, 0], "n": len(part), "mean_conf": 1.0,
                                             "team_id": None if k < 0 else got["teams"][k // clip.n], "team_conf": None if k < 0 else 1.0})
            samples.write_track(conn, row["id"], samples.make_samples(part[:, 0], part[:, 1:]))
            if k >= 0:
                db.insert(conn, "identity_links", {"match_id": mid, "track_id": row["id"], "asset_id": aid, "player_id": got["players"][k],
                                                   "t_start": part[0, 0], "t_end": part[-1, 0], "status": "confirmed", "source": "user"})


def recursos(quick: bool) -> dict[str, Any]:
    """Tiempo y memoria por minuto de vídeo de cada trabajo largo, en este equipo."""
    sc = short("paneo", 20.0 if quick else 60.0)
    clip = build(sc, SYNTH)
    minutes = sc.duration / 60
    lab = Lab()
    rows = []
    try:
        got = lab.match(clip)
        rows.append({"trabajo": "importar (copia de reproducción, índice y miniaturas)", "s_por_minuto": round(got["import_s"] / minutes, 1)})
        from ..vision import profiles
        for prof in profiles.available(lab.settings):
            if quick and prof["id"] != "basico":
                continue
            if not prof["available"]:
                rows.append({"trabajo": f"seguimiento · {prof['label']} (sin medir: faltan los pesos)", "s_por_minuto": None})
                continue
            t0 = time.perf_counter()
            core.enqueue(lab.conn, "tracking", {"asset_id": got["asset"]["id"], "profile": prof["id"]}, match_id=got["match"]["id"], asset_id=got["asset"]["id"])
            lab.run("analysis")
            rows.append({"trabajo": f"seguimiento · {prof['label']}", "s_por_minuto": round((time.perf_counter() - t0) / minutes, 1)})
        size = sum(f.stat().st_size for f in lab.root.rglob("*") if f.is_file() and not f.is_symlink())
        rows.append({"trabajo": "disco derivado, MB por minuto", "s_por_minuto": round(size / 1e6 / minutes, 1)})
    finally:
        lab.close()
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 if platform.system() == "Linux" else 1024 * 1024)
    return {"filas": rows, "memoria_max_mb": round(peak)}


# Un caso que devuelve None no se ha podido medir aquí: se conserva lo último que se midió.
CASES: dict[str, tuple[str, Callable[[bool], dict | None]]] = {
    "sincronia": ("Sincronía y cortes", sincronia),
    "calibracion": ("Posición en el campo", calibracion),
    "seguimiento": ("Detección y seguimiento", seguimiento),
    "eventos": ("Propuestas de eventos", eventos),
    "recursos": ("Tiempo y recursos", recursos),
    "real_deteccion": ("Vídeo real de grada: detección", real.deteccion),
    "real_jugadas": ("Vídeo real de grada: jugadas propuestas", real.jugadas),
}


def hardware() -> dict[str, Any]:
    from ..vision.models import hardware_info
    return {"sistema": f"{platform.system()} {platform.machine()}", "python": platform.python_version(), "nucleos": os.cpu_count(), **hardware_info()}


def table(rows: list[dict]) -> str:
    keys = list(dict.fromkeys(k for r in rows for k in r if not isinstance(r[k], (dict, list))))
    fmt = lambda v: "—" if v is None else str(v).replace(".", ",") if isinstance(v, float) else str(v)  # noqa: E731
    return "\n".join(["| " + " | ".join(k.replace("_", " ") for k in keys) + " |", "|" + "---|" * len(keys),
                      *("| " + " | ".join(fmt(r.get(k)) for k in keys) + " |" for r in rows)])


NOTES = {
    "sincronia": "Cada vídeo lleva el número de fotograma dibujado; se lee en la copia de reproducción y en cada clip exportado. Debe haber cero fotogramas cambiados.",
    "calibracion": "Error en metros de los pies proyectados al campo, según lo lejos que esté el instante del fotograma calibrado. Las referencias se marcan con la precisión de la simulación, no a mano.",
    "seguimiento": "Detección y seguimiento frente a la verdad de la simulación. IDF1 mide si cada persona conserva su identidad.",
    "eventos": "Propuestas automáticas frente a los eventos verdaderos. «Pistas perfectas» aísla el razonamiento; los detectores, lo que saldría sin corregir nada. El Rápido solo se mide con sus pesos descargados.",
    "recursos": "Segundos de cálculo por minuto de vídeo de 1280×720 en este equipo, sin otra carga a propósito.",
    "real_deteccion": "Fotogramas de partidos reales grabados desde la grada. Origen, licencia y quién los anotó: `docs/MODELOS.md`. «Otras cajas» son sobre todo banquillo y público junto al campo, "
                      "que no llegan a los datos porque nadie los asigna.",
    "real_jugadas": "Los minutos anotados de cada vídeo real, analizados por la misma vía que en la aplicación y sin corregir nada. «Otro tramo» son minutos que no se usaron para ajustar, pero de un partido con el que sí se ajustó: valen menos que un partido nuevo. Un perfil que falte en un vídeo no se midió ahí. Tolerancia de 1 s y mismo equipo. Son pocas jugadas: "
                    "sirven para comparar y para saber qué esperar, no como porcentaje exacto.",
}


# Tablas que un caso añade a la suya, con su título en el informe.
TABLES = {"resumen": "Resumen: media de los escenarios por configuración", "huecos": "Relleno de huecos de seguimiento, según su duración en segundos"}


def report(data: dict[str, Any]) -> str:
    """docs/BENCHMARK.md: lo mismo que el JSON, para leer."""
    hw = data["equipo"]
    providers = ", ".join(p["label"] if isinstance(p, dict) else str(p) for p in hw.get("providers", []))
    out = ["# Benchmark", "", "Generado con `make bench`. No lo edites a mano: se reescribe entero.", "",
           "**Salvo los dos apartados «Vídeo real de grada», el material es sintético**, dibujado por la propia aplicación y con verdad conocida. Acredita sincronía, "
           "fórmulas, flujo y comparaciones entre configuraciones, no la calidad en un vídeo de grada.", "",
           "`reparto` separa los escenarios con los que se ajustaron los umbrales de los reservados para evaluar.", "",
           "Para medir un vídeo tuyo, ve a [«Mide tu propio vídeo»](#mide-tu-propio-vídeo).", "",
           f"Equipo: {hw['sistema']}, {hw['nucleos']} núcleos, Python {hw['python']}" + (f", cálculo en {providers}" if providers else "") + ".", ""]
    for name in CASES:
        if (case := data["casos"].get(name)) is None:
            continue
        out += [f"## {case['titulo']}", "", NOTES[name], "", f"Medido el {case['fecha']}, modo {case['modo']}, {str(case['segundos']).replace('.', ',')} s.", ""]
        for title, rows in (("", case.get("filas")), *((title, case.get(key)) for key, title in TABLES.items())):
            if rows:
                out += [*([f"### {title}", ""] if title else []), table(rows), ""]
        for k, v in case.items():
            if k not in ("titulo", "modo", "fecha", "segundos", "filas", "ok") and isinstance(v, (int, float, str)):
                out += [f"- {k.replace('_', ' ')}: {str(v).replace('.', ',') if isinstance(v, float) else v}"]
        out.append("")
    return "\n".join(out).rstrip() + "\n\n" + GUIDE.read_text(encoding="utf-8")


def main(cases: list[str] | None = None, output: Path | None = None, quick: bool = False) -> int:
    names = cases or list(CASES)
    unknown = set(names) - set(CASES)
    if unknown:
        print(f"Casos desconocidos: {', '.join(sorted(unknown))}. Disponibles: {', '.join(CASES)}")
        return 2
    folder = output or ROOT / "docs"
    folder.mkdir(parents=True, exist_ok=True)
    store = folder / "benchmark.json"
    data = json.loads(store.read_text()) if store.is_file() else {"casos": {}}
    data["equipo"] = hardware()
    failed = False
    for name in names:
        label, func = CASES[name]
        print(f"· {label}…", flush=True)
        t0 = time.perf_counter()
        res = func(quick)
        if res is None:
            print("  sin medir: se deja el resultado anterior")
            continue
        failed |= res.get("ok") is False
        data["casos"][name] = {"titulo": label, "modo": "rápido" if quick else "completo", "fecha": time.strftime("%Y-%m-%d"),
                               "segundos": round(time.perf_counter() - t0, 1), **res}
        store.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
        (folder / "BENCHMARK.md").write_text(report(data))
        if res.get("filas"):
            print(table(res["filas"]))
    print(f"Resultados en {folder / 'BENCHMARK.md'} y {store}")
    return 1 if failed else 0
