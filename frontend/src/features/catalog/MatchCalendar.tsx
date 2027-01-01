/** El encuentro del calendario al que está unido un partido: los tres marcadores, lo que no coincide y qué se quiere traer. */
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Unlink } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, useAction } from '@/api/queries'
import type { Id, MatchDetail, MatchFixture } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { t } from '@/i18n'
import { Button, Check, ErrorBox, Loading, Notice, toast } from '@/ui'
import './catalog.css'
import { FixtureCard } from './FixtureFacts'
import { scoreText } from './labels'

export function MatchCalendar({ matchId, onLink, onChange }: { matchId: Id; onLink: () => void; onChange: (after: MatchDetail, fields?: string[]) => void }) {
  const q = useQuery({ queryKey: keys.match(matchId), queryFn: () => api.match(matchId) })
  const unlink = useAction(() => api.unlinkFixture(matchId), { onSuccess: (m) => { onChange(m); toast(t('calendario.partido_desvinculado')) } })
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={60} />
  const linked = q.data.fixture
  if (!linked) return <div className="row wrap"><Button icon={<CalendarDays size={16} />} onClick={onLink}>{t('calendario.vincular_partido')}</Button><span className="small muted">{t('calendario.vincular_partido_ayuda')}</span></div>
  return (
    <section className="col" aria-label={t('calendario.encuentro')}>
      <FixtureCard fixture={linked.fixture} actions={<Button size="sm" variant="ghost" icon={<Unlink size={15} />} busy={unlink.isPending} title={t('calendario.desvincular_ayuda')} onClick={() => unlink.mutate()}>{t('calendario.desvincular')}</Button>} />
      <Scores results={linked.results} />
      {linked.differences.length > 0 && <Differences key={linked.differences.map((d) => `${d.field}${d.calendar}`).join()} matchId={matchId} list={linked.differences} onChange={onChange} />}
    </section>
  )
}

function Scores({ results: r }: { results: MatchFixture['results'] }) {
  return (
    <div className="col cal-scores">
      <dl>{(['official', 'annotated', 'observed'] as const).map((k) => (
        <div key={k}><dt className="small muted">{t(`calendario.marcador_${k}`)}</dt><dd>{scoreText(r[k]) && <strong className="num">{scoreText(r[k])}</strong>}{(r[k].note || !scoreText(r[k])) && <span className="small muted">{r[k].note || t('comun.sin_datos')}</span>}</dd></div>
      ))}</dl>
      {r.explanation && (r.differ ? <Notice tone="warn">{r.explanation}</Notice> : <p className="small muted">{r.explanation}</p>)}
    </div>
  )
}

const shown = (field: string, value: string | null) => (value === null ? t('calendario.nada') : field === 'date' ? fmtDate(value) : value)

/** Nada se cambia solo: cada campo se marca, y se trae solo lo marcado. */
function Differences({ matchId, list, onChange }: { matchId: Id; list: MatchFixture['differences']; onChange: (after: MatchDetail, fields?: string[]) => void }) {
  const [chosen, setChosen] = useState<string[]>([])
  const apply = useAction(() => api.applyFixture(matchId, chosen), { onSuccess: (m) => { onChange(m, chosen); toast(t('calendario.traido')) } })
  return (
    <Notice tone="warn">
      <strong>{t('calendario.no_coincide')}</strong>
      <ul className="cal-diff">{list.map((d) => (
        <li key={d.field}><Check checked={chosen.includes(d.field)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, d.field] : c.filter((x) => x !== d.field)))}
          label={<span>{t('calendario.diferencia', { campo: d.label, calendario: shown(d.field, d.calendar), partido: shown(d.field, d.match) })}</span>} /></li>
      ))}</ul>
      <Button size="sm" busy={apply.isPending} disabled={!chosen.length} onClick={() => apply.mutate()}>{t('calendario.usar_calendario')}</Button>
    </Notice>
  )
}
