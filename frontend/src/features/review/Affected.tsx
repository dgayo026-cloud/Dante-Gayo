/** Antes de una corrección que toca muchas jugadas: cuántas son, cuáles y qué les pasa. */
import type { Id, MatchEvent } from '@/api/types'
import type { Person } from '@/features/editor/people'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Modal } from '@/ui'
import type { Reach } from './reach'

const TEXT = { is: 'editor.rv_afecta_es', is_not: 'editor.rv_afecta_no_es', replay: 'editor.rv_afecta_repeticion' } as const

export function Affected({ reach, people, onCancel, onSave }: { reach: Reach; people: Person[]; onCancel: () => void; onSave: () => void }) {
  const { change, events, n } = reach
  const name = (id: Id) => people.find((p) => p.id === id)?.name ?? t('editor.jugador')
  /** De otra pista en la que estaba ese jugador: si es esta persona, a esa hora no era aquella. */
  const left = (e: MatchEvent) => change.kind === 'is' && e.evidence.track_id !== change.trackId && e.evidence.other_track_id !== change.trackId && t('editor.rv_afecta_deja', { x: name(change.playerId) })
  return (
    <Modal open title={tn('editor.rv_afecta', n)} onClose={onCancel}
      footer={<><Button onClick={onCancel}>{t('comun.cancelar')}</Button><Button variant="primary" onClick={onSave}>{t('editor.rv_afecta_guardar')}</Button></>}>
      <p className="small">{t(TEXT[change.kind], { a: fmtTime(reach.t_start), b: fmtTime(reach.t_end), x: change.kind === 'replay' ? '' : name(change.playerId) })}</p>
      <ol className="rv-affected" aria-label={t('editor.rv_afecta_lista')} tabIndex={0}>
        {events.map((e) => (
          <li key={e.id}><span className="num">{e.clock.label}</span><span className="grow">{e.type_label}<span className="muted"> · {e.player_name ?? t('editor.sin_jugador')}</span>{left(e) && <span className="xs muted"> · {left(e)}</span>}</span></li>
        ))}
        {n > events.length && <li className="muted">{tn('editor.rv_afecta_resto', n - events.length)}</li>}
      </ol>
    </Modal>
  )
}
