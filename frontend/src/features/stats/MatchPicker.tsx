/** Uno, varios o todos los partidos. Sin marcar ninguno, cuentan todos. */
import type { Id, Match } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { t, tn } from '@/i18n'
import { Check } from '@/ui'

export function MatchPicker({ matches, value, onChange }: { matches: Pick<Match, 'id' | 'title' | 'date'>[]; value: Id[]; onChange: (ids: Id[]) => void }) {
  const chosen = matches.filter((m) => value.includes(m.id))
  return (
    <details className="st-pick">
      <summary className="input" data-on={value.length ? '' : undefined}><span className="truncate">{!value.length ? t('analisis.todos_los_partidos') : value.length === 1 && chosen.length ? chosen[0].title : tn('analisis.partidos_elegidos', value.length)}</span></summary>
      <div className="st-pick-list" role="group" aria-label={t('analisis.partidos')}>
        <Check label={t('analisis.todos_los_partidos')} checked={!value.length} onChange={() => onChange([])} />
        {matches.map((m) => <Check key={m.id} label={<span>{m.title}{m.date && <span className="xs muted"> · {fmtDate(m.date)}</span>}</span>} checked={value.includes(m.id)} onChange={(e) => onChange(e.target.checked ? [...value, m.id] : value.filter((x) => x !== m.id))} />)}
      </div>
    </details>
  )
}
