/** Anotaciones sobre el vídeo, en SVG con las medidas reales de la imagen. */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { Annotation } from '@/api/types'
import { useAtTime, type TimeSource } from '@/features/player/timeSource'
import type { VideoBox } from '@/features/player/VideoPlayer'
import { t } from '@/i18n'
import { arrowHead, conePath, dragHandle, fromDrag, handlesOf, moveBy, visibleAt, type Drawable, type Geometry, type Pt } from './geometry'
import { COLORS, type AnnotationsState } from './useAnnotations'
import './annotations.css'

function Shape({ a, box, ghost }: { a: Pick<Annotation, 'kind' | 'geometry' | 'style' | 'text'>; box: VideoBox; ghost?: boolean }) {
  const { width: W, height: H } = box, g = a.geometry, color = a.style.color ?? COLORS[0], width = a.style.width ?? 3
  const stroke = { stroke: color, strokeWidth: width, fill: 'none', strokeLinecap: 'round' as const }
  const group = { opacity: (a.style.opacity ?? 1) * (ghost ? 0.7 : 1), className: 'an-shape' }
  switch (a.kind) {
    case 'arrow': case 'line': {
      const bend = (a.style.curve ?? 0) * Math.hypot((g.x2 - g.x1) * W, (g.y2 - g.y1) * H)
      const mx = ((g.x1 + g.x2) / 2) * W, my = ((g.y1 + g.y2) / 2) * H - bend
      const d = `M${g.x1 * W} ${g.y1 * H}Q${mx} ${my} ${g.x2 * W} ${g.y2 * H}`
      // La punta sigue la tangente final de la curva, no la cuerda.
      const tip = bend ? { x1: mx / W, y1: my / H, x2: g.x2, y2: g.y2 } : g
      return <g {...group}><path d={d} {...stroke} />{a.kind === 'arrow' && <polygon points={arrowHead(tip, box, width)} fill={color} />}</g>
    }
    case 'circle': return <g {...group}><ellipse cx={g.x * W} cy={g.y * H} rx={g.rx * W} ry={g.ry * H} {...stroke} /></g>
    case 'spot': return <g {...group}><path fillRule="evenodd" fill="rgb(5 8 9 / 0.6)" d={`M0 0H${W}V${H}H0ZM${g.x * W - g.r * W} ${g.y * H}a${g.r * W} ${g.r * W} 0 1 0 ${2 * g.r * W} 0a${g.r * W} ${g.r * W} 0 1 0 ${-2 * g.r * W} 0Z`} pointerEvents="none" /><circle cx={g.x * W} cy={g.y * H} r={g.r * W} {...stroke} strokeWidth={2} /></g>
    case 'cone': return <g {...group}><path d={conePath(g, box)} fill={color} fillOpacity={0.24} stroke={color} strokeWidth={2} strokeLinejoin="round" /></g>
    case 'text': return <g {...group}><text x={g.x * W} y={g.y * H} fill={color} className="an-text">{a.text || t('editor.an_texto_vacio')}</text></g>
    default: return null
  }
}

type Drag = { mode: 'new'; kind: Drawable; from: Pt; to: Pt } | { mode: 'move' | 'handle'; id: string; kind: Annotation['kind']; handle: string; from: Pt; start: Geometry; geometry: Geometry }

export function AnnotationLayer({ box, time, state, editable = true, opacity = 1, onAskText }: { box: VideoBox; time: TimeSource; state: AnnotationsState; editable?: boolean; opacity?: number; onAskText?: (at: Geometry) => void }) {
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  // Clave de lo visible: mientras no cambie, React no repinta aunque avancen los fotogramas.
  const shown = useAtTime(time, (at) => visibleAt(state.items, at).map((a) => a.id).join(' '))
  const visible = useMemo(() => { const ids = new Set(shown.split(' ')); return state.items.filter((a) => ids.has(a.id)) }, [shown, state.items])
  const { tool, selected } = state
  const drawing = editable && tool !== null && tool !== 'select'
  useEffect(() => { if (!tool) setDrag(null) }, [tool])

  const at = (e: PointerEvent): Pt => { const r = svg.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  const grab = (e: PointerEvent, a: Annotation, handle: string) => {
    if (!editable || drawing) return
    e.stopPropagation(); svg.current!.setPointerCapture?.(e.pointerId)
    state.select(a.id); setDrag({ mode: handle === 'move' ? 'move' : 'handle', id: a.id, kind: a.kind, handle, from: at(e), start: a.geometry, geometry: a.geometry })
  }
  const onDown = (e: PointerEvent) => {
    if (drawing) { svg.current!.setPointerCapture?.(e.pointerId); const p = at(e); setDrag({ mode: 'new', kind: tool as Drawable, from: p, to: p }) } else state.select(null)
  }
  const onMove = (e: PointerEvent) => {
    if (!drag) return
    const p = at(e)
    if (drag.mode === 'new') setDrag({ ...drag, to: p })
    else setDrag({ ...drag, geometry: drag.mode === 'move' ? moveBy(drag.kind, drag.start, p.x - drag.from.x, p.y - drag.from.y) : dragHandle(drag.kind, drag.start, drag.handle, p, box) })
  }
  const onUp = () => {
    if (drag?.mode === 'new') { const g = fromDrag(drag.kind, drag.from, drag.to, box); if (drag.kind === 'text') onAskText?.(g); else state.create(drag.kind, g) } else if (drag && drag.geometry !== drag.start) state.patch(drag.id, { geometry: drag.geometry })
    setDrag(null)
  }
  const active = tool !== null && editable
  const shownGeometry = (a: Annotation) => (drag && drag.mode !== 'new' && drag.id === a.id ? { ...a, geometry: drag.geometry } : a)
  return (
    <svg ref={svg} className="an-layer" width={box.width} height={box.height} viewBox={`0 0 ${box.width} ${box.height}`} style={{ opacity, pointerEvents: active ? 'auto' : 'none', cursor: drawing ? 'crosshair' : undefined }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)} aria-label={t('editor.an_capa')} role="group">
      {visible.map((a) => {
        const s = shownGeometry(a)
        return (
          <g key={a.id} onPointerDown={(e) => grab(e, a, 'move')} className={a.id === selected?.id ? 'an-selected' : undefined}>
            <Shape a={s} box={box} />
            {active && a.id === selected?.id && Object.entries(handlesOf(a.kind, s.geometry, box)).map(([k, p]) => <circle key={k} className="an-handle" cx={p.x * box.width} cy={p.y * box.height} r={7} onPointerDown={(e) => grab(e, a, k)} />)}
          </g>
        )
      })}
      {drag?.mode === 'new' && <Shape ghost box={box} a={{ kind: drag.kind, geometry: fromDrag(drag.kind, drag.from, drag.to, box), style: { color: state.color }, text: '' }} />}
    </svg>
  )
}
