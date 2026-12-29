// Dibujo del plano en Canvas. Recibe datos ya decididos por el motor y solo los pinta.
import type { Board, Danger, GameState, Id, TrackDef, TrainClass } from '../../engine/index.ts'
import { travelTime } from '../../engine/index.ts'
import type { Point } from '../../scenarios/geometry.ts'
import { contours, dryness, sample, type Terrain } from './terrain.ts'
import { lineOf, pointOn } from './layout.ts'

export const INK = {
  sea: '#06161e', seaLine: '#1b5563', flood: '#0b2f3a', floodLine: '#2a7480',
  land1: '#142c33', land2: '#1a373e', land3: '#21444a', coast: '#59d3b6', block: '#0f252c', blockTop: '#28505a',
  light: '#ffe2a6', rail: '#dff3e6', dark: '#041017', amber: '#f7b94a', coral: '#ff6f5b', cream: '#fff4dc', off: '#6f8a8e', green: '#59d3b6',
}

export interface View { scale: number; x: number; y: number; width: number; height: number; dpr: number }

const scratch = { now: null as Float32Array | null, next: null as Float32Array | null }

function trace(ctx: CanvasRenderingContext2D, line: Point[], closed: boolean): void {
  const n = line.length
  if (n < 3) return
  ctx.moveTo((line[0]!.x + line[1]!.x) / 2, (line[0]!.y + line[1]!.y) / 2)
  for (let i = 1; i < n - 1; i++) {
    const p = line[i]!, q = line[i + 1]!
    ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2)
  }
  if (closed) ctx.closePath()
}
const isRing = (l: Point[]) => l.length > 2 && l[0]!.x === l.at(-1)!.x && l[0]!.y === l.at(-1)!.y
function region(ctx: CanvasRenderingContext2D, lines: Point[][]): void { ctx.beginPath(); for (const l of lines) trace(ctx, l, true) }

const fixed = new WeakMap<Terrain, { depth: Point[][][]; old: Point[][] }>()

/** Mar, tierra, casas y las dos líneas de la marea: la de ahora y la que se espera al acabar el turno. */
export function drawTerrain(ctx: CanvasRenderingContext2D, t: Terrain, o: {
  levels: Record<Id, number>; next: Record<Id, number> | null; lit: (sector: string | null) => boolean; u: number
}): void {
  const { u } = o
  let base = fixed.get(t)
  if (!base) {
    base = { depth: [14, 32, 56, 88].map(d => contours(t.sea, d)), old: contours(t.height, 0) }
    fixed.set(t, base)
  }
  const now = (scratch.now ??= new Float32Array(t.height.length))
  dryness(t, o.levels, now)

  ctx.lineJoin = 'round'
  base.depth.forEach((lines, i) => {
    ctx.beginPath()
    for (const l of lines) trace(ctx, l, isRing(l))
    ctx.strokeStyle = INK.seaLine
    ctx.globalAlpha = 0.62 - i * 0.14
    ctx.lineWidth = u * (i ? 0.8 : 1.1)
    ctx.setLineDash(i % 2 ? [u * 2, u * 6] : [])
    ctx.stroke()
  })
  ctx.setLineDash([])
  ctx.globalAlpha = 1

  // Tierra que ya está bajo el agua: se sigue viendo su silueta, rayada.
  region(ctx, base.old)
  ctx.fillStyle = INK.flood
  ctx.fill('evenodd')
  ctx.save()
  ctx.clip('evenodd')
  ctx.strokeStyle = INK.floodLine
  ctx.globalAlpha = 0.5
  ctx.lineWidth = u * 0.9
  ctx.beginPath()
  for (let y = -160; y < 820; y += 11) for (let x = -160 + ((y / 11) % 2) * 13; x < 1180; x += 26) { ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 4, y - 3, x + 8, y); ctx.quadraticCurveTo(x + 12, y + 3, x + 16, y) }
  ctx.stroke()
  ctx.restore()

  const coast = contours(now, 0)
  region(ctx, coast)
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,.7)'
  ctx.shadowBlur = 14
  ctx.fillStyle = INK.land1
  ctx.fill('evenodd')
  ctx.restore()
  region(ctx, contours(now, 2.2)); ctx.fillStyle = INK.land2; ctx.fill('evenodd')
  region(ctx, contours(now, 6)); ctx.fillStyle = INK.land3; ctx.fill('evenodd')

  for (const k of t.blocks) {
    const dry = sample(now, k.x + k.w / 2, k.y + k.h / 2)
    if (dry < 0) { if (dry > -2.5) { ctx.globalAlpha = 0.4; ctx.fillStyle = '#164552'; ctx.fillRect(k.x, k.y, k.w, k.h); ctx.globalAlpha = 1 } continue }
    ctx.fillStyle = INK.block
    ctx.fillRect(k.x, k.y + 1.6, k.w, k.h)
    ctx.fillStyle = INK.blockTop
    ctx.globalAlpha = 0.34 + k.shade * 0.4
    ctx.fillRect(k.x, k.y, k.w, k.h)
    ctx.globalAlpha = 1
    if (!o.lit(k.sector)) continue
    ctx.fillStyle = INK.light
    k.lights.forEach((p, i) => { ctx.globalAlpha = i ? 0.55 : 0.9; ctx.fillRect(p.x - 0.8, p.y - 0.8, 1.7, 1.7) })
    ctx.globalAlpha = 1
  }

  ctx.beginPath()
  for (const l of coast) trace(ctx, l, isRing(l))
  ctx.strokeStyle = INK.coast
  ctx.globalAlpha = 0.2
  ctx.lineWidth = u * 6
  ctx.stroke()
  ctx.globalAlpha = 0.95
  ctx.lineWidth = u * 1.5
  ctx.stroke()
  ctx.globalAlpha = 1

  if (o.next) {
    // Hasta aquí llegará el agua si no cambia nada. Solo donde la costa se mueve.
    const then = (scratch.next ??= new Float32Array(t.height.length))
    dryness(t, o.next, then)
    ctx.beginPath()
    for (const l of contours(then, 0)) {
      let run: Point[] = []
      const flush = () => { if (run.length > 4) trace(ctx, run, false); run = [] }
      for (const p of l) { if (sample(now, p.x, p.y) > 0.22) run.push(p); else flush() }
      flush()
    }
    ctx.strokeStyle = INK.amber
    ctx.lineWidth = u * 1.7
    ctx.setLineDash([u * 5, u * 4])
    ctx.stroke()
    ctx.setLineDash([])
  }
}

export interface TrackLook { danger: Danger; powered: boolean; closed: boolean; worn: boolean; blocked: boolean; faded: boolean; selected: boolean }

const offsetLine = (line: Point[], d: number): Point[] => line.map((p, i) => {
  const a = line[Math.max(0, i - 1)]!, b = line[Math.min(line.length - 1, i + 1)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1
  return { x: p.x - ((b.y - a.y) / l) * d, y: p.y + ((b.x - a.x) / l) * d }
})
const poly = (ctx: CanvasRenderingContext2D, line: Point[]) => { ctx.beginPath(); line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))) }

/** Una vía. El tipo se lee por la forma (traviesas, portales, galones) y el estado por el trazo, además del color. */
export function drawTrack(ctx: CanvasRenderingContext2D, b: Board, t: TrackDef, k: TrackLook, cls: TrainClass | null, u: number): void {
  const line = lineOf(b, t)
  if (line.length < 2) return
  ctx.lineCap = 'butt'
  ctx.globalAlpha = k.faded ? 0.3 : 1
  if (k.selected) { poly(ctx, line); ctx.strokeStyle = INK.cream; ctx.globalAlpha = 0.35; ctx.lineWidth = u * 18; ctx.stroke(); ctx.globalAlpha = 1 }

  poly(ctx, line)
  ctx.strokeStyle = INK.dark
  ctx.lineWidth = u * (t.double ? 15 : 11)
  if (t.kind === 'tunel') ctx.setLineDash([u * 9, u * 4])
  ctx.stroke()
  ctx.setLineDash([])
  if (t.kind === 'puente') {
    ctx.strokeStyle = '#7fa7a5'
    ctx.lineWidth = u * (t.double ? 17 : 13)
    ctx.setLineDash([u * 1.6, u * 6.4])
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineWidth = u * (t.double ? 11 : 8)
    ctx.strokeStyle = INK.dark
    ctx.stroke()
  }

  const usable = k.danger !== 'cortada' && k.powered && !k.closed && !k.worn && !k.blocked
  const color = k.danger === 'cortada' ? INK.coral : !k.powered || k.closed || k.worn || k.blocked ? INK.off : k.danger === 'riesgo' ? INK.amber : INK.rail
  const strands = t.double ? [offsetLine(line, u * 3), offsetLine(line, -u * 3)] : [line]
  for (const s of strands) {
    if (usable && !k.faded) { poly(ctx, s); ctx.strokeStyle = color; ctx.globalAlpha = 0.16; ctx.lineWidth = u * 9; ctx.stroke(); ctx.globalAlpha = 1 }
    poly(ctx, s)
    ctx.strokeStyle = color
    ctx.lineWidth = u * (t.double ? 2.2 : 3)
    ctx.setLineDash(k.danger === 'cortada' ? [u * 2, u * 6] : !k.powered ? [u * 2, u * 4] : k.danger === 'riesgo' ? [u * 10, u * 4] : t.kind === 'tunel' ? [u * 9, u * 4] : [])
    ctx.stroke()
    ctx.setLineDash([])
  }

  const mark = (p: number, fn: (q: Point, angle: number) => void) => {
    const q = pointOn(b, t, p), a = pointOn(b, t, Math.max(0, p - 0.03)), c = pointOn(b, t, Math.min(1, p + 0.03))
    ctx.save(); ctx.translate(q.x, q.y); fn(q, Math.atan2(c.y - a.y, c.x - a.x)); ctx.restore()
  }
  // Una muesca por cada turno de viaje.
  const time = cls ? travelTime(t, cls) : t.time
  for (let i = 1; i < time; i++) mark(i / time, (_, a) => {
    ctx.rotate(a); ctx.fillStyle = INK.dark; ctx.fillRect(-u * 2.6, -u * 8, u * 5.2, u * 16); ctx.fillStyle = color; ctx.fillRect(-u * 1, -u * 7, u * 2, u * 14)
  })
  if (t.kind === 'rampa') for (const p of [0.26, 0.74]) mark(p, (_, a) => {
    ctx.rotate(a); ctx.strokeStyle = color; ctx.lineWidth = u * 1.6
    for (const d of [-3, 3]) { ctx.beginPath(); ctx.moveTo(u * (d - 3), -u * 6.5); ctx.lineTo(u * (d + 2), 0); ctx.lineTo(u * (d - 3), u * 6.5); ctx.stroke() }
  })
  if (t.kind === 'tunel') for (const p of [0.17, 0.83]) mark(p, (_, a) => {
    ctx.rotate(a + (p > 0.5 ? Math.PI : 0)); ctx.strokeStyle = color; ctx.lineWidth = u * 1.8
    ctx.beginPath(); ctx.arc(0, 0, u * 8, Math.PI / 2, (Math.PI * 3) / 2); ctx.stroke()
  })
  if (k.danger === 'cortada') for (const p of [0.34, 0.66]) mark(p, () => cross(ctx, u * 5, INK.coral, u))
  ctx.globalAlpha = 1
}
function cross(ctx: CanvasRenderingContext2D, r: number, color: string, u: number): void {
  ctx.beginPath(); ctx.arc(0, 0, r * 1.5, 0, 7); ctx.fillStyle = INK.dark; ctx.fill()
  ctx.strokeStyle = color; ctx.lineWidth = u * 2.2
  ctx.beginPath(); ctx.moveTo(-r, -r); ctx.lineTo(r, r); ctx.moveTo(r, -r); ctx.lineTo(-r, r); ctx.stroke()
}

export interface RouteOverlay { train: Id; legs: { track: Id; from: Id }[]; strong: boolean; risk: boolean }

/** Recorrido pendiente de un tren, con flechas en el sentido de la marcha. */
export function drawRoute(ctx: CanvasRenderingContext2D, b: Board, r: RouteOverlay, u: number, phase: number): void {
  for (const leg of r.legs) {
    const t = b.track.get(leg.track)
    if (!t) continue
    const base = lineOf(b, t), line = t.a === leg.from ? base : [...base].reverse()
    const side = offsetLine(line, u * 8)
    poly(ctx, side)
    ctx.lineCap = 'round'
    ctx.strokeStyle = INK.dark
    ctx.lineWidth = u * (r.strong ? 7 : 4.5)
    ctx.stroke()
    ctx.strokeStyle = r.risk ? INK.coral : INK.cream
    ctx.globalAlpha = r.strong ? 1 : 0.55
    ctx.lineWidth = u * (r.strong ? 3.4 : 1.8)
    if (r.strong) { ctx.setLineDash([u * 9, u * 7]); ctx.lineDashOffset = -phase * u * 16 }
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineCap = 'butt'
    if (r.strong) {
      const p = side[Math.floor((side.length - 1) / 2)]!, q = side[Math.ceil((side.length - 1) / 2) + (side.length % 2 ? 1 : 0)] ?? side.at(-1)!
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
      ctx.save()
      ctx.translate(mid.x, mid.y)
      ctx.rotate(Math.atan2(q.y - p.y, q.x - p.x))
      ctx.fillStyle = r.risk ? INK.coral : INK.cream
      ctx.beginPath(); ctx.moveTo(u * 9, 0); ctx.lineTo(-u * 5, -u * 6.5); ctx.lineTo(-u * 2, 0); ctx.lineTo(-u * 5, u * 6.5); ctx.closePath(); ctx.fill()
      ctx.restore()
    }
    ctx.globalAlpha = 1
  }
}

export interface TrainSprite { x: number; y: number; angle: number; cls: TrainClass; fill: number; moving: boolean; stalled: boolean; selected: boolean }
const CARS: Record<TrainClass, number> = { ligero: 1, metropolitano: 2, evacuacion: 3 }

/** Un tren visto desde arriba: un vagón el ligero, dos el metropolitano, tres el de evacuación. Se llena de luz según los viajeros. */
export function drawTrain(ctx: CanvasRenderingContext2D, s: TrainSprite, u: number): void {
  const cars = CARS[s.cls], len = u * 17, gap = u * 1.6, w = u * 11.5, total = cars * len + (cars - 1) * gap
  ctx.save()
  ctx.translate(s.x, s.y)
  ctx.rotate(s.angle)
  if (s.moving && !s.stalled) {
    const beam = ctx.createLinearGradient(total / 2, 0, total / 2 + u * 58, 0)
    beam.addColorStop(0, 'rgba(255,236,190,.55)')
    beam.addColorStop(1, 'rgba(255,236,190,0)')
    ctx.fillStyle = beam
    ctx.beginPath(); ctx.moveTo(total / 2, -u * 3); ctx.lineTo(total / 2 + u * 58, -u * 17); ctx.lineTo(total / 2 + u * 58, u * 17); ctx.lineTo(total / 2, u * 3); ctx.fill()
  }
  if (s.selected) { ctx.strokeStyle = INK.cream; ctx.lineWidth = u * 2; ctx.beginPath(); ctx.roundRect(-total / 2 - u * 5, -w / 2 - u * 5, total + u * 10, w + u * 10, u * 8); ctx.stroke() }
  for (let i = 0; i < cars; i++) {
    const x = -total / 2 + i * (len + gap)
    ctx.fillStyle = s.stalled ? '#5b2a2a' : '#0b1d24'
    ctx.strokeStyle = s.stalled ? INK.coral : INK.cream
    ctx.lineWidth = u * 1.5
    ctx.beginPath(); ctx.roundRect(x, -w / 2, len, w, i === cars - 1 ? [u * 2, u * 5, u * 5, u * 2] : u * 2); ctx.fill(); ctx.stroke()
    const part = Math.max(0, Math.min(1, s.fill * cars - i))
    if (part > 0) { ctx.fillStyle = s.stalled ? INK.coral : INK.light; ctx.fillRect(x + u * 2.5, -w / 2 + u * 2.6, (len - u * 5) * part, w - u * 5.2) }
  }
  ctx.restore()
}

/** Lluvia: trazos cortos y alguna onda sobre el mar. Nunca sobre los rótulos, que van en otra capa. */
export function drawRain(ctx: CanvasRenderingContext2D, w: number, h: number, time: number): void {
  ctx.strokeStyle = 'rgba(160,205,210,.17)'
  ctx.lineWidth = 1
  ctx.beginPath()
  const n = Math.round((w * h) / 9000)
  for (let i = 0; i < n; i++) {
    const sx = (Math.sin(i * 127.1) * 43758.5453) % 1, sy = (Math.sin(i * 311.7) * 24634.6345) % 1
    const x = ((sx + 1) * 0.5 * (w + 80) - time * 0.02) % (w + 80), y = ((sy + 1) * 0.5 * h + time * (0.22 + (i % 5) * 0.03)) % h
    ctx.moveTo(x, y); ctx.lineTo(x - 2.5, y + 11)
  }
  ctx.stroke()
}

export function trackLook(b: Board, s: GameState, id: Id, danger: Danger, powered: boolean): Omit<TrackLook, 'faded' | 'selected'> {
  const st = s.tracks[id]!
  return { danger, powered, closed: (b.gatesOfTrack.get(id) ?? []).some(g => s.gates[g.id] !== 'abierta'), worn: st.crossings === 0, blocked: st.blocked > 0 }
}
