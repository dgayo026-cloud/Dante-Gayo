import { useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/api/client'
import { useFormats } from '@/api/queries'
import type { Calibration, CalibrationPoint, FieldReference } from '@/api/types'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Check, cx, ErrorBox, Field, Loading, Notice, Select, Status, toast } from '@/ui'
import { cameraMoves, CAL_TONE, explainErrors, fitPoints, metres, MIN_FIT, presetRange, type RangePreset } from './calibration'
import { StageOverlay, useMatchAction, useSetup } from './context'
import { TimeField } from './TimeField'
import { ZoneErrors } from './ZoneErrors'

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** Marcar referencias del campo sobre un fotograma nítido del original. */
export function Calibrator({ tRef, replaces, onClose }: { tRef: number; replaces?: Calibration; onClose: () => void }) {
  const { match, asset: maybe } = useSetup()
  const asset = maybe!
  const duration = asset.duration_s ?? 0
  const [points, setPoints] = useState<CalibrationPoint[]>([])
  const [active, setActive] = useState<string>('')
  const [range, setRange] = useState(() => presetRange(cameraMoves(match) ? 'moment' : 'part', tRef, match.segments, asset.id, duration))
  const [compensate, setCompensate] = useState(cameraMoves(match))
  const refs = useQuery({ queryKey: ['field-refs', match.id, match.format, match.field_length_m, match.field_width_m], queryFn: () => api.fieldReferences(match.id) })
  const frame = api.frameUrl(asset.id, tRef)

  // Se calcula al dejar de mover los puntos, no con cada píxel.
  const [settled, setSettled] = useState(points)
  useEffect(() => { const id = setTimeout(() => setSettled(points), 250); return () => clearTimeout(id) }, [points])
  const preview = useQuery({
    queryKey: ['calibration-preview', asset.id, tRef, settled], enabled: fitPoints(settled).length >= MIN_FIT, retry: false, gcTime: 60_000,
    placeholderData: (old) => old, queryFn: () => api.previewCalibration(asset.id, { t_ref: tRef, points: settled }),
  })
  const save = useMatchAction(() => api.createCalibration(asset.id, { t_ref: tRef, ...range, points, compensate_motion: compensate }), (c) => {
    toast(t(`biblioteca.calibracion_guardada_${c.status}`), { tone: c.status === 'valid' ? 'good' : c.status === 'draft' ? 'info' : 'warn' })
    onClose()
  })

  const fit = fitPoints(points).length
  const result = fit >= MIN_FIT ? preview.data : undefined
  const move = (name: string, x: number, y: number) => setPoints((l) => l.map((p) => (p.name === name ? { ...p, img: [clamp(x), clamp(y)] } : p)))
  const place = (x: number, y: number) => {
    const ref = refs.data?.find((r) => r.name === active)
    if (!ref) return toast(t('biblioteca.calibrar_elige_antes'), { tone: 'info' })
    if (points.some((p) => p.name === ref.name)) return move(ref.name, x, y)
    setPoints((l) => [...l, { name: ref.name, img: [clamp(x), clamp(y)], field: ref.field, use: 'fit' }])
  }
  // Se empieza por el croquis: en el móvil el botón que abre esto queda muy abajo.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }) }, [])
  /** Con cuatro puntos justos el ajuste siempre encaja: su error no dice nada. */
  const errorOf = (p: CalibrationPoint) => (p.use === 'check' || fit > MIN_FIT ? result?.points.find((x) => x.name === p.name)?.error_m : undefined)
  const label = (name: string) => refs.data?.find((r) => r.name === name)?.label ?? name

  return (
    <div ref={top} className="col cfg-calibrator">
      <div className="row between"><h4>{t('biblioteca.calibrar_en', { t: fmtTime(tRef) })}</h4><Button size="sm" onClick={onClose}>{t('comun.cancelar')}</Button></div>
      <FrameOverlay url={frame} points={points} active={active} lines={result?.overlay} label={label} onPlace={place} onMove={move} onActive={setActive}
        onRemove={(name) => setPoints((l) => l.filter((p) => p.name !== name))} />
      <ol className="cfg-how small"><li>{t('biblioteca.calibrar_paso_1')}</li><li>{t('biblioteca.calibrar_paso_2')}</li><li>{t('biblioteca.calibrar_paso_3')}</li></ol>
      {refs.isPending ? <Loading height={160} /> : refs.isError ? <ErrorBox error={refs.error} onRetry={() => void refs.refetch()} /> : (
        <>
          <ReferenceMap refs={refs.data} points={points} active={active} onPick={setActive} />
          <div className="row cfg-inline">
            <Field label={t('biblioteca.calibrar_referencia')}>
              {(p) => (
                <Select {...p} value={active} onChange={(e) => setActive(e.target.value)}>
                  <option value="">{t('biblioteca.calibrar_elige')}</option>
                  {refs.data.map((r) => <option key={r.name} value={r.name}>{points.some((x) => x.name === r.name) ? `✓ ${r.label}` : r.label}</option>)}
                </Select>
              )}
            </Field>
            <Button disabled={!active || points.some((p) => p.name === active)} onClick={() => place(0.5, 0.5)}>{t('biblioteca.calibrar_centro')}</Button>
          </div>
        </>
      )}
      {points.length > 0 && (
        <ul className="cfg-list">
          {points.map((p) => (
            <li key={p.name}>
              <div className="cfg-named">
                <button type="button" className="cfg-link truncate" onClick={() => setActive(p.name)}>{label(p.name)}</button>
                {errorOf(p) !== undefined && <span className="xs muted num">{t('biblioteca.calibrar_falla', { x: metres(errorOf(p)!) })}</span>}
              </div>
              <Check label={t('biblioteca.calibrar_solo_comprobar')} checked={p.use === 'check'} onChange={(e) => setPoints((l) => l.map((x) => (x.name === p.name ? { ...x, use: e.target.checked ? 'check' : 'fit' } : x)))} />
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.calibrar_quitar', { nombre: label(p.name) })} onClick={() => setPoints((l) => l.filter((x) => x.name !== p.name))} />
            </li>
          ))}
        </ul>
      )}
      {fit < MIN_FIT ? <Status tone="idle">{tn('biblioteca.calibrar_faltan', MIN_FIT - fit)}</Status>
        : preview.isError ? <ErrorBox error={preview.error} />
        : result && (
          <div className="cfg-cal" aria-live="polite">
            <Status tone={CAL_TONE[result.status]}>{t(`biblioteca.calibracion_${result.status}`)}</Status>
            {result.status_reason && <p className="small">{result.status_reason}</p>}
            <ul className="cfg-explain">{explainErrors(result).map((x) => <li key={x}>{x}</li>)}</ul>
            <ZoneErrors zones={result.zones} />
          </div>
        )}
      <section className="cfg-section">
        <h4>{t('biblioteca.rango_titulo')}</h4>
        <div className="row wrap">
          {(['part', 'moment', 'video'] as RangePreset[]).map((p) => <Button key={p} size="sm" onClick={() => setRange(presetRange(p, tRef, match.segments, asset.id, duration))}>{t(`biblioteca.rango_${p}`)}</Button>)}
        </div>
        <div className="row">
          <TimeField decimals={0} label={t('biblioteca.rango_desde')} value={range.t_start} onCommit={(v) => { if (v < range.t_end && v <= tRef) setRange({ ...range, t_start: v }) }} />
          <span aria-hidden>–</span>
          <TimeField decimals={0} label={t('biblioteca.rango_hasta')} value={range.t_end} onCommit={(v) => { if (v > range.t_start && v >= tRef) setRange({ ...range, t_end: Math.min(v, duration) }) }} />
        </div>
        <Check label={t('biblioteca.rango_compensar')} checked={compensate} onChange={(e) => setCompensate(e.target.checked)} />
        <p className="xs muted">{t(compensate ? 'biblioteca.rango_compensar_si' : 'biblioteca.rango_compensar_no')}</p>
      </section>
      {result?.status === 'invalid' && <Notice tone="warn">{t('biblioteca.calibrar_invalida')}</Notice>}
      {replaces && <Notice tone="warn">{t('biblioteca.calibrar_sustituye', { desde: fmtTime(replaces.t_start), hasta: fmtTime(replaces.t_end) })}</Notice>}
      <Button variant="primary" disabled={!result || result.status === 'invalid' || settled !== points} busy={save.isPending} onClick={() => save.mutate()}>{t('biblioteca.calibrar_guardar')}</Button>
    </div>
  )
}

/** Croquis del campo: se elige la referencia donde está, no en una lista de nombres. */
function ReferenceMap({ refs, points, active, onPick }: { refs: FieldReference[]; points: CalibrationPoint[]; active: string; onPick: (name: string) => void }) {
  const { match } = useSetup()
  const format = useFormats().data?.find((f) => f.id === match.format)
  const L = match.field_length_m ?? format?.length_m ?? Math.max(...refs.map((r) => r.field[0]))
  const W = match.field_width_m ?? format?.width_m ?? Math.max(...refs.map((r) => r.field[1]))
  const box = (depth: number | null | undefined, width: number | null | undefined) => depth && width ? [0, L - depth].map((x) => <rect key={x} x={x} y={(W - width) / 2} width={depth} height={width} />) : null
  return (
    <figure className="cfg-refs">
      <svg viewBox={`-3 -3 ${L + 6} ${W + 6}`} role="group" aria-label={t('biblioteca.calibrar_croquis')}>
        <g className="lines">
          <rect x={0} y={0} width={L} height={W} /><path d={`M${L / 2} 0 V${W}`} />
          {format?.circle_r_m && <circle cx={L / 2} cy={W / 2} r={format.circle_r_m} />}
          {box(format?.area_depth_m, format?.area_width_m)}{box(format?.goal_area_depth_m, format?.goal_area_width_m)}
        </g>
        {refs.map((r) => (
          <circle key={r.name} cx={r.field[0]} cy={r.field[1]} r={L / 62} className={cx('ref', points.some((p) => p.name === r.name) && 'placed', r.name === active && 'active')} onClick={() => onPick(r.name)}><title>{r.label}</title></circle>
        ))}
      </svg>
      <figcaption className="xs muted">{t('biblioteca.calibrar_croquis_pie')}</figcaption>
    </figure>
  )
}

const ZOOM = 5
/** Recién puesto, el punto recibe las flechas; sin mover la página, que en el móvil saltaría al principio. */
const focusNew = (el: HTMLButtonElement | null) => el?.focus({ preventScroll: true })
function FrameOverlay({ url, points, active, lines, label, onPlace, onMove, onActive, onRemove }: {
  url: string; points: CalibrationPoint[]; active: string; lines: [number, number][][] | undefined; label: (name: string) => string
  onPlace: (x: number, y: number) => void; onMove: (name: string, x: number, y: number) => void; onActive: (name: string) => void; onRemove: (name: string) => void
}) {
  const area = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [lens, setLens] = useState<string | null>(null)
  const at = (e: { clientX: number; clientY: number }) => { const r = area.current!.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] as const }
  const zoomed = points.find((p) => p.name === lens)
  return (
    <StageOverlay>
      <div ref={area} className="cfg-frame" onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === 'IMG') onPlace(...at(e)) }}
        // El clic quitaría el foco al punto recién puesto, y las flechas no lo moverían.
        onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('button')) { e.preventDefault(); area.current?.querySelector<HTMLElement>('.cfg-point.active')?.focus({ preventScroll: true }) } }}>
        <img src={url} alt="" draggable={false} onLoad={() => setState('ready')} onError={() => setState('error')} />
        {state !== 'ready' && <div className="cfg-frame-state">{state === 'loading' ? <Status tone="busy">{t('biblioteca.fotograma_cargando')}</Status> : <Status tone="bad">{t('biblioteca.fotograma_error')}</Status>}</div>}
        {lines && <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>{lines.map((l, i) => { const d = l.map((p) => p.join(',')).join(' '); return <g key={i}><polyline className="casing" points={d} /><polyline points={d} /></g> })}</svg>}
        {points.map((p) => (
          <button key={p.name} type="button" tabIndex={0 /* Safari no enfoca un botón al hacer clic si no lo lleva */} ref={focusNew} data-teclas-propias className={cx('cfg-point', p.use, p.name === active && 'active')} style={{ left: `${p.img[0] * 100}%`, top: `${p.img[1] * 100}%` }}
            aria-label={t('biblioteca.calibrar_punto', { nombre: label(p.name) })} title={label(p.name)}
            onFocus={() => { onActive(p.name); setLens(p.name) }} onBlur={() => setLens(null)}
            onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId) }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { onMove(p.name, ...at(e)); setLens(p.name) } }}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onRemove(p.name) }
              const d = ARROWS[e.key]
              if (!d) return
              e.preventDefault()
              const k = e.shiftKey ? 0.01 : 0.0005            // medio píxel de un 1080p; con mayúsculas, veinte veces más
              onMove(p.name, p.img[0] + d[0] * k, p.img[1] + d[1] * k)
            }} />
        ))}
        {zoomed && area.current && <Lens url={url} x={zoomed.img[0]} y={zoomed.img[1]} width={area.current.clientWidth} height={area.current.clientHeight} />}
      </div>
    </StageOverlay>
  )
}
/** Lupa en la esquina contraria al punto, para que el dedo no la tape. */
function Lens({ url, x, y, width, height }: { url: string; x: number; y: number; width: number; height: number }) {
  const size = Math.min(170, height * 0.45)
  return (
    <div className="cfg-lens" aria-hidden style={{
      width: size, height: size, [x < 0.5 ? 'right' : 'left']: 8, top: 8, backgroundImage: `url("${url}")`, backgroundSize: `${width * ZOOM}px ${height * ZOOM}px`,
      backgroundPosition: `${size / 2 - x * width * ZOOM}px ${size / 2 - y * height * ZOOM}px`,
    }} />
  )
}
