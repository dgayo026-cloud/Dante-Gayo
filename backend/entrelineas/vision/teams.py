"""Equipos por color de camiseta. Nunca fuerza: si dos colores se parecen, la pista se queda sin equipo.

1. `torso_colors`: color Lab de la camiseta de cada detección, sin césped.
2. `classify`: agrupa los colores de las pistas de un análisis. Los equipos son los dos grupos que encajan con los colores
   declarados; si no los hay, los dos con más gente a la vez, sin contar a quien no se mueve del sitio. Los sueltos son árbitro o portero según si se mueven entre los demás o en un extremo.
3. `remap`: qué grupo es cada equipo del partido, por lo que haya dicho la persona o por el color declarado. Si no se puede
   saber, queda pendiente: el grupo y su color se guardan en `tracks.color` y `team_id` es NULL.

`tracks.team_conf`: 1 = lo dijo la persona; por debajo, seguridad de que la pista es de su grupo de color (aunque aún no se sepa
qué equipo es ese grupo); NULL = sin grupo de equipo claro.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from .. import db, journal
from .detect import Grass

# La claridad pesa menos que el tono: medio campo al sol y medio a la sombra no hacen dos equipos.
_WEIGHTS = np.array([.6, 1.0, 1.0])
SAME_AS_GRASS = 20.0         # más cerca que esto del césped de al lado, el píxel es césped y no camiseta
SAME_COLOR = 18.0            # por debajo, dos camisetas no se distinguen con fiabilidad en píxeles tan pequeños
_REACH = 26.0                # radio de un grupo
_MIN_MARGIN = .3             # ventaja mínima sobre el segundo grupo para asignar
_TEAM_PRESENCE = 2.0         # jugadores a la vez, de media, para que un grupo sea un equipo
SEVERAL = 1.2                # personas a la vez, de media, a partir de las que un grupo no puede ser un árbitro ni un portero
PLANTED_WEIGHT = .1          # lo que cuenta quien no se mueve del sitio al buscar los dos equipos: un banquillo lleno abulta más que un equipo


def torso_colors(img: np.ndarray, detections: np.ndarray, grass: Grass | None) -> np.ndarray:
    """Mediana Lab de la zona de la camiseta (n, 3). NaN donde casi todo es césped o la caja es demasiado pequeña."""
    h, w = img.shape[:2]
    out = np.full((len(detections), 3), np.nan)
    for i, d in enumerate(detections):
        x0, x1 = (d["x"] + .28 * d["w"]) * w, (d["x"] + .72 * d["w"]) * w
        y0, y1 = (d["y"] + .20 * d["h"]) * h, (d["y"] + .48 * d["h"]) * h
        a, b, c, e = int(y0), int(np.ceil(y1)), int(x0), int(np.ceil(x1))
        patch = img[a:b, c:e]
        if patch.shape[0] < 2 or patch.shape[1] < 2:
            continue
        lab = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(float)
        if grass is not None:
            like = grass.mask[a:b, c:e].reshape(-1) > 0
            if like.any() and (near := _grass_around(img, grass, d)) is not None:
                # La máscara va por tono, y una camiseta amarilla o verde lima también cae ahí: además tiene que parecerse al césped de al lado.
                like &= distance(lab, near) < SAME_AS_GRASS
            if like.mean() > .7:
                continue
            lab = lab[~like]
        out[i] = np.median(lab, axis=0)
    return out


def _grass_around(img: np.ndarray, grass: Grass, d: np.ndarray) -> np.ndarray | None:
    """Color Lab del césped a los lados de la caja, con la luz que hay ahí. None si no hay césped."""
    h, w = img.shape[:2]
    a, b = int(max(0, d["y"] * h)), int(min(h, (d["y"] + 1.1 * d["h"]) * h))
    parts = []
    for x0, x1 in ((d["x"] - .8 * d["w"], d["x"] - .1 * d["w"]), (d["x"] + 1.1 * d["w"], d["x"] + 1.8 * d["w"])):
        c, e = int(max(0, x0 * w)), int(min(w, x1 * w))
        if e > c:
            parts.append(img[a:b, c:e][grass.mask[a:b, c:e] > 0])
    px = np.concatenate(parts) if parts else np.zeros((0, 3), np.uint8)
    if len(px) < 12:
        return None
    return np.median(cv2.cvtColor(px.reshape(1, -1, 3), cv2.COLOR_BGR2LAB)[0].astype(float), axis=0)


def distance(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.linalg.norm((np.asarray(a, float) - np.asarray(b, float)) * _WEIGHTS, axis=-1)


def lab_to_rgb(lab: np.ndarray) -> list[int]:
    px = np.clip(np.round(lab), 0, 255).astype(np.uint8).reshape(1, 1, 3)
    return [int(v) for v in cv2.cvtColor(px, cv2.COLOR_LAB2RGB)[0, 0]]


def rgb_to_lab(rgb: list[int] | tuple[int, ...]) -> np.ndarray:
    return cv2.cvtColor(np.array(rgb, np.uint8).reshape(1, 1, 3), cv2.COLOR_RGB2LAB)[0, 0].astype(float)


@dataclass
class TrackColor:
    """Resumen de una pista para agrupar."""

    color: np.ndarray | None      # Lab mediano; None si no se vio bien
    seconds: float
    extreme: float                # fracción del tiempo en que es quien está más a la izquierda o a la derecha
    planted: bool = False         # no se mueve del sitio: banquillo, público, o un jugador con el juego parado


@dataclass
class Label:
    cls: str                      # player|goalkeeper|referee|person
    cluster: int | None
    team: int | None              # 0 o 1: cuál de los dos grupos de equipo
    conf: float | None


def _modes(colors: np.ndarray, weight: np.ndarray) -> np.ndarray:
    """Centros de los grupos, del más pesado al menos. Búsqueda de modas: no hay que decir cuántos hay."""
    # Se agrupa por cubos antes: un partido entero tiene miles de pistas y pocas decenas de colores.
    keys, inverse = np.unique(np.round(colors / 4).astype(int), axis=0, return_inverse=True)
    w = np.bincount(inverse.ravel(), weight)
    pts = np.stack([np.bincount(inverse.ravel(), weight * colors[:, k]) for k in range(3)], 1) / w[:, None]
    left, centers = np.ones(len(keys), bool), []
    while left.any() and len(centers) < 8:
        d = distance(pts[left][:, None], pts[left][None])
        density = (np.exp(-(d / 9) ** 2) * w[left]).sum(1)
        center = pts[left][density.argmax()]
        for _ in range(5):
            near = left & (distance(pts, center) < _REACH * .6)
            center = np.average(pts[near], axis=0, weights=w[near])
        taken = left & (distance(pts, center) < _REACH)
        if w[taken].sum() < .01 * w.sum():
            break
        centers.append(center)
        left &= ~taken
    return np.array(centers).reshape(-1, 3)


def classify(tracks: list[TrackColor], analysed_s: float, kits: tuple[str | None, str | None] = (None, None)) -> tuple[list[Label], list[dict[str, Any]]]:
    """Etiqueta de cada pista y descripción de los grupos: [{cluster, rgb, presence, kind}], el índice es `cluster`.

    `kits`: color declarado de cada equipo, si se sabe. Si dos de los grupos vistos encajan con ellos, los equipos son esos."""
    seen = np.array([t.color is not None for t in tracks], bool)
    if seen.sum() < 2 or analysed_s <= 0:
        return [Label("person", None, None, None)] * len(tracks), []
    colors = np.stack([t.color for t in tracks if t.color is not None])
    extreme = np.array([t.extreme for t in tracks if t.color is not None])
    everyone = np.array([t.seconds for t in tracks if t.color is not None])
    playing = everyone * np.where([t.planted for t in tracks if t.color is not None], PLANTED_WEIGHT, 1.0)
    labels, groups = _classify(tracks, colors, playing, extreme, analysed_s, kits)
    if sum(g["kind"] == "team" for g in groups) < 2 and (playing < everyone).any():
        labels, groups = _classify(tracks, colors, everyone, extreme, analysed_s, kits)     # un rato con todos parados
    return labels, groups


def _classify(tracks: list[TrackColor], colors: np.ndarray, seconds: np.ndarray, extreme: np.ndarray, analysed_s: float,
              kits: tuple[str | None, str | None]) -> tuple[list[Label], list[dict[str, Any]]]:
    nobody = Label("person", None, None, None)
    centers = _modes(colors, np.maximum(seconds, .05))
    d = np.stack([distance(colors, c) for c in centers], 1)
    own = d.argmin(1)
    presence = np.bincount(own, seconds, len(centers)) / analysed_s
    centers, d, own, presence = _join_shades(centers, d, own, presence, kits)
    teams = [k for k in _pair(centers, presence, kits) if presence[k] >= _TEAM_PRESENCE]
    # Dos «equipos» casi del mismo color son uno mal partido, o dos que no sé separar: en ambos casos no se asigna equipo.
    separable = len(teams) == 2 and distance(centers[teams[0]], centers[teams[1]]) >= SAME_COLOR

    kinds = []
    for k in range(len(centers)):
        if k in teams:
            kinds.append("team")
        elif presence[k] <= 1.6 and (own == k).any():
            edge = float(np.average(extreme[own == k], weights=np.maximum(seconds[own == k], .05)))
            kinds.append("goalkeeper" if edge > .55 else "referee" if edge < .3 else "other")
        else:
            kinds.append("other")
    # Árbitro y asistentes visten igual, así que solo un grupo puede serlo: el que más se ve y menos se parece a los equipos.
    # Los demás (un portero que sale poco, una mezcla de dos cajas) se quedan en «persona» y los decide quien mira.
    referees = [k for k, kind in enumerate(kinds) if kind == "referee"]
    clarity = {k: presence[k] * min((float(distance(centers[k], centers[j])) for j in teams), default=1.0) for k in referees}
    for k in referees:
        if clarity[k] < max(clarity.values()):
            kinds[k] = "other"
    groups = [{"cluster": k, "rgb": lab_to_rgb(c), "presence": round(float(presence[k]), 2), "kind": kinds[k]} for k, c in enumerate(centers)]

    labels, i = [], 0
    for t in tracks:
        if t.color is None:
            labels.append(nobody)
            continue
        k, near = int(own[i]), np.sort(d[i])
        margin = float((near[1] - near[0]) / (near[1] + near[0] + 1e-6)) if len(near) > 1 else 1.0
        conf = round(margin * float(np.exp(-(near[0] / (1.6 * _REACH)) ** 2)), 3)
        i += 1
        if margin < _MIN_MARGIN or near[0] > 1.6 * _REACH:
            labels.append(Label("person", None, None, None))
        elif kinds[k] == "team":
            labels.append(Label("player", k, teams.index(k) if separable else None, conf if separable else None))
        elif kinds[k] in ("goalkeeper", "referee"):
            labels.append(Label(kinds[k], k, None, None))
        else:
            labels.append(Label("person", k, None, None))
    return labels, groups


def _pair(centers: np.ndarray, presence: np.ndarray, kits: tuple[str | None, str | None]) -> list[int]:
    """Los dos grupos que pueden ser los equipos, del más presente al menos. Son los dos que más se ven, salvo que se hayan
    declarado los dos colores y haya un grupo para cada uno: entonces, esos."""
    order = [int(k) for k in np.argsort(-presence)]
    wanted = [_hex_to_lab(v) for v in kits]
    if all(v is not None for v in wanted):
        fits = [[k for k in order if presence[k] >= _TEAM_PRESENCE and _same_shirt(centers[k], v)] for v in wanted]
        if fits[0] and fits[1] and fits[0][0] != fits[1][0]:
            return sorted((fits[0][0], fits[1][0]), key=lambda k: -presence[k])
    return order[:2]


def _same_shirt(seen: np.ndarray, declared: np.ndarray) -> bool:
    """Un color visto de lejos sale más apagado y más oscuro o claro que el declarado, pero conserva el tono."""
    a, b = seen[1:] - 128, declared[1:] - 128
    if np.hypot(*b) < 20:                       # blanco, negro o gris: manda la claridad
        return bool(np.hypot(*a) < 20 and abs(seen[0] - declared[0]) < 80)
    return bool(np.hypot(*a) > 10 and _turn(np.arctan2(a[1], a[0]), np.arctan2(b[1], b[0])) < 35)


def _join_shades(centers: np.ndarray, d: np.ndarray, own: np.ndarray, presence: np.ndarray,
                 kits: tuple[str | None, str | None]) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Junta a cada equipo los grupos de su mismo tono con otra luz: un peto a la sombra, o visto de lado con la manga.

    Un grupo con más de una persona a la vez no es el árbitro ni un portero, así que si es del tono de un equipo es ese equipo. Uno
    más pequeño solo se junta al equipo que sale claramente más corto que el otro: así un portero de tono parecido no completa a nadie."""
    shades = [[c] for c in centers]                 # todos los tonos ya juntados en cada grupo
    while len(centers) > 2:
        pair = _pair(centers, presence, kits)
        if presence[pair[1]] < _TEAM_PRESENCE:
            break
        hue = np.arctan2(centers[:, 2] - 128, centers[:, 1] - 128)
        chroma = np.hypot(centers[:, 1] - 128, centers[:, 2] - 128)
        options = []
        for team, other in (pair, pair[::-1]):
            near = distance(np.stack(shades[team])[:, None], centers[None]).min(0)
            total = presence + presence[team]
            same_tone = (chroma > 15) & (_turn(hue, hue[team]) < 25) & (near < 45)
            short = (presence[team] < .75 * presence[other]) & (total < 1.3 * presence[other]) & (near < .6 * distance(centers, centers[other]))
            rival_apart = chroma[team] > 15 and (chroma[other] < 15 or _turn(hue[other], hue[team]) > 60)
            ok = same_tone & (short | (rival_apart & (presence > SEVERAL) & (total < 11)))
            ok[pair] = False
            options += [(float(near[k]), team, int(k)) for k in np.flatnonzero(ok)]
        if not options:
            break
        _, team, k = min(options)
        d[:, team] = np.minimum(d[:, team], d[:, k])
        own = np.where(own == k, team, own)
        presence[team] += presence[k]
        shades[team].extend(shades[k])
        del shades[k]
        own = own - (own > k)
        centers, d, presence = np.delete(centers, k, 0), np.delete(d, k, 1), np.delete(presence, k)
    return centers, d, own, presence


def _turn(a: np.ndarray, b: float) -> np.ndarray:
    """Grados entre dos tonos."""
    return np.degrees(np.abs((a - b + np.pi) % (2 * np.pi) - np.pi))


def _hex_to_lab(value: str | None) -> np.ndarray | None:
    v = (value or "").lstrip("#")
    if len(v) != 6:
        return None
    try:
        return rgb_to_lab([int(v[i:i + 2], 16) for i in (0, 2, 4)])
    except ValueError:
        return None


def match_teams(groups: list[dict[str, Any]], home: str | None, away: str | None) -> dict[int, str]:
    """{cluster: 'home'|'away'} por color declarado. Vacío si falta un color o la asignación no está clara."""
    mine = [g for g in groups if g["kind"] == "team"]
    targets = {"home": _hex_to_lab(home), "away": _hex_to_lab(away)}
    if len(mine) != 2 or all(v is None for v in targets.values()):
        return {}
    a, b = (rgb_to_lab(g["rgb"]) for g in mine)
    if all(v is not None for v in targets.values()):
        # El tono aguanta donde la distancia no: con el sol de cara, el rojo sale rosa pálido. Solo si encaja en un sentido y no en el otro.
        same = [[_same_shirt(x, targets[side]) for side in ("home", "away")] for x in (a, b)]
        fits = same[0][0] and same[1][1], same[0][1] and same[1][0]
        if fits[0] != fits[1]:
            sides = ("home", "away") if fits[0] else ("away", "home")
            return {mine[0]["cluster"]: sides[0], mine[1]["cluster"]: sides[1]}

    def cost(x: np.ndarray, side: str) -> float:
        return 40.0 if targets[side] is None else float(distance(x, targets[side]))   # sin declarar: ni a favor ni en contra

    straight, crossed = cost(a, "home") + cost(b, "away"), cost(a, "away") + cost(b, "home")
    if abs(straight - crossed) < 15:
        return {}
    if min(straight, crossed) > 110:
        # De noche o a contraluz los dos colores se apagan a la vez, pero uno sigue estando al mismo lado del otro. Si ni eso
        # coincide, no son las camisetas declaradas.
        if any(v is None for v in targets.values()) or not _same_direction(a - b, targets["home"] - targets["away"], straight < crossed):
            return {}
    sides = ("home", "away") if straight < crossed else ("away", "home")
    return {mine[0]["cluster"]: sides[0], mine[1]["cluster"]: sides[1]}


def _same_direction(seen: np.ndarray, declared: np.ndarray, straight: bool) -> bool:
    u, v = seen * _WEIGHTS * (1 if straight else -1), declared * _WEIGHTS
    return float(np.linalg.norm(v)) >= 2 * SAME_COLOR and float(u @ v / (np.linalg.norm(u) * np.linalg.norm(v) + 1e-6)) >= .9


def _decide(votes: dict[int, dict[str, float]], declared: dict[int, str], clusters: list[int], teams: list[str]) -> dict[int, str]:
    """Qué equipo es cada uno de los dos grupos. Solo cuentan los segundos que la persona ha asociado, no la pista entera.

    Se compara el reparto completo (A-B frente a B-A): así una pista contaminada, que hace votar a los dos grupos por el
    mismo equipo, pesa lo que duran sus segundos y no deja a todo el análisis sin equipos."""
    if not votes or len(clusters) != 2 or not teams:
        return declared
    a, b = clusters
    if len(set(teams)) == 1:            # el rival no está declarado: solo se puede decir cuál es el nuestro
        ours = [votes.get(k, {}).get(teams[0], 0.0) for k in clusters]
        return {clusters[ours.index(max(ours))]: teams[0]} if max(ours) > 2 * min(ours) else declared
    straight = {a: teams[0], b: teams[1]}
    crossed = {a: teams[1], b: teams[0]}
    backing = [sum(votes.get(k, {}).get(t, 0.0) for k, t in m.items()) for m in (straight, crossed)]
    if max(backing) > 2 * min(backing):
        return straight if backing[0] > backing[1] else crossed
    return declared         # lo dicho a mano no lo aclara: queda el color declarado o, sin él, preguntar


def families(stats: dict[str, Any]) -> list[list[dict[str, Any]]]:
    """Los grupos de color del análisis y, aparte, los de cada análisis anterior del que conserva pistas. Sus números no se repiten."""
    return [stats.get("groups") or [], *(stats.get("inherited_groups") or [])]


def _votes(rows: list[db.Row], groups: list[dict[str, Any]], sides: dict[str, str | None]) -> dict[int, dict[str, float]]:
    """{grupo: {equipo: segundos}} según lo que ha dicho la persona, por parecido de color: sirve para pistas de cualquier análisis."""
    votes: dict[int, dict[str, float]] = {}
    for r in rows:
        team = r["team_id"] if r["team_conf"] == 1.0 else r["player_team"]
        if not r["color"] or team not in sides.values() or len(groups) != 2:
            continue
        lab = rgb_to_lab(r["color"]["rgb"])
        d = {g["cluster"]: float(distance(lab, rgb_to_lab(g["rgb"]))) for g in groups}
        k = min(d, key=d.get)
        if d[k] < SAME_COLOR and max(d.values()) - d[k] > SAME_COLOR / 2:
            votes.setdefault(k, {}).setdefault(team, 0.0)
            votes[k][team] += r["s"]
    return votes


def declared(conn: sqlite3.Connection, match_id: str) -> tuple[str | None, str | None]:
    """Color de camiseta declarado del equipo local y del visitante."""
    match = db.get(conn, "matches", match_id)
    home, away = ((db.find(conn, "teams", tid) or {}).get("color_primary") if tid else None for tid in (match["home_team_id"], match["away_team_id"]))
    return home, away


def remap(conn: sqlite3.Connection, run_id: str) -> dict[int, str]:
    """Asigna los grupos de color de un análisis a los equipos del partido y lo guarda en sus pistas.

    Manda lo que haya dicho la persona (equipo puesto a mano en una pista, o jugador confirmado); si no, el color declarado.
    Se puede repetir cuando cambie cualquiera de las dos cosas: no toca las pistas con equipo puesto a mano. Las pistas que vienen
    de un análisis anterior se deciden con los grupos de aquel: el número de grupo cambia de un análisis a otro."""
    run = db.get(conn, "analysis_runs", run_id)
    match = db.get(conn, "matches", run["match_id"])
    sides = {s: match[f"{s}_team_id"] for s in ("home", "away")}
    home, away = declared(conn, match["id"])
    said = db.rows(conn, """SELECT t.color, CASE WHEN t.team_conf=1.0 THEN t.t_end - t.t_start ELSE min(l.t_end, t.t_end) - max(l.t_start, t.t_start) END AS s, t.team_id, t.team_conf, coalesce(p.team_id, j.team_id) AS player_team FROM tracks t
            LEFT JOIN identity_links l ON l.track_id=t.id AND l.status='confirmed'
            LEFT JOIN players j ON j.id=l.player_id
            LEFT JOIN participations p ON p.match_id=t.match_id AND p.player_id=l.player_id
            WHERE t.asset_id=? AND t.cls='player' AND (t.team_conf=1.0 OR l.id IS NOT NULL)""", (run["asset_id"],))
    mapping: dict[int, str] = {}
    for groups in families(run["stats"]):
        teams = [g for g in groups if g["kind"] == "team"]
        by_color = {k: sides[s] for k, s in match_teams(groups, home, away).items() if sides[s]}
        mapping |= _decide(_votes(said, teams, sides), by_color, [g["cluster"] for g in teams], [t for t in sides.values() if t])

    with db.tx(conn):
        moved = [(team, r["id"]) for r in db.rows(conn, "SELECT id, color, team_id FROM tracks WHERE run_id=? AND cls='player' AND team_conf<1.0", (run_id,))
                 if (team := mapping.get(r["color"]["cluster"])) != r["team_id"]]
        if moved:       # la estructura del equipo y el rival más cercano salen de aquí: lo ya calculado deja de valer
            conn.executemany("UPDATE tracks SET team_id=? WHERE id=?", moved)
            journal.bump(conn, match["id"])
    return mapping
