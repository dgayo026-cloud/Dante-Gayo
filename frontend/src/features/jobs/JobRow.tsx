import { RotateCcw, X } from 'lucide-react'
import type { Job } from '@/api/types'
import { t, type TextKey } from '@/i18n'
import { Button, cx, Progress, Status } from '@/ui'
import './jobs.css'
import { isActive, useJobActions } from './useJobs'

const KINDS: Record<string, TextKey> = {
  ingest: 'biblioteca.trabajo_ingest', cuts: 'biblioteca.trabajo_cuts', tracking: 'biblioteca.trabajo_tracking', proposals: 'biblioteca.trabajo_proposals',
  calibration_motion: 'biblioteca.trabajo_calibration_motion', export_clip: 'biblioteca.trabajo_export_clip', export_montage: 'biblioteca.trabajo_export_montage', backup: 'biblioteca.trabajo_backup', models: 'biblioteca.trabajo_models',
}
export const jobLabel = (j: Job) => t(KINDS[j.kind] ?? 'biblioteca.trabajo_otro')

const HINTS: Record<string, TextKey> = {
  ingest: 'biblioteca.trabajo_ayuda_ingest', tracking: 'biblioteca.trabajo_ayuda_tracking', cuts: 'biblioteca.trabajo_ayuda_analisis', proposals: 'biblioteca.trabajo_ayuda_analisis', backup: 'biblioteca.trabajo_ayuda_backup', models: 'biblioteca.trabajo_ayuda_models',
}

/** Un trabajo en una línea: qué se está haciendo, cuánto lleva, y cómo pararlo o repetirlo. */
export function JobRow({ job, className }: { job: Job; className?: string }) {
  const { cancel, retry } = useJobActions(job.match_id)
  const label = jobLabel(job)
  if (isActive(job)) {
    const stopping = job.cancel_requested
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
      </div>
    )
  }
  if (job.status === 'done') return <div className={cx('job-row', className)}><Status tone="good">{t('biblioteca.trabajo_hecho', { que: label })}</Status></div>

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
