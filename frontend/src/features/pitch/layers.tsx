/** Lo que se dibuja sobre el campo. Cada tipo de dato se distingue por forma o trazo, además de por color. */
import type { HeatmapResult, PitchData } from '@/api/types'
import { t, type TextKey } from '@/i18n'
import { heatMax, heatStep, type Dims, type Point, type Shown } from './coords'

export type Shape = 'dot' | 'ring' | 'cross' | 'triangle' | 'square' | 'diamond'
export interface Look { shape: Shape; color: string; dash?: string; key: TextKey }

const OK: Look = { shape: 'dot', color: 'var(--s1)', key: 'analisis.ley_pase_ok' }
const PASS: Record<string, Look> = { success: OK, unknown: { shape: 'ring', color: 'var(--ink-3)', dash: '0.6 1.4', key: 'analisis.ley_pase_sin' } }
const PASS_KO: Look = { shape: 'cross', color: 'var(--s2)', dash: '2 1.4', key: 'analisis.ley_pase_ko' }
const SHOT: Record<string, Look> = {
  goal: { shape: 'diamond', color: 'var(--s3)', key: 'analisis.ley_tiro_gol' }, saved: { shape: 'dot', color: 'var(--s1)', key: 'analisis.ley_tiro_puerta' },
  unknown: { shape: 'ring', color: 'var(--ink-3)', key: 'analisis.ley_sin_resultado' },
}
const SHOT_OFF: Look = { shape: 'cross', color: 'var(--s2)', key: 'analisis.ley_tiro_fuera' }, SHOT_BLOCK: Look = { shape: 'square', color: 'var(--s2)', key: 'analisis.ley_tiro_bloqueado' }
const LOSS: Look = { shape: 'cross', color: 'var(--s2)', key: 'analisis.ley_perdida' }, WON: Look = { shape: 'triangle', color: 'var(--s3)', key: 'analisis.ley_recuperacion' }
const TOUCH: Look = { shape: 'dot', color: 'var(--s1)', key: 'analisis.ley_accion' }

export function lookOf(p: Pick<Shown, 'type' | 'outcome'>): Look {
  if (p.type === 'pass' || p.type === 'gk_distribution') return PASS[p.outcome ?? 'unknown'] ?? PASS_KO
  if (p.type === 'shot' || p.type === 'penalty') return p.outcome === 'blocked' ? SHOT_BLOCK : SHOT[p.outcome ?? 'unknown'] ?? SHOT_OFF
  if (p.type === 'loss') return LOSS
  if (p.type === 'recovery' || p.type === 'interception') return WON
  return TOUCH
}

export function Glyph({ shape, x, y, r, color }: { shape: Shape; x: number; y: number; r: number; color: string }) {
  const fill = { fill: color, stroke: 'var(--panel)', strokeWidth: 2, vectorEffect: 'non-scaling-stroke' as const }
  const line = { fill: 'none', stroke: color, strokeWidth: 2.2, vectorEffect: 'non-scaling-stroke' as const, strokeLinecap: 'round' as const }
  switch (shape) {
    case 'dot': return <circle cx={x} cy={y} r={r} {...fill} />
    case 'ring': return <circle cx={x} cy={y} r={r * 0.85} {...line} />
    case 'square': return <rect x={x - r * 0.85} y={y - r * 0.85} width={r * 1.7} height={r * 1.7} {...fill} />
    case 'diamond': return <path d={`M${x} ${y - r * 1.4} ${x + r * 1.4} ${y} ${x} ${y + r * 1.4} ${x - r * 1.4} ${y}z`} {...fill} />
    case 'triangle': return <path d={`M${x} ${y - r * 1.2} ${x + r * 1.15} ${y + r * 0.8} ${x - r * 1.15} ${y + r * 0.8}z`} {...fill} />
    case 'cross': return <path d={`M${x - r * 0.75} ${y - r * 0.75}l${r * 1.5} ${r * 1.5}M${x + r * 0.75} ${y - r * 0.75}l${-r * 1.5} ${r * 1.5}`} {...line} />
  }
}

const head = (a: Point, b: Point, size: number) => {
  const k = Math.atan2(b.y - a.y, b.x - a.x), at = (s: number) => `${b.x - size * Math.cos(k + s)} ${b.y - size * Math.sin(k + s)}`
  return `M${at(0.45)}L${b.x} ${b.y}L${at(-0.45)}`
}

/** Acciones: un símbolo donde ocurren y, si se mueve el balón, una flecha hasta el destino. */
export function Points({ points, dims, active, near }: { points: Shown[]; dims: Dims; active: string | null; near?: string | null }) {
  const r = dims.length / 90, dimmed = active !== null
  const order = [...points].sort((a, b) => Number(a.event_id === active) - Number(b.event_id === active))
  return (
    <g>
      {order.map((p) => {
        const look = lookOf(p), on = p.event_id === active || p.event_id === near
        return (
          <g key={p.event_id} opacity={on ? 1 : dimmed ? 0.38 : 0.92} data-event={p.event_id}>
            {p.end && <path d={`M${p.x} ${p.y}L${p.end.x} ${p.end.y}`} stroke={look.color} strokeWidth={on ? 3 : 1.8} strokeDasharray={look.dash} vectorEffect={look.dash ? undefined : 'non-scaling-stroke'} style={look.dash ? { strokeWidth: on ? 0.5 : 0.3 } : undefined} fill="none" />}
            {p.end && Math.hypot(p.end.x - p.x, p.end.y - p.y) > r * 3 && <path d={head(p, p.end, dims.length / 60)} stroke={look.color} strokeWidth={on ? 3 : 1.8} vectorEffect="non-scaling-stroke" fill="none" strokeLinejoin="round" />}
            <Glyph shape={look.shape} x={p.x} y={p.y} r={on ? r * 1.5 : r} color={look.color} />
            {p.flags.includes('proposed') && <circle cx={p.x} cy={p.y} r={r * 2} fill="none" stroke="var(--ink-2)" strokeWidth={0.2} strokeDasharray="0.5 0.5" />}
            {p.event_id === active && <circle cx={p.x} cy={p.y} r={r * 2.4} fill="none" stroke="var(--accent)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />}
          </g>
        )
      })}
    </g>
  )
}

export function Heat({ heat, values, dims }: { heat: HeatmapResult; values: number[][]; dims: Dims }) {
  const max = heatMax(heat), w = dims.length / heat.cols, h = dims.width / heat.rows
  return <g>{values.flatMap((row, y) => row.map((v, x) => { const s = heatStep(v, max); return s > 0 && <rect key={`${x}-${y}`} x={x * w + 0.08} y={y * h + 0.08} width={w - 0.16} height={h - 0.16} fill={`var(--seq-${s})`} /> }))}</g>
}

/** Conexiones de pase: el grosor es el número de pases; la flecha, quién se la da a quién. */
export function Connections({ connections, nodes, dims, active }: { connections: PitchData['connections']; nodes: Map<string, Point & { n: number }>; dims: Dims; active: string | null }) {
  const top = Math.max(1, ...connections.map((c) => c.n)), names = new Map(connections.flatMap((c) => [[c.from, c.from_name], [c.to, c.to_name]]))
  const r = dims.length / 62
  return (
    <g>
      {connections.map((c) => {
        const a = nodes.get(c.from), b = nodes.get(c.to)
        if (!a || !b) return null
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d, bend = Math.min(4, d * 0.12)
        const mid = { x: (a.x + b.x) / 2 + nx * bend, y: (a.y + b.y) / 2 + ny * bend }
        const to = Math.hypot(b.x - mid.x, b.y - mid.y) || 1, end = { x: b.x - ((b.x - mid.x) / to) * r * 1.3, y: b.y - ((b.y - mid.y) / to) * r * 1.3 }
        const on = active === `${c.from}>${c.to}`
        return (
          <g key={`${c.from}>${c.to}`} opacity={active && !on ? 0.25 : 0.85} stroke={on ? 'var(--accent)' : 'var(--s1)'} fill="none">
            <path d={`M${a.x} ${a.y}Q${mid.x} ${mid.y} ${end.x} ${end.y}`} strokeWidth={1.2 + (5 * c.n) / top} vectorEffect="non-scaling-stroke" />
            <path d={head(mid, end, r * 1.2)} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </g>
        )
      })}
      {[...nodes].filter(([id]) => names.has(id)).map(([id, p]) => (
        <g key={id}><circle cx={p.x} cy={p.y} r={r} fill="var(--panel-3)" stroke="var(--ink)" strokeWidth={1.6} vectorEffect="non-scaling-stroke" /><text className="pt-name" x={p.x} y={p.y - r * 1.5} fontSize={dims.length / 42}>{names.get(id)}</text></g>
      ))}
    </g>
  )
}

/** Leyenda de lo que hay dibujado, no de todo lo que podría haber. */
export function PointLegend({ points }: { points: Shown[] }) {
  const looks = [...new Map(points.map((p) => { const l = lookOf(p); return [l.key, l] })).values()]
  const lines = points.some((p) => p.end)
  return (
    <ul className="pt-legend">
      {looks.map((l) => <li key={l.key}><svg width={lines ? 34 : 14} height={14} viewBox={lines ? '-7 -7 34 14' : '-7 -7 14 14'} aria-hidden><Glyph shape={l.shape} x={0} y={0} r={4.5} color={l.color} />{lines && <line x1={7} x2={26} y1={0} y2={0} stroke={l.color} strokeWidth={2} strokeDasharray={l.dash ? '4 3' : undefined} />}</svg>{t(l.key)}</li>)}
      {points.some((p) => p.flags.includes('proposed')) && <li><svg width={16} height={16} viewBox="-8 -8 16 16" aria-hidden><circle r={6} fill="none" stroke="var(--ink-2)" strokeDasharray="2 2" /></svg>{t('analisis.ley_propuesta')}</li>}
    </ul>
  )
}
