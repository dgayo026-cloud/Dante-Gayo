/** Pistas: cuánto se ve al jugador, dónde se pierde y qué análisis hay. */
import { useQuery } from '@tanstack/react-query'
import { Crosshair, LocateFixed, ScanSearch } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction } from '@/api/queries'
import type { AnalysisRun } from '@/api/types'
import { JobRow } from '@/features/jobs/JobRow'
import { ColorsHint } from '@/features/jobs/ColorsHint'
import { defaultProfile, ModelsDownload } from '@/features/jobs/ModelsDownload'
import { Proposals } from '@/features/jobs/Proposals'
import { ReplaceConfirmed } from '@/features/jobs/ReplaceConfirmed'
import { isActive, relevantJobs } from '@/features/jobs/useJobs'
import { labelAt } from '@/features/player/matchClock'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Field, Loading, Select, Status, toast } from '@/ui'
import { useEditor } from './context'
import { canPointAgain, gapReason } from './gaps'
import { personLabel } from './people'

export function TracksPanel({ onPoint }: { onPoint: () => void }) {
  const ed = useEditor(), { match, asset, playerId, people } = ed
  const path = useQuery({ queryKey: keys.derived(match.id, 'path', playerId, asset.id), queryFn: () => api.playerPath(match.id, playerId!, asset.id), enabled: !!playerId })
  const player = people.find((p) => p.id === playerId)
  const here = path.data?.find((p) => p.asset_id === asset.id)
  const min = (s: number) => t('comun.minutos', { n: fmtNumber(s / 60, 1) })
  return (
    <div className="ed-panel-scroll">
      <Analysis />
      {!player ? <Empty title={t('editor.pistas_sin_jugador')}>{t('editor.pistas_sin_jugador_ayuda')}</Empty> : (
        <section className="ed-block">
          <div className="row between"><h4>{personLabel(player)}</h4><Button size="sm" icon={<Crosshair size={14} />} onClick={onPoint}>{t('editor.senalar_en_video')}</Button></div>
          {path.isPending && <Loading height={80} />}
          {path.isError && <ErrorBox error={path.error} onRetry={() => void path.refetch()} />}
          {path.isSuccess && !here && <p className="small muted">{t('editor.pistas_nadie')}</p>}
          {here && (
            <>
              <dl className="ed-facts">
                <dt>{t('editor.pistas_visible')}</dt><dd className="num">{min(here.visible_s)}</dd>
                <dt>{t('editor.pistas_fiable')}</dt><dd className="num">{min(here.reliable_s)}</dd>
                <dt>{t('editor.pistas_calibrado')}</dt><dd className="num">{min(here.calibrated_s)}</dd>
              </dl>
              <h4>{tn('editor.pistas_tramos', here.spans.length)}</h4>
              <ul className="ed-plain">{here.spans.slice(0, 60).map((s) => (
                <li key={`${s.track_id}${s.t_start}`} className="row between small"><button type="button" className="ed-link num" onClick={() => ed.goTo(s.t_start)}>{labelAt(match, asset.id, s.t_start)} – {labelAt(match, asset.id, s.t_end)}</button>
                  {s.status === 'proposed' ? <Status tone="idle">{t('editor.estado_proposed')}</Status> : <Status tone="good">{t('editor.estado_confirmed')}</Status>}</li>
              ))}</ul>
              <h4>{tn('editor.pistas_huecos', here.gaps.length)}</h4>
              <ul className="ed-plain">{here.gaps.slice(0, 60).map((g) => (
                <li key={g.t_start} className="small ed-gap"><button type="button" className="ed-link num" onClick={() => ed.goTo(g.t_start)}>{labelAt(match, asset.id, g.t_start)} – {labelAt(match, asset.id, g.t_end)}</button>
                  <span className="muted">{gapReason(g.reason)}</span>
                  {canPointAgain(g.reason) && <Button size="sm" variant="ghost" aria-label={t('editor.senalar_otra_vez')} icon={<LocateFixed size={14} />} onClick={() => { ed.goTo(g.t_start); onPoint() }} />}</li>
              ))}</ul>
            </>
          )}
        </section>
      )}
    </div>
  )
}

const runText = (r: AnalysisRun) => t(`editor.analisis_${r.kind}`)

function Analysis() {
  const { match, asset, range } = useEditor()
  const runs = useQuery({ queryKey: keys.derived(match.id, 'runs'), queryFn: () => api.runs(match.id) })
  const hardware = useQuery({ queryKey: ['hardware'], queryFn: api.hardware, staleTime: 5 * 60_000 })
  const [profile, setProfile] = useState('')
  const [what, setWhat] = useState<'all' | 'range'>('all')
  const profiles = hardware.data?.profiles.filter((p) => p.available) ?? []
  const chosen = profiles.find((p) => p.id === profile) ?? defaultProfile(profiles)
  const span = what === 'range' && range ? { t_start: range.start, t_end: range.end } : {}
  const [replace, setReplace] = useState(false)
  const start = useAction(() => api.startAnalysis(asset.id, { kind: 'tracking', profile: chosen?.id, ...span, ...(replace && { replace_confirmed: true }) }), { onSuccess: () => { refreshMatch(match.id); toast(t('editor.analisis_en_marcha')) } })
  // Los que fallan también se enseñan: si no, parece que nunca se pidió. Las propuestas tienen su propia línea.
  const jobs = relevantJobs(match.jobs).filter((j) => j.asset_id === asset.id && (j.kind === 'tracking' || j.kind === 'cuts'))
  const mine = runs.data?.filter((r) => r.asset_id === asset.id && r.is_active) ?? []
  const minutes = ((what === 'range' && range ? range.end - range.start : asset.duration_s ?? 0) / 60) * (chosen?.cost.minutes_per_minute ?? NaN)
  if (runs.isPending) return <Loading height={60} />
  return (
    <section className="ed-block">
      <h4>{t('editor.analisis')}</h4>
      {runs.isError && <ErrorBox error={runs.error} onRetry={() => void runs.refetch()} />}
      <div className="row wrap">{mine.length ? mine.map((r) => <Chip key={r.id} outline>{runText(r)} · {labelAt(match, asset.id, r.t_start)} – {labelAt(match, asset.id, r.t_end)}</Chip>) : <span className="small muted">{t('editor.analisis_ninguno')}</span>}</div>
      {jobs.map((j) => <JobRow key={j.id} job={j} />)}
      <Proposals match={match} assetId={asset.id} span={span} />
      {!jobs.some(isActive) && (
        <details open={!mine.length}><summary className="small">{t('editor.analisis_nuevo')}</summary>
          <div className="col" style={{ gap: 8, paddingTop: 8 }}>
            {hardware.isError && <ErrorBox error={hardware.error} onRetry={() => void hardware.refetch()} />}
            {hardware.isSuccess && !profiles.length && <p className="small muted">{hardware.data.profiles[0]?.unavailable_reason ?? t('editor.analisis_sin_perfil')} <Link to="/ajustes">{t('comun.nav_ajustes')}</Link></p>}
            {profiles.length > 0 && <Field label={t('editor.analisis_perfil')} hint={chosen?.description}>{(p) => <Select {...p} value={chosen?.id} onChange={(e) => setProfile(e.target.value)}>{profiles.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select>}</Field>}
            {hardware.data && <ModelsDownload hardware={hardware.data} />}
            <ColorsHint match={match} />
            {range && <Select aria-label={t('editor.analisis_que')} value={what} onChange={(e) => setWhat(e.target.value as 'all' | 'range')}><option value="all">{t('editor.todo_el_video')}</option><option value="range">{t('editor.analisis_solo_rango')}</option></Select>}
            {Number.isFinite(minutes) && <span className="xs muted">{t('editor.analisis_coste', { n: fmtNumber(minutes, 0) })}</span>}
            {mine.some((r) => r.kind === 'tracking' && r.profile !== 'manual') && <ReplaceConfirmed assetId={asset.id} checked={replace} onChange={setReplace} />}
            {profiles.length > 0 && <div className="row"><Button size="sm" icon={<ScanSearch size={14} />} busy={start.isPending} onClick={() => start.mutate()}>{t('editor.analisis_seguir')}</Button></div>}
            <span className="xs muted">{t('editor.analisis_ayuda')}</span>
          </div>
        </details>
      )}
    </section>
  )
}
