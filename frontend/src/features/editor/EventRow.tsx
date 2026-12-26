/** Una línea por evento. La usan el editor, los datos, los clips y los informes. */
import { CircleDashed, Clock3, Repeat2, StickyNote, XCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import type { MatchEvent } from '@/api/types'
import { t, type TextKey } from '@/i18n'
import { cx } from '@/ui'
import './eventRow.css'

export interface EventRowProps {
  event: MatchEvent
  onOpen?: (event: MatchEvent) => void
  selected?: boolean
  /** Nombre del resultado, si quien llama tiene la taxonomía a mano. */
  outcome?: string | null
  hidePlayer?: boolean
  leading?: ReactNode
  trailing?: ReactNode
}

const MARKS: Partial<Record<MatchEvent['review_status'], [typeof XCircle, TextKey]>> = {
  proposed: [CircleDashed, 'editor.estado_proposed'], deferred: [Clock3, 'editor.estado_deferred'], rejected: [XCircle, 'editor.estado_rejected'],
}

export function EventRow({ event, onOpen, selected, outcome, hidePlayer, leading, trailing }: EventRowProps) {
  const mark = MARKS[event.review_status]
  const replay = event.is_replay || event.clock.in_replay
  const body = (
    <>
      <span className="evrow-clock num">{event.clock.label}</span>
      <span className="evrow-text">
        <span className="evrow-type">{event.type_label}{outcome && <span className="muted"> · {outcome}</span>}</span>
        {!hidePlayer && <span className="evrow-player">{event.player_name ?? t('editor.sin_jugador')}</span>}
      </span>
      {event.notes && <StickyNote size={14} className="evrow-note" role="img" aria-label={t('editor.con_nota')} />}
      {mark && <span className="evrow-mark"><MarkIcon icon={mark[0]} />{t(mark[1])}</span>}
      {!mark && replay && <span className="evrow-mark"><Repeat2 size={13} aria-hidden />{t('editor.repeticion')}</span>}
    </>
  )
  return (
    <div className={cx('evrow', selected && 'selected', event.review_status === 'rejected' && 'rejected')}>
      {leading}
      {onOpen ? <button type="button" className="evrow-main" aria-current={selected || undefined} onClick={() => onOpen(event)}>{body}</button> : <div className="evrow-main">{body}</div>}
      {trailing}
    </div>
  )
}
const MarkIcon = ({ icon: I }: { icon: typeof XCircle }) => <I size={13} aria-hidden />
