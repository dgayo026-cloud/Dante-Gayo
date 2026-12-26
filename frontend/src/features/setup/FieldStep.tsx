import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, useFormats } from '@/api/queries'
import type { Calibration, Match } from '@/api/types'
import { JobRow } from '@/features/jobs/JobRow'
import { relevantJobs } from '@/features/jobs/useJobs'
import { CameraSelect } from '@/features/library/MatchFields'
import { fmtNumber, t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, ErrorBox, Field, Input, Loading, Notice, Status } from '@/ui'
import { CAL_TONE, explainErrors, sameFrame } from './calibration'
import { Calibrator } from './Calibrator'
import { useMatchAction, useSetup } from './context'
import { ZoneErrors } from './ZoneErrors'

export function FieldStep() {
  const { match, asset, player } = useSetup()
  const [marking, setMarking] = useState<number | null>(null)
  const list = useQuery({ queryKey: keys.derived(match.id, 'calibrations', asset?.id), queryFn: () => api.calibrations(asset!.id), enabled: !!asset })
  const job = relevantJobs(match.jobs).find((j) => j.kind === 'calibration_motion' && j.asset_id === asset?.id)
  const format = useFormats().data?.find((f) => f.id === match.format)
  const hasSize = !!(match.field_length_m && match.field_width_m) || !!(format?.length_m && format.width_m)

  if (marking !== null && asset) return <Calibrator tRef={marking} replaces={list.data?.find((c) => sameFrame(c.t_ref, marking))} onClose={() => setMarking(null)} />
  return (
    <div className="col">
      <Notice>{t('biblioteca.campo_intro')}</Notice>
      <Dimensions />
      <section className="cfg-section">
        <h4>{t('biblioteca.calibrar_titulo')}</h4>
        <p className="small muted">{t('biblioteca.calibrar_texto')}</p>
        {!hasSize ? <Notice tone="warn">{t('biblioteca.calibrar_sin_medidas')}</Notice> : (
          <Button icon={<Plus size={15} />} disabled={!asset?.play_url} onClick={() => { player.current?.pause(); setMarking(player.current?.time() ?? 0) }}>{t('biblioteca.calibrar_nueva')}</Button>
        )}
        {job && <JobRow job={job} />}
        {asset && (list.isPending ? <Loading height={60} /> : list.isError ? <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
          : list.data.map((c) => <CalibrationCard key={c.id} calibration={c} />))}
      </section>
    </div>
  )
}

function CalibrationCard({ calibration: c }: { calibration: Calibration }) {
  const { player } = useSetup()
  const remove = useMatchAction(() => api.deleteCalibration(c.id))
  const lost = c.drift?.lost_from ?? null
  return (
    <article className="cfg-cal">
      <div className="row between">
        <Status tone={CAL_TONE[c.status]}>{t(`biblioteca.calibracion_${c.status}`)}</Status>
        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} busy={remove.isPending} aria-label={t('biblioteca.calibracion_borrar', { desde: fmtTime(c.t_start), hasta: fmtTime(c.t_end) })} onClick={() => remove.mutate()} />
      </div>
      <p className="small"><button type="button" className="cfg-link num" onClick={() => player.current?.seek(c.t_ref)}>{t('biblioteca.calibracion_rango', { desde: fmtTime(c.t_start), hasta: fmtTime(c.t_end) })}</button> · {t(c.motion === 'compensated' ? 'biblioteca.calibracion_movil' : 'biblioteca.calibracion_fija')}</p>
      {c.status_reason && <p className="small">{c.status_reason}</p>}
      <ul className="cfg-explain">{explainErrors(c).map((x) => <li key={x}>{x}</li>)}
        {lost !== null && <li>{t('biblioteca.calibracion_perdida', { t: fmtTime(lost) })}</li>}
        {lost === null && c.drift?.max_m != null && <li>{t('biblioteca.calibracion_deriva', { m: fmtNumber(c.drift.max_m) })}</li>}
      </ul>
      {!!c.zones?.length && <details className="cfg-details"><summary>{t('biblioteca.zonas_titulo')}</summary><ZoneErrors zones={c.zones} /></details>}
    </article>
  )
}

function Dimensions() {
  const { match } = useSetup()
  const format = useFormats().data?.find((f) => f.id === match.format)
  const known = match.field_source !== 'default'
  const [editing, setEditing] = useState(known)
  const [length, setLength] = useState(match.field_length_m?.toString() ?? '')
  const [width, setWidth] = useState(match.field_width_m?.toString() ?? '')
  const save = useMatchAction((b: Partial<Match>) => api.updateMatch(match.id, b))
  const l = Number(length), w = Number(width)
  const valid = l >= 10 && l <= 130 && w >= 5 && w <= 100 && l >= w
  const dirty = l !== match.field_length_m || w !== match.field_width_m || !known
  return (
    <section className="cfg-section">
      <h4>{t('biblioteca.medidas_titulo')}</h4>
      <fieldset className="lib-radio">
        <legend className="sr-only">{t('biblioteca.medidas_titulo')}</legend>
        <label><input type="radio" name="dims" checked={!editing} onChange={() => { setEditing(false); if (known) save.mutate({ field_source: 'default', field_length_m: null, field_width_m: null }) }} />
          <span><strong>{t('biblioteca.medidas_no')}</strong><span className="small muted">{format?.length_m ? t('biblioteca.medidas_no_texto', { largo: format.length_m, ancho: format.width_m! }) : t('biblioteca.medidas_no_libre')}</span></span></label>
        <label><input type="radio" name="dims" checked={editing} onChange={() => setEditing(true)} />
          <span><strong>{t('biblioteca.medidas_si')}</strong><span className="small muted">{t('biblioteca.medidas_si_texto')}</span></span></label>
      </fieldset>
      {editing && (
        <form className="row cfg-inline" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate({ field_length_m: l, field_width_m: w, field_source: 'declared' }) }}>
          <Field label={t('biblioteca.medidas_largo')}>{(p) => <Input {...p} type="number" step="any" min={10} max={130} value={length} onChange={(e) => setLength(e.target.value)} />}</Field>
          <Field label={t('biblioteca.medidas_ancho')}>{(p) => <Input {...p} type="number" step="any" min={5} max={100} value={width} onChange={(e) => setWidth(e.target.value)} />}</Field>
          <Button type="submit" busy={save.isPending} disabled={!valid || !dirty}>{t('comun.guardar')}</Button>
        </form>
      )}
      {editing && length && width && !valid && <p className="small lib-error" role="alert">{t('biblioteca.medidas_mal')}</p>}
      <Field label={t('biblioteca.campo_camera')} hint={t('biblioteca.camara_ayuda')}>{(p) => <CameraSelect id={p.id} value={match.camera_kind} onChange={(camera_kind) => save.mutate({ camera_kind })} />}</Field>
    </section>
  )
}
