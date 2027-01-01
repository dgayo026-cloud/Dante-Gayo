/** Elegir un encuentro del calendario, dentro del mismo diálogo que lo pide. Propone y busca, pero nunca elige. */
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Fixture, Id } from '@/api/types'
import { SearchBox } from '@/features/library/Filters'
import { t, tn } from '@/i18n'
import { Button, Empty, ErrorBox, Field, Input, Loading, Segmented } from '@/ui'
import './catalog.css'
import { FixtureFacts, fixtureName } from './FixtureFacts'
import { matchdayText } from './labels'

const LIMIT = 60
const byDate = (a: Fixture, b: Fixture) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.matchday ?? 0) - (b.matchday ?? 0)

export function FixturePicker({ projectId, unlinked, onPick }: { projectId: Id; /** Solo los que aún no tienen partido. */ unlinked?: boolean; onPick: (f: Fixture) => void }) {
  const teams = useQuery({ queryKey: keys.teams(projectId), queryFn: () => api.teams(projectId) })
  const own = teams.data?.filter((x) => x.is_own).map((x) => x.id) ?? []
  const [chosen, setScope] = useState<'mine' | 'all' | null>(null)
  const [f, setF] = useState({ q: '', matchday: '', date: '' })
  const scope = chosen ?? (own.length ? 'mine' : 'all')
  const query = { project_id: projectId, q: f.q || undefined, matchday: f.matchday ? Number(f.matchday) : undefined, from: f.date || undefined, to: f.date || undefined, unlinked, limit: LIMIT }
  const found = useQuery({
    queryKey: keys.catalog('fixtures', query, scope === 'mine' ? own : null), enabled: !!teams.data, placeholderData: (old) => old,
    queryFn: async () => {
      if (scope === 'all') return api.fixtures(query)
      // Dos equipos tuyos pueden jugar entre sí: ese encuentro sale una vez.
      const parts = await Promise.all(own.map((team_id) => api.fixtures({ ...query, team_id })))
      const fixtures = [...new Map(parts.flatMap((p) => p.fixtures).map((x) => [x.id, x])).values()].sort(byDate)
      return { fixtures, total: parts.some((p) => p.total > p.fixtures.length) ? parts.reduce((n, p) => n + p.total, 0) : fixtures.length }
    },
  })
  const failed = teams.error ?? found.error, filtered = !!(f.q || f.matchday || f.date), list = found.data?.fixtures
  return (
    <div className="col">
      <div className="cal-search">
        <SearchBox value={f.q} label={t('calendario.buscar_encuentro')} onChange={(q) => setF((old) => ({ ...old, q }))} />
        <Field label={t('calendario.jornada')}>{(p) => <Input {...p} type="number" min={0} max={999} value={f.matchday} onChange={(e) => setF({ ...f, matchday: e.target.value })} />}</Field>
        <Field label={t('biblioteca.campo_date')}>{(p) => <Input {...p} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>
      </div>
      {own.length > 0 && <Segmented label={t('calendario.de_quien')} value={scope} onChange={setScope} options={[{ value: 'mine', label: t('calendario.de_mis_equipos') }, { value: 'all', label: t('calendario.de_todos') }]} />}
      {failed ? <ErrorBox error={failed} onRetry={() => { void teams.refetch(); void found.refetch() }} /> : !list ? <Loading height={160} /> : !list.length ? <Nothing filtered={filtered} mine={scope === 'mine'} onAll={() => setScope('all')} /> : <>
        <p className="small muted" role="status">{found.data!.total > list.length ? t('calendario.primeros', { n: list.length, total: found.data!.total }) : tn('calendario.n_encuentros', list.length)}</p>
        <ul className="cal-list">{list.map((x) => (
          <li key={x.id}><FixtureFacts fixture={x}>{x.match_id && <p className="small">{t('calendario.ya_tiene_partido')}</p>}</FixtureFacts>
            <Button size="sm" aria-label={t('calendario.elegir_este', { que: [matchdayText(x.matchday), fixtureName(x)].filter(Boolean).join(' ') })} onClick={() => onPick(x)}>{t('calendario.elegir')}</Button></li>
        ))}</ul>
      </>}
    </div>
  )
}

function Nothing({ filtered, mine, onAll }: { filtered: boolean; mine: boolean; onAll: () => void }) {
  if (mine) return <Empty title={t(filtered ? 'calendario.sin_encuentros' : 'calendario.tuyos_sin_encuentros')} action={<Button onClick={onAll}>{t('calendario.mirar_todos')}</Button>}>{t(filtered ? 'calendario.sin_encuentros_texto' : 'calendario.tuyos_sin_encuentros_texto')}</Empty>
  if (filtered) return <Empty title={t('calendario.sin_encuentros')}>{t('calendario.sin_encuentros_texto')}</Empty>
  return <Empty title={t('calendario.vacio_titulo')} action={<Link className="btn" to="/equipos/competiciones">{t('calendario.ir_a_competiciones')}</Link>}>{t('calendario.picker_vacio')}</Empty>
}

/** Encuentros que podrían ser los de ese archivo, con el porqué. Solo sirven para confirmarlos. */
export function Suggestions({ projectId, filename, onPick }: { projectId: Id; filename: string; onPick: (f: Fixture) => void }) {
  const found = useQuery({ queryKey: keys.catalog('suggest', projectId, filename), queryFn: () => api.suggestFixtures({ project_id: projectId, filename }), retry: false }).data
  if (!found?.length) return null
  return (
    <section className="col cal-suggest" aria-label={t('calendario.sugerencias')}>
      <p className="small muted">{t('calendario.sugerencias')}</p>
      <ul className="cal-list">{found.map(({ fixture: x, reasons }) => (
        <li key={x.id}><FixtureFacts fixture={x}><p className="small">{reasons.map((r) => r.replace(/\.$/, '')).join(' · ')}</p>{x.match_id && <p className="small">{t('calendario.ya_tiene_partido')}</p>}</FixtureFacts>
          <Button size="sm" aria-label={t('calendario.elegir_este', { que: [matchdayText(x.matchday), fixtureName(x)].filter(Boolean).join(' ') })} onClick={() => onPick(x)}>{t('calendario.es_este')}</Button></li>
      ))}</ul>
    </section>
  )
}
