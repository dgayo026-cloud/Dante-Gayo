import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, refresh } from '@/api/queries'
import type { MatchDetail, Participation, Player, Role } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Field, Input, Loading, Select } from '@/ui'
import { LooseNotice } from '@/features/editor/LooseEvents'
import { Proposals } from '@/features/jobs/Proposals'
import { ROLES } from '@/features/library/roles'
import { FindInVideo } from './FindInVideo'
import { TimeField } from './TimeField'
import { useMatchAction, useSetup } from './context'

export function PlayerStep() {
  const { match } = useSetup()
  const players = useQuery({ queryKey: keys.players(match.project_id), queryFn: () => api.players({ project_id: match.project_id }) })
  const main = match.participations.find((p) => p.player_id === match.main_player_id)
  const follow = useFollow()
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.jugador_intro')}</p>
      {players.isPending ? <Loading height={80} /> : players.isError ? <ErrorBox error={players.error} onRetry={() => void players.refetch()} /> : (
        <ChoosePlayer players={players.data} current={match.main_player_id} busy={follow.isPending} onChoose={(p) => follow.mutate({ player: p })} onCreate={(name) => follow.mutate({ name })} />
      )}
      <LooseNotice key={match.main_player_id} matchId={match.id} player={match.main_player_id ? { id: match.main_player_id, name: match.main_player_name ?? '' } : null} />
      {main && <ParticipationForm key={main.id} part={main} match={match} />}
      {match.main_player_id && <FindInVideo playerId={match.main_player_id} name={match.main_player_name ?? ''} />}
      <Proposals match={match} />
      {players.data && <OtherPlayers players={players.data} onFollow={(p) => follow.mutate({ player: p })} />}
    </div>
  )
}

/** Poner a alguien como jugador seguido. Si es nuevo se crea; el servidor lo apunta al partido si no lo estaba. */
function useFollow() {
  const { match } = useSetup()
  const team_id = (match.own_side === 'home' ? match.home_team_id : match.own_side === 'away' ? match.away_team_id : null) ?? undefined
  return useMatchAction(async ({ player, name }: { player?: Player; name?: string }) => {
    const p = player ?? (await api.createPlayer({ project_id: match.project_id, name: name!, team_id }))
    return api.updateMatch(match.id, { main_player_id: p.id })
  }, () => refresh(['players']))
}

function ChoosePlayer({ players, current, busy, onChoose, onCreate }: { players: Player[]; current: string | null; busy: boolean; onChoose: (p: Player) => void; onCreate: (name: string) => void }) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const sorted = [...players].sort((a, b) => Number(b.is_me) - Number(a.is_me) || a.name.localeCompare(b.name))
  const create = () => { if (name.trim()) { onCreate(name.trim()); setName(''); setCreating(false) } }
  if (creating || !players.length) {
    return (
      <form className="row cfg-inline" onSubmit={(e) => { e.preventDefault(); create() }}>
        <Field label={t('biblioteca.jugador_nombre')}>{(p) => <Input {...p} autoFocus={creating} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>{t('biblioteca.jugador_crear')}</Button>
        {players.length > 0 && <Button onClick={() => setCreating(false)}>{t('comun.cancelar')}</Button>}
      </form>
    )
  }
  return (
    <div className="row cfg-inline">
      <Field label={t('biblioteca.jugador_quien')}>
        {(p) => (
          <Select {...p} value={current ?? ''} disabled={busy} onChange={(e) => { const x = players.find((q) => q.id === e.target.value); if (x) onChoose(x) }}>
            <option value="" disabled>{t('biblioteca.jugador_elige')}</option>
            {sorted.map((x) => <option key={x.id} value={x.id}>{x.name}{x.is_me ? ` (${t('biblioteca.soy_yo')})` : x.team_name ? ` · ${x.team_name}` : ''}</option>)}
          </Select>
        )}
      </Field>
      <Button icon={<UserPlus size={15} />} onClick={() => setCreating(true)}>{t('biblioteca.jugador_nuevo')}</Button>
    </div>
  )
}

function ParticipationForm({ part: p, match }: { part: Participation; match: MatchDetail }) {
  const save = useMatchAction((b: Partial<Participation>) => api.updateParticipation(p.id, b))
  const number = (value: string) => (value === '' ? null : Number(value))
  const periods = [...match.periods].sort((a, b) => a.ord - b.ord)
  const base = (periodId: string) => (match.clock_convention === 'continuous' ? periods.find((x) => x.id === periodId)?.clock_start_s ?? 0 : 0)
  const setStint = (i: number, b: Partial<Participation['stints'][number]>) => save.mutate({ stints: p.stints.map((s, k) => (k === i ? { ...s, ...b } : s)) })
  return (
    <div className="col">
      <div className="cfg-grid">
        <Field label={t('biblioteca.jugador_dorsal')}>{(f) => <Input {...f} type="number" min={0} max={99} defaultValue={p.number ?? ''} onBlur={(e) => { if (number(e.target.value) !== p.number) save.mutate({ number: number(e.target.value) }) }} />}</Field>
        <Field label={t('biblioteca.jugador_rol')}>
          {(f) => (
            <Select {...f} value={p.role ?? ''} onChange={(e) => save.mutate({ role: (e.target.value || null) as Role | null })}>
              <option value="">{t('biblioteca.sin_indicar')}</option>
              {ROLES.map((r) => <option key={r} value={r}>{t(`biblioteca.rol_${r}`)}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t('biblioteca.jugador_posicion')}>{(f) => <Input {...f} defaultValue={p.position_label} placeholder={t('biblioteca.jugador_posicion_ejemplo')} onBlur={(e) => { if (e.target.value.trim() !== p.position_label) save.mutate({ position_label: e.target.value.trim() }) }} />}</Field>
        <Field label={t('biblioteca.jugador_salio')}>
          {(f) => (
            <Select {...f} value={p.starter === null ? '' : String(p.starter)} onChange={(e) => save.mutate({ starter: e.target.value === '' ? null : e.target.value === 'true' })}>
              <option value="">{t('biblioteca.sin_indicar')}</option>
              <option value="true">{t('biblioteca.jugador_titular')}</option>
              <option value="false">{t('biblioteca.jugador_suplente')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('biblioteca.jugador_minutos')} hint={t('biblioteca.jugador_minutos_ayuda')}>
          {(f) => <Input {...f} type="number" min={0} step="any" defaultValue={p.minutes_declared ?? ''} onBlur={(e) => { if (number(e.target.value) !== p.minutes_declared) save.mutate({ minutes_declared: number(e.target.value) }) }} />}
        </Field>
      </div>
      <details className="cfg-details" open={p.stints.length > 0 || undefined}>
        <summary>{t('biblioteca.tramos_jugados')}</summary>
        <p className="xs muted">{periods.length ? t('biblioteca.tramos_jugados_ayuda') : t('biblioteca.tramos_jugados_sin_partes')}</p>
        {p.stints.map((s, i) => (
          <div key={i} className="row wrap">
            <Select className="cfg-auto" aria-label={t('biblioteca.tramo_parte')} value={s.period_id} onChange={(e) => setStint(i, { period_id: e.target.value, start_s: 0, end_s: null })}>
              {periods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            <TimeField clock label={t('biblioteca.tramo_entra')} value={base(s.period_id) + s.start_s} onCommit={(v) => setStint(i, { start_s: Math.max(0, v - base(s.period_id)) })} />
            <span aria-hidden>–</span>
            <TimeField clock label={t('biblioteca.tramo_sale')} placeholder={t('biblioteca.tramo_final')} value={s.end_s === null ? null : base(s.period_id) + s.end_s} onCommit={(v) => setStint(i, { end_s: Math.max(0, v - base(s.period_id)) })} />
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.tramo_jugado_quitar')} onClick={() => save.mutate({ stints: p.stints.filter((_, k) => k !== i) })} />
          </div>
        ))}
        {periods.length > 0 && <Button size="sm" icon={<Plus size={14} />} onClick={() => save.mutate({ stints: [...p.stints, { period_id: (periods[p.stints.length] ?? periods[0]).id, start_s: 0, end_s: null }] })}>{t('biblioteca.tramo_jugado_anadir')}</Button>}
      </details>
    </div>
  )
}

/** Compañeros y rivales: hacen falta para decir a quién fue un pase. */
function OtherPlayers({ players, onFollow }: { players: Player[]; onFollow: (p: Player) => void }) {
  const { match } = useSetup()
  const others = match.participations.filter((p) => p.player_id !== match.main_player_id)
  const [name, setName] = useState('')
  const [number, setNumber] = useState('')
  const [team, setTeam] = useState<string>()
  const teamId = team ?? (match.own_side === 'away' ? match.away_team_id : match.home_team_id) ?? ''
  const add = useMatchAction(() => {
    const known = players.find((x) => x.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase() && !match.participations.some((p) => p.player_id === x.id))
    return api.addParticipation(match.id, { ...(known ? { player_id: known.id } : { player_name: name.trim() }), number: number === '' ? null : Number(number), team_id: teamId || null })
  }, () => { setName(''); setNumber(''); refresh(['players']) })
  const remove = useMatchAction((id: string) => api.deleteParticipation(id))
  const sides = [[match.home_team_id, match.home_team_name], [match.away_team_id, match.away_team_name]] as const
  return (
    <details className="cfg-details">
      <summary>{others.length ? tn('biblioteca.otros_jugadores', others.length) : t('biblioteca.otros_jugadores_vacio')}</summary>
      <p className="xs muted">{t('biblioteca.otros_jugadores_ayuda')}</p>
      {others.length > 0 && (
        <ul className="cfg-list">
          {others.map((p) => (
            <li key={p.id}>
              <span className="num cfg-number">{p.number ?? '–'}</span>
              <span className="grow truncate">{p.player_name}</span>
              <span className="xs muted">{match.teams.find((x) => x.id === p.team_id)?.name}</span>
              <Button size="sm" variant="ghost" onClick={() => { const x = players.find((q) => q.id === p.player_id); if (x) onFollow(x) }}>{t('biblioteca.seguir_a_este')}</Button>
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.otro_quitar', { nombre: p.player_name })} onClick={() => remove.mutate(p.id)} />
            </li>
          ))}
        </ul>
      )}
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate() }}>
        <Input className="cfg-short" type="number" min={0} max={99} aria-label={t('biblioteca.jugador_dorsal')} placeholder={t('biblioteca.dorsal_corto')} value={number} onChange={(e) => setNumber(e.target.value)} />
        <Input className="cfg-name" list="cfg-players" aria-label={t('biblioteca.jugador_nombre')} placeholder={t('biblioteca.jugador_nombre')} value={name} onChange={(e) => setName(e.target.value)} />
        <datalist id="cfg-players">{players.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        {sides.some(([id]) => id) && (
          <Select className="cfg-auto" aria-label={t('biblioteca.filtro_equipo')} value={teamId} onChange={(e) => setTeam(e.target.value)}>
            <option value="">{t('biblioteca.sin_equipo')}</option>
            {sides.map(([id, label]) => id && <option key={id} value={id}>{label}</option>)}
          </Select>
        )}
        <Button type="submit" icon={<Plus size={14} />} busy={add.isPending} disabled={!name.trim()}>{t('comun.anadir')}</Button>
      </form>
    </details>
  )
}
