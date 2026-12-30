/**
 * Cronología. El lienzo se repinta al cambiar la vista o los datos; el cursor es un elemento aparte
 * que se mueve con cada fotograma sin repintar nada.
 */
import { Maximize2, Minus, Plus } from 'lucide-react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Id } from '@/api/types'
import type { TimeSource } from '@/features/player/timeSource'
import { t } from '@/i18n'
import { Button, cx } from '@/ui'
import { bandsOf, drawTimeline, readTimelinePalette, type Band, type Span, type TimelineModel, type TimelinePalette } from './drawTimeline'
import { clampView, follow, hitEvent, tOf, xOf, zoomAt, type TimelineEvent, type View } from './timelineView'

/** Intervalo que se abre al tocarlo. */
export interface TimelineItem { kind: 'control' | 'sequence'; id: Id }
export interface TimelineHandle { zoom(factor: number): void; fit(): void }
export interface TimelineProps {
  model: TimelineModel
  time: TimeSource
  selectedId: Id | null
  range: Span | null
  onSeek: (t: number) => void
  onSelect: (id: Id) => void
  onItem: (item: TimelineItem) => void
  onRange: (r: Span | null) => void
  onClipEdges: (id: Id, clip: Span) => void
  toolbar?: ReactNode
}

type Drag =
  | { kind: 'press'; x: number; t: number; zone: 'range' | 'pan'; hit: TimelineEvent | null; item: TimelineItem | null; view: View }
  | { kind: 'pan'; x: number; view: View }
  | { kind: 'range'; from: number }
  | { kind: 'range-edge'; fixed: number }
  | { kind: 'clip'; edge: 'start' | 'end'; event: TimelineEvent; clip: Span }

/** Hasta dónde se coge un borde, en píxeles. En la regla, con el dedo no se acierta igual que con el ratón. */
const EDGE = 7, EDGE_TOUCH = 18, MIN_CLIP = 0.2

export const Timeline = forwardRef<TimelineHandle, TimelineProps>(function Timeline(p, ref) {
  const { model, time } = p
  const canvas = useRef<HTMLCanvasElement>(null), track = useRef<HTMLDivElement>(null), cursor = useRef<HTMLDivElement>(null)
  const palette = useRef<TimelinePalette | null>(null)
  const drag = useRef<Drag | null>(null), tapped = useRef<TimelineItem | null>(null)
  const [width, setWidth] = useState(0)
  const [view, setView] = useState<View>({ start: 0, span: model.duration })
  const [clipDraft, setClipDraft] = useState<Span | null>(null)
  const [film, setFilm] = useState<HTMLImageElement | null>(null)
  const [hover, setHover] = useState<{ x: number; t: number; event: TimelineEvent | null; note: string } | null>(null)
  const live = useRef({ ...p, view, width })
  live.current = { ...p, view, width }

  const bands = useMemo(() => bandsOf(model, {
    parts: t('editor.fila_partes'), reviewed: t('editor.fila_revisado'), control: t('editor.fila_balon'), sequences: t('editor.fila_secuencias'), presence: t('editor.fila_seguimiento'), events: t('editor.fila_eventos'),
  }), [model])
  const height = bands.at(-1)!.top + bands.at(-1)!.height + 2

  useEffect(() => { setView({ start: 0, span: model.duration }) }, [model.duration])
  useEffect(() => {
    setFilm(null)
    if (!model.sprite) return
    const img = new Image()
    img.onload = () => setFilm(img)
    img.src = model.sprite.url
    return () => { img.onload = null }
  }, [model.sprite?.url]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = track.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el); setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const zoom = useCallback((factor: number, anchor?: number) => setView((v) => {
    const at = anchor ?? (time.t >= v.start && time.t <= v.start + v.span ? time.t : v.start + v.span / 2)
    return zoomAt(v, factor, at, live.current.model.duration)
  }), [time])
  useImperativeHandle(ref, () => ({ zoom, fit: () => setView({ start: 0, span: live.current.model.duration }) }), [zoom])

  // Lienzo
  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d')
    if (!el || !ctx || !width) return
    palette.current ??= readTimelinePalette(el)
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(width * dpr); el.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawTimeline(ctx, width, height, model, bands, { view, range: p.range, selectedId: p.selectedId, hoverId: hover?.event?.id ?? null, clipDraft, film }, palette.current)
  }, [width, height, model, bands, view, p.range, p.selectedId, hover?.event?.id, clipDraft, film])

  // Cursor
  useEffect(() => {
    let spoken = -1
    const move = (at: number) => {
      const { view: v, width: w, model: m } = live.current
      if (time.playing && !drag.current) {
        const next = follow(v, at, m.duration)
        if (next !== v) setView(next)
      }
      const x = xOf(v, w, at)
      if (cursor.current) { cursor.current.style.transform = `translateX(${x}px)`; cursor.current.style.visibility = x < 0 || x > w ? 'hidden' : 'visible' }
      const second = Math.floor(at)
      if (second !== spoken && track.current) {
        spoken = second
        track.current.setAttribute('aria-valuenow', String(second))
        track.current.setAttribute('aria-valuetext', m.clockLabel(at).label)
      }
    }
    move(time.t)
    return time.subscribe(move)
  }, [time, view, width])

  // La rueda acerca; en horizontal o con mayúsculas, desplaza. React registra `wheel` como pasivo.
  useEffect(() => {
    const el = track.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { view: v, width: w, model: m } = live.current
      const sideways = e.shiftKey ? e.deltaY || e.deltaX : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0
      if (sideways) setView(clampView({ span: v.span, start: v.start + (sideways / w) * v.span }, m.duration))
      else zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)),   // pellizcar en el trackpad llega como rueda con Ctrl y pasos pequeños
        tOf(v, w, e.clientX - el.getBoundingClientRect().left))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom])

  const locate = (e: React.PointerEvent) => {
    const r = track.current!.getBoundingClientRect()
    const x = e.clientX - r.left, y = e.clientY - r.top
    const at = Math.max(0, Math.min(model.duration, tOf(view, width, x)))
    const band = bands.find((b) => y >= b.top && y < b.top + b.height + 3)
    const row = band && model.rows.find((q) => `row:${q.family}` === band.id)
    const selected = row?.events.find((q) => q.id === p.selectedId)
    const idAt = <S extends Span & { id: Id }>(items: S[]) => items.findLast((s) => s.start <= at && at < s.end)?.id
    const item = band?.id === 'control' ? idAt(model.control) : band?.id === 'sequences' ? idAt(model.sequences) : undefined
    const away = (time_: number) => Math.abs(xOf(view, width, time_) - x), near = (time_: number) => away(time_) <= EDGE
    const [grab, fixed] = !p.range ? [0, 0] : away(p.range.start) < away(p.range.end) ? [p.range.start, p.range.end] : [p.range.end, p.range.start]
    return {
      x, at, band, item: item ? { kind: band!.id === 'control' ? 'control' as const : 'sequence' as const, id: item } : null, event: row ? hitEvent(row.events, view, width, x) : null, selected,
      clipEdge: selected && (near(selected.clipStart) ? 'start' as const : near(selected.clipEnd) ? 'end' as const : null),
      rangeEdge: p.range && band?.id === 'ruler' && away(grab) <= (e.pointerType === 'touch' ? EDGE_TOUCH : EDGE) ? fixed : null,
    }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    tapped.current = null
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const at = locate(e)
    if (at.selected && at.clipEdge) { const clip = { start: at.selected.clipStart, end: at.selected.clipEnd }; drag.current = { kind: 'clip', edge: at.clipEdge, event: at.selected, clip }; setClipDraft(clip) }
    else if (at.rangeEdge !== null) drag.current = { kind: 'range-edge', fixed: at.rangeEdge }
    else drag.current = { kind: 'press', x: at.x, t: at.at, zone: at.band?.id === 'ruler' || e.shiftKey ? 'range' : 'pan', hit: at.event, item: at.item, view }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current, at = locate(e)
    if (!d) { setHover({ x: at.x, t: at.at, event: at.event, note: noteAt(model, at.band, at.at) }); track.current!.style.cursor = at.clipEdge || at.rangeEdge !== null ? 'ew-resize' : at.event || at.item ? 'pointer' : 'default'; return }
    setHover(null)
    if (d.kind === 'press') {
      if (Math.abs(at.x - d.x) < 4) return
      drag.current = d.zone === 'range' ? { kind: 'range', from: d.t } : { kind: 'pan', x: d.x, view: d.view }
    } else if (d.kind === 'pan') setView(clampView({ span: d.view.span, start: d.view.start - ((at.x - d.x) / width) * d.view.span }, model.duration))
    else if (d.kind === 'range' || d.kind === 'range-edge') {
      const from = d.kind === 'range' ? d.from : d.fixed
      p.onRange({ start: Math.min(from, at.at), end: Math.max(from, at.at) })
    } else {
      const clip = d.edge === 'start' ? { ...d.clip, start: Math.min(at.at, d.clip.end - MIN_CLIP) } : { ...d.clip, end: Math.max(at.at, d.clip.start + MIN_CLIP) }
      drag.current = { ...d, clip }
      setClipDraft(clip); p.onSeek(d.edge === 'start' ? clip.start : clip.end)
    }
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.kind === 'press') { if (d.hit) p.onSelect(d.hit.id); else if (d.item) tapped.current = d.item; else p.onSeek(d.t) }
    if (d?.kind === 'clip') { setClipDraft(null); if (d.clip.start !== d.event.clipStart || d.clip.end !== d.event.clipEnd) p.onClipEdges(d.event.id, d.clip) }
  }

  // Con el dedo, el «click» llega después de levantarlo: un diálogo abierto antes lo recibiría en el botón que quedase debajo.
  const onClick = () => { const item = tapped.current; tapped.current = null; if (item) p.onItem(item) }

  return (
    <section className="ed-timeline" aria-label={t('editor.cronologia')}>
      <div className={cx('ed-timeline-tools', p.range && 'with-range')}>
        <div className="grow row wrap">{p.toolbar}</div>
        {model.control.length > 0 && <span className="ed-legend xs"><i style={{ background: 'var(--s1)' }} />{t('editor.balon_propio')}<i style={{ background: 'var(--s2)' }} />{t('editor.balon_rival')}</span>}
        <Button size="sm" variant="ghost" aria-label={t('editor.at_zoom_menos')} icon={<Minus size={15} />} onClick={() => zoom(1 / 1.6)} />
        <Button size="sm" variant="ghost" aria-label={t('editor.at_zoom_mas')} icon={<Plus size={15} />} onClick={() => zoom(1.6)} />
        <Button size="sm" variant="ghost" aria-label={t('editor.at_zoom_todo')} icon={<Maximize2 size={14} />} onClick={() => setView({ start: 0, span: model.duration })} />
      </div>
      <p className="ed-touch-hint xs muted ed-with-touch">{t(p.range ? 'editor.cronologia_ayuda_borde' : 'editor.cronologia_ayuda_dedo')}</p>
      <div className="ed-timeline-body">
        <div className="ed-timeline-labels" style={{ height }} aria-hidden>
          {bands.map((b) => b.label && <span key={b.id} style={{ top: b.top + b.height / 2 - 8 }}>{b.label}</span>)}
        </div>
        <div ref={track} className="ed-timeline-track" style={{ height }} role="slider" tabIndex={0} aria-label={t('editor.posicion_video')} aria-valuemin={0} aria-valuemax={Math.round(model.duration)} aria-valuenow={0}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onClick={onClick} onPointerCancel={() => { drag.current = null; setClipDraft(null) }} onPointerLeave={() => setHover(null)}>
          <canvas ref={canvas} aria-hidden style={{ width: '100%', height }} />
          <div ref={cursor} className="ed-cursor" />
          {hover && (
            <div className={cx('ed-tip', hover.x > width / 2 && 'left')} style={{ left: hover.x }}>
              <strong className="num">{hover.event ? hover.event.clock : model.clockLabel(hover.t).label}</strong>
              {hover.event ? <span>{hover.event.label}{hover.event.status === 'proposed' && ` · ${t('editor.estado_proposed')}`}</span> : hover.note && <span>{hover.note}</span>}
            </div>
          )}
        </div>
      </div>
    </section>
  )
})

/** Qué dice una banda en un instante, para el rótulo del puntero. */
function noteAt(m: TimelineModel, band: Band | undefined, at: number): string {
  const inside = <S extends Span>(items: S[]) => items.findLast((s) => s.start <= at && at < s.end)
  if (band?.id === 'parts') return inside(m.segments)?.label ?? t('editor.fuera_de_partes')
  if (band?.id === 'reviewed') return inside(m.coverage)?.label ?? t('editor.sin_revisar')
  if (band?.id === 'control') { const c = inside(m.control); return c ? t(`editor.control_${c.who}`) : '' }
  if (band?.id === 'sequences') return inside(m.sequences)?.label ?? ''
  if (band?.id === 'presence') return inside(m.gaps)?.reason ?? (inside(m.presence) ? t('editor.jugador_visible') : t('editor.sin_seguimiento'))
  return ''
}
