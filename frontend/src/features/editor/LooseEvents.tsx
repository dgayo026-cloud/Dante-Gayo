/** Jugadas marcadas sin decir de quién son. No cuentan para nadie, y la persona no tiene por qué saberlo: se le pregunta. */
import { useState } from 'react'
import { api } from '@/api/client'
import { refreshMatch, useAction, useEvents } from '@/api/queries'
import type { Id, MatchEvent } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Modal, Notice } from '@/ui'
import { toastUndo } from './edits'

/** Las de un equipo «sin jugador» se marcaron así a propósito; las notas y lo que propone el análisis tampoco entran. */
export const looseEvents = (events: MatchEvent[]) => events.filter((e) => !e.player_id && !e.team_id && e.type !== 'label' && e.source !== 'auto' && e.review_status !== 'rejected')

const useAssign = (matchId: Id, events: MatchEvent[], player: { id: Id; name: string }, after?: () => void) =>
  useAction(() => api.bulkEvents(matchId, { ids: events.map((e) => e.id), action: 'update', patch: { player_id: player.id } }), {
    onSuccess: ({ n }) => { refreshMatch(matchId); void toastUndo(matchId, tn('editor.sueltas_asignadas', n, { x: player.name })); after?.() },
  })

export function AskLoose({ matchId, events, player, onClose }: { matchId: Id; events: MatchEvent[]; player: { id: Id; name: string }; onClose: () => void }) {
  const assign = useAssign(matchId, events, player, onClose)
  return (
    <Modal open title={tn('editor.sueltas_pregunta', events.length, { x: player.name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('editor.sueltas_no')}</Button><Button variant="primary" busy={assign.isPending} onClick={() => assign.mutate()}>{t('editor.sueltas_si', { x: player.name })}</Button></>}>
      <p className="small">{t('editor.sueltas_ayuda')}</p>
    </Modal>
  )
}

/** Lo mismo como aviso, para la configuración del partido. */
export function LooseNotice({ matchId, player }: { matchId: Id; player: { id: Id; name: string } | null }) {
  const events = looseEvents(useEvents(matchId).data ?? [])
  const [hidden, setHidden] = useState(false)
  const assign = useAssign(matchId, events, player ?? { id: '', name: '' })
  if (!events.length || hidden) return null
  if (!player) return <Notice tone="warn">{tn('editor.sueltas_sin_jugador', events.length)}</Notice>
  return (
    <Notice tone="warn" action={<><Button size="sm" busy={assign.isPending} onClick={() => assign.mutate()}>{t('editor.sueltas_si', { x: player.name })}</Button><Button size="sm" variant="ghost" onClick={() => setHidden(true)}>{t('comun.no')}</Button></>}>
      {tn('editor.sueltas_aviso', events.length)} {tn('editor.sueltas_pregunta', events.length, { x: player.name })}
    </Notice>
  )
}
