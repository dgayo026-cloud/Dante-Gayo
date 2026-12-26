import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowLeftRight, ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/api/client'
import { keys, refresh, useFormats } from '@/api/queries'
import type { Team } from '@/api/types'
import { ColorField } from '@/features/library/ColorField'
import { t } from '@/i18n'
import { Button, Field, Input, Notice, Segmented } from '@/ui'
import { AttackPitch } from './AttackPitch'
import { useMatchAction, useSetup } from './context'
import { homeAttacks, opposite, ownAttacks, periodSlots, proposedSide, type PeriodSlot, type Side } from './periods'

export function TeamsStep() {
  const { match } = useSetup()
  const teams = useQuery({ queryKey: keys.teams(match.project_id), queryFn: () => api.teams(match.project_id) })
  const refreshTeams = () => refresh(['teams'])
  const setOwn = useMatchAction(async (side: 'home' | 'away' | 'none') => {
    const own_side = side === 'none' ? null : side
    await api.updateMatch(match.id, { own_side })
    const id = side === 'home' ? match.home_team_id : side === 'away' ? match.away_team_id : null
    if (id) await api.updateTeam(id, { is_own: true })
  }, refreshTeams)
  // Los dos a la vez: de uno en uno, el servidor vería un equipo jugando contra sí mismo. Cada uno conserva sus jugadas y sus jugadores.
  const swap = useMatchAction(() => api.updateMatch(match.id, { home_team_id: match.away_team_id, away_team_id: match.home_team_id }))
  const names = { home: match.home_team_name || t('biblioteca.campo_home'), away: match.away_team_name || t('biblioteca.campo_away') }

  return (
    <div className="col">
      <p className="muted small">{t(match.kind === 'match' ? 'biblioteca.equipos_intro' : 'biblioteca.equipos_intro_libre')}</p>
      <TeamSide side="home" teams={teams.data ?? []} onSaved={refreshTeams} />
      <TeamSide side="away" teams={teams.data ?? []} onSaved={refreshTeams} />
      {match.home_team_id && match.away_team_id && (
        <div className="row"><Button size="sm" icon={<ArrowLeftRight size={14} />} busy={swap.isPending} onClick={() => swap.mutate()}>{t('biblioteca.equipos_intercambiar')}</Button><span className="small muted">{t('biblioteca.equipos_intercambiar_texto')}</span></div>
      )}
      <div className="field">
        <span className="label">{t('biblioteca.equipos_cual')}</span>
        <Segmented label={t('biblioteca.equipos_cual')} value={match.own_side ?? 'none'} onChange={(v) => setOwn.mutate(v)}
          options={[{ value: 'home', label: names.home }, { value: 'away', label: names.away }, { value: 'none', label: t('biblioteca.equipos_ninguno') }]} />
      </div>
      <Directions />
    </div>
  )
}

const sideName = (side: Side) => t(side === 'left' ? 'biblioteca.izquierda' : 'biblioteca.derecha').toLowerCase()

/** Escribir un nombre elige el equipo si ya existe y lo crea si no. */
function TeamSide({ side, teams, onSaved }: { side: 'home' | 'away'; teams: Team[]; onSaved: () => void }) {
  const { match } = useSetup()
  const id = side === 'home' ? match.home_team_id : match.away_team_id
  const saved = (side === 'home' ? match.home_team_name : match.away_team_name) ?? ''
  const team = teams.find((x) => x.id === id) ?? match.teams.find((x) => x.id === id)
  const [name, setName] = useState(saved)
  useEffect(() => setName(saved), [saved])
  const key = side === 'home' ? 'home_team_id' : 'away_team_id'
  const assign = useMatchAction(async (text: string) => {
    if (!text) return api.updateMatch(match.id, { [key]: null })
    const existing = teams.find((x) => x.name.toLocaleLowerCase() === text.toLocaleLowerCase())
    const target = existing ?? (await api.createTeam({ project_id: match.project_id, name: text }))
    return api.updateMatch(match.id, { [key]: target.id })
  }, onSaved)
  const color = useMatchAction((b: Partial<Team>) => api.updateTeam(id!, b), onSaved)
  const commit = () => { const text = name.trim(); if (text !== saved) assign.mutate(text) }
  return (
    <div className="cfg-team">
      <Field label={t(side === 'home' ? 'biblioteca.campo_home' : 'biblioteca.campo_away')}>
        {(p) => <Input {...p} value={name} list="cfg-teams" placeholder={t('biblioteca.equipo_nombre_ejemplo')} onChange={(e) => setName(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />}
      </Field>
      {side === 'home' && <datalist id="cfg-teams">{teams.map((x) => <option key={x.id} value={x.name} />)}</datalist>}
      {team && (
        <>
          <ColorField label={t('biblioteca.equipo_color')} value={team.color_primary} onChange={(color_primary) => color.mutate({ color_primary })} />
          {team.color_primary && <ColorField label={t('biblioteca.equipo_color_2')} value={team.color_secondary} onChange={(color_secondary) => color.mutate({ color_secondary })} />}
        </>
      )}
    </div>
  )
}

function Directions() {
  const { match, goTo } = useSetup()
  const format = useFormats().data?.find((f) => f.id === match.format)
  const slots = periodSlots(match, format)
  const save = useMatchAction(async ({ slot, side }: { slot: PeriodSlot; side: Side }) => {
    const home_attacks = homeAttacks(side, match.own_side)
    if (slot.period) return api.updatePeriod(slot.period.id, { home_attacks })
    return api.createPeriod(match.id, { kind: slot.kind, name: slot.name, ord: slot.ord, nominal_s: slot.nominal_s, clock_start_s: slot.clock_start_s, home_attacks })
  })
  const who = (match.own_side === 'away' ? match.away_team_name : match.home_team_name) || t(match.own_side ? 'biblioteca.sentido_tu_equipo' : 'biblioteca.sentido_local')
  return (
    <section className="cfg-section">
      <h4>{t('biblioteca.sentido_titulo', { equipo: who })}</h4>
      <p className="small muted">{t('biblioteca.sentido_texto')}</p>
      {!match.home_team_id && !match.away_team_id && <Notice>{t('biblioteca.sentido_sin_equipos')}</Notice>}
      {slots.length === 0 && <Notice action={<Button size="sm" onClick={() => goTo('partes')}>{t('biblioteca.paso_partes')}</Button>}>{t('biblioteca.sentido_sin_partes')}</Notice>}
      {slots.map((slot) => {
        const own = ownAttacks(slot.period?.home_attacks ?? null, match.own_side)
        const home = proposedSide({ kind: slot.kind, home_attacks: slot.period?.home_attacks ?? null }, match.periods)
        const proposal = home && ownAttacks(home, match.own_side)
        return (
          <div key={slot.key} className="cfg-direction">
            <div className="row between"><strong className="small">{slot.name}</strong>
              <Segmented<Side | 'none'> label={t('biblioteca.sentido_de', { nombre: slot.name })} value={own ?? 'none'} onChange={(side) => { if (side !== 'none') save.mutate({ slot, side }) }}
                options={[{ value: 'left', label: <span className="row"><ArrowLeft size={14} aria-hidden />{t('biblioteca.izquierda')}</span> }, { value: 'right', label: <span className="row">{t('biblioteca.derecha')}<ArrowRight size={14} aria-hidden /></span> }]} />
            </div>
            <AttackPitch side={own ?? proposal} proposed={!own && !!proposal} label={own ? t('biblioteca.sentido_dibujo', { equipo: who, lado: sideName(own) }) : t('biblioteca.sentido_sin_marcar')} />
            {proposal && (
              <Notice action={<Button size="sm" onClick={() => save.mutate({ slot, side: proposal })}>{t('biblioteca.sentido_aceptar')}</Button>}>
                {t('biblioteca.sentido_propuesta', { lado: sideName(proposal), otro: sideName(opposite(proposal)) })}
              </Notice>
            )}
          </div>
        )
      })}
    </section>
  )
}
