"""Los tres relojes: vídeo, periodo y partido.

* Vídeo: segundos del archivo ORIGINAL desde su primer fotograma, según sus timestamps de presentación.
* Periodo: segundos desde el inicio marcado de la parte. Lo fijan los tramos `play`.
* Partido: la convención elegida (`continuous`: la segunda parte arranca en 45:00; `per_period`: cada parte de 0).

Nada de esto se guarda en los eventos: se calcula al leer, así que mover el inicio de una parte recoloca
todos sus eventos, tasas y clips sin migrar datos.

Un montaje (`is_montage`: solo balón en juego, o jugadas sueltas) tiene cortes que nadie ha apuntado: su tiempo no avanza como el
del partido. En él solo hay minuto dentro de los tramos anclados, los que llevan `period_start_s`. De los demás se sabe la parte y
que hay juego, pero no el minuto: ni reloj, ni tiempo grabado, ni posiciones por minuto.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any

import numpy as np

from . import db, intervals
from .intervals import EPS, Interval

COUNTED = ("confirmed", "corrected")
# Tramos que restan observación aunque caigan dentro de un `play`.
NOT_OBSERVED = ("break", "replay", "closeup", "no_field", "excluded")
MONTAGE = ("speedrun", "clips")


def is_montage(asset: db.Row | None) -> bool:
    """¿Tiene cortes, y por tanto su tiempo no es el del partido? Lo dice la persona al importar; no se adivina."""
    return bool(asset) and asset.get("material") in MONTAGE


@dataclass(frozen=True)
class Located:
    period_id: str | None
    period_name: str | None
    period_s: float | None
    match_s: float | None
    label: str                  # "63:12", "45+2:10", "2ª parte 18:12" o "vídeo 12:03" (fuera de las partes, o montaje sin anclar)
    segment_id: str | None
    in_replay: bool
    observed: bool              # dentro de juego grabado y no excluido

    def as_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


def fmt(seconds: float, decimals: int = 0) -> str:
    sign = "-" if seconds < 0 else ""
    s = abs(seconds)
    if decimals == 0:
        s = int(s + 1e-6)
        m, r = divmod(s, 60)
        return f"{sign}{m:02d}:{r:02d}"
    m = int(s // 60)
    return f"{sign}{m:02d}:{s - 60 * m:0{3 + decimals}.{decimals}f}"


class Timeline:
    """Mapa vídeo ↔ periodo ↔ partido de un partido completo, con todos sus vídeos."""

    def __init__(self, match: db.Row, periods: list[db.Row], segments: list[db.Row], assets: list[db.Row]):
        self.match = match
        self.periods = sorted(periods, key=lambda p: p["ord"])
        self.period_by_id = {p["id"]: p for p in periods}
        montages = {a["id"] for a in assets if is_montage(a)}
        # Dos vídeos se sincronizan con un desfase; con cortes en uno de ellos no hay desfase que valga.
        self.assets = {a["id"]: {**a, "sync_ref_asset_id": None} if {a["id"], a["sync_ref_asset_id"]} & montages else a for a in assets}
        live = [s for s in segments if s["review_status"] in COUNTED]
        self.segments = sorted(live, key=lambda s: (s["asset_id"], s["t_start"]))
        self.play = [s for s in self.segments if s["kind"] == "play" and s["period_id"] in self.period_by_id]
        self.clocked = [s for s in self.play if self._has_clock(s)]
        self.loose = len(self.clocked) < len(self.play)      # hay juego de un montaje sin minuto fijado
        self.apart = len({self.to_reference(a, 0.0)[0] for a in self.assets}) > 1     # hay vídeos que nadie ha sincronizado entre sí
        self.blocked: dict[str, list[Interval]] = {}
        self.replays: dict[str, list[Interval]] = {}
        for s in self.segments:
            if s["kind"] in NOT_OBSERVED:
                self.blocked.setdefault(s["asset_id"], []).append((s["t_start"], s["t_end"]))
            if s["kind"] == "replay":
                self.replays.setdefault(s["asset_id"], []).append((s["t_start"], s["t_end"]))

    @classmethod
    def load(cls, conn: sqlite3.Connection, match_id: str) -> Timeline:
        return cls(
            db.get(conn, "matches", match_id),
            db.rows(conn, "SELECT * FROM periods WHERE match_id=? ORDER BY ord", (match_id,)),
            db.rows(conn, "SELECT * FROM segments WHERE match_id=? ORDER BY asset_id, t_start", (match_id,)),
            db.rows(conn, "SELECT * FROM video_assets WHERE match_id=? ORDER BY ord", (match_id,)),
        )

    def _has_clock(self, segment: db.Row) -> bool:
        return segment["period_start_s"] is not None or not is_montage(self.assets.get(segment["asset_id"]))

    # ── Segunda cámara ──
    def to_reference(self, asset_id: str, t: float) -> tuple[str, float]:
        """Lleva un instante de una cámara secundaria al vídeo de referencia."""
        a = self.assets.get(asset_id)
        if a and a.get("sync_ref_asset_id") and a.get("sync_offset_s") is not None:
            return a["sync_ref_asset_id"], t * (1 + (a.get("sync_drift") or 0.0)) + a["sync_offset_s"]
        return asset_id, t

    def from_reference(self, asset_id: str, t_ref: float) -> float:
        a = self.assets.get(asset_id) or {}
        if a.get("sync_ref_asset_id") and a.get("sync_offset_s") is not None:
            return (t_ref - a["sync_offset_s"]) / (1 + (a.get("sync_drift") or 0.0))
        return t_ref

    def places(self, asset_id: str, t: float) -> list[tuple[str, float]]:
        """Dónde buscar la misma jugada vista en otro vídeo: el instante en el de referencia y, si tiene minuto, el de su parte.

        Lo segundo es lo único que une dos vídeos sin sincronizar, como un trozo y el partido completo. Con uno solo, sobra."""
        at = self.locate(asset_id, t) if self.apart else None
        return [self.to_reference(asset_id, t), *([(at.period_id, at.period_s)] if at and at.period_id and at.period_s is not None else [])]

    # ── Vídeo → periodo → partido ──
    def _segment_at(self, asset_id: str, t: float) -> db.Row | None:
        hit = None
        for s in self.play:
            if s["asset_id"] == asset_id and s["t_start"] - EPS <= t <= s["t_end"] + EPS:
                hit = s  # si dos tramos se tocan, gana el que empieza en t
        return hit

    def match_seconds(self, period_id: str, period_s: float) -> float:
        p = self.period_by_id[period_id]
        return period_s + (p["clock_start_s"] if self.match["clock_convention"] == "continuous" else 0.0)

    def clock_label(self, period_id: str, period_s: float) -> str:
        p = self.period_by_id[period_id]
        base = p["clock_start_s"] if self.match["clock_convention"] == "continuous" else 0.0
        nominal = p["nominal_s"]
        if nominal and period_s >= nominal + EPS:
            text = f"{int((base + nominal) // 60)}+{fmt(period_s - nominal)}"
        else:
            text = fmt(base + period_s)
        return text if self.match["clock_convention"] == "continuous" else f"{p['name']} {text}"

    def locate(self, asset_id: str | None, t: float, period_id: str | None = None) -> Located:
        if asset_id is None:
            return Located(period_id, (self.period_by_id.get(period_id) or {}).get("name"), None, None,
                           "sin reloj", None, False, False)
        in_replay = intervals.contains(self.replays.get(asset_id, []), t)
        ref_asset, ref_t = self.to_reference(asset_id, t)
        seg = self._segment_at(asset_id, t) or (self._segment_at(ref_asset, ref_t) if ref_asset != asset_id else None)
        if seg is None:
            name = (self.period_by_id.get(period_id) or {}).get("name") if period_id else None
            return Located(period_id, name, None, None, f"vídeo {fmt(t)}", None, in_replay, False)
        local_t = t if seg["asset_id"] == asset_id else ref_t
        pid = seg["period_id"]
        blocked = intervals.contains(self.blocked.get(asset_id, []), t)
        if not self._has_clock(seg):
            return Located(pid, self.period_by_id[pid]["name"], None, None, f"vídeo {fmt(t)}", seg["id"], in_replay, not blocked)
        ps = (seg["period_start_s"] or 0.0) + local_t - seg["t_start"]
        return Located(pid, self.period_by_id[pid]["name"], ps, self.match_seconds(pid, ps),
                       self.clock_label(pid, ps), seg["id"], in_replay, not blocked)

    def period_clock(self, asset_id: str, t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """`locate` para muchos instantes a la vez: parte y reloj de periodo. '' y NaN donde no hay reloj o no se observa."""
        period, clock = np.full(len(t), "", dtype=object), np.full(len(t), np.nan)
        ref_asset, ref_t = self.to_reference(asset_id, t)
        for target, local in dict([(ref_asset, ref_t), (asset_id, t)]).items():     # lo marcado en su propio vídeo manda: va al final
            for s in self.clocked:
                if s["asset_id"] == target:
                    here = (local >= s["t_start"] - EPS) & (local <= s["t_end"] + EPS)
                    period[here], clock[here] = s["period_id"], (s["period_start_s"] or 0.0) + local[here] - s["t_start"]
        hidden = intervals.mask(self.blocked.get(asset_id, []), t)
        period[hidden], clock[hidden] = "", np.nan
        return period, clock

    def to_video(self, period_id: str, period_s: float) -> tuple[str, float] | None:
        """Primer vídeo que contiene ese instante de periodo, o None si no se grabó."""
        for s in self.clocked:
            start = s["period_start_s"] or 0.0
            if s["period_id"] == period_id and start - EPS <= period_s <= start + (s["t_end"] - s["t_start"]) + EPS:
                return s["asset_id"], s["t_start"] + period_s - start
        return None

    # ── Cobertura ──
    def observed_video(self, asset_id: str) -> list[Interval]:
        """Juego grabado de un vídeo, sin repeticiones, primeros planos, descansos ni exclusiones."""
        play = [(s["t_start"], s["t_end"]) for s in self.play if s["asset_id"] == asset_id]
        return intervals.subtract(play, self.blocked.get(asset_id, []))

    def video_to_period(self, asset_id: str, spans: list[Interval]) -> dict[str, list[Interval]]:
        """Lleva intervalos de un vídeo al reloj de periodo. Lo que cae fuera de juego, o en un tramo sin reloj, se descarta."""
        a = self.assets.get(asset_id) or {}
        target, conv = asset_id, spans
        if a.get("sync_ref_asset_id") and not any(s["asset_id"] == asset_id for s in self.play):
            target = a["sync_ref_asset_id"]
            conv = [(self.to_reference(asset_id, x)[1], self.to_reference(asset_id, y)[1]) for x, y in spans]
        out: dict[str, list[Interval]] = {}
        for s in self.clocked:
            if s["asset_id"] != target:
                continue
            shift = (s["period_start_s"] or 0.0) - s["t_start"]
            for x, y in intervals.intersect(conv, [(s["t_start"], s["t_end"])]):
                out.setdefault(s["period_id"], []).append((x + shift, y + shift))
        return {p: intervals.union(v) for p, v in out.items()}

    def recorded(self) -> dict[str, list[Interval]]:
        """Tiempo grabado y observable en reloj de periodo. Dos cámaras del mismo minuto cuentan una vez."""
        out: dict[str, list[Interval]] = {}
        for asset_id in self.assets:
            a = self.assets[asset_id]
            base = self.observed_video(asset_id)
            if not base and a.get("sync_ref_asset_id") and a.get("duration_s"):
                base = intervals.subtract([(0.0, a["duration_s"])], self.blocked.get(asset_id, []))
            for pid, spans in self.video_to_period(asset_id, base).items():
                out.setdefault(pid, []).extend(spans)
        return {p: intervals.union(v) for p, v in out.items()}

    # ── Sentido de ataque ──
    def attacks_right(self, team_id: str | None, period_id: str | None) -> bool | None:
        """¿El equipo ataca hacia x = largo en esa parte? None si no está marcado."""
        p = self.period_by_id.get(period_id or "")
        if not p or not p["home_attacks"] or team_id is None:
            return None
        if team_id == self.match["home_team_id"]:
            return p["home_attacks"] == "right"
        if team_id == self.match["away_team_id"]:
            return p["home_attacks"] == "left"
        return None
