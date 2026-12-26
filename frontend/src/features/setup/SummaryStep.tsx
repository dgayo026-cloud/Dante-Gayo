import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import { LooseNotice } from '@/features/editor/LooseEvents'
import { Proposals } from '@/features/jobs/Proposals'
import { t } from '@/i18n'
import { Button, ErrorBox, Loading, Status, type Tone } from '@/ui'
import { useSetup } from './context'
import { readiness, type Capability } from './readiness'

const TONE: Record<Capability['state'], Tone> = { ready: 'good', partial: 'warn', missing: 'idle' }

export function SummaryStep() {
  const { match, goTo } = useSetup()
  const calibrations = useQueries({ queries: match.assets.map((a) => ({ queryKey: keys.derived(match.id, 'calibrations', a.id), queryFn: () => api.calibrations(a.id) })) })
  const runs = useQuery({ queryKey: keys.derived(match.id, 'runs'), queryFn: () => api.runs(match.id) })
  const path = useQuery({ queryKey: keys.derived(match.id, 'path', match.main_player_id), queryFn: () => api.playerPath(match.id, match.main_player_id!), enabled: !!match.main_player_id })
  const queries = [...calibrations, runs, ...(match.main_player_id ? [path] : [])]
  const failed = queries.find((q) => q.isError)
  if (failed) return <ErrorBox error={failed.error!} onRetry={() => queries.forEach((q) => void q.refetch())} />
  if (queries.some((q) => q.isPending)) return <Loading height={320} />
  const items = readiness(match, {
    calibrations: calibrations.flatMap((q) => q.data ?? []),
    reliable_s: path.data?.reduce((s, p) => s + p.reliable_s, 0) ?? 0,
    tracked: runs.data?.some((r) => r.kind === 'tracking' && r.is_active) ?? false,
  })
  const now = items.filter((x) => x.state !== 'missing')
  const later = items.filter((x) => x.state === 'missing')
  const row = (x: Capability) => (
    <li key={x.id}>
      <div className="grow"><Status tone={TONE[x.state]}>{x.label}</Status>{x.reason && <p className="small muted">{x.reason}</p>}</div>
      {x.step && <Button size="sm" onClick={() => goTo(x.step!)}>{t(`biblioteca.paso_${x.step}`)}</Button>}
    </li>
  )
  return (
    <div className="col">
      <LooseNotice matchId={match.id} player={match.main_player_id ? { id: match.main_player_id, name: match.main_player_name ?? '' } : null} />
      {now.length > 0 && <section><h4>{t('biblioteca.resumen_ya')}</h4><ul className="cfg-ready">{now.map(row)}</ul></section>}
      {later.length > 0 && <section><h4>{t('biblioteca.resumen_falta')}</h4><p className="small muted">{t('biblioteca.resumen_falta_texto')}</p><ul className="cfg-ready">{later.map(row)}</ul></section>}
      <Proposals match={match} />
      <Link className="btn primary" to={`/partido/${match.id}/editor`}>{t('biblioteca.resumen_empezar')}</Link>
    </div>
  )
}
