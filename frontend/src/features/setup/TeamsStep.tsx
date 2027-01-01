import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowLeftRight, ArrowRight } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, refresh, useFormats } from '@/api/queries'
import type { Id, Team } from '@/api/types'
import { t } from '@/i18n'
import { Button, Field, Notice, Segmented, toastError } from '@/ui'
import { AttackPitch } from './AttackPitch'
import { useMatchAction, useSetup } from './context'
import { NameBox } from './NameBox'
import { namesakes, teamOption, type Known } from './names'
import { homeAttacks, opposite, ownAttacks, periodSlots, proposedSide, type PeriodSlot, type Side } from './periods'
import { SameName } from './SameName'
import { ShirtsPanel } from './ShirtsPanel'

export function TeamsStep() {
  const { match } = useSetup()
  const setOwn = useMatchAction(async (side: 'home' | 'away' | 'none') => {
    const own_side = side === 'none' ? null : side
    await api.updateMatch(match.id, { own_side })
    const id = side === 'home' ? match.home_team_id : side === 'away' ? match.away_team_id : null
    if (id) await api.updateTeam(id, { is_own: true })
  }, () => refresh(['teams']))
  // Los dos a la vez: de uno en uno, el servidor vería un equipo jugando contra sí mismo. Cada uno conserva sus jugadas y sus jugadores.
  const swap = useMatchAction(() => {
    const { home, away } = match.kits       // cada equipo se lleva su camiseta al otro lado
    return api.updateMatch(match.id, { home_team_id: match.away_team_id, away_team_id: match.home_team_id, ...((home || away) && { kits: { home: away ?? {}, away: home ?? {} } }) })
  })
  const names = { home: match.home_team_name || t('biblioteca.campo_home'), away: match.away_team_name || t('biblioteca.campo_away') }

  return (
    <div className="col">
      <p className="muted small">{t(match.kind === 'match' ? 'preparar.equipos_intro' : 'biblioteca.equipos_intro_libre')}</p>
      <div className="cfg-grid cfg-teams"><TeamSide side="home" /><TeamSide side="away" /></div>
      {match.home_team_id && match.away_team_id && (
        <div className="row"><Button size="sm" icon={<ArrowLeftRight size={14} />} busy={swap.isPending} onClick={() => swap.mutate()}>{t('biblioteca.equipos_intercambiar')}</Button><span className="small muted">{t('biblioteca.equipos_intercambiar_texto')}</span></div>
      )}
      <div className="field">
        <span className="label">{t('biblioteca.equipos_cual')}</span>
        <Segmented label={t('biblioteca.equipos_cual')} value={match.own_side ?? 'none'} onChange={(v) => setOwn.mutate(v)}
          options={[{ value: 'home', label: names.home }, { value: 'away', label: names.away }, { value: 'none', label: t('biblioteca.equipos_ninguno') }]} />
      </div>
      {(match.kind === 'match' || match.home_team_id || match.away_team_id) && <ShirtsPanel />}
      <Directions />
    </div>
  )
}

const sideName = (side: Side) => t(side === 'left' ? 'biblioteca.izquierda' : 'biblioteca.derecha').toLowerCase()

/** Elegir de la lista pone ese equipo. Escribir un nombre nuevo lo crea; si ya hay uno que se llama igual, se pregunta. */
function TeamSide({ side }: { side: 'home' | 'away' }) {
  const { match } = useSetup()
  const teams = useQuery({ queryKey: keys.teams(match.project_id), queryFn: () => api.teams(match.project_id) })
  const [saved, other] = side === 'home' ? [match.home_team_name ?? '', match.away_team_id] : [match.away_team_name ?? '', match.home_team_id]
  const [ask, setAsk] = useState<{ name: string; same: Known[] } | null>(null)
  const [round, setRound] = useState(0)
  const options = (list: Team[]) => list.map((x) => (x.id === other ? { ...teamOption(x), blocked: t('preparar.equipo_es_el_otro') } : teamOption(x)))
  const assign = useMatchAction(async (to: { id: Id | null } | { name: string }) => {
    const id = 'name' in to ? (await api.createTeam({ project_id: match.project_id, name: to.name })).id : to.id
    return api.updateMatch(match.id, side === 'home' ? { home_team_id: id } : { away_team_id: id })
  }, () => { setAsk(null); refresh(['teams']) })
  const typed = async (name: string) => {
    if (!name) return assign.mutate({ id: null })
    const q = teams.data ? teams : await teams.refetch()      // sin la lista no se sabe si ya existe
    if (!q.data) return toastError(q.error)
    const same = namesakes(name, options(q.data))
    if (same.length) setAsk({ name, same }); else assign.mutate({ name })
  }
  return (
    <>
      <Field label={t(side === 'home' ? 'biblioteca.campo_home' : 'biblioteca.campo_away')}>
        {(p) => <NameBox key={round} id={p.id} eager value={saved} known={options(teams.data ?? [])} placeholder={t('biblioteca.equipo_nombre_ejemplo')} onPick={(k) => assign.mutate({ id: k.id })} onText={(x) => void typed(x)} />}
      </Field>
      {ask && <SameName kind="equipo" name={ask.name} options={ask.same} busy={assign.isPending} onSame={(k) => assign.mutate({ id: k.id })} onOther={() => assign.mutate({ name: ask.name })} onClose={() => { setAsk(null); setRound((n) => n + 1) }} />}
    </>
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
