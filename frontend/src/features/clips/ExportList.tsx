import { useQuery } from '@tanstack/react-query'
import { Download, ExternalLink, Play, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { refresh, useAction } from '@/api/queries'
import type { ExportItem, Id } from '@/api/types'
import { fmtBytes } from '@/features/library/format'
import { fmtNumber, t, type TextKey } from '@/i18n'
import { Button, Modal, Progress, Status } from '@/ui'
import { isVideo } from './useClips'
import './clips.css'

const ASPECTS: Record<string, TextKey> = { source: 'informes.formato_original', '9:16': 'informes.formato_vertical', '1:1': 'informes.formato_cuadrado' }
const aspectOf = (e: ExportItem) => { const a = (e.params.render as { aspect?: string } | undefined)?.aspect; return a && a !== 'source' && a in ASPECTS ? t(ASPECTS[a]) : null }

export function ExportList({ items, onAgain }: { items: ExportItem[]; /** Volver a exportar lo que se ha quedado viejo o ha fallado. */ onAgain?: (e: ExportItem) => void }) {
  const [watch, setWatch] = useState<ExportItem | null>(null)
  const remove = useAction((id: Id) => api.deleteExport(id), { onSuccess: () => refresh(['exports'], ['clips']) })
  if (!items.length) return null
  return (
    <>
      <ul className="xl">{items.map((e) => (
        <li key={e.id}>
          <div className="grow xl-text">
            <span className="truncate">{e.title}</span>
            <span className="xs muted num">{[aspectOf(e), e.result.duration_s && t('comun.segundos', { n: fmtNumber(e.result.duration_s) }), e.size_bytes && fmtBytes(e.size_bytes)].filter(Boolean).join(' · ')}</span>
            {e.status === 'pending' && <JobLine id={e.job_id} />}
            {e.status === 'error' && <Status tone="bad">{e.error?.message ?? t('informes.exp_error')}</Status>}
            {e.stale && e.status === 'done' && <Status tone="warn">{t('informes.exp_vieja')}</Status>}
            {e.result.notes?.map((n) => <span key={n} className="xs muted">{n}</span>)}
          </div>
          {(e.stale || e.status === 'error') && onAgain && <Button size="sm" onClick={() => onAgain(e)}>{t('informes.exp_otra_vez')}</Button>}
          {e.status === 'done' && e.url && <>
            {isVideo(e) ? <Button size="sm" variant="ghost" icon={<Play size={16} />} aria-label={t('informes.exp_ver', { x: e.title })} title={t('comun.ver')} onClick={() => setWatch(e)} /> : e.kind === 'report_html' && <a className="btn sm ghost icon" href={e.url} target="_blank" rel="noreferrer" aria-label={t('informes.exp_abrir', { x: e.title })}><ExternalLink size={16} /></a>}
            <a className="btn sm ghost icon" href={e.url} download aria-label={t('informes.exp_descargar', { x: e.title })} title={t('comun.descargar')}><Download size={16} /></a>
          </>}
          <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('informes.exp_borrar', { x: e.title })} title={t('comun.borrar')} disabled={e.status === 'pending'} onClick={() => remove.mutate(e.id)} />
        </li>
      ))}</ul>
      <Modal open={!!watch} title={watch?.title ?? ''} onClose={() => setWatch(null)} wide>{watch?.url && <video className="xl-video" src={watch.url} controls autoPlay playsInline />}</Modal>
    </>
  )
}

function JobLine({ id }: { id: Id | null }) {
  const job = useQuery({ queryKey: ['job', id], queryFn: () => api.job(id!), enabled: !!id, refetchInterval: 1000 }).data
  return <span className="xl-job"><Status tone="busy">{job?.message || t('informes.exp_haciendo')}</Status><Progress value={job?.progress ?? 0} label={t('informes.exp_haciendo')} /></span>
}
