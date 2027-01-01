import { useQuery } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, refresh } from '@/api/queries'
import type { Player } from '@/api/types'
import { t } from '@/i18n'
import { Button, ErrorBox, Field, Input, Loading, Select } from '@/ui'
import { LooseNotice } from '@/features/editor/LooseEvents'
import { Proposals } from '@/features/jobs/Proposals'
import { AnalysisLauncher } from './AnalysisLauncher'
import { FindInVideo } from './FindInVideo'
import { LineupPanel } from './LineupPanel'
import { namesakes, playerOption, type Known } from './names'
import { SameName } from './SameName'
import { useMatchAction, useSetup } from './context'

export function PlayerStep() {
  const { match, asset } = useSetup()
  const players = useQuery({ queryKey: keys.players(match.project_id), queryFn: () => api.players({ project_id: match.project_id }) })
  const follow = useFollow()
  return (
    <div className="col">
      <p className="muted small">{t('preparar.jugadores_intro')}</p>
      {players.isPending ? <Loading height={80} /> : players.isError ? <ErrorBox error={players.error} onRetry={() => void players.refetch()} /> : (
        <ChoosePlayer players={players.data} current={match.main_player_id} busy={follow.isPending} onChoose={(id) => follow.mutate({ id })} onCreate={(name) => follow.mutate({ name })} />
      )}
      <LooseNotice key={match.main_player_id} matchId={match.id} player={match.main_player_id ? { id: match.main_player_id, name: match.main_player_name ?? '' } : null} />
      {players.data && <LineupPanel players={players.data} onFollow={(p) => follow.mutate({ id: p.id })} />}
      {match.main_player_id ? <FindInVideo playerId={match.main_player_id} name={match.main_player_name ?? ''} /> : asset?.play_url && <AnalysisLauncher />}
      <Proposals match={match} />
    </div>
  )
}

/** Poner a alguien como jugador seguido. Si es nuevo se crea; el servidor lo apunta al partido si no lo estaba. */
function useFollow() {
  const { match } = useSetup()
  const team_id = (match.own_side === 'home' ? match.home_team_id : match.own_side === 'away' ? match.away_team_id : null) ?? undefined
  return useMatchAction(async (who: { id: string } | { name: string }) => {
    const id = 'id' in who ? who.id : (await api.createPlayer({ project_id: match.project_id, name: who.name, team_id })).id
    return api.updateMatch(match.id, { main_player_id: id })
  }, () => refresh(['players']))
}

function ChoosePlayer({ players, current, busy, onChoose, onCreate }: { players: Player[]; current: string | null; busy: boolean; onChoose: (id: string) => void; onCreate: (name: string) => void }) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [same, setSame] = useState<Known[]>([])
  const sorted = [...players].sort((a, b) => Number(b.is_me) - Number(a.is_me) || a.name.localeCompare(b.name))
  const done = () => { setName(''); setSame([]); setCreating(false) }
  const create = () => {
    const found = namesakes(name, players.map((x) => playerOption(x)))
    if (found.length) setSame(found); else if (name.trim()) { onCreate(name.trim()); done() }
  }
  if (creating || !players.length) {
    return (
      <form className="row cfg-inline" onSubmit={(e) => { e.preventDefault(); create() }}>
        <Field label={t('biblioteca.jugador_nombre')}>{(p) => <Input {...p} autoFocus={creating} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>{t('biblioteca.jugador_crear')}</Button>
        {players.length > 0 && <Button onClick={done}>{t('comun.cancelar')}</Button>}
        {same.length > 0 && <SameName kind="persona" name={name.trim()} options={same} onSame={(k) => { onChoose(k.id); done() }} onOther={() => { onCreate(name.trim()); done() }} onClose={() => setSame([])} />}
      </form>
    )
  }
  return (
    <div className="row cfg-inline">
      <Field label={t('biblioteca.jugador_quien')}>
        {(p) => (
          <Select {...p} value={current ?? ''} disabled={busy} onChange={(e) => onChoose(e.target.value)}>
            <option value="" disabled>{t('biblioteca.jugador_elige')}</option>
            {sorted.map((x) => <option key={x.id} value={x.id}>{x.name}{x.is_me ? ` (${t('biblioteca.soy_yo')})` : x.team_name ? ` · ${x.team_name}` : ''}</option>)}
          </Select>
        )}
      </Field>
      <Button icon={<UserPlus size={15} />} onClick={() => setCreating(true)}>{t('biblioteca.jugador_nuevo')}</Button>
    </div>
  )
}
