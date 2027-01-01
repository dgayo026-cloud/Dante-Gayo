/** Con qué se grabó un vídeo, qué contiene y, si está en este equipo, qué se sabe del archivo antes de importarlo. */
import type { Inspection, Material, RecordedWith } from '@/api/types'
import { fmtBytes } from '@/features/library/format'
import { fmtNumber, t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Field, Input, Notice, Select } from '@/ui'
import './catalog.css'
import { badLink } from './labels'

const WITH = ['', 'veo', 'fixed', 'phone', 'other'] as const satisfies readonly RecordedWith[]
const MATERIAL = ['', 'full', 'part', 'speedrun', 'clips'] as const satisfies readonly Material[]
export interface Recording { recorded_with: RecordedWith; material: Material; link: string }
export const emptyRecording = (): Recording => ({ recorded_with: '', material: '', link: '' })

export function RecordingFields({ value: v, onChange, linkHint }: { value: Recording; onChange: (p: Partial<Recording>) => void; linkHint?: string }) {
  return (
    <div className="col">
      <div className="lib-fields">
        <Field label={t('calendario.grabado_con')}>{(p) => <Select {...p} value={v.recorded_with} onChange={(e) => onChange({ recorded_with: e.target.value as RecordedWith })}>{WITH.map((x) => <option key={x} value={x}>{t(`calendario.con_${x || 'sin'}`)}</option>)}</Select>}</Field>
        <Field label={t('calendario.material')}>{(p) => <Select {...p} value={v.material} onChange={(e) => onChange({ material: e.target.value as Material })}>{MATERIAL.map((x) => <option key={x} value={x}>{t(`calendario.material_${x || 'sin'}`)}</option>)}</Select>}</Field>
      </div>
      {v.recorded_with === 'veo' && <>
        <p className="small muted">{t('calendario.veo_ayuda')}</p>
        <Field label={t('calendario.veo_enlace')} hint={linkHint ?? t('calendario.enlace_ayuda')} error={badLink(v.link) ? t('calendario.enlace_mal') : null}>
          {(p) => <Input {...p} type="url" inputMode="url" value={v.link} maxLength={2000} placeholder="https://" onChange={(e) => onChange({ link: e.target.value })} />}
        </Field>
      </>}
      {(v.material === 'speedrun' || v.material === 'clips') && <Notice tone="warn">{t('calendario.recortado')}</Notice>}
    </div>
  )
}

export function InspectionView({ data: d }: { data: Inspection }) {
  const size = d.width && d.height ? [`${d.width} × ${d.height}`, d.aspect && `(${d.aspect})`].filter(Boolean).join(' ') : null
  const fps = d.fps_avg === null ? null : t(d.is_vfr ? 'calendario.insp_fps_variable' : 'calendario.insp_fps', { n: fmtNumber(d.fps_avg, 2) })
  const rows: [string, string | null][] = [
    [t('calendario.insp_duracion'), d.duration_s === null ? null : fmtTime(d.duration_s)], [t('calendario.insp_imagen'), size],
    [t('calendario.insp_ritmo'), fps], [t('calendario.insp_codec'), d.codec], [t('calendario.insp_giro'), d.rotation ? `${d.rotation}°` : t('calendario.insp_sin_giro')],
    [t('calendario.insp_sonido'), d.has_audio === null ? null : t(d.has_audio ? 'comun.si' : 'comun.no')], [t('calendario.insp_tamano'), d.size_bytes === null ? null : fmtBytes(d.size_bytes)],
    [t('calendario.insp_copia'), d.derived_estimate_bytes === null ? null : t('calendario.insp_aprox', { x: fmtBytes(d.derived_estimate_bytes) })], [t('calendario.insp_libre'), fmtBytes(d.free_bytes)],
  ]
  return (
    <section className="panel pad cal-card" aria-label={t('calendario.inspeccion')}>
      <strong>{t('calendario.inspeccion')}</strong>
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="num">{v ?? <span className="muted">{t('comun.sin_datos')}</span>}</dd></div>)}</dl>
      {d.derived_estimate_bytes !== null && d.derived_estimate_bytes > d.free_bytes && <Notice tone="warn">{t('calendario.insp_no_cabe')}</Notice>}
      {d.warnings.map((w) => <Notice key={w.code} tone="warn">{w.message}</Notice>)}
    </section>
  )
}
