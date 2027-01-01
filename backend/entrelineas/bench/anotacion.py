"""Anotación de un vídeo propio: leerla, decir qué le falta y crear una vacía. La guía de cada campo está en docs/BENCHMARK.md.

Los instantes son segundos del archivo de vídeo o «min:s» («12:03,4»). Las medidas de la imagen, píxeles del vídeo original ya derecho.
Las jugadas se escriben a mano en `eventos` o se etiquetan en la aplicación y se pone ahí el nombre del JSON que exporta.
Un fotograma con `personas: null` está sin anotar y no cuenta; con `[]` afirma que no se ve a nadie.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .. import intervals
from ..domain import exchange
from ..domain.text import fold
from ..errors import AppError
from ..intervals import EPS, Interval

SCHEMA, VERSION = "entrelineas-anotacion", 1
CLASSES = {"reception": "Recepción", "pass": "Pase", "loss": "Pérdida", "recovery": "Recuperación", "shot": "Tiro"}
SIDES = ("local", "visitante")
SPLITS = ("desarrollo", "reservado")
BALL = ("visto", "no_visible", "dudoso")
MODES = ("manual", "asistido")
MAX_SHOWN = 40
TOO_LONG_S = 1e7           # ningún vídeo dura 115 días: es una errata
COUNTED = ("confirmed", "corrected")       # de un archivo de la aplicación solo valen las jugadas que alguien dio por buenas
_BASE = json.loads((Path(exchange.__file__).parent / "taxonomy_base.json").read_text(encoding="utf-8"))
_TYPES = {fold(x): t for t, name in CLASSES.items() for x in (t, name)}
_OUTCOMES = {t["id"]: {fold(x): o for o in t["outcomes"] for x in (o, _BASE["outcomes"][o])} for t in _BASE["types"] if t["id"] in CLASSES}


@dataclass
class Stretch:
    name: str
    a: float
    b: float


@dataclass
class Play:
    type: str
    t: float
    outcome: str | None = None
    side: str | None = None
    number: int | None = None


@dataclass
class Person:
    box: tuple[float, float, float, float]       # x0, y0, x1, y1
    side: str | None
    number: int | None
    who: str | None                              # quién es: `persona`, o equipo y dorsal; None si no se sabe


@dataclass
class Still:
    t: float
    people: list[Person]
    aside: list[tuple[float, float, float, float]]
    ball: str
    ball_xy: tuple[float, float] | None

    def note(self) -> dict[str, Any]:
        """La forma que entiende `real.score_frame`."""
        return {"personas": [[*p.box, p.side] for p in self.people], "no_cuentan": [list(b) for b in self.aside], "balon": {"estado": self.ball, "xy": self.ball_xy}}


@dataclass
class Pass:
    """Una pasada de trabajo sobre un tramo: a mano, o revisando lo que propone la aplicación."""

    mode: str
    stretch: Stretch
    order: int | None
    minutes: float
    clicks: int | None
    compute_min: float | None
    plays: list[Play] | None


@dataclass
class Annotation:
    id: str
    video: dict[str, Any]
    split: str
    teams: dict[str, tuple[str, str]]
    stretches: list[Stretch]
    hidden: list[Interval] = field(default_factory=list)
    plays: list[Play] = field(default_factory=list)
    stills: list[Still] = field(default_factory=list)
    blank_stills: int = 0
    jumps: list[tuple[float, str]] = field(default_factory=list)       # instante y perfil
    passes: list[Pass] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def observable(self, s: Stretch) -> list[Interval]:
        return intervals.subtract([(s.a, s.b)], self.hidden)

    def holds(self, s: Stretch, t: float) -> bool:
        """¿Es de ese tramo? Si otro empieza justo donde acaba, ese instante es del segundo: nada cuenta en los dos."""
        return s.a - EPS <= t <= s.b + EPS and not any(s.a < o.a <= t + EPS for o in self.stretches)


def seconds(value: Any) -> float | None:
    """Segundos de un número, «754,2», «12:34,2» o «1:12:34». None si no es un instante."""
    if isinstance(value, int | float) and not isinstance(value, bool):
        return float(value) if 0 <= value < TOO_LONG_S else None
    if not isinstance(value, str) or not re.fullmatch(r"\d+([:]\d{1,2}){0,2}([.,]\d+)?", value.strip()):
        return None
    parts = [float(x) for x in value.strip().replace(",", ".").split(":")]
    if any(x >= 60 for x in parts[1:]):
        return None
    t = sum(x * 60 ** i for i, x in enumerate(reversed(parts)))
    return t if t < TOO_LONG_S else None


def clock(t: float) -> str:
    whole, rest = divmod(round(t * 10), 10)
    return f"{whole // 60}:{whole % 60:02d}" + (f",{rest}" if rest else "")


# ── Leer y comprobar ─────────────────────────────────────────────────────────────────────────


def load(path: Path, video: dict[str, Any] | None = None) -> Annotation:
    """La anotación, o un error con todo lo que hay que arreglar. `video`: lo que se sabe del archivo (duration_s, width, height, sha256)."""
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as exc:
        raise AppError("anotacion_no_encontrada", f"No encuentro la anotación {path}.") from exc
    except json.JSONDecodeError as exc:
        raise AppError("anotacion_no_valida", f"La anotación no es un JSON válido: error en la línea {exc.lineno}, columna {exc.colno}.") from exc
    except UnicodeDecodeError as exc:
        raise AppError("anotacion_no_valida", "La anotación no está guardada como texto UTF-8.") from exc
    reader = _Reader(path, video)
    note = reader.read(data)
    if reader.errors:
        shown = reader.errors[:MAX_SHOWN]
        more = f"\n… y {len(reader.errors) - len(shown)} más." if len(reader.errors) > len(shown) else ""
        n = len(reader.errors)
        raise AppError("anotacion_no_valida", f"La anotación tiene {n} {'cosa' if n == 1 else 'cosas'} por arreglar:\n" + "\n".join(f"- {e}" for e in shown) + more, reader.errors)
    return note


class _Reader:
    def __init__(self, path: Path, video: dict[str, Any] | None):
        self.path, self.file, self.errors = path, video or {}, []
        self.stretches: list[Stretch] = []
        self.hidden: list[Interval] = []
        self.size: tuple[float, float] | None = None
        self.end: float | None = None
        self.notes: list[str] = []

    def bad(self, where: str, text: str) -> None:
        self.errors.append(f"{where}: {text}")

    # ── Piezas ──

    def rows(self, data: dict[str, Any], key: str, required: bool = False) -> Iterable[tuple[str, dict[str, Any]]]:
        value = data.get(key)
        if value is None or value == []:
            if required:
                self.bad(key, "falta. Hace falta al menos uno.")
            return
        if not isinstance(value, list):
            self.bad(key, "tiene que ser una lista.")
            return
        for i, item in enumerate(value, start=1):
            if isinstance(item, dict):
                yield f"{key}, n.º {i}", item
            else:
                self.bad(f"{key}, n.º {i}", "tiene que ser un objeto entre llaves.")

    def time(self, where: str, item: dict[str, Any], key: str) -> float | None:
        if item.get(key) is None:
            self.bad(where, f"falta «{key}».")
            return None
        t = seconds(item[key])
        if t is None:
            self.bad(where, f"«{key}» no es un instante: {item[key]!r}. Escribe segundos (754.2) o minutos y segundos (\"12:34,2\").")
        elif self.end and t > self.end + .05:
            self.bad(where, f"«{key}» es {clock(t)} y el vídeo acaba en {clock(self.end)}.")
            return None
        return t

    def span(self, where: str, item: dict[str, Any]) -> Interval | None:
        a, b = self.time(where, item, "desde"), self.time(where, item, "hasta")
        if a is None or b is None:
            return None
        if b <= a:
            self.bad(where, f"acaba ({clock(b)}) antes de empezar ({clock(a)}).")
            return None
        return a, b

    def choice(self, where: str, item: dict[str, Any], key: str, options: Iterable[str], required: bool = True) -> str | None:
        value = item.get(key)
        if value is None:
            if required:
                self.bad(where, f"falta «{key}»: {' o '.join(options)}.")
            return None
        if not isinstance(value, str) or value not in options:
            self.bad(where, f"«{key}» es {value!r} y tiene que ser {' o '.join(options)}.")
            return None
        return value

    def number(self, where: str, item: dict[str, Any], key: str, low: float, high: float, whole: bool = True) -> float | None:
        value = item.get(key)
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, int | float) or not low <= value <= high or (whole and value != int(value)):
            self.bad(where, f"«{key}» es {value!r} y tiene que ser un número{' entero' if whole else ''} de {low:g} a {high:g}.")
            return None
        return int(value) if whole else float(value)

    def inside(self, where: str, t: float) -> bool:
        """¿Cae en un tramo y en un rato que se ve?"""
        if not any(s.a - EPS <= t <= s.b + EPS for s in self.stretches):
            nearest = min(self.stretches, key=lambda s: max(s.a - t, t - s.b), default=None)
            if nearest:
                self.bad(where, f"el instante {clock(t)} está fuera de los tramos. El más cercano es «{nearest.name}», de {clock(nearest.a)} a {clock(nearest.b)}.")
            return False
        for a, b in self.hidden:
            if a + EPS < t < b - EPS:
                self.bad(where, f"el instante {clock(t)} cae en un rato marcado como no observable ({clock(a)}–{clock(b)}).")
                return False
        return True

    def box(self, where: str, value: Any) -> tuple[float, float, float, float] | None:
        if not (isinstance(value, list) and len(value) == 4 and all(isinstance(v, int | float) and not isinstance(v, bool) for v in value)) or value[2] <= 0 or value[3] <= 0:
            self.bad(where, "la caja tiene que ser [x, y, ancho, alto] en píxeles, con ancho y alto mayores que cero.")
            return None
        x, y, w, h = (float(v) for v in value)
        if self.size and (x < -2 or y < -2 or x + w > self.size[0] + 2 or y + h > self.size[1] + 2):
            self.bad(where, f"la caja {value} se sale de la imagen, que mide {self.size[0]:g}×{self.size[1]:g}.")
            return None
        return x, y, x + w, y + h

    # ── Documento ──

    def read(self, data: Any) -> Annotation:
        if not isinstance(data, dict) or data.get("esquema") != SCHEMA:
            raise AppError("anotacion_no_valida", f"El archivo no es una anotación: falta «esquema»: \"{SCHEMA}\". Crea una con entrelineas bench --plantilla.")
        if data.get("version") != VERSION:
            raise AppError("anotacion_no_valida", f"La anotación dice versión {data.get('version')!r} y esta aplicación entiende la {VERSION}.")
        video = self._video(data.get("video"))
        split = self.choice("la anotación", data, "reparto", SPLITS)
        teams = self._teams(data.get("equipos"))
        for where, item in self.rows(data, "tramos", required=True):
            if span := self.span(where, item):
                name = str(item.get("nombre") or f"Tramo {len(self.stretches) + 1}")
                if any(s.name == name for s in self.stretches):
                    self.bad(where, f"ya hay otro tramo que se llama «{name}».")
                elif other := next((s for s in self.stretches if s.a < span[1] - EPS and span[0] < s.b - EPS), None):
                    self.bad(where, f"«{name}» se pisa con «{other.name}»: las jugadas de los dos contarían dos veces.")
                elif span[1] - span[0] < 1:
                    self.bad(where, "dura menos de un segundo.")
                else:
                    self.stretches.append(Stretch(name, *span))
        self.hidden = intervals.union(s for where, item in self.rows(data, "no_observable") if (s := self.span(where, item)))
        for s in self.stretches:
            if not intervals.subtract([(s.a, s.b)], self.hidden):
                self.bad("no_observable", f"tapa entero el tramo «{s.name}»: no quedaría nada que medir.")
        plays = self.plays("eventos", data.get("eventos"), strict=True) or []
        stills, blank = self._stills(data)
        jumps = [(t, item["perfil"]) for where, item in self.rows(data, "cambios_identidad")
                 if (t := self.time(where, item, "t")) is not None and self.inside(where, t) and self._profile(where, item)]
        return Annotation(self.path.stem, video, split or "", teams, self.stretches, self.hidden, plays, stills, blank, jumps, self._passes(data), self.notes)

    def _video(self, video: Any) -> dict[str, Any]:
        if not isinstance(video, dict):
            self.bad("video", "falta. Lleva al menos «archivo».")
            return {}
        if not video.get("archivo"):
            self.bad("video", "falta «archivo», el nombre del vídeo.")
        size = video.get("tamano")
        if size is not None and not (isinstance(size, list) and len(size) == 2 and all(isinstance(v, int) and v > 0 for v in size)):
            self.bad("video", "«tamano» tiene que ser [ancho, alto] en píxeles.")
            size = None
        real = (self.file["width"], self.file["height"]) if self.file.get("width") else None
        if size and real and tuple(size) != real:
            self.bad("video", f"la anotación dice {size[0]}×{size[1]} píxeles y el vídeo mide {real[0]}×{real[1]}: las cajas no caerían en su sitio.")
        sha = video.get("sha256")
        if sha is not None and not isinstance(sha, str):
            self.bad("video", "«sha256» tiene que ser texto, o null si no la sabes.")
            sha = None
        if sha and self.file.get("sha256") and sha != self.file["sha256"]:
            self.bad("video", "la huella (sha256) no es la de este archivo. Si es otra copia del mismo vídeo y empieza en el mismo instante, pon «sha256» en null.")
        self.size = real or (tuple(size) if size else None)
        self.end = self.file.get("duration_s") or seconds(video.get("duracion_s"))
        return {"archivo": str(video.get("archivo") or ""), "sha256": self.file.get("sha256") or sha, "duracion_s": self.end, "tamano": self.size}

    def _teams(self, teams: Any) -> dict[str, tuple[str, str]]:
        out = {}
        for side in SIDES:
            team = teams.get(side) if isinstance(teams, dict) else None
            color = team.get("color") if isinstance(team, dict) else None
            if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                self.bad(f"equipos, {side}", "falta «color», el de la camiseta en ese partido, como \"#c62828\". Con él se sabe qué grupo es cada equipo.")
            else:
                out[side] = (str(team.get("nombre") or side.capitalize()), color.lower())
        return out

    def _profile(self, where: str, item: dict[str, Any]) -> bool:
        from ..vision.profiles import PROFILES
        return self.choice(where, item, "perfil", PROFILES) is not None

    # ── Jugadas ──

    def plays(self, where: str, value: Any, strict: bool) -> list[Play] | None:
        """De una lista escrita a mano o del JSON que exporta la aplicación. `strict`: fuera de los tramos es un error y no algo que se deja pasar."""
        if value is None:
            return None
        if isinstance(value, str):
            try:
                return self._exported(where, value)
            except (AttributeError, KeyError, TypeError):       # alguien lo ha tocado a mano
                self.bad(where, f"«{value}» no tiene por dentro la forma del JSON de eventos que exporta la aplicación. Vuelve a exportarlo.")
                return None
        out = []
        for at, item in self.rows({where: value}, where):
            t = self.time(at, item, "t")
            kind = _TYPES.get(fold(item.get("tipo")))
            if item.get("tipo") is None:
                self.bad(at, f"falta «tipo»: {', '.join(CLASSES.values())}.")
            elif kind is None:
                self.bad(at, f"el tipo {item['tipo']!r} no se mide. Vale {', '.join(CLASSES.values())}.")
            side, number = self.choice(at, item, "equipo", SIDES, required=False), self.number(at, item, "dorsal", 0, 99)
            outcome = item.get("resultado")
            if outcome is not None and kind:
                options = _OUTCOMES[kind]
                if fold(outcome) not in options:
                    allowed = ", ".join(dict.fromkeys(options.values()))
                    self.bad(at, f"el resultado {outcome!r} no es de {CLASSES[kind]}. " + (f"Vale {allowed}." if allowed else "No lleva resultado."))
                outcome = options.get(fold(outcome))
            if t is not None and kind and (self.inside(at, t) if strict else True):
                out.append(Play(kind, t, None if outcome == "unknown" else outcome, side, number))
        out.sort(key=lambda p: p.t)
        for p, q in zip(out, out[1:], strict=False):
            if p == q:
                self.bad(where, f"hay dos {CLASSES[p.type]} iguales en {clock(p.t)}.")
        return out

    def _exported(self, where: str, name: str) -> list[Play] | None:
        file = self.path.parent / name
        try:
            data = json.loads(file.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            self.bad(where, f"no se puede leer «{name}» junto a la anotación. Tiene que ser el JSON que exporta la aplicación en el partido.")
            return None
        if not isinstance(data, dict) or data.get("schema") != exchange.SCHEMA or not isinstance(data.get("events"), list):
            self.bad(where, f"«{name}» no es un JSON de eventos exportado por la aplicación.")
            return None
        videos, sha = data.get("videos") or [], self.file.get("sha256")
        mine = {v["id"] for v in videos if sha and v.get("sha256") == sha} or ({videos[0]["id"]} if len(videos) == 1 else set())
        if not mine:
            self.bad(where, f"«{name}» es de un partido con varios vídeos y ninguno tiene la huella de este.")
            return None
        match = data.get("match") or {}
        sides = {match.get("home_team"): "local", match.get("away_team"): "visitante"}
        if len(sides) != 2 or None in sides:
            self.bad(where, f"en «{name}» los dos equipos no tienen nombre o se llaman igual: no se sabe cuál es cada uno.")
            return None
        out, other, away, unsure = [], 0, 0, 0
        for e in data["events"]:
            if e.get("video_id") not in mine or e.get("is_replay") or not isinstance(e.get("t"), int | float):
                continue
            kind = exchange.action(e.get("type"))
            if e.get("review_status") not in COUNTED:
                unsure += 1
            elif kind not in CLASSES:
                other += 1
            elif not any(a - EPS <= e["t"] <= b + EPS for s in self.stretches for a, b in intervals.subtract([(s.a, s.b)], self.hidden)):
                away += 1
            else:
                outcome = e.get("outcome") if e.get("outcome") in _OUTCOMES[kind].values() else None
                out.append(Play(kind, float(e["t"]), None if outcome == "unknown" else outcome, sides.get(e.get("team")), e.get("player_number")))
        for n, text in ((unsure, "sin confirmar o rechazadas"), (other, "de tipos que aquí no se miden"), (away, "fuera de los tramos o en ratos no observables")):
            if n:
                self.notes.append(f"{name}: {n} acciones {text}, que no cuentan.")
        return sorted(out, key=lambda p: p.t)

    # ── Fotogramas y trabajo ──

    def _stills(self, data: dict[str, Any]) -> tuple[list[Still], int]:
        out, blank = [], 0
        for where, item in self.rows(data, "fotogramas"):
            t = self.time(where, item, "t")
            if item.get("personas") is None:
                blank += 1
                continue
            if t is None or not self.inside(where, t):
                continue
            people = []
            for at, p in self.rows({f"{where}, personas": item["personas"]}, f"{where}, personas"):
                box = self.box(at, p.get("caja"))
                side, number = self.choice(at, p, "equipo", (*SIDES, "arbitro"), required=False), self.number(at, p, "dorsal", 0, 99)
                if number is not None and side not in SIDES:
                    self.bad(at, "un dorsal necesita «equipo»: local o visitante.")
                who = str(p["persona"]) if p.get("persona") is not None else f"{side} {number}" if side in SIDES and number is not None else None
                if who and any(q.who == who for q in people):
                    self.bad(at, f"«{who}» sale dos veces en el mismo fotograma.")
                if box:
                    people.append(Person(box, side, number, who))
            crowd, ball = item.get("no_cuentan"), item.get("balon")
            if crowd is not None and not isinstance(crowd, list):
                self.bad(f"{where}, no_cuentan", "tiene que ser una lista de cajas.")
                crowd = None
            aside = [b for i, v in enumerate(crowd or [], start=1) if (b := self.box(f"{where}, no_cuentan n.º {i}", v))]
            if ball is not None and not isinstance(ball, dict):
                self.bad(f"{where}, balon", "necesita «estado» y «centro»: {\"estado\": \"visto\", \"centro\": [x, y]}. Con null queda como dudoso.")
            state = self.choice(f"{where}, balon", ball, "estado", BALL) if isinstance(ball, dict) else "dudoso"
            xy = ball.get("centro") if isinstance(ball, dict) else None
            if state == "visto" and not (isinstance(xy, list) and len(xy) == 2 and all(isinstance(v, int | float) and not isinstance(v, bool) for v in xy)):
                self.bad(f"{where}, balon", "falta «centro»: [x, y] en píxeles.")
                xy = None
            out.append(Still(t, people, aside, state or "dudoso", (float(xy[0]), float(xy[1])) if state == "visto" and xy else None))
        return sorted(out, key=lambda s: s.t), blank

    def _passes(self, data: dict[str, Any]) -> list[Pass]:
        out = []
        for where, item in self.rows(data, "trabajo"):
            mode = self.choice(where, item, "modo", MODES)
            stretch = next((s for s in self.stretches if s.name == item.get("tramo")), None)
            if stretch is None:
                self.bad(where, f"«tramo» es {item.get('tramo')!r} y no coincide con el nombre de ningún tramo.")
            minutes = self.number(where, item, "minutos", 0, 10_000, whole=False)
            if not minutes and item.get("minutos") in (None, 0):
                self.bad(where, "falta «minutos», los de trabajo activo de la persona.")
            order, clicks = self.number(where, item, "orden", 1, 1000), self.number(where, item, "clics", 0, 1_000_000)
            compute = self.number(where, item, "minutos_calculo", 0, 100_000, whole=False)
            plays = self.plays(f"{where}, eventos", item.get("eventos"), strict=False)
            if item.get("eventos") is None:
                self.bad(where, "falta «eventos», lo que quedó etiquetado al acabar: sin eso, ir más rápido puede ser dejar jugadas sin mirar.")
            if mode and stretch and minutes and plays is not None:
                out.append(Pass(mode, stretch, order, minutes, clicks, compute, plays))
        return out


# ── Plantilla vacía ──────────────────────────────────────────────────────────────────────────


def dumps(data: dict[str, Any]) -> str:
    """JSON para rellenar a mano: cada tramo, evento o fotograma en su línea."""
    def one(value: Any) -> str:
        return json.dumps(value, ensure_ascii=False)
    lines = [f" {one(k)}: " + ("[\n" + ",\n".join(f"  {one(x)}" for x in v) + "\n ]" if isinstance(v, list) and v else one(v)) for k, v in data.items()]
    return "{\n" + ",\n".join(lines) + "\n}\n"


def stretch_of(text: str) -> dict[str, Any]:
    """«Salida desde atrás=12:00-17:00» a un tramo de la plantilla."""
    name, _, span = text.rpartition("=")
    a, _, b = span.replace("–", "-").partition("-")
    t0, t1 = seconds(a.strip()), seconds(b.strip())
    if t0 is None or t1 is None or t1 <= t0:
        raise AppError("tramo_no_valido", f"No entiendo el tramo «{text}». Escríbelo así: \"Salida desde atrás=12:00-17:00\".")
    return {"nombre": name.strip(), "desde": clock(t0), "hasta": clock(t1)}


def blank(filename: str, video: dict[str, Any], stretches: list[dict[str, Any]], stills: int) -> dict[str, Any]:
    """Una plantilla con todo por rellenar. Los fotogramas de referencia van repartidos por cada tramo."""
    for i, s in enumerate(stretches, start=1):
        s["nombre"] = s["nombre"] or f"Tramo {i}"
        if seconds(s["hasta"]) > video["duration_s"] + .05:
            raise AppError("tramo_no_valido", f"El tramo «{s['nombre']}» acaba en {s['hasta']} y el vídeo en {clock(video['duration_s'])}.")
    # En los medios segundos caen fotogramas de los que miran todos los perfiles: la caja y la pista son de la misma imagen.
    frames = [round(2 * (a + (b - a) * (i + .5) / stills)) / 2 for s in stretches for a, b in [(seconds(s["desde"]), seconds(s["hasta"]))] for i in range(stills)]
    return {
        "esquema": SCHEMA, "version": VERSION,
        "video": {"archivo": filename, "sha256": video["sha256"], "duracion_s": round(video["duration_s"], 3), "tamano": [video["width"], video["height"]]},
        "reparto": None, "anotado_por": None,
        "equipos": {side: {"nombre": None, "color": None} for side in SIDES},
        "tramos": stretches, "no_observable": [], "eventos": [],
        "fotogramas": [{"t": t, "personas": None, "no_cuentan": [], "balon": None} for t in frames],
        "cambios_identidad": [], "trabajo": [],
    }
