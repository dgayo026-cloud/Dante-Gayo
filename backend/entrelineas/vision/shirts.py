"""Las camisetas de un partido: verlas antes de analizarlo entero, decir cuál es de cada equipo y corregirlo después.

* `sample` (trabajo `shirts`): unos pocos fotogramas repartidos por el juego y los grupos de color que se ven en ellos.
* `view`: `Shirts` de types.ts, de la última muestra o del análisis, lo que sea más reciente.
* `confirm`, `swap`, `set_kits`: guardan `matches.kits` como un paso que se deshace y recolocan lo analizado (`resettle`).

Son las camisetas de ese día: ni salen del club ni cambian las de otro partido. Recolocar cambia de equipo las pistas y las
propuestas sin confirmar; lo que la persona ha confirmado no se toca.
"""

from __future__ import annotations

import sqlite3
from typing import Any

import numpy as np

from .. import db, geometry, intervals, journal
from ..clocks import Timeline
from ..config import Settings
from ..domain import locations
from ..errors import AppError, Conflict
from ..intervals import Interval
from ..jobs import core
from ..jobs.core import JobContext, job
from . import identity, paths, profiles, teams
from . import samples as smp
from .frames import FrameReader, source_path
from .proposals import MIN_TEAM_CONF
from .teams import SIDES

FRAMES = 16                 # con menos, un portero que sale poco no llega a verse; con más, se tarda sin ver nada nuevo
SHOWN = 6                   # personas de ejemplo de cada grupo
EDGE = .1                   # sin partes marcadas, lo que se salta al principio y al final: calentamiento y despedida


# ── Muestra ──────────────────────────────────────────────────────────────────────────────────


@job("shirts", lane="analysis")
def sample(ctx: JobContext) -> dict[str, Any]:
    """payload: match_id"""
    conn, match_id = ctx.conn, ctx.payload["match_id"]
    timeline = Timeline.load(conn, match_id)
    moments = instants(timeline)
    profile = profiles.default(ctx.settings)
    config = profiles.resolve(profile, {"ball": False})
    detector = profiles.build_detector(config, ctx.settings)
    sizes = {f"{a['width']}x{a['height']}" for a in timeline.assets.values() if a["id"] in moments}
    ctx.measure(profile=profile, detector=detector.model["name"], provider=detector.model.get("provider"), resolution=sizes.pop() if len(sizes) == 1 else None)
    people: list[dict[str, Any]] = []
    done, total = 0, sum(map(len, moments.values()))
    with ctx.stage("muestra", 0, 1, "Mirando los colores"):
        for asset_id, times in moments.items():
            asset = timeline.assets[asset_id]
            with FrameReader(source_path(asset, ctx.settings), asset, max_width=config["max_width"], check=ctx.check) as reader:
                for t in times:
                    frame = reader.at(t)
                    if frame is not None:
                        people += _people(detector, frame.img, asset_id, frame.t)
                    done += 1
                    ctx.progress(done / total, f"Mirando los colores: {done} de {total} fotogramas")
    seen = len({(p["asset_id"], p["t"]) for p in people})
    labels, groups = teams.classify([teams.TrackColor(p["color"], 1.0, p["edge"]) for p in people], seen, teams.declared(conn, match_id))
    shown = [[p for p, label in zip(people, labels, strict=True) if label.cluster == g["cluster"]] for g in groups]
    return {"frames": total, "people": len(people), "profile": profile, "groups": [{**g, "samples": _typical(who, g["rgb"])} for g, who in zip(groups, shown, strict=True)]}


def instants(timeline: Timeline, n: int = FRAMES) -> dict[str, list[float]]:
    """Dónde mirar en cada vídeo: `n` momentos a la misma distancia, dentro del juego marcado o, si aún no hay partes, de todo el vídeo."""
    ready = {a["id"]: a for a in timeline.assets.values() if a["status"] in ("ready", "partial") and a["duration_s"]}
    ranges: list[tuple[str, Interval]] = []
    for asset_id, a in ready.items():
        end = min(a["duration_s"], a["usable_until_s"] or a["duration_s"])
        marked = [(s["t_start"], min(end, s["t_end"])) for s in timeline.play if s["asset_id"] == asset_id]
        whole = marked if any(s["asset_id"] in ready for s in timeline.play) else [(EDGE * end, (1 - EDGE) * end)]
        ranges += [(asset_id, r) for r in intervals.subtract(whole, timeline.blocked.get(asset_id, []))]
    total = sum(b - a for _, (a, b) in ranges)
    if total <= 0:
        raise AppError("video_no_listo", "Todavía no hay vídeo preparado donde mirar los colores. Espera a que termine y vuelve a probar.", status=409)
    out: dict[str, list[float]] = {}
    before = 0.0
    for asset_id, (a, b) in ranges:
        at = (np.arange(n) + .5) / n * total - before
        out.setdefault(asset_id, []).extend(float(a + x) for x in at if 0 <= x < b - a)
        before += b - a
    return {k: v for k, v in out.items() if v}


def _people(detector: Any, img: np.ndarray, asset_id: str, t: float) -> list[dict[str, Any]]:
    found = detector.detect(img)
    found = found[found["cls"] != smp.BALL]
    middle = found["x"] + found["w"] / 2
    edges = {int(i) for i in (middle.argmin(), middle.argmax())} if len(found) else set()
    return [{"asset_id": asset_id, "t": t, "box": _box(d), "color": None if np.isnan(c).any() else c, "edge": float(i in edges)}
            for i, (d, c) in enumerate(zip(found, teams.torso_colors(img, found, detector.grass), strict=True))]


def _box(d: Any) -> dict[str, float]:
    return {k: round(float(d[k]), 5) for k in "xywh"}


def _typical(people: list[dict[str, Any]], rgb: list[int]) -> list[dict[str, Any]]:
    """Quién enseñar de un grupo: los de color más parecido al suyo y, de esos, los que se ven más grandes, de fotogramas distintos si se puede."""
    center = teams.rgb_to_lab(rgb)
    near = sorted(people, key=lambda p: float(teams.distance(p["color"], center)))[:max(SHOWN, len(people) // 2)]
    near.sort(key=lambda p: -p["box"]["h"])
    first: dict[tuple[str, float], dict[str, Any]] = {}
    for p in near:
        first.setdefault((p["asset_id"], p["t"]), p)
    chosen = [*first.values(), *(p for p in near if p not in first.values())][:SHOWN]
    return [{k: p[k] for k in ("asset_id", "t", "box")} for p in chosen]


# ── Leer ─────────────────────────────────────────────────────────────────────────────────────


def _last_jobs(conn: sqlite3.Connection, match_id: str) -> list[db.Row]:
    return db.rows(conn, "SELECT * FROM jobs WHERE kind='shirts' AND match_id=? ORDER BY created_at DESC, id DESC LIMIT 20", (match_id,))


def _runs(conn: sqlite3.Connection, match_id: str) -> list[db.Row]:
    return db.rows(conn, "SELECT * FROM analysis_runs WHERE match_id=? AND kind='tracking' AND is_active=1 ORDER BY created_at DESC, id", (match_id,))


def _seen(conn: sqlite3.Connection, match_id: str) -> tuple[str | None, list[dict[str, Any]], db.Row | None]:
    """De dónde salen los grupos, los grupos, y el análisis si son suyos. Lo más reciente, salvo que ahí no se vean los dos equipos y en otro sí."""
    found = [(j["finished_at"] or j["created_at"], "sample", j["result"]["groups"], None) for j in _last_jobs(conn, match_id) if j["status"] == "done"][:1]
    found += [(r["created_at"], "analysis", r["stats"]["groups"], r) for r in _runs(conn, match_id) if r["stats"].get("groups")]
    found.sort(key=lambda f: (sum(g["kind"] == "team" for g in f[2]) == 2, f[0]), reverse=True)
    return found[0][1:] if found else (None, [], None)


def _key(group: dict[str, Any]) -> str:
    """El color va en la clave: si entretanto se ha vuelto a mirar, el mismo número ya no es el mismo grupo."""
    return f"{group['cluster']}-{teams.to_hex(group['rgb'])[1:]}"


def _alike(groups: list[dict[str, Any]], match: db.Row) -> bool:
    """En el vídeo no se distinguen los dos equipos: sus dos grupos son casi iguales, o hay uno solo con más gente que un equipo."""
    main = [g for g in groups if g["kind"] == "team"]
    if len(main) == 2:
        return teams.close(*(teams.to_hex(g["rgb"]) for g in main))
    return len(main) == 1 and main[0]["presence"] > 1.2 * (geometry.FORMATS.get(match["format"], {}).get("players") or 11)


def view(conn: sqlite3.Connection, match_id: str) -> dict[str, Any]:
    """`Shirts` de types.ts."""
    match = db.get(conn, "matches", match_id)
    kits, (source, groups, run) = teams.kits_of(conn, match), _seen(conn, match_id)
    found = teams.roles(groups, kits)
    says = teams.voted(conn, run, match) if run else {}
    if says and not kits.said and not found.mixed:      # sin camisetas dichas, el análisis se guía por los jugadores confirmados
        found = teams.Roles({k: s for k, t in says.items() for s in SIDES if match[f"{s}_team_id"] == t}, found.keepers, found.mixed)
    alike = (kits.said and kits.similar) or _alike(groups, match)
    out = {"source": source, "similar": alike, "confirmed": kits.said and (not alike or kits.guide is not None), "kits": match["kits"],
           "groups": [{"key": _key(g), "hex": teams.to_hex(g["rgb"]), "people": max(1, round(g["presence"])), "side": found.teams.get(g["cluster"]) or found.keepers.get(g["cluster"]),
                       "kind": "team" if g["cluster"] in found.teams else "goalkeeper" if g["cluster"] in found.keepers else g["kind"],
                       "samples": g["samples"] if "samples" in g else _from_tracks(conn, run, g["cluster"])}
                      for g in sorted(groups, key=lambda g: (g["kind"] != "team", -g["presence"]))]}
    last = next(iter(_last_jobs(conn, match_id)), None)
    if last and last["status"] in ("queued", "running"):
        return {"status": "running", "reason": None, **out}
    wrong = any(match[f"{found.teams[k]}_team_id"] != t for k, t in says.items() if k in found.teams)
    names = [(db.find(conn, "teams", match[f"{s}_team_id"]) or {}).get("name") or f"el equipo {x}" for s, x in zip(SIDES, ("local", "visitante"), strict=True)]
    reason = _reason(kits, groups, found, alike, wrong, names, (last["error"] or {}).get("message") if last and last["status"] == "error" else None)
    return {"status": "none" if not groups and not reason else "unclear" if reason else "ready", "reason": reason, **out}


def _reason(kits: teams.Kits, groups: list[dict[str, Any]], found: teams.Roles, alike: bool, wrong: bool, names: list[str], failure: str | None) -> str | None:
    """Por qué no está claro, y qué se puede hacer. None si no hay nada que decir."""
    if failure:
        return f"No se han podido mirar los colores. {failure}"
    if not groups:
        return None
    if alike and kits.guide is None:
        if kits.pointed:
            return "Ni con los jugadores que has señalado se distinguen bien las dos camisetas. Se quedan sin equipo hasta que digas quién es cada uno."
        return "Las dos camisetas se parecen demasiado para distinguirlas. Señala al menos dos jugadores de cada equipo."
    if wrong:
        return "Los jugadores que ya has confirmado van con la camiseta del otro equipo. Si están al revés, intercámbialas."
    if kits.said and not found.teams and not found.mixed:
        return "Las camisetas que has dicho no se parecen a las que se ven en el vídeo. Elígelas entre los grupos."
    if not kits.said and sum(g["kind"] == "team" for g in groups) < 2:
        return "No se ven dos equipos con colores claros. Elige las camisetas a mano, o vuelve a mirar cuando estén marcadas las partes."
    hidden = [(names[i], names[1 - i]) for i, side in enumerate(SIDES) if side not in found.keepers.values() and teams.close(kits.keepers[i], kits.shirts[1 - i])]
    return " ".join(f"El portero de {own} va del color de {rival} y por el color no se le separa. Hasta que digas en el vídeo quién es, cuenta como jugador de {rival}." for own, rival in hidden) or None


def _from_tracks(conn: sqlite3.Connection, run: db.Row, cluster: int) -> list[dict[str, Any]]:
    """Personas de un grupo del análisis: sus pistas más largas, a mitad de cada una."""
    rows = db.rows(conn, """SELECT id, asset_id, (t_start + t_end) / 2 AS t FROM tracks WHERE run_id=? AND cls<>'ball' AND excluded=0 AND json_extract(color,'$.cluster')=?
        ORDER BY t_end - t_start DESC, id LIMIT ?""", (run["id"], cluster, SHOWN))
    out = []
    for r in rows:
        s = smp.read_track(conn, r["id"], r["t"] - 1, r["t"] + 1)
        if len(s):
            k = int(np.abs(s["t"] - r["t"]).argmin())
            out.append({"asset_id": r["asset_id"], "t": float(s["t"][k]), "box": _box(s[k])})
    return out


# ── Decir cuál es cuál ───────────────────────────────────────────────────────────────────────


def confirm(conn: sqlite3.Connection, settings: Settings, match_id: str, said: dict[str, dict[str, str | None]], examples: list[dict[str, Any]] | None) -> dict[str, Any]:
    """Qué camiseta y qué portero son de cada lado. Lo que no se dice se queda como está, salvo el equipo que falte si solo queda un grupo para él."""
    groups = {_key(g): g for g in _seen(conn, match_id)[1]}
    chosen = {s: v["group"] for s, v in said.items() if v.get("group")}
    if any(k not in groups for k in chosen.values()):
        raise Conflict("camisetas_cambiadas", "Los colores se han vuelto a mirar y esos grupos ya no son los mismos. Elígelos otra vez.")
    if len(chosen) == 2 and len(set(chosen.values())) == 1 and not examples:
        raise AppError("misma_camiseta", "Un mismo grupo no puede ser los dos equipos. Si visten casi igual, señala al menos dos jugadores de cada uno.", status=422)
    kits = {s: {k: v for k, v in kit.items() if k != "examples"} for s, kit in _kits(conn, match_id).items()}
    for side, given in said.items():
        kits[side] |= {k: given[k] for k in ("shirt", "keeper") if k in given}
        if side in chosen:
            kits[side]["shirt"] = teams.to_hex(groups[chosen[side]]["rgb"])
    if examples is not None:
        colors = _colors_of(conn, settings, match_id, examples)
        for side in SIDES:
            kits[side]["examples"] = [{**{k: e[k] for k in ("asset_id", "t", "x", "y")}, "hex": c} for e, c in zip(examples, colors, strict=True) if e["side"] == side]
    _complete(kits, [teams.to_hex(g["rgb"]) for g in groups.values() if g["kind"] == "team"], {s for s, v in said.items() if v.get("group") or "shirt" in v})
    changed = set_kits(conn, match_id, kits)
    return {**view(conn, match_id), "proposals_changed": changed}


def swap(conn: sqlite3.Connection, match_id: str) -> dict[str, Any]:
    """Estaban al revés: cada camiseta, con su portero y sus ejemplos, pasa al otro lado. Ni equipos ni jugadores se mueven."""
    kits = _kits(conn, match_id)
    if not all(kits[s].get("shirt") for s in SIDES):        # aún no se había dicho ninguna: se le da la vuelta a lo que se está suponiendo
        shown = {g["side"]: g["hex"] for g in view(conn, match_id)["groups"] if g["kind"] == "team" and g["side"]}
        for side, usual in zip(SIDES, teams.declared(conn, match_id), strict=True):
            kits[side]["shirt"] = kits[side].get("shirt") or shown.get(side) or usual
        if not all(kits[s]["shirt"] for s in SIDES):
            raise Conflict("sin_camisetas", "Todavía no se sabe qué camiseta lleva cada equipo. Elígelas primero.")
    changed = set_kits(conn, match_id, {"home": kits["away"], "away": kits["home"]}, "Intercambiar las camisetas")
    return {**view(conn, match_id), "proposals_changed": changed}


def set_kits(conn: sqlite3.Connection, match_id: str, kits: dict[str, dict[str, Any]], label: str = "Confirmar las camisetas") -> int:
    """Guarda las camisetas del partido y recoloca lo ya analizado. Devuelve cuántas propuestas sin confirmar cambian de equipo.

    Los jugadores señalados siguen a las camisetas que separaban; si alguna de las dos es ahora otra, ya no dicen nada."""
    old = _kits(conn, match_id)
    kits = {s: dict(kits.get(s) or {}) for s in SIDES}
    if not any("examples" in k for k in kits.values()):
        for order in (SIDES[::-1], SIDES):
            if [kits[s].get("shirt") for s in SIDES] == [old[s].get("shirt") for s in order]:
                kits = {s: {**kits[s], "examples": old[o].get("examples")} for s, o in zip(SIDES, order, strict=True)}
    clean = {s: kept for s, k in kits.items() if (kept := {name: v for name, v in k.items() if v})}
    if clean == {s: k for s, k in old.items() if k}:
        return 0
    with journal.change(conn, match_id, label) as ch:
        ch.change_teams({"kits": clean})
    return resettle(conn, match_id)


def _kits(conn: sqlite3.Connection, match_id: str) -> dict[str, dict[str, Any]]:
    kits = db.get(conn, "matches", match_id)["kits"]
    return {s: {k: v for k, v in (kits.get(s) or {}).items() if v} for s in SIDES}


def _complete(kits: dict[str, dict[str, Any]], main: list[str], said: set[str]) -> None:
    """La camiseta del lado que no se ha dicho: el otro grupo de equipo o, si no lo hay, el color de los jugadores señalados."""
    for side, other in (SIDES, SIDES[::-1]):
        mine, his, shown = kits[side].get("shirt"), kits[other].get("shirt"), kits[side].get("examples")
        if side not in said and other in said and his in main and len(main) == 2 and mine in (None, his):
            kits[side]["shirt"] = main[1 - main.index(his)]
        elif shown and (not mine or mine == his):
            kits[side]["shirt"] = teams.to_hex([round(float(v)) for v in np.median([teams.from_hex(e["hex"]) for e in shown], axis=0)])


def _colors_of(conn: sqlite3.Connection, settings: Settings, match_id: str, examples: list[dict[str, Any]]) -> list[str]:
    """Camiseta de cada jugador señalado: la de su pista si ya está analizado y, si no, la que se ve en ese fotograma."""
    out: dict[int, str] = {}
    pending: dict[tuple[str, float], list[int]] = {}
    for i, e in enumerate(examples):
        if db.get(conn, "video_assets", e["asset_id"])["match_id"] != match_id:
            raise AppError("video_de_otro_partido", "Ese vídeo es de otro partido.", {"asset_id": e["asset_id"]}, status=422)
        track = identity.pick(conn, e["asset_id"], e["t"], e["x"], e["y"])["track"]
        if track and track["cls"] != "ball" and track["color"]:
            out[i] = teams.to_hex(track["color"]["rgb"])
        else:
            pending.setdefault((e["asset_id"], e["t"]), []).append(i)
    if pending:
        config = profiles.resolve(profiles.default(settings), {"ball": False})
        detector = profiles.build_detector(config, settings)
    for (asset_id, t), those in pending.items():
        asset = db.get(conn, "video_assets", asset_id)
        with FrameReader(source_path(asset, settings), asset, max_width=config["max_width"]) as reader:
            frame = reader.at(t)
        found = detector.detect(frame.img) if frame else smp.empty(smp.DETECTION)
        for i in those:
            color = _color_at(frame.img, found[found["cls"] != smp.BALL], detector.grass, examples[i]["x"], examples[i]["y"]) if frame else None
            if color is None:
                raise AppError("nadie_ahi", "No se ve bien a nadie donde has señalado. Pulsa en el pecho del jugador, o elige un momento en que se le vea mejor.",
                               {"asset_id": asset_id, "t": t}, status=422)
            out[i] = teams.to_hex(teams.lab_to_rgb(color))
    return [out[i] for i in range(len(examples))]


def _color_at(img: np.ndarray, people: np.ndarray, grass: Any, x: float, y: float) -> np.ndarray | None:
    """Color Lab de la camiseta de quien está en ese punto. None si ahí solo hay césped, o ni siquiera es el campo."""
    on = people[(people["x"] <= x) & (x <= people["x"] + people["w"]) & (people["y"] <= y) & (y <= people["y"] + people["h"])]
    if len(on):
        who = on[[np.argmin(np.hypot(on["x"] + on["w"] / 2 - x, on["y"] + on["h"] / 2 - y))]]
    else:       # el detector no lo ha visto: se mira el pecho de alguien de la altura de los demás, con el clic en el centro
        h = float(np.median(people["h"])) if len(people) else .08
        w = .4 * h * img.shape[0] / img.shape[1]
        who = np.zeros(1, smp.DETECTION)
        who["x"], who["y"], who["w"], who["h"] = max(0.0, x - w / 2), max(0.0, y - .34 * h), w, h
        foot = min(img.shape[0] - 1, int((y + .66 * h) * img.shape[0])), min(img.shape[1] - 1, int(x * img.shape[1]))
        if grass is None or grass.region is None or not grass.region[foot]:
            return None
    color = teams.torso_colors(img, who, grass)[0]
    return None if np.isnan(color).any() else color


# ── Recolocar lo analizado ───────────────────────────────────────────────────────────────────


def resettle(conn: sqlite3.Connection, match_id: str) -> int:
    """Pasa a lo ya analizado las camisetas que valen ahora. Devuelve cuántas propuestas sin confirmar cambian de equipo.

    Si los dos equipos solo cambian de lado, las propuestas son las mismas con el equipo contrario. Si cambia quién va con quién,
    además pueden sobrar o faltar jugadas: se vuelven a buscar en segundo plano donde ya se habían pedido."""
    match, changed = db.get(conn, "matches", match_id), 0
    flips = {(match["home_team_id"], match["away_team_id"]), (match["away_team_id"], match["home_team_id"]), (None, None)}
    for run in _runs(conn, match_id):
        with db.tx(conn):
            before = _track_teams(conn, run["id"])
            teams.remap(conn, run["id"])
            after = _track_teams(conn, run["id"])
            moves = {(before[k][0], after[k][0]) for k in after}
            if before != after:
                changed += _move_events(conn, run["asset_id"], paths.player_teams(conn, match_id), after)
                if moves <= flips:
                    _flip_control(conn, run["asset_id"], match)
                else:
                    _search_again(conn, run["asset_id"], match_id)
        identity.refresh(conn, run["asset_id"])
    locations.refresh(conn, match_id)
    return changed


def _track_teams(conn: sqlite3.Connection, run_id: str) -> dict[str, tuple[str | None, float]]:
    """{pista: (equipo, seguridad)} de las personas de un análisis."""
    return {r["id"]: (r["team_id"], r["team_conf"] or 0.0) for r in db.rows(conn, "SELECT id, team_id, team_conf FROM tracks WHERE run_id=? AND cls<>'ball'", (run_id,))}


def _move_events(conn: sqlite3.Connection, asset_id: str, known: dict[str, str], tracks: dict[str, tuple[str | None, float]]) -> int:
    """El equipo de las jugadas sin revisar, también las dejadas para luego, por su pista. Si se sabe quién la hizo, manda su equipo y no su camiseta."""
    moved = 0
    for e in db.rows(conn, "SELECT id, player_id, team_id, evidence FROM events WHERE asset_id=? AND source='auto' AND review_status IN ('proposed','deferred')", (asset_id,)):
        track = tracks.get((e["evidence"] or {}).get("track_id"))
        if track is None or known.get(e["player_id"]):
            continue
        team = track[0] if track[1] >= MIN_TEAM_CONF else None
        if team != e["team_id"]:
            db.update(conn, "events", e["id"], {"team_id": team})
            moved += 1
    return moved


def _flip_control(conn: sqlite3.Connection, asset_id: str, match: db.Row) -> None:
    conn.execute("""UPDATE control_intervals SET team_id=CASE team_id WHEN :h THEN :a ELSE :h END
        WHERE asset_id=:v AND source='auto' AND review_status='proposed' AND player_id IS NULL AND team_id IN (:h,:a)""",
                 {"h": match["home_team_id"], "a": match["away_team_id"], "v": asset_id})


def _search_again(conn: sqlite3.Connection, asset_id: str, match_id: str) -> None:
    run = db.one(conn, "SELECT t_start, t_end FROM analysis_runs WHERE asset_id=? AND kind='proposals' AND is_active=1", (asset_id,))
    if run is None:
        return
    payload = {"asset_id": asset_id, "t_start": run["t_start"], "t_end": run["t_end"]}
    waiting = db.rows(conn, "SELECT payload FROM jobs WHERE kind='proposals' AND asset_id=? AND status='queued'", (asset_id,))
    if payload not in [w["payload"] for w in waiting]:      # una que ya está en marcha usa los equipos de antes: no vale
        core.enqueue(conn, "proposals", payload, match_id=match_id, asset_id=asset_id)
