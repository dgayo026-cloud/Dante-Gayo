import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import { LooseNotice } from '@/features/editor/LooseEvents'
import { Proposals } from '@/features/jobs/Proposals'
import { isPreparing } from '@/features/player/VideoTrouble'
import { t } from '@/i18n'
import { Button, ErrorBox, Loading, Notice, Status, type Tone } from '@/ui'
import { useKeepFocus } from '@/ui/focus'
import { AnalysisLauncher } from './AnalysisLauncher'
import { useSetup } from './context'
import { readiness, type Capability } from './readiness'
import { sheet, spaceText, type Line } from './sheet'

const TONE: Record<Capability['state'], Tone> = { ready: 'good', partial: 'warn', missing: 'idle' }
const DONE: Record<Line['done'], Tone> = { yes: 'good', part: 'warn', no: 'idle' }

export function SummaryStep() {
  const { match, asset } = useSetup(), launch = useKeepFocus<HTMLElement>()
  return (
    <div className="col">
      <LooseNotice matchId={match.id} player={match.main_player_id ? { id: match.main_player_id, name: match.main_player_name ?? '' } : null} />
      <Sheet />
      <Space />
      <Capabilities />
      {asset?.play_url && (
        <section ref={launch} className="cfg-section" aria-label={t('preparar.analizar_titulo')}>
          <h4>{t('preparar.analizar_titulo')}</h4>
          <p className="small muted">{t('preparar.analizar_texto')}</p>
          <AnalysisLauncher />
        </section>
      )}
      <Proposals match={match} />
      <Link className="btn" to={`/partido/${match.id}/editor`}>{t('biblioteca.resumen_empezar')}</Link>
    </div>
  )
}

/** Lo que se va a dar por bueno. Cada línea lleva al paso donde se cambia. */
function Sheet() {
  const { match, goTo } = useSetup()
  const change = (x: Line) => t(x.done === 'yes' ? 'preparar.cambiar' : 'preparar.completar')
  return (
    <section aria-label={t('preparar.hoja_titulo')}>
      <ul className="cfg-ready">
        {sheet(match).map((x) => (
          <li key={x.id}>
            <div className="grow"><Status tone={DONE[x.done]}>{x.label}</Status>{x.text.map((line, i) => <p key={i} className={i ? 'small muted' : 'small'}>{line}</p>)}</div>
            <Button size="sm" aria-label={`${change(x)}: ${x.label}`} onClick={() => goTo(x.step)}>{change(x)}</Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Space() {
  const { match } = useSetup()
  // Lo ya preparado ya ha ocupado su sitio: solo cuenta lo que falta.
  const pending = match.assets.filter(isPreparing)
  const looks = useQueries({ queries: pending.map((a) => ({ queryKey: keys.derived(match.id, 'inspection', a.id), queryFn: () => api.inspectAsset(a.id), retry: false, staleTime: 60_000 })) })
  if (!pending.length || looks.some((q) => q.isPending)) return null
  const { text, short } = spaceText(looks.map((q) => q.data ?? null))
  return short ? <Notice tone="warn">{text}</Notice> : <p className="small">{text}</p>
}

/** Qué saldrá con lo que hay y qué no, con el motivo. No impide empezar. */
function Capabilities() {
  const { match, goTo } = useSetup()
  const calibrations = useQueries({ queries: match.assets.map((a) => ({ queryKey: keys.derived(match.id, 'calibrations', a.id), queryFn: () => api.calibrations(a.id) })) })
  const runs = useQuery({ queryKey: keys.derived(match.id, 'runs'), queryFn: () => api.runs(match.id) })
  const path = useQuery({ queryKey: keys.derived(match.id, 'path', match.main_player_id), queryFn: () => api.playerPath(match.id, match.main_player_id!), enabled: !!match.main_player_id })
  const queries = [...calibrations, runs, ...(match.main_player_id ? [path] : [])]
  const failed = queries.find((q) => q.isError)
  if (failed) return <ErrorBox error={failed.error!} onRetry={() => queries.forEach((q) => void q.refetch())} />
  if (queries.some((q) => q.isPending)) return <Loading height={200} />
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
    <>
      {later.length > 0 && <section><h4>{t('preparar.no_saldra')}</h4><p className="small muted">{t('biblioteca.resumen_falta_texto')}</p><ul className="cfg-ready">{later.map(row)}</ul></section>}
      {now.length > 0 && <section><h4>{t('biblioteca.resumen_ya')}</h4><ul className="cfg-ready">{now.map(row)}</ul></section>}
    </>
  )
}
