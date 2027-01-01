/** Proponer jugadas a partir del seguimiento: pedirlo, ver cómo va y saber qué encontró. Sirve igual en Configurar, en el editor y en Revisión. */
import { useQuery } from '@tanstack/react-query'
import { ScanSearch } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction } from '@/api/queries'
import type { AnalysisRun, Id, MatchDetail } from '@/api/types'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, Chip, toast } from '@/ui'
import { JobRow, LastTimes } from './JobRow'
import { isActive, relevantJobs } from './useJobs'

type Found = Partial<Record<'proposed' | 'found' | 'ball_visible_s', number>>
/** Qué salió, y si no salió nada, por qué. Casi siempre es que el balón apenas se ve. */
export function proposalText({ proposed = 0, found = 0, ball_visible_s = 0 }: Found): string {
  if (proposed) return tn('biblioteca.propuse', proposed)
  if (found) return t('biblioteca.propuse_repetidas')
  return ball_visible_s < 1 ? t('biblioteca.propuse_sin_balon') : t('biblioteca.propuse_nada', { s: fmtNumber(ball_visible_s, 0) })
}

/** Vídeos con seguimiento de verdad: las cajas dibujadas a mano no traen el balón. */
export const trackedAssets = (runs: AnalysisRun[]): Id[] => [...new Set(runs.filter((r) => r.kind === 'tracking' && r.is_active && r.profile !== 'manual').map((r) => r.asset_id))]

export function useProposals(match: MatchDetail, assetId?: Id, span: { t_start?: number; t_end?: number } = {}) {
  const runs = useQuery({ queryKey: keys.derived(match.id, 'runs'), queryFn: () => api.runs(match.id) })
  const here = runs.data?.filter((r) => !assetId || r.asset_id === assetId) ?? []
  const tracked = trackedAssets(here)
  const done = here.filter((r) => r.kind === 'proposals' && r.is_active)
  const start = useAction(() => Promise.all(tracked.map((id) => api.startAnalysis(id, { kind: 'proposals', ...span }))), {
    onSuccess: () => { refreshMatch(match.id); toast(t('biblioteca.proponiendo')) },
  })
  const sum = (key: keyof Found) => done.reduce((n, r) => n + Number((r.stats as Found)[key] ?? 0), 0)
  return {
    start, tracked, job: relevantJobs(match.jobs).find((j) => j.kind === 'proposals' && (!assetId || j.asset_id === assetId)) ?? null,
    last: done.length ? { proposed: sum('proposed'), found: sum('found'), ball_visible_s: sum('ball_visible_s') } : null,
  }
}

/** No aparece hasta que hay seguimiento: sin él no hay de dónde sacar propuestas. */
export function Proposals({ match, assetId, span, primary }: { match: MatchDetail; assetId?: Id; span?: { t_start?: number; t_end?: number }; primary?: boolean }) {
  const p = useProposals(match, assetId, span)
  if (p.job && isActive(p.job)) return <JobRow job={p.job} />
  if (!p.tracked.length) return null
  return (
    <div className="job-propose">
      {p.job && <JobRow job={p.job} />}
      {p.last && <p className="small">{proposalText(p.last)}{match.n_open_reviews > 0 && <> · <Link to={`/partido/${match.id}/revision`}>{t('biblioteca.revisar')}</Link></>}</p>}
      <LastTimes jobs={match.jobs} kinds={['tracking', 'proposals']} assetId={assetId} />
      <Button size="sm" variant={primary && !p.last ? 'primary' : undefined} icon={<ScanSearch size={15} />} busy={p.start.isPending} onClick={() => p.start.mutate()}>{t(p.last ? 'biblioteca.proponer_otra_vez' : 'biblioteca.proponer')}</Button>
      {!p.last && <p className="xs muted">{t('biblioteca.proponer_ayuda')}</p>}
      <p className="xs muted"><Chip outline>{t('biblioteca.experimental')}</Chip> {t('biblioteca.proponer_experimental')}</p>
    </div>
  )
}

/** Avisa al acabar, estés en la pantalla que estés del partido. */
export function useAnnounceProposals(match: MatchDetail | undefined) {
  const nav = useNavigate()
  const active = useRef(new Set<Id>())
  useEffect(() => {
    const jobs = match?.jobs.filter((j) => j.kind === 'proposals') ?? []
    for (const j of jobs) if (active.current.has(j.id) && j.status === 'done') {
      const found = (j.result ?? {}) as Found
      toast(proposalText(found), { tone: found.proposed ? 'good' : 'info', ms: 9000, action: found.proposed ? { label: t('biblioteca.revisar'), run: () => void nav(`/partido/${match!.id}/revision`) } : undefined })
      refreshMatch(match!.id)
    }
    active.current = new Set(jobs.filter(isActive).map((j) => j.id))
  }, [match, nav])
}
