import { useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { api } from '@/api/client'
import { refresh, useAction } from '@/api/queries'
import type { Hardware, Id } from '@/api/types'
import { fmtNumber, t } from '@/i18n'
import { Button, Notice, toast } from '@/ui'
import { JobRow } from './JobRow'
import { isActive, relevantJobs, useJobs } from './useJobs'

/** El perfil que se propone: el recomendado si se puede usar; si no, el primero que funcione. */
export const defaultProfile = (profiles: Hardware['profiles']) => profiles.find((p) => p.recommended && p.available) ?? profiles.find((p) => p.available) ?? profiles[0]

/** Aviso con botón para bajar los detectores que faltan. No enseña nada si ya están todos. */
export function ModelsDownload({ hardware }: { hardware: Hardware }) {
  const client = useQueryClient()
  const jobs = useJobs().data?.filter((j) => j.kind === 'models') ?? [], job = relevantJobs(jobs)[0], running = !!job && isActive(job)
  const mine = useRef<Id | null>(null)
  const start = useAction(api.downloadModels, { onSuccess: (j) => { mine.current = j.id; refresh(['jobs']) } })
  useEffect(() => {
    if (running) mine.current = job.id
    else if (mine.current && jobs.find((j) => j.id === mine.current)?.status === 'done') {
      mine.current = null
      void client.invalidateQueries({ queryKey: ['hardware'] })
      toast(t('biblioteca.modelos_hecho'))
    }
  })
  const missing = hardware.models.filter((m) => !m.installed)
  if (!missing.length) return null
  if (running) return <JobRow job={job} />
  return (
    <Notice>
      <p>{t('biblioteca.modelos_faltan')}</p>
      <div className="row wrap"><Button size="sm" icon={<Download size={14} />} busy={start.isPending} onClick={() => start.mutate(undefined)}>{t('biblioteca.modelos_bajar', { mb: fmtNumber(missing.reduce((a, m) => a + m.size_mb, 0), 0) })}</Button></div>
      {job && <JobRow job={job} />}
    </Notice>
  )
}
