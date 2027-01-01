/** Un grupo por dentro: sus jornadas, su clasificación y sus equipos, con la fuente a la vista. */
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Upload } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { CatalogGroup, Fixture, Id } from '@/api/types'
import { nextStep } from '@/features/library/MatchRow'
import { t, tn } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Loading, Select, Status } from '@/ui'
import './catalog.css'
import { fixtureName, officialScore } from './FixtureFacts'
import { FIXTURE_TONE, lastDate, today, whenText } from './labels'
import { EntryList } from './LinkEntry'
import { Provenance, Synthetic } from './Provenance'
import { Standings } from './Standings'
import { useImport } from './useImport'

/** «» es lo que no trae jornada: pasa con los .ics. */
const dayOf = (f: Fixture) => (f.matchday === null ? '' : String(f.matchday))
/** La jornada que más se juega el próximo día con partidos; acabada la liga, la última. Un aplazado suelto no adelanta a la jornada de ese día. */
export function currentMatchday(fixtures: Fixture[], now: string): string {
  const next = fixtures.map((f) => f.date ?? '').filter((d) => d >= now).toSorted()[0]
  const days = fixtures.filter((f) => f.date === next).map(dayOf), times = (d: string) => days.filter((x) => x === d).length
  return days.toSorted((a, b) => times(b) - times(a))[0] ?? (fixtures.length ? dayOf(fixtures.at(-1)!) : '')
}

export function GroupView({ id, projectId, matchday, onMatchday }: { id: Id; projectId: Id; matchday: string | null; onMatchday: (d: string) => void }) {
  const q = useQuery({ queryKey: keys.catalog('group', id, projectId), queryFn: () => api.catalogGroup(id, projectId) })
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={320} />
  return <Group group={q.data} projectId={projectId} matchday={matchday} onMatchday={onMatchday} />
}

function Group({ group: g, projectId, matchday, onMatchday }: { group: CatalogGroup; projectId: Id; matchday: string | null; onMatchday: (d: string) => void }) {
  const [bring, dialog] = useImport(projectId)
  const matches = useQuery({ queryKey: keys.matches({ project_id: projectId }), queryFn: () => api.matches({ project_id: projectId }), enabled: g.fixtures.some((f) => f.match_id) })
  /** Lo mismo que hace «Abrir partido» en las demás pantallas. */
  const stepOf = (id: Id) => { const m = matches.data?.find((x) => x.id === id); return (m && nextStep(m)?.to) ?? 'configurar' }
  const mine = g.entries.filter((e) => e.team_id).map((e) => e.id)
  const fixtures = g.fixtures.toSorted((a, b) => (a.matchday ?? 9999) - (b.matchday ?? 9999) || (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time ?? '').localeCompare(b.time ?? ''))
  const days = [...new Set(fixtures.map(dayOf))], day = matchday !== null && days.includes(matchday) ? matchday : currentMatchday(fixtures, today()), at = days.indexOf(day)
  const step = (n: number) => onMatchday(days[at + n])
  return (
    <div className="col cal-group">
      <header className="col">
        <div className="row wrap"><h2>{[g.competition, g.name].filter(Boolean).join(' · ')}</h2><Chip>{g.season}</Chip>{g.branch && <Chip outline>{t(`calendario.rama_${g.branch}`)}</Chip>}{g.discipline && <Chip outline>{t(`calendario.disciplina_${g.discipline}`)}</Chip>}{g.is_synthetic && <Synthetic />}</div>
        <Provenance source={g.source} url={g.reference_url} />
      </header>
      <section className="col">
        <div className="row wrap">
          <h3>{t('calendario.jornadas')}</h3><span className="grow" />
          {days.length > 1 && <div className="row">
            <Button size="sm" variant="ghost" icon={<ChevronLeft size={16} />} aria-label={t('calendario.jornada_anterior')} disabled={at <= 0} onClick={() => step(-1)} />
            <Select className="cal-day" aria-label={t('calendario.jornada')} value={day} onChange={(e) => onMatchday(e.target.value)}>{days.map((d) => <option key={d} value={d}>{d ? t('calendario.jornada_n', { n: d }) : t('calendario.sin_jornada')}</option>)}</Select>
            <Button size="sm" variant="ghost" icon={<ChevronRight size={16} />} aria-label={t('calendario.jornada_siguiente')} disabled={at >= days.length - 1} onClick={() => step(1)} />
          </div>}
        </div>
        {!fixtures.length ? <Empty title={t('calendario.grupo_sin_encuentros')} /> : (
          <table className="table cal-table">
            <thead><tr><th>{t('calendario.c_cuando')}</th><th>{t('calendario.c_encuentro')}</th><th>{t('calendario.c_oficial')}</th><th>{t('biblioteca.campo_venue')}</th><th><span className="sr-only">{t('biblioteca.col_acciones')}</span></th></tr></thead>
            <tbody>{fixtures.filter((f) => dayOf(f) === day).map((f) => {
              const ours = mine.includes(f.home.entry_id) || mine.includes(f.away.entry_id), before = lastDate(f)
              return (
                <tr key={f.id} className={ours ? 'cal-mine' : undefined}>
                  <td className="num">{whenText(f)}{before && <span className="xs muted cal-block">{t('calendario.antes_era', { fecha: before })}</span>}</td>
                  <td className="cal-main">{ours ? <strong>{fixtureName(f)}</strong> : fixtureName(f)}{f.missing && <span className="cal-block"><Status tone="warn">{t('calendario.ya_no_sale')}</Status></span>}</td>
                  <td><Status tone={FIXTURE_TONE[f.status]}>{t(`calendario.oficial_${f.status}`)}{officialScore(f) && <strong className="num cal-score">{officialScore(f)}</strong>}</Status></td>
                  <td className="muted">{f.venue || '–'}</td>
                  <td className="right">{f.match_id ? <Link className="btn sm" to={`/partido/${f.match_id}/${stepOf(f.match_id)}`}>{t('calendario.abrir_partido')}</Link> : <Button size="sm" variant={ours ? undefined : 'ghost'} icon={<Upload size={15} />} aria-label={t('calendario.anadir_video_a', { que: fixtureName(f) })} onClick={() => bring({ fixture: f })}>{t('biblioteca.anadir_video')}</Button>}</td>
                </tr>
              )
            })}</tbody>
          </table>
        )}
      </section>
      <section className="col"><h3>{t('calendario.clasificacion')}</h3><Standings rows={g.standings} on={g.standings_on} url={g.reference_url} mine={mine} /></section>
      <section className="col"><h3>{tn('calendario.equipos_del_grupo', g.entries.length)}</h3><EntryList entries={g.entries} projectId={projectId} inGroup /></section>
      {dialog}
    </div>
  )
}
