import { RotateCcw, X } from 'lucide-react'
import type { Id, Job } from '@/api/types'
import { fmtNumber, t, tn, type TextKey } from '@/i18n'
import { Button, cx, Progress, Status } from '@/ui'
import './jobs.css'
import { isActive, useJobActions } from './useJobs'

const KINDS: Record<string, TextKey> = {
  ingest: 'biblioteca.trabajo_ingest', cuts: 'biblioteca.trabajo_cuts', tracking: 'biblioteca.trabajo_tracking', proposals: 'biblioteca.trabajo_proposals',
  calibration_motion: 'biblioteca.trabajo_calibration_motion', export_clip: 'biblioteca.trabajo_export_clip', export_montage: 'biblioteca.trabajo_export_montage', backup: 'biblioteca.trabajo_backup', models: 'biblioteca.trabajo_models', shirts: 'biblioteca.trabajo_shirts',
}
export const jobLabel = (j: Job) => t(KINDS[j.kind] ?? 'biblioteca.trabajo_otro')

const HINTS: Record<string, TextKey> = {
  ingest: 'biblioteca.trabajo_ayuda_ingest', tracking: 'biblioteca.trabajo_ayuda_tracking', cuts: 'biblioteca.trabajo_ayuda_analisis', proposals: 'biblioteca.trabajo_ayuda_analisis', backup: 'biblioteca.trabajo_ayuda_backup', models: 'biblioteca.trabajo_ayuda_models',
}

/** Lo que falta, si hay trabajos parecidos de este ordenador con los que compararlo. Si no, no se dice nada. */
export function leftText({ eta_s, cancel_requested }: Pick<Job, 'eta_s' | 'cancel_requested'>): string | null {
  if (eta_s == null || cancel_requested) return null
  const min = Math.round(eta_s / 60)
  return t('analisis.falta_segun', { x: eta_s < 45 ? t('analisis.falta_nada') : min < 90 ? tn('analisis.falta_min', Math.max(1, min)) : t('analisis.falta_h', { n: fmtNumber(min / 60, 1) }) })
}
const took = (s: number) => (s < 60 ? t('analisis.dura_s', { n: fmtNumber(s, s < 10 ? 1 : 0) }) : s < 5400 ? t('analisis.dura_min', { n: fmtNumber(s / 60, s < 600 ? 1 : 0) }) : t('analisis.dura_h', { n: fmtNumber(s / 3600, 1) }))
/** Lo que tardó y a qué ritmo. Con algo reaprovechado de antes, el ritmo no diría lo que cuesta. */
export function tookText({ status, metrics: m }: Pick<Job, 'status' | 'metrics'>): string | null {
  if (status !== 'done' || !m?.wall_s) return null
  const reused = m.reused || m.stages?.some((s) => s.reused)
  return [t('analisis.tardo', { x: took(m.wall_s) }), reused ? t('analisis.aprovecho') : m.video_s && t('analisis.ritmo', { n: fmtNumber(m.wall_s / m.video_s, m.wall_s / m.video_s < 1 ? 2 : 1) })].filter(Boolean).join(' ')
}
/** Lo que tardó el último de cada clase, cuando ya no queda ninguna fila que lo cuente. */
export function LastTimes({ jobs, kinds, assetId }: { jobs: Job[]; kinds: string[]; assetId?: Id }) {
  const lines = kinds.flatMap((kind) => {
    const done = jobs.filter((j) => j.kind === kind && j.status === 'done' && (!assetId || j.asset_id === assetId)), last = done.length ? done.reduce((a, b) => (b.created_at > a.created_at ? b : a)) : null
    const text = last && tookText(last)
    return text ? [`${jobLabel(last)}: ${text}`] : []
  })
  return lines.length ? <div className="xs muted">{lines.map((x) => <p key={x}>{x}</p>)}</div> : null
}

/** Un trabajo en una línea: qué se está haciendo, cuánto lleva, y cómo pararlo o repetirlo. */
export function JobRow({ job, className }: { job: Job; className?: string }) {
  const { cancel, retry } = useJobActions(job.match_id)
  const label = jobLabel(job)
  if (isActive(job)) {
    const stopping = job.cancel_requested, left = leftText(job)
    const detail = stopping ? t('biblioteca.trabajo_cancelando') : job.status === 'queued' ? t('biblioteca.trabajo_en_cola') : job.message
    return (
      <div className={cx('job-row', className)}>
        <div className="job-line">
          <Status tone={job.status === 'queued' ? 'idle' : 'busy'}>{label}</Status>
          <span className="muted small truncate grow">{detail}</span>
          {job.status === 'running' && <span className="num small">{Math.floor(job.progress * 100)} %</span>}
          <Button size="sm" variant="ghost" icon={<X size={15} />} disabled={stopping} busy={cancel.isPending}
            aria-label={t('biblioteca.trabajo_cancelar', { que: label })} onClick={() => cancel.mutate(job.id)} />
        </div>
        <Progress value={job.progress} label={label} />
        {left && <p className="xs muted">{left}</p>}
      </div>
    )
  }
  if (job.status === 'done') {
    const time = tookText(job)
    return <div className={cx('job-row', className)}><Status tone="good">{t('biblioteca.trabajo_hecho', { que: label })}</Status>{time && <p className="xs muted">{time}</p>}</div>
  }

  const failed = job.status === 'error'
  const hint = HINTS[job.kind]
  return (
    <div className={cx('job-row', className)} role={failed ? 'alert' : undefined}>
      <div className="job-line">
        <Status tone={failed ? 'bad' : 'idle'}>{t(failed ? 'biblioteca.trabajo_fallo' : 'biblioteca.trabajo_cancelado', { que: label })}</Status>
        <span className="grow" />
        <Button size="sm" icon={<RotateCcw size={14} />} busy={retry.isPending} onClick={() => retry.mutate(job.id)}>{t('comun.reintentar')}</Button>
      </div>
      {failed && <p className="small">{job.error?.message ?? t('comun.error_desconocido')} {hint && <span className="muted">{t(hint)}</span>}</p>}
      {failed && typeof job.error?.detail === 'string' && job.error.detail && (
        <details className="xs muted"><summary>{t('biblioteca.trabajo_detalle')}</summary><code className="job-detail">{job.error.detail}</code></details>
      )}
    </div>
  )
}
