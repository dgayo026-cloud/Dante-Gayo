/**
 * Campo pequeño para situar un evento, visto como lo ve la cámara: banda lejana arriba.
 * Guarda metros sin girar; la flecha dice hacia dónde ataca el equipo en esa parte.
 */
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { useFormats } from '@/api/queries'
import type { FormatDef, Id, MatchDetail } from '@/api/types'
import { t } from '@/i18n'

export interface FieldPoint { x: number; y: number }
type FieldMatch = Pick<MatchDetail, 'format' | 'field_length_m' | 'field_width_m' | 'home_team_id' | 'away_team_id' | 'periods'>

export function attacksRight(match: FieldMatch, teamId: Id | null, periodId: Id | null): boolean | null {
  const home = match.periods.find((p) => p.id === periodId)?.home_attacks
  if (!home || !teamId) return null
  if (teamId === match.home_team_id) return home === 'right'
  return teamId === match.away_team_id ? home === 'left' : null
}

export function useFieldSize(match: FieldMatch): { length: number; width: number; format: FormatDef } | null {
  const format = useFormats().data?.find((f) => f.id === match.format)
  const length = match.field_length_m ?? format?.length_m, width = match.field_width_m ?? format?.width_m
  return format && length && width ? { length, width, format } : null
}

function Markings({ length: L, width: W, format: f }: { length: number; width: number; format: FormatDef }) {
  const box = (depth: number | null, wide: number | null) => (depth && wide ? <><rect x={0} y={(W - wide) / 2} width={depth} height={wide} /><rect x={L - depth} y={(W - wide) / 2} width={depth} height={wide} /></> : null)
  return (
    <g fill="none" stroke="var(--ink-3)" strokeWidth={1} vectorEffect="non-scaling-stroke" className="ed-pitch-lines">
      <rect x={0} y={0} width={L} height={W} />
      <line x1={L / 2} y1={0} x2={L / 2} y2={W} />
      {f.circle_r_m && <circle cx={L / 2} cy={W / 2} r={f.circle_r_m} />}
      {box(f.area_depth_m, f.area_width_m)}{box(f.goal_area_depth_m, f.goal_area_width_m)}
      {f.goal_width_m && <><line x1={0} x2={0} y1={(W - f.goal_width_m) / 2} y2={(W + f.goal_width_m) / 2} strokeWidth={4} /><line x1={L} x2={L} y1={(W - f.goal_width_m) / 2} y2={(W + f.goal_width_m) / 2} strokeWidth={4} /></>}
    </g>
  )
}

export function MiniPitch({ match, teamId, periodId, start, end, placing, onPlace }: {
  match: FieldMatch; teamId: Id | null; periodId: Id | null
  start: FieldPoint | null; end: FieldPoint | null
  /** Qué punto coloca el clic. */
  placing: 'start' | 'end'
  onPlace: (p: FieldPoint) => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const size = useFieldSize(match)
  if (!size) return <p className="muted small">{t('editor.campo_sin_medidas')}</p>
  const { length: L, width: W } = size, M = 3
  const right = attacksRight(match, teamId, periodId)
  const clamp = (p: FieldPoint) => ({ x: Math.round(Math.min(L, Math.max(0, p.x)) * 10) / 10, y: Math.round(Math.min(W, Math.max(0, p.y)) * 10) / 10 })
  const onPointerDown = (e: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect()
    onPlace(clamp({ x: ((e.clientX - r.left) / r.width) * (L + 2 * M) - M, y: ((e.clientY - r.top) / r.height) * (W + 2 * M) - M }))
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!d) return
    e.preventDefault()
    const from = (placing === 'start' ? start : end) ?? start ?? { x: L / 2, y: W / 2 }, k = e.shiftKey ? 5 : 1
    onPlace(clamp({ x: from.x + d[0] * k, y: from.y + d[1] * k }))
  }
  const point = placing === 'start' ? start : end
  return (
    <div className="ed-pitch">
      <svg ref={svg} viewBox={`${-M} ${-M} ${L + 2 * M} ${W + 2 * M}`} role="application" tabIndex={0} data-teclas-propias
        aria-label={`${t(placing === 'start' ? 'editor.campo_colocar_inicio' : 'editor.campo_colocar_fin')}${point ? ` ${t('editor.campo_metros', { x: point.x, y: point.y })}` : ''}`}
        onPointerDown={onPointerDown} onKeyDown={onKeyDown}>
        <defs><marker id="ed-flecha" viewBox="0 0 10 10" refX={8} refY={5} markerWidth={5} markerHeight={5} orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="var(--accent)" /></marker></defs>
        <rect x={-M} y={-M} width={L + 2 * M} height={W + 2 * M} fill="var(--panel-2)" />
        <Markings {...size} />
        {start && end && <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" markerEnd="url(#ed-flecha)" />}
        {start && <circle cx={start.x} cy={start.y} r={L / 55} fill="var(--accent)" stroke="var(--panel-2)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
        {end && !start && <circle cx={end.x} cy={end.y} r={L / 55} fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="ed-pitch-notes xs muted">
        <span>{t('editor.campo_banda_lejana')}</span>
        {right === null ? <span>{t('editor.campo_sin_sentido')}</span> : <span className="ed-attack">{right ? <>{t('editor.campo_ataca')} →</> : <>← {t('editor.campo_ataca')}</>}</span>}
      </div>
    </div>
  )
}
