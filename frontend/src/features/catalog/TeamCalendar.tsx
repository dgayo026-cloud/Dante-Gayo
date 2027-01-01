/** Calendario de un equipo: sus encuentros, tengan vídeo o no, y por dónde va cada uno. */
import { useQuery } from '@tanstack/react-query'
import { CalendarSearch, Plus, Unlink, Upload } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Fixture, LocalState, Match, Team, TeamCalendar as Calendar, TeamCalendarRow } from '@/api/types'
import { EditMatchDialog } from '@/features/library/MatchDialogs'
import { nextStep } from '@/features/library/MatchRow'
import { UploadRow } from '@/features/library/UploadRow'
import { useUploads } from '@/features/library/uploads'
import { SeasonFilterBar } from '@/features/season/SeasonFilterBar'
import { countFilters, forTeam, useSeasonFilters } from '@/features/season/filters'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, Empty, ErrorBox, Loading, Notice, Select, Status } from '@/ui'
import { groupAddress, searchAddress } from './address'
import './catalog.css'
import { officialScore } from './FixtureFacts'
import { entryName, FIXTURE_TONE, lastDate, matchdayText, STATE_TONE, today, whenText } from './labels'
import { entryFacts, useUnlink } from './LinkEntry'
import { Provenance, Synthetic } from './Provenance'
import { Standings } from './Standings'
import { useImport } from './useImport'

const STATES: Record<LocalState, string> = { none: 'sin-grabacion', preparing: 'preparando', imported: 'importado', analysing: 'en-analisis', to_review: 'por-revisar', reviewed: 'revisado' }
const PENDING = 'pendiente'

/** Por hacer: ya se ha jugado, o hay algo a medias, y no se ha dado por revisado. Lo que falta por jugarse y lo que no se jugó no están pendientes. */
export function isPending(r: TeamCalendarRow, now: string): boolean {
  if (r.state !== 'none') return r.state !== 'reviewed'
  if (r.fixture && r.fixture.status !== 'scheduled' && r.fixture.status !== 'unknown') return r.fixture.status === 'played'
  return r.date === null ? r.match !== null : r.date <= now
}
export function filterRows(rows: TeamCalendarRow[], view: string | null, now: string): TeamCalendarRow[] {
  if (view === PENDING) return rows.filter((r) => isPending(r, now))
  const state = (Object.keys(STATES) as LocalState[]).find((s) => STATES[s] === view)
  return state ? rows.filter((r) => r.state === state) : rows
}

export function TeamCalendar({ team }: { team: Team }) {
  const { filters: all, clear } = useSeasonFilters(), filters = forTeam(all), active = countFilters(filters) > 0
  const [params, setParams] = useSearchParams(), view = params.get('estado')
  const setView = (v: string) => setParams((old) => { const p = new URLSearchParams(old); if (v) p.set('estado', v); else p.delete('estado'); return p }, { replace: true })
  const q = useQuery({ queryKey: keys.teamCalendar(team.id, filters), queryFn: () => api.teamCalendar(team.id, filters), placeholderData: (old) => old,
    refetchInterval: (x) => (x.state.data?.rows.some((r) => r.state === 'analysing' || r.state === 'preparing') ? 3000 : false) })
  const now = today(), rows = q.data?.rows ?? [], shown = filterRows(rows, view, now), count = (v: string) => filterRows(rows, v, now).length
  const mine = q.data?.entries.map((e) => e.id) ?? []
  return (
    <div className="col cal-team">
      {q.data && <Entries calendar={q.data} team={team} />}
      <SeasonFilterBar projectId={team.project_id} teamId={team.id} />
      {q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Loading height={240} /> : <>
        {(rows.length > 0 || view) && (
          <div className="row between wrap">
            <span className="small muted" role="status">{tn('calendario.n_encuentros', shown.length)}</span>
            <Select className="cal-day" aria-label={t('calendario.filtrar_estado')} value={view ?? ''} onChange={(e) => setView(e.target.value)}>
              <option value="">{t('calendario.estado_todos')}</option><option value={PENDING}>{t('calendario.estado_pendientes', { n: count(PENDING) })}</option>
              {(Object.keys(STATES) as LocalState[]).map((s) => <option key={s} value={STATES[s]}>{t('calendario.estado_con', { que: t(`calendario.estado_${s}`), n: count(STATES[s]) })}</option>)}
            </Select>
          </div>
        )}
        {shown.length > 0 ? <><Rows rows={shown} team={team} mark={new Set(q.data.entries.map((e) => e.is_synthetic)).size !== 1} /><From rows={shown} /></>
          : rows.length > 0 ? <Empty title={t('calendario.sin_encuentros')} action={<Button onClick={() => setView('')}>{t('calendario.ver_todos')}</Button>}>{t(view === PENDING ? 'calendario.nada_pendiente' : 'calendario.sin_encuentros_estado')}</Empty>
          : active ? <Empty title={t('calendario.sin_encuentros')} action={<Button onClick={clear}>{t('biblioteca.filtro_quitar')}</Button>}>{t('calendario.sin_encuentros_texto')}</Empty>
          : <Empty title={t('analisis.equipo_sin_partidos')} action={<Link className="btn primary" to="/">{t('analisis.ir_a_partidos')}</Link>}>{t('analisis.equipo_sin_partidos_texto')}</Empty>}
        {q.data.group && <section className="col"><h2>{t('calendario.clasificacion')}</h2>
          <p className="small">{[q.data.group.competition, q.data.group.name].filter(Boolean).join(' · ')}</p>
          <Standings rows={q.data.standings} on={q.data.standings_on} url={q.data.group.reference_url} mine={mine} /></section>}
      </>}
    </div>
  )
}

/** En qué grupos juega, según el calendario. Sin ninguno, cómo vincularlo. */
function Entries({ calendar, team }: { calendar: Calendar; team: Team }) {
  const unlink = useUnlink(team.project_id)
  if (!calendar.entries.length) return <Notice action={<Link className="btn" to={searchAddress(team.name)}><CalendarSearch size={16} aria-hidden />{t('calendario.buscar_en_competiciones')}</Link>}>{t('calendario.equipo_sin_vincular')}</Notice>
  return (
    <ul className="cal-list">{calendar.entries.map((e) => (
      <li key={e.id}>
        <div className="grow cal-facts"><p className="row wrap"><Link to={groupAddress(e)}><strong>{entryName(e)}</strong></Link>{e.is_synthetic && <Synthetic />}</p><p className="small muted cal-dots">{entryFacts(e).map((x, i) => <span key={i}>{x}</span>)}</p></div>
        <Button size="sm" variant="ghost" icon={<Unlink size={15} />} aria-label={t('calendario.quitar_vinculo_de', { equipo: `${entryName(e)}, ${e.competition}, ${e.season}` })} busy={unlink.isPending && unlink.variables?.id === e.id} onClick={() => unlink.mutate(e)} />
      </li>
    ))}</ul>
  )
}

/** De dónde sale lo que se ve: una línea por fuente. */
function From({ rows }: { rows: TeamCalendarRow[] }) {
  const all = new Map(rows.flatMap((r) => (r.fixture ? [[JSON.stringify(r.fixture.source), r.fixture.source] as const] : [])))
  return all.size > 0 && <div className="col cal-tight">{[...all].map(([key, source]) => <Provenance key={key} source={source} />)}</div>
}

/** El marcador va en el orden del partido, local y visitante: cómo le fue a este equipo se dice con una palabra. */
function ended(f: Fixture, venue: 'home' | 'away' | null): 'ganado' | 'empatado' | 'perdido' | null {
  if (!venue || f.score_home === null || f.score_away === null) return null
  const d = venue === 'home' ? f.score_home - f.score_away : f.score_away - f.score_home
  return d > 0 ? 'ganado' : d < 0 ? 'perdido' : 'empatado'
}

/** `mark`: hay que decir en cada fila si es de prueba, porque arriba no queda claro. */
function Rows({ rows, team, mark }: { rows: TeamCalendarRow[]; team: Team; mark: boolean }) {
  const [bring, dialog] = useImport(team.project_id)
  const [editing, setEditing] = useState<Match | null>(null)
  const uploads = useUploads()
  return (
    <>
      <table className="table cal-table cal-season">
        <thead><tr><th>{t('calendario.jornada')}</th><th>{t('calendario.c_cuando')}</th><th>{t('analisis.rival')}</th><th>{t('calendario.c_oficial')}</th><th>{t('calendario.c_video')}</th><th>{t('calendario.c_cobertura')}</th><th><span className="sr-only">{t('biblioteca.col_acciones')}</span></th></tr></thead>
        <tbody>{rows.map(({ fixture: f, match: m, ...r }) => {
          const before = f && lastDate(f), going = m ? uploads.filter((u) => u.matchId === m.id) : []
          const name = [matchdayText(r.matchday), r.rival_name].filter(Boolean).join(' ')
          return (
            <tr key={r.key}>
              <td className="num">{matchdayText(r.matchday) || <span className="muted">–</span>}</td>
              <td className="num">{whenText(r)}{before && <span className="xs muted cal-block">{t('calendario.antes_era', { fecha: before })}</span>}</td>
              <td className="cal-main">{m ? <Link to={`/partido/${m.id}/datos?quien=e:${team.id}`}><strong>{r.rival_name || m.title}</strong></Link> : <strong>{r.rival_name}</strong>}
                <span className="small muted cal-block">{r.venue ? t(r.venue === 'home' ? 'analisis.local' : 'analisis.visitante') : t('calendario.sin_lado')}{mark && f?.is_synthetic && <> <Synthetic /></>}</span></td>
              <td data-label={t('calendario.c_oficial')}>{f ? <><Status tone={FIXTURE_TONE[f.status]}>{t(`calendario.oficial_${f.status}`)}{officialScore(f) && <strong className="num cal-score">{officialScore(f)}</strong>}</Status>{ended(f, r.venue) && <span className="xs muted cal-block">{t(`calendario.${ended(f, r.venue)!}`)}</span>}{f.missing && <span className="xs muted cal-block">{t('calendario.ya_no_sale')}</span>}</> : <span className="small muted">{t('calendario.fuera_calendario')}</span>}</td>
              <td data-label={t('calendario.c_video')}><Status tone={STATE_TONE[r.state]}>{t(`calendario.estado_${r.state}`)}</Status>
                {r.differs && m && <button type="button" className="st-link small cal-block" onClick={() => setEditing(m)}><Status tone="warn">{t('calendario.no_coincide_corto')}</Status></button>}</td>
              <td data-label={t('calendario.c_cobertura')}><Coverage of={r.coverage} /></td>
              <td><div className="row cal-actions">
                {r.state === 'none' ? going.length === 0 && <Button size="sm" icon={<Upload size={15} />} aria-label={t('calendario.anadir_video_a', { que: name })} onClick={() => bring(m ? { match: m } : { fixture: f })}>{t('biblioteca.anadir_video')}</Button> : <>
                  <Link className="btn sm" to={`/partido/${m!.id}/${nextStep(m!)?.to ?? 'configurar'}`} aria-label={t('calendario.abrir_analisis_de', { que: name })}>{t('calendario.abrir_analisis')}</Link>
                  <Button size="sm" variant="ghost" icon={<Plus size={15} />} aria-label={t('calendario.anadir_otro_a', { que: name })} onClick={() => bring({ match: m })} /></>}
              </div>{going.map((u) => <UploadRow key={u.id} upload={u} />)}</td>
            </tr>
          )
        })}</tbody>
      </table>
      {dialog}
      {editing && <EditMatchDialog match={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** Lo revisado sobre lo que hay que revisar, y qué quiere decir. Sin vídeo no hay cobertura, que no es lo mismo que cero. */
function Coverage({ of: c }: { of: TeamCalendarRow['coverage'] }) {
  if (!c) return <span className="muted">–</span>
  const whole = c.scope_min ?? c.recorded_min, digits = whole < 10 ? 1 : 0
  return <><span className="num">{t('calendario.cobertura', { n: fmtNumber(c.reviewed_min, digits), total: fmtNumber(whole, digits) })}</span>{c.ratio !== null && <span className="num muted"> · {fmtNumber(c.ratio * 100, 0)} %</span>}<span className="xs muted cal-block">{c.explanation}</span></>
}
