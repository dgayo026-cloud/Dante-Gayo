"""Informe en un solo archivo HTML: sin recursos externos, preparado para imprimir en A4.

Todo texto que venga de la base de datos pasa por `_e`. Además, la página lleva una política que solo deja ejecutar
el guion de este módulo, identificado por su huella: un título con código dentro no puede hacer nada.
"""

from __future__ import annotations

import base64
import hashlib
import posixpath
import sqlite3
from collections import Counter
from datetime import datetime
from html import escape
from typing import Any
from urllib.parse import quote, urlencode

from .. import db, geometry
from . import rules
from .refs import FORMATS, clip_ref, count, event_ref, num
from .source import Source

EXPORTS_DIR = "exportaciones"
KIND = {"individual": "Informe individual", "team": "Informe de equipo", "rival": "Informe de rival"}
TONE = {"positive": "Ejemplo", "review": "A revisar", "missing": "Falta"}
STATUS = {"ok": "Completo", "zero": "Cero observado", "partial": "Parcial", "pending": "Pendiente de revisar", "unavailable": "No disponible"}
MAX_REFS = 16

# Abierto desde el disco, cada clip se busca al lado del informe. Abierto desde la aplicación, se pide a la aplicación.
SCRIPT = "if(location.protocol!=='file:')document.querySelectorAll('a[data-app]').forEach(function(a){a.href=a.dataset.app})"
_HASH = base64.b64encode(hashlib.sha256(SCRIPT.encode()).digest()).decode()


def _e(value: Any) -> str:
    return escape(str(value), quote=True)


def to_html(conn: sqlite3.Connection, report: db.Row, base_url: str = "") -> str:
    """`report` es la vista de versions.view. `base_url` es la dirección de la aplicación, para los enlaces al vídeo."""
    page = _Page(conn, report, base_url.rstrip("/"))
    body = "".join(page.section(s) for s in report["content"]["sections"] if f"section:{s['id']}" not in page.hidden)
    return f"""<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-{_HASH}'">
<title>{_e(report['title'])}</title>
<style>{CSS}</style>
</head>
<body>
<header>
<p class="kind">{KIND[report['kind']]} · versión {report['version']}</p>
<h1>{_e(report['title'])}</h1>
<p class="meta">Calculado el {_moment(report['content']['generated_at'])}</p>
{page.stale_note()}</header>
<main>{body}{page.pitch()}</main>
{page.appendix()}
<footer>Hecho con Entre Líneas a partir de jugadas etiquetadas y revisadas por una persona. Cada afirmación se puede comprobar en el minuto que indica.</footer>
<script>{SCRIPT}</script>
</body>
</html>
"""


def _moment(iso: str) -> str:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone().strftime("%d/%m/%Y a las %H:%M")


class _Page:
    def __init__(self, conn: sqlite3.Connection, report: db.Row, base_url: str):
        self.conn, self.report, self.base_url = conn, report, base_url
        self.content, self.edits = report["content"], report["edits"]
        self.hidden = set(self.edits.get("hidden") or [])
        self.edited = False                         # si aparece algún texto propio, se explica al final
        alive = [m for m in report["match_ids"] if db.find(conn, "matches", m)]
        self.source = Source(conn, alive) if alive else None
        self.events = {e["id"]: e for e in self.source.all_events} if self.source else {}
        self.cited: dict[str, db.Row] = {}          # métricas que salen en el informe
        self._load_clip_files()

    def _load_clip_files(self) -> None:
        """Último MP4 exportado de cada clip, y qué clip corresponde a cada evento."""
        self.files: dict[str, db.Row] = {}
        for x in db.rows(self.conn, "SELECT * FROM exports WHERE project_id=? AND kind='clip' AND status='done' AND path IS NOT NULL ORDER BY created_at", (self.report["project_id"],)):
            ids = x["params"].get("clip_ids") or [x["params"].get("clip_id")]
            if len(ids) == 1 and ids[0]:
                self.files[ids[0]] = x
        self.clip_of_event = {c["event_id"]: c["id"] for c in db.rows(self.conn, "SELECT id, event_id FROM clips WHERE event_id IS NOT NULL ORDER BY created_at")}

    # ── Enlaces ──
    def video_link(self, r: db.Row, label: str) -> str:
        if not (r.get("match_id") and r.get("asset_id") and r.get("t") is not None):
            return _e(label)
        query = {"video": r["asset_id"], "t": f"{r['t']:.2f}", **({"evento": r["id"]} if r["kind"] == "event" else {})}
        url = f"{self.base_url}/partido/{r['match_id']}/editor?{urlencode(query)}"
        return f'<a href="{_e(url)}">{_e(label)}</a>'

    def file_link(self, clip_id: str | None) -> str:
        x = self.files.get(clip_id or "")
        if x is None:
            return ""
        relative = quote(posixpath.relpath(x["path"], EXPORTS_DIR))
        return f' <a class="file" href="{_e(relative)}" data-app="/api/exports/{_e(x["id"])}/file">clip</a>'

    def refs(self, refs: list[db.Row]) -> str:
        """Minuto y nombre de cada prueba. Las métricas se definen al final y los partidos ya salen en el contexto."""
        shown = [r for r in refs if r["kind"] in ("event", "sequence", "clip")]
        if not shown:
            return ""
        items = [self.video_link(r, r["label"]) + self.file_link(r["id"] if r["kind"] == "clip" else self.clip_of_event.get(r["id"])) for r in shown[:MAX_REFS]]
        more = f"<li>y {len(shown) - MAX_REFS} más en la aplicación</li>" if len(shown) > MAX_REFS else ""
        return f'<ul class="refs">{"".join(f"<li>{i}</li>" for i in items)}{more}</ul>'

    # ── Textos ──
    def own_text(self, key: str, computed: str) -> tuple[str, str]:
        """(texto a mostrar, marca de texto propio)."""
        text = self.edits.get(key)
        if not text:
            return _e(computed), ""
        self.edited = True
        note = f'<p class="changed">Los datos cambiaron después de escribir este texto. El cálculo dice ahora: {_e(computed)}</p>' if key in (self.report["params"].get("review_edits") or []) else ""
        return _e(text).replace("\n", "<br>"), f'<sup title="Texto propio">†</sup>{note}'

    def section(self, s: db.Row) -> str:
        parts = []
        title = _e(s["title"])
        if s.get("text"):
            text, mark = self.own_text(f"section:{s['id']}", s["text"])
            parts.append(f"<p>{text}{mark}</p>")
        elif own := self.edits.get(f"section:{s['id']}"):
            self.edited = True
            parts.append(f'<p class="own">{_e(own)}<sup title="Texto propio">†</sup></p>'.replace("\n", "<br>"))
        if s.get("rows"):
            minutes = s["kind"] == "coverage"
            rows = "".join(f"<div><dt>{_e(r['label'])}</dt><dd>{_with_note(r['value']) if minutes else _e(r['value'])}</dd></div>" for r in s["rows"])
            parts.append(f'<dl class="{"minutes" if minutes else "facts"}">{rows}</dl>')
        if s.get("metrics"):
            parts.append(self.metrics(s["metrics"]))
        visible = [x for x in s.get("statements") or [] if f"statement:{x['id']}" not in self.hidden]
        if visible:
            parts.append(f'<ul class="statements">{"".join(map(self.statement, visible))}</ul>')
        if s.get("clip_ids"):
            parts.append(self.clips(s["clip_ids"]))
        return f'<section id="{_e(s["id"])}"><h2>{title}</h2>{"".join(parts)}</section>' if parts else ""

    def statement(self, s: db.Row) -> str:
        text, mark = self.own_text(f"statement:{s['id']}", s["text"])
        tone = f'<span class="tone">{TONE[s["tone"]]}</span> ' if s["tone"] in TONE else ""
        for r in s["refs"]:
            if r["kind"] == "metric":
                self.cited.setdefault(r["id"], r)
        return f'<li class="{_e(s["tone"])}"><p>{tone}{text}{mark}</p>{self.refs(s["refs"])}</li>'

    def metrics(self, metrics: list[db.Row]) -> str:
        """Tabla de datos. La cobertura que comparten casi todas las filas se dice una vez, encima de la tabla."""
        covered = [f"{_covered(m['coverage'])}. {m['reason'] or STATUS[m['status']] + '.'}" for m in metrics]
        shared, times = Counter(covered).most_common(1)[0] if covered else ("", 0)
        shared = shared if times > 2 else None
        rows = []
        for m, coverage in zip(metrics, covered, strict=True):
            self.cited[m["id"]] = m
            value = "–" if m["value"] is None else f"{num(m['value'])}{_unit(m['unit'])}"
            detail = []
            if m["numerator"] is not None and m["denominator"] is not None:
                detail.append(f"{num(m['numerator'])} de {num(m['denominator'])}")
            if m["unknown"]:
                detail.append(f"{num(m['unknown'])} sin resultado conocido")
            if m["rate"] and m["rate"]["value"] is not None:
                detail.append(f"{num(m['rate']['value'])} {m['rate']['label']}")
            if m["proposed"]:
                detail.append(f"{count(m['proposed'], 'propuesta')} sin confirmar, sin sumar")
            where = [e for i in m["event_ids"] if (e := self.events.get(i))]
            links = ", ".join(self.video_link(event_ref(e), e["clock"]["label"]) for e in where) if len(where) <= MAX_REFS else ""
            minutes = f"<small>{links}</small>" if links else ""
            rows.append(f'<tr class="{_e(m["status"])}"><th scope="row">{_e(m["name"])}{minutes}</th><td class="value">{_e(value)}</td>'
                        f'<td>{_e("; ".join(detail))}</td><td><small>{"" if coverage == shared else _e(coverage)}</small></td></tr>')
        note = f'<p class="small">Minutos revisados, salvo que la fila diga otra cosa: {_e(shared)}</p>' if shared else ""
        return f'{note}<table><thead><tr><th>Dato</th><th>Valor</th><th>Detalle</th><th>Minutos revisados</th></tr></thead><tbody>{"".join(rows)}</tbody></table>'

    def clips(self, clip_ids: list[str]) -> str:
        found = self.source.clips(clip_ids) if self.source else []
        items = []
        for c in found:
            link = self.video_link(clip_ref(c), c["clock"]["label"])
            comment = f"<p>{_e(c['comment'])}</p>" if c["comment"] else ""
            items.append(f'<li><strong>{_e(c["title"])}</strong> {link} · {num(c["t_end"] - c["t_start"])} s{self.file_link(c["id"]) or " · sin exportar"}{comment}</li>')
        return f'<ul class="clips">{"".join(items)}</ul>' if items else "<p>Los clips de este informe se han borrado.</p>"

    # ── Mapa de pases ──
    def pitch(self) -> str:
        data = self.content.get("pitch")
        if not data or "section:pitch" in self.hidden:
            return ""
        left_out = [text for n, text in ((data["n_without_location"], "sin ubicación"), (data["n_without_direction"], "sin sentido de ataque")) if n]
        counts = [n for n in (data["n_without_location"], data["n_without_direction"]) if n]
        note = f" No se dibujan {' ni '.join(f'{n} {t}' for n, t in zip(counts, left_out, strict=True))}." if counts else ""
        turned = "El equipo ataca siempre hacia la derecha." if data["normalized"] else "Coordenadas del vídeo, sin girar al sentido de ataque."
        return (f'<section id="pitch"><h2>Mapa de pases</h2>{pass_map(data)}'
                f'<p class="legend"><span class="ok">Completado</span><span class="bad">No completado</span><span class="unk">Sin resultado conocido</span></p>'
                f'<p class="small">{len(data["points"])} de {data["n_total"]} pases. {turned}{note}</p></section>')

    # ── Criterios y procedencia ──
    def stale_note(self) -> str:
        return ('<p class="stale">Los datos del partido han cambiado desde este cálculo. Recalcula el informe para verlos.</p>\n' if self.report["stale"] else "")

    def appendix(self) -> str:
        from ..metrics import registry

        cards = {c["id"]: c for c in registry.cards()["metrics"]}
        defined = "".join(f"<dt>{_e(cards[i]['name'])}</dt><dd>{_e(cards[i]['definition'])}</dd>" for i in self.cited if i in cards)
        used = [r for r in rules.DESCRIPTIONS if any(r in s["id"].split(":") for sec in self.content["sections"] for s in sec.get("statements") or [])]
        applied = "".join(f"<li>{_e(rules.DESCRIPTIONS[r])}</li>" for r in used)
        titles = self.source.titles if self.source else {}
        revisions = "".join(f"<li>{_e(titles.get(m, 'Partido borrado'))}: revisión {n}</li>" for m, n in self.report["source_revisions"].items())
        blocks = [
            f"<h3>Qué mide cada dato</h3><dl>{defined}</dl>" if defined else "",
            f"<h3>Reglas para elegir jugadas</h3><ul>{applied}</ul>" if applied else "",
            f"<h3>Procedencia</h3><ul>{revisions}<li>Criterios de cálculo: versión {self.content['criteria_version']}</li><li>Informe {_e(self.report['id'])}, versión {self.report['version']}</li></ul>",
            "<p>† Texto escrito por la persona. Los minutos enlazados son los que usó el cálculo.</p>" if self.edited else "",
        ]
        return f'<aside><h2>Cómo leer este informe</h2><p>Solo cuentan las jugadas confirmadas o corregidas. Un guion significa que no se sabe, no que sea cero.</p>{"".join(blocks)}</aside>'


def _with_note(value: str) -> str:
    """«45 min · marcados como revisados»: la aclaración va en pequeño."""
    main, _, note = value.partition(" · ")
    return f"{_e(main)}<small>{_e(note)}</small>" if note else _e(main)


def _unit(unit: str) -> str:
    """Las unidades que solo repiten el nombre del dato («pases», «recepciones») no se escriben."""
    return f" {unit}" if unit in ("%", "s", "min", "m", "km", "m/s", "km/h", "m/s²", "°") else ""


def _covered(c: db.Row) -> str:
    if c["observed_min"] is None:
        return "Sin datos"
    if c["scope_min"] is None:
        return f"{num(c['observed_min'])} min"
    ratio = f" ({num(c['ratio'] * 100, 0)} %)" if c["ratio"] is not None else ""
    return f"{num(c['observed_min'])} de {num(c['scope_min'])} min{ratio}"


# ── Campo ────────────────────────────────────────────────────────────────────────────────────


def pass_map(data: db.Row) -> str:
    """Campo a escala con una flecha por pase. Las coordenadas llegan ya giradas al sentido de ataque."""
    length, width = data["field_length_m"], data["field_width_m"]
    f = geometry.FORMATS.get(data["format"], geometry.FORMATS["custom"])
    lines = [f'<rect x="0" y="0" width="{length:g}" height="{width:g}"/>', f'<path d="M{length / 2:g} 0V{width:g}"/>']
    if f["circle_r_m"]:
        lines.append(f'<circle cx="{length / 2:g}" cy="{width / 2:g}" r="{f["circle_r_m"]:g}"/>')
    for depth, across in ((f["area_depth_m"], f["area_width_m"]), (f["goal_area_depth_m"], f["goal_area_width_m"])):
        if depth and across:
            top = (width - across) / 2
            lines += [f'<rect x="{x:g}" y="{top:g}" width="{depth:g}" height="{across:g}"/>' for x in (0, length - depth)]
    arrows = []
    for p in data["points"]:
        kind = "ok" if p["outcome"] == "success" else "unk" if p["outcome"] in (None, "unknown") else "bad"
        title = f"<title>{_e(p['clock'])} · {_e(p['label'])}</title>"
        if p["end_x"] is None or p["end_y"] is None:
            arrows.append(f'<circle class="{kind} dot" cx="{p["x"]:.1f}" cy="{p["y"]:.1f}" r="0.9">{title}</circle>')
        else:
            arrows.append(f'<line class="{kind}" x1="{p["x"]:.1f}" y1="{p["y"]:.1f}" x2="{p["end_x"]:.1f}" y2="{p["end_y"]:.1f}" marker-end="url(#tip-{kind})">{title}</line>')
    tips = "".join(f'<marker id="tip-{k}" class="{k}" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L6 3L0 6z"/></marker>' for k in ("ok", "bad", "unk"))
    label = f"Mapa con {len(data['points'])} pases sobre un campo de {FORMATS.get(data['format'], 'fútbol').lower()}"
    return (f'<svg class="pitch" viewBox="-2 -2 {length + 4:g} {width + 9:g}" role="img" aria-label="{_e(label)}"><defs>{tips}</defs><g class="lines">{"".join(lines)}</g>{"".join(arrows)}'
            f'<g class="way"><line x1="{length / 2 - 9:g}" y1="{width + 4:g}" x2="{length / 2 + 9:g}" y2="{width + 4:g}" marker-end="url(#tip-unk)"/>'
            f'<text x="{length / 2 - 11:g}" y="{width + 5:g}" text-anchor="end">Ataque</text></g></svg>')


CSS = """
:root{--ink:#1c2326;--soft:#56636a;--line:#d5dcd8;--tint:#f3f6f2;--good:#1f6b45;--review:#9a4a12;--missing:#55606b}
*{box-sizing:border-box}
body{margin:0 auto;max-width:186mm;padding:12mm 6mm;color:var(--ink);background:#fff;font:10.5pt/1.5 -apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif}
h1{margin:0;font-size:21pt;line-height:1.15;letter-spacing:-.01em;text-wrap:balance}
h2{margin:0 0 3mm;font-size:13pt;line-height:1.2}
h3{margin:4mm 0 1mm;font-size:10pt}
p{margin:0}
a{color:inherit;text-decoration-color:#9fb0a6;text-underline-offset:2px}
header{padding-bottom:6mm;border-bottom:2px solid var(--ink)}
.kind{margin-bottom:1.5mm;font-weight:600;color:var(--good)}
.meta{margin-top:2mm;color:var(--soft)}
.stale{margin-top:3mm;padding:2mm 3mm;background:#fbf0e6;color:var(--review)}
section{margin-top:8mm}
dl{margin:0}dd{margin:0}
.facts div{display:grid;grid-template-columns:34mm 1fr;gap:3mm;padding:1mm 0}
.facts dt,.minutes dt{color:var(--soft)}
.minutes{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm 6mm}
.minutes div{border-top:1px solid var(--line);padding-top:1.5mm}
.minutes dd{font-weight:600}
.small+table{margin-top:3mm}
table{width:100%;border-collapse:collapse;font-size:9.5pt}
th,td{padding:1.8mm 2mm;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
th:first-child,td:first-child{padding-left:0}
thead th{font-weight:500;color:var(--soft);border-bottom-color:var(--ink)}
tbody th{width:34%;font-weight:500}
.value{white-space:nowrap;font-weight:700;font-size:12pt;line-height:1.3;font-variant-numeric:tabular-nums}
tr.unavailable .value,tr.pending .value{color:var(--soft);font-weight:400}
small{display:block;font-size:8.5pt;font-weight:400;color:var(--soft)}
ul{margin:0;padding:0;list-style:none}
.statements>li{padding:2.5mm 0;border-top:1px solid var(--line)}
.minutes+.statements{margin-top:4mm}
.tone{font-weight:700}
.positive .tone{color:var(--good)}.review .tone{color:var(--review)}.missing .tone{color:var(--missing)}
.missing p{color:var(--missing)}
.refs{display:flex;flex-wrap:wrap;gap:0 4mm;margin-top:.8mm;font-size:8.5pt;color:var(--soft);font-variant-numeric:tabular-nums}
.changed{margin-top:1mm;font-size:9pt;color:var(--review)}
.own{margin-bottom:3mm}
.clips li{padding:1.5mm 0;border-top:1px solid var(--line)}
.file{font-weight:600;color:var(--good)}
.pitch{display:block;width:100%;max-width:150mm;height:auto}
.pitch .lines{fill:none;stroke:#aab8af;stroke-width:.3}
.pitch line{stroke-width:.55}
.pitch line.ok,.pitch .way line{stroke:var(--good)}.pitch line.bad{stroke:#c0531a;stroke-dasharray:1.8 1}.pitch line.unk,.pitch .way line{stroke:#7d8a90}
.pitch .dot.ok,marker.ok{fill:var(--good)}.pitch .dot.bad,marker.bad{fill:#c0531a}.pitch .dot.unk,marker.unk{fill:#7d8a90}
.pitch text{font-size:3px;fill:var(--soft)}
.legend{display:flex;gap:6mm;margin:1mm 0;font-size:9pt}
.legend span::before{content:'';display:inline-block;width:7mm;margin-right:1.5mm;vertical-align:middle;border-top:2px solid var(--good)}
.legend .bad::before{border-top:2px dashed #c0531a}.legend .unk::before{border-top-color:#7d8a90}
.small{font-size:9pt;color:var(--soft)}
aside{margin-top:10mm;padding:5mm;background:var(--tint);font-size:9pt}
aside h2{font-size:11pt}
aside dt{font-weight:600}aside dd{margin-bottom:1.5mm}
aside li{padding-left:4mm;text-indent:-4mm}aside li::before{content:'– '}
footer{margin-top:6mm;font-size:8.5pt;color:var(--soft)}
@media (max-width:600px){.minutes{grid-template-columns:1fr 1fr}.facts div{grid-template-columns:1fr;gap:0}thead{display:none}tr{display:block;padding:2mm 0;border-bottom:1px solid var(--line)}th,td,tbody th{display:block;width:auto;padding:.5mm 0;border:0}}
@page{size:A4;margin:15mm 14mm 16mm}
@media print{
body{max-width:none;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h2,h3,aside dt{break-after:avoid}
tr,.statements>li,.clips li,.facts div,.minutes div,.pitch,aside dt{break-inside:avoid}
#pitch{break-inside:avoid}
a{text-decoration:none}
}
"""
