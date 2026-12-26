/** Trabajos en segundo plano: qué enseñar, cuándo refrescar y cómo pararlos o repetirlos. */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { api } from '@/api/client'
import { refresh, refreshMatch, useAction } from '@/api/queries'
import type { Id, Job } from '@/api/types'
import { toast } from '@/ui'
import { t } from '@/i18n'

export const isActive = (j: Job) => j.status === 'queued' || j.status === 'running'

/**
 * Los que merece la pena enseñar: activos, y fallidos que nadie ha repetido después. Una importación
 * cancelada también se enseña, porque sin ella el vídeo no se puede ver.
 */
export function relevantJobs(jobs: Job[]): Job[] {
  const seen = new Set<string>()
  return [...jobs].sort((a, b) => b.created_at.localeCompare(a.created_at)).filter((j) => {
    const key = `${j.kind}:${j.match_id}:${j.asset_id}`
    const newest = !seen.has(key)
    seen.add(key)
    return isActive(j) || (newest && (j.status === 'error' || (j.status === 'canceled' && j.kind === 'ingest')))
  })
}

/** Cuando un trabajo deja de estar activo, lo que depende de su partido se vuelve a pedir. */
export function useRefreshWhenDone(jobs: Job[] | undefined) {
  const active = useRef(new Map<Id, Id | null>())
  useEffect(() => {
    if (!jobs) return
    const now = new Map(jobs.filter(isActive).map((j) => [j.id, j.match_id]))
    for (const [id, matchId] of active.current) if (!now.has(id) && matchId) refreshMatch(matchId)
    active.current = now
  }, [jobs])
}

export function useJobs(filters: { match_id?: Id; limit?: number } = {}) {
  const q = useQuery({
    queryKey: ['jobs', filters], queryFn: () => api.jobs(filters),
    refetchInterval: (s) => (s.state.data?.some(isActive) ? 1200 : false),
  })
  useRefreshWhenDone(q.data)
  return q
}

export function useJobActions(matchId: Id | null) {
  const onSuccess = () => { refresh(['jobs']); if (matchId) refreshMatch(matchId) }
  return {
    cancel: useAction((id: Id) => api.cancelJob(id), { onSuccess: () => { onSuccess(); toast(t('biblioteca.trabajo_cancelando'), { tone: 'info' }) } }),
    retry: useAction((id: Id) => api.retryJob(id), { onSuccess }),
  }
}
