/** Dibujo de la cronología en lienzo. El cursor y los textos de fila son elementos aparte, encima. */
import type { SegmentKind, VideoAsset } from '@/api/types'
import { tickStep, visibleEvents, xOf, type TimelineRow, type View } from './timelineView'

export interface Span { start: number; end: number }
export interface TimelineModel {
  duration: number
  segments: (Span & { kind: SegmentKind; label: string })[]
  coverage: (Span & { label: string })[]
  control: (Span & { id: string; who: 'own' | 'rival' | 'contested' | 'out' | 'unknown'; proposed: boolean })[]
  sequences: (Span & { id: string; who: 'own' | 'rival' | 'unknown'; label: string })[]
  presence: (Span & { proposed: boolean })[]
  gaps: (Span & { reason: string })[]
  hasPresence: boolean
  rows: TimelineRow[]
  sprite: VideoAsset['sprite']
  clockLabel: (t: number) => { label: string; inPlay: boolean }
  /** Desfase para que las marcas caigan en minutos redondos del reloj de partido. */
  tickOffset: (t: number) => number
}
export interface Band { id: 'ruler' | 'film' | 'parts' | 'reviewed' | 'control' | 'sequences' | 'presence' | `row:${string}`; label: string; top: number; height: number }

export function bandsOf(m: TimelineModel, labels: Record<'parts' | 'reviewed' | 'control' | 'sequences' | 'presence' | 'events', string>): Band[] {
  const out: Band[] = []
  let top = 0
  const add = (id: Band['id'], label: string, height: number, gap = 3) => { out.push({ id, label, top, height }); top += height + gap }
  add('ruler', '', 20, 0)
  if (m.sprite) add('film', '', 34)
  add('parts', labels.parts, 15)
  add('reviewed', labels.reviewed, 11)
  if (m.control.length) add('control', labels.control, 11)
  if (m.sequences.length) add('sequences', labels.sequences, 15)
  if (m.hasPresence) add('presence', labels.presence, 11)
  if (!m.rows.length) add('row:', labels.events, 17)
  for (const r of m.rows) add(`row:${r.family}`, r.label, 17)
  return out
}

export interface TimelinePalette { bg: string; panel2: string; panel3: string; line: string; strong: string; ink: string; ink2: string; ink3: string; accent: string; soft: string; own: string; rival: string; good: string; font: string }
export function readTimelinePalette(el: Element): TimelinePalette {
  const css = getComputedStyle(el), v = (n: string) => css.getPropertyValue(n).trim()
  return {
    bg: v('--panel'), panel2: v('--panel-2'), panel3: v('--panel-3'), line: v('--line'), strong: v('--line-strong'), ink: v('--ink'), ink2: v('--ink-2'), ink3: v('--ink-3'),
    accent: v('--accent'), soft: v('--accent-soft'), own: v('--s1'), rival: v('--s2'), good: v('--good-ink'), font: v('--font-narrow'),
  }
}

export interface TimelinePaint { view: View; range: Span | null; selectedId: string | null; hoverId: string | null; clipDraft: Span | null; film: HTMLImageElement | null }

function hatch(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
  ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath()
  for (let k = Math.floor((x - h) / 5) * 5; k < x + w; k += 5) { ctx.moveTo(k, y + h); ctx.lineTo(k + h, y) }
  ctx.stroke(); ctx.restore()
}

export function drawTimeline(ctx: CanvasRenderingContext2D, W: number, H: number, m: TimelineModel, bands: Band[], p: TimelinePaint, c: TimelinePalette) {
  const X = (t: number) => xOf(p.view, W, t)
  const end = p.view.start + p.view.span
  const seen = <S extends Span>(items: S[]) => items.filter((s) => s.end >= p.view.start && s.start <= end)
  const box = (s: Span, y: number, h: number, min = 1): [number, number, number, number] => {
    const a = Math.max(-2, X(s.start)), b = Math.min(W + 2, X(s.end))
    return [a, y, Math.max(min, b - a), h]
  }
  ctx.clearRect(0, 0, W, H)
  ctx.textBaseline = 'middle'; ctx.setLineDash([])

  if (p.range) { ctx.fillStyle = c.soft; ctx.fillRect(...box(p.range, 0, H, 2)) }

  for (const band of bands) {
    const { top: y, height: h } = band
    switch (band.id) {
      case 'ruler': {
        const step = tickStep(p.view, W)
        ctx.font = `500 11px ${c.font}`
        // Donde no caben dos marcas manda la del reloj de partido: «vídeo 00:00» no debe tapar el saque.
        const ticks: { x: number; label: string; inPlay: boolean }[] = []
        for (let t = Math.floor(p.view.start / step) * step - step; t <= end + step; t += step) {
          // El desfase del paso siguiente también cuenta: si una parte empieza entre dos marcas, su 00:00 es de los dos.
          const at = [...new Set([m.tickOffset(t), m.tickOffset(t + step)])].map((o) => ({ o, at: t + o % step })).filter((k) => m.tickOffset(k.at) === k.o).map((k) => k.at).sort((x, y) => x - y)
          for (const k of at) {
            const x = X(k), last = ticks.at(-1)
            if (k < 0 || k > m.duration || x < -40 || x > W) continue
            const tick = { x, ...m.clockLabel(k) }
            if (!last || x - last.x >= 60) ticks.push(tick)
            else if (tick.inPlay && !last.inPlay) ticks[ticks.length - 1] = tick
          }
        }
        for (const { x, label, inPlay } of ticks) {
          ctx.fillStyle = c.strong; ctx.fillRect(Math.round(x), y + h - 6, 1, 6)
          ctx.fillStyle = inPlay ? c.ink2 : c.ink3
          ctx.fillText(label, x + 8, y + h / 2)     // deja sitio al triángulo del cabezal
        }
        ctx.fillStyle = c.line; ctx.fillRect(0, y + h - 1, W, 1)
        break
      }
      case 'film': {
        const s = m.sprite
        if (!s) break
        ctx.fillStyle = c.panel2; ctx.fillRect(Math.max(0, X(0)), y, Math.min(W, X(m.duration)) - Math.max(0, X(0)), h)
        if (!p.film) break
        const w = h * (s.tile_w / s.tile_h)
        // Casillas ancladas al vídeo y no a la ventana: al desplazarse, cada imagen se mueve con su instante.
        const slot = (w / W) * p.view.span
        for (let k = Math.max(0, Math.floor(p.view.start / slot)); k * slot < Math.min(end, m.duration); k++) {
          const i = Math.min(s.count - 1, Math.floor(((k + 0.5) * slot) / s.interval_s))
          ctx.drawImage(p.film, (i % s.cols) * s.tile_w, Math.floor(i / s.cols) * s.tile_h, s.tile_w, s.tile_h, X(k * slot), y, w - 1, h)
        }
        break
      }
      case 'parts':
        ctx.font = `600 11px ${c.font}`
        for (const s of seen(m.segments).toSorted((a, b) => Number(b.kind === 'play') - Number(a.kind === 'play'))) {
          const r = box(s, y, h)
          if (s.kind === 'play') { ctx.fillStyle = c.panel3; ctx.fillRect(...r) } else { ctx.fillStyle = c.bg; ctx.fillRect(...r); hatch(ctx, ...r, c.strong) }
          const left = Math.max(0, r[0]) + 6, room = r[0] + r[2] - left - 4
          if (ctx.measureText(s.label).width < room) {
            if (s.kind !== 'play') { ctx.fillStyle = c.bg; ctx.fillRect(left - 3, y + 1, ctx.measureText(s.label).width + 6, h - 2) }
            ctx.fillStyle = s.kind === 'play' ? c.ink : c.ink2; ctx.fillText(s.label, left, y + h / 2 + 0.5)
          }
        }
        break
      case 'reviewed':
        ctx.fillStyle = c.panel2; ctx.fillRect(0, y + 3, W, h - 6)
        ctx.fillStyle = c.good
        for (const s of seen(m.coverage)) ctx.fillRect(...box(s, y + 3, h - 6))
        break
      case 'control':
        for (const s of seen(m.control)) {
          const r = box(s, y + 2, h - 4)
          if (s.who === 'own' || s.who === 'rival') { ctx.globalAlpha = s.proposed ? 0.45 : 1; ctx.fillStyle = c[s.who]; ctx.fillRect(...r); ctx.globalAlpha = 1 } else if (s.who === 'contested') hatch(ctx, ...r, c.ink2)
          else { ctx.fillStyle = c.line; ctx.fillRect(...r) }
        }
        break
      case 'sequences':
        ctx.font = `600 11px ${c.font}`
        for (const s of seen(m.sequences)) {
          const r = box(s, y + 1, h - 2, 3), left = Math.max(0, r[0]) + 5
          ctx.fillStyle = c.panel3; ctx.fillRect(...r)
          ctx.fillStyle = s.who === 'unknown' ? c.ink3 : c[s.who]; ctx.fillRect(r[0], r[1], 3, r[3])
          if (ctx.measureText(s.label).width < r[0] + r[2] - left - 3) { ctx.fillStyle = c.ink; ctx.fillText(s.label, left, y + h / 2 + 0.5) }
        }
        break
      case 'presence':
        for (const s of seen(m.gaps)) hatch(ctx, ...box(s, y + 2, h - 4, 2), c.ink3)
        for (const s of seen(m.presence)) {
          const r = box(s, y + 4, h - 8)
          ctx.fillStyle = c.accent
          if (s.proposed) for (let x = r[0]; x < r[0] + r[2]; x += 7) ctx.fillRect(x, r[1], Math.min(4, r[0] + r[2] - x), r[3])
          else ctx.fillRect(...r)
        }
        break
      default: {
        ctx.fillStyle = c.panel2; ctx.fillRect(0, y + h, W, 1)
        const row = m.rows.find((r) => `row:${r.family}` === band.id)
        if (!row) break
        const paint = (e: TimelineRow['events'][number]) => {
          const selected = e.id === p.selectedId
          const [x, , w] = box({ start: e.t, end: e.tEnd ?? e.t }, y, h, 4)
          if (selected) {
            const clip = p.clipDraft ?? { start: e.clipStart, end: e.clipEnd }
            ctx.fillStyle = c.soft; ctx.fillRect(...box(clip, y, h, 2))
            ctx.fillStyle = c.accent
            for (const t of [clip.start, clip.end]) ctx.fillRect(Math.round(X(t)) - 1.5, y, 3, h)
          }
          const color = selected ? c.accent : e.id === p.hoverId || e.mine ? c.ink : c.ink3
          if (e.status === 'proposed' || e.status === 'deferred') {
            ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.strokeRect(Math.round(x) - 1.5, y + 3.5, Math.max(6, w), h - 7); ctx.setLineDash([])
          } else { ctx.fillStyle = color; ctx.fillRect(Math.round(x) - 1, y + 2, w, h - 4) }
        }
        const list = visibleEvents(row.events, p.view)
        list.forEach((e) => e.id !== p.selectedId && paint(e))
        const sel = row.events.find((e) => e.id === p.selectedId)
        if (sel) paint(sel)
      }
    }
  }
  if (p.range) { ctx.fillStyle = c.accent; for (const t of [p.range.start, p.range.end]) ctx.fillRect(Math.round(X(t)) - 1, 0, 2, H) }
}
