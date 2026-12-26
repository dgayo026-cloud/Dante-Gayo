/**
 * Campo reutilizable en SVG. Las unidades son metros: quien lo usa dibuja dentro en coordenadas del campo.
 * No gira nada: los datos llegan ya en el sentido en que se quieren ver (ver coords.ts). Las marcas son simétricas.
 */
import { useId, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { FormatDef } from '@/api/types'
import { t } from '@/i18n'
import { penaltyArc, type Dims, type Point } from './coords'
import './pitch.css'

const MARGIN = 3

export function Markings({ dims: { length: L, width: W }, format: f }: { dims: Dims; format: FormatDef | undefined }) {
  const box = (depth: number | null | undefined, wide: number | null | undefined) => depth && wide
    ? <>{[0, L - depth].map((x) => <rect key={x} x={x} y={(W - wide) / 2} width={depth} height={wide} />)}</> : null
  return (
    <g className="pt-lines">
      <rect x={0} y={0} width={L} height={W} />
      <line x1={L / 2} x2={L / 2} y1={0} y2={W} />
      {f?.circle_r_m && <><circle cx={L / 2} cy={W / 2} r={f.circle_r_m} /><circle className="pt-dot" cx={L / 2} cy={W / 2} r={0.35} /></>}
      {box(f?.area_depth_m, f?.area_width_m)}{box(f?.goal_area_depth_m, f?.goal_area_width_m)}
      {f?.penalty_m && [f.penalty_m, L - f.penalty_m].map((x) => <circle key={x} className="pt-dot" cx={x} cy={W / 2} r={0.35} />)}
      {f && (['left', 'right'] as const).map((s) => { const d = penaltyArc(f, { length: L, width: W }, s); return d && <path key={s} d={d} /> })}
      {f?.goal_width_m && [-1.6, L].map((x) => <rect key={x} className="pt-goal" x={x} y={(W - f.goal_width_m!) / 2} width={1.6} height={f.goal_width_m!} />)}
    </g>
  )
}

export interface PitchProps {
  dims: Dims; format: FormatDef | undefined
  /** Qué se ve, para quien no lo ve. */
  label: string
  /** Hacia dónde ataca el equipo tal como se está dibujando. null: no se sabe o no es el mismo en todo. */
  attack?: 'right' | 'left' | null
  /** Pulsar o pasar por encima, con el punto en metros y los metros que ocupan 24 píxeles. */
  onPoint?: (at: Point, reach: number, kind: 'click' | 'move') => void
  onLeave?: () => void
  onStep?: (dir: 1 | -1) => void
  children?: ReactNode
  /** Capa HTML encima (globo de datos), con la función que pasa de metros a tanto por ciento. */
  overlay?: (at: (p: Point) => { left: string; top: string }) => ReactNode
}

export function Pitch({ dims, format, label, attack = null, onPoint, onLeave, onStep, children, overlay }: PitchProps) {
  const svg = useRef<SVGSVGElement>(null)
  const arrow = useId()
  const W = dims.length + 2 * MARGIN, H = dims.width + 2 * MARGIN
  const send = (e: PointerEvent, kind: 'click' | 'move') => {
    const r = svg.current!.getBoundingClientRect(), k = W / r.width
    onPoint?.({ x: (e.clientX - r.left) * k - MARGIN, y: (e.clientY - r.top) * k - MARGIN }, 24 * k, kind)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : null
    if (!dir || !onStep) return
    e.preventDefault()
    onStep(dir)
  }
  return (
    <figure className="pt">
      <div className="pt-field" style={{ aspectRatio: `${W} / ${H}` }}>
        <svg ref={svg} viewBox={`${-MARGIN} ${-MARGIN} ${W} ${H}`} role={onStep ? 'group' : 'img'} aria-label={label} tabIndex={onStep ? 0 : undefined}
          onPointerMove={onPoint && ((e) => send(e, 'move'))} onPointerLeave={onLeave} onClick={onPoint && ((e) => send(e as unknown as PointerEvent, 'click'))} onKeyDown={onKeyDown}>
          <Markings dims={dims} format={format} />
          {children}
        </svg>
        {overlay?.((p) => ({ left: `${((p.x + MARGIN) / W) * 100}%`, top: `${((p.y + MARGIN) / H) * 100}%` }))}
      </div>
      <figcaption className="pt-attack xs muted">
        {attack ? <svg width={74} height={10} viewBox="0 0 74 10" aria-hidden style={attack === 'left' ? { transform: 'scaleX(-1)' } : undefined}><defs><marker id={arrow} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto"><path d="M1 1 9 5 1 9" fill="none" stroke="var(--ink-2)" strokeWidth={1.6} /></marker></defs><line x1={0} y1={5} x2={72} y2={5} stroke="var(--ink-2)" strokeWidth={1.2} markerEnd={`url(#${arrow})`} /></svg> : null}
        {t(attack === 'right' ? 'analisis.ataca_derecha' : attack === 'left' ? 'analisis.ataca_izquierda' : 'analisis.ataca_sin_saber')}
      </figcaption>
    </figure>
  )
}
