import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, ChevronDown, Plus, ScanSearch, Trash2, UserCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, ApiError } from '@/api/client'
import { keys, refresh } from '@/api/queries'
import type { Id, LineupEntry, Participation, Player, Role } from '@/api/types'
import { ROLES } from '@/features/library/roles'
import { t, tn } from '@/i18n'
import { Button, cx, Field, Input, Notice, Segmented, Select, toast, toastError } from '@/ui'
import { askAnalysis } from './AnalysisLauncher'
import { clockAt, clockToPeriod } from './clock'
import { useFrame, useMatchAction, useSetup } from './context'
import { countText, entryOf, mergeLineup, presenceOf, presencePatch, stintText, teamRows, wearing, type Presence } from './lineup'
import { NameBox } from './NameBox'
import { namesakes, playerOption, type Known } from './names'
import { SameName } from './SameName'
import { TimeField } from './TimeField'

const PRESENCES = ['', 'starter', 'bench', 'unused'] as const satisfies readonly Presence[]
const toNumber = (text: string) => (text.trim() === '' ? null : Number(text))
const PresenceOptions = () => PRESENCES.map((x) => <option key={x} value={x}>{t(`preparar.presencia_${x || 'sin'}`)}</option>)

interface Shared { players: Player[]; onFollow: (p: Player) => void }

/** Quién jugó, un equipo cada vez. Todo se guarda según se escribe: se puede dejar a medias y seguir otro día. */
export function LineupPanel({ players, onFollow }: Shared) {
  const { match, goTo } = useSetup()
  const sides = ([['home', match.home_team_id, match.home_team_name], ['away', match.away_team_id, match.away_team_name]] as const).filter(([, id]) => id)
  const [side, setSide] = useState<'home' | 'away'>(match.own_side ?? 'home')
  const team = (sides.find(([s]) => s === side) ?? sides[0])?.[1] ?? null
  const loose = teamRows(match, null)
  return (
    <section className="cfg-section">
      <h4>{t('preparar.alineacion_titulo')}</h4>
      <p className="small muted">{t('preparar.alineacion_texto')}</p>
      {sides.length === 0 && <Notice action={<Button size="sm" onClick={() => goTo('equipos')}>{t('biblioteca.paso_equipos')}</Button>}>{t('preparar.alineacion_sin_equipos')}</Notice>}
      {sides.length > 1 && <Segmented label={t('preparar.alineacion_de')} value={side} onChange={setSide} options={sides.map(([s, id, name]) => ({ value: s, label: `${name} (${teamRows(match, id).length})` }))} />}
      <TeamLineup key={team} teamId={team} players={players} onFollow={onFollow} />
      {team && loose.length > 0 && (
        <details className="cfg-details">
          <summary>{tn('preparar.sin_equipo', loose.length)}</summary>
          <ul className="cfg-lineup">{loose.map((p) => <Row key={p.id} part={p} mates={loose} players={players} onFollow={onFollow} />)}</ul>
        </details>
      )}
    </section>
  )
}

function TeamLineup({ teamId, players, onFollow }: Shared & { teamId: Id | null }) {
  const { match } = useSetup()
  const rows = teamRows(match, teamId)
  return (
    <>
      {rows.length > 0 && <p className="small">{countText(rows)}</p>}
      {teamId && <Suggestion teamId={teamId} rows={rows} />}
      {rows.length > 0 && <ul className="cfg-lineup">{rows.map((p) => <Row key={p.id} part={p} mates={rows} players={players} onFollow={onFollow} />)}</ul>}
      <AddRow teamId={teamId} rows={rows} players={players} />
      {teamId && rows.length > 0 && <Substitution rows={rows} />}
    </>
  )
}

/** La alineación del último partido de ese equipo o su plantilla. Se ofrece; no se pone sola. */
function Suggestion({ teamId, rows }: { teamId: Id; rows: Participation[] }) {
  const { match } = useSetup()
  const q = useQuery({ queryKey: keys.derived(match.id, 'lineup', teamId), queryFn: () => api.lineupSuggestion(match.id, teamId), retry: false })
  const here = new Set(match.participations.map((p) => p.player_id))
  const missing = q.data?.entries.filter((e) => !here.has(e.player_id)) ?? []
  const use = useMatchAction(() => api.setLineup(match.id, { team_id: teamId, entries: mergeLineup(rows, missing, here) }), () => toast(t('preparar.sugerencia_puesta')))
  if (!q.data || !missing.length) return null
  const last = q.data.source === 'last_match'
  return (
    <div className="cfg-suggest">
      <Button size={rows.length ? 'sm' : undefined} variant={rows.length ? undefined : 'primary'} busy={use.isPending} onClick={() => use.mutate()}>{t(rows.length ? 'preparar.sugerencia_completar' : last ? 'preparar.sugerencia_ultima' : 'preparar.sugerencia_plantilla')}</Button>
      <span className="small muted">{tn(last ? 'preparar.sugerencia_de_partido' : 'preparar.sugerencia_de_plantilla', missing.length, { titulo: q.data.title ?? '' })}</span>
    </div>
  )
}

/** Dorsal, tabulador, nombre, Intro, y vuelta al dorsal. Un nombre que ya existe se pregunta. */
function AddRow({ teamId, rows, players }: { teamId: Id | null; rows: Participation[]; players: Player[] }) {
  const { match } = useSetup()
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [presence, setPresence] = useState<Presence>('')
  const [round, setRound] = useState(0)
  const [ask, setAsk] = useState<{ name: string; same: Known[] } | null>(null)
  const first = useRef<HTMLInputElement>(null), second = useRef<HTMLInputElement>(null)
  const here = new Set(match.participations.map((p) => p.player_id))
  const known = players.map((x) => playerOption(x, here.has(x.id) ? t('preparar.ya_en_el_partido') : undefined))
  const add = useMatchAction(async ({ id, name: text, number: n, presence: as }: { id?: Id; name: string; number: number | null; presence: Presence }) => {
    const player = id ?? (await api.createPlayer({ project_id: match.project_id, team_id: teamId, name: text, default_number: n })).id
    try {
      return await api.addParticipation(match.id, { player_id: player, team_id: teamId, number: n, ...presencePatch(as) })
    } catch (e) {
      if (!id) await api.deletePlayer(player).catch(() => undefined)      // no se deja una ficha suelta de alguien que no ha entrado
      throw e
    }
  }, () => refresh(['players']))
  const send = (who: { id?: Id; name: string }) => {
    const n = toNumber(number), taken = wearing(rows, n)
    if (taken) { toast(t('preparar.dorsal_cogido', { n: n!, nombre: taken.player_name }), { tone: 'bad' }); first.current?.focus(); return }
    add.mutate({ ...who, number: n, presence })
    setAsk(null); setNumber(''); setName(''); setRound((x) => x + 1)
    first.current?.focus()
  }
  const typed = (text: string) => {
    if (!text) return second.current?.focus()
    const same = namesakes(text, known)
    if (same.length) setAsk({ name: text, same }); else send({ name: text })
  }
  return (
    <form className="cfg-add" aria-label={t('preparar.anadir_jugador')} onSubmit={(e) => { e.preventDefault(); typed(name.trim()) }}>
      <input ref={first} className="input cfg-dorsal" inputMode="numeric" type="number" min={0} max={999} aria-label={t('preparar.dorsal')} placeholder={t('biblioteca.dorsal_corto')} value={number} onChange={(e) => setNumber(e.target.value)} />
      <NameBox key={round} ref={second} className="grow" value="" known={known} label={t('preparar.nombre_jugador')} placeholder={t('biblioteca.jugador_nombre')} onType={setName} onText={typed} onPick={(k) => send({ id: k.id, name: k.name })} />
      <Select className="cfg-presence" aria-label={t('preparar.presencia_nueva')} value={presence} onChange={(e) => setPresence(e.target.value as Presence)}><PresenceOptions /></Select>
      <Button type="submit" icon={<Plus size={15} />} busy={add.isPending} aria-label={t('comun.anadir')} />
      {ask && <SameName kind="persona" name={ask.name} options={ask.same} onSame={(k) => send({ id: k.id, name: k.name })} onOther={() => send({ name: ask.name })} onClose={() => setAsk(null)} />}
    </form>
  )
}

function Row({ part: p, mates, players, onFollow }: Shared & { part: Participation; mates: Participation[] }) {
  const { match, asset } = useSetup()
  const [open, setOpen] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  const player = players.find((x) => x.id === p.player_id)
  const save = useMatchAction((b: Partial<Participation>) => api.updateParticipation(p.id, b))
  const me = useMatchAction(() => api.updatePlayer(p.player_id, { is_me: true }), () => refresh(['players'], ['player']))
  const followed = p.player_id === match.main_player_id
  const setNumber = (input: HTMLInputElement) => {
    const n = toNumber(input.value), taken = wearing(mates, n, p.id)
    if (n === p.number) return
    if (taken) { toast(t('preparar.dorsal_cogido', { n: n!, nombre: taken.player_name }), { tone: 'bad' }); input.value = p.number?.toString() ?? '' } else save.mutate({ number: n })
  }
  const setPresence = (x: Presence) => (x === 'unused' && p.stints.length ? toast(t('preparar.no_jugo_con_ratos', { nombre: p.player_name }), { tone: 'bad' }) : save.mutate(presencePatch(x, p.stints.length > 0)))
  // Se manda la alineación sin él: el servidor se niega si ya tiene jugadas, y dice cuáles.
  const { mutate: remove, isPending: removing } = useRemove(p, mates, setWhy)
  const about = [player?.is_me && t('preparar.yo'), followed && t('preparar.seguido'), stintText(p, match.periods, match.clock_convention)].filter(Boolean).join(' · ')
  return (
    <li className={cx(presenceOf(p) === 'unused' && 'off')}>
      <div className="cfg-player">
        <Input className="cfg-dorsal" type="number" min={0} max={999} key={p.number} defaultValue={p.number ?? ''} aria-label={t('preparar.dorsal_de', { nombre: p.player_name })} onBlur={(e) => setNumber(e.target)} onKeyDown={(e) => { if (e.key === 'Enter') setNumber(e.currentTarget) }} />
        <span className="cfg-named"><span className="truncate">{p.player_name}</span>{about && <span className="xs muted truncate">{about}</span>}</span>
        <Select className="cfg-presence" aria-label={t('preparar.presencia_de', { nombre: p.player_name })} value={presenceOf(p)} onChange={(e) => setPresence(e.target.value as Presence)}><PresenceOptions /></Select>
        <Button size="sm" variant="ghost" icon={<ChevronDown size={16} className={open ? 'cfg-flip' : undefined} />} aria-expanded={open} aria-label={t('preparar.mas_de', { nombre: p.player_name })} onClick={() => setOpen(!open)} />
      </div>
      {open && (
        <div className="cfg-more">
          <div className="row wrap">
            {!player?.is_me && <Button size="sm" icon={<UserCheck size={14} />} busy={me.isPending} onClick={() => { me.mutate(); if (!followed && player) onFollow(player) }}>{t('biblioteca.soy_yo')}</Button>}
            {!followed && player && <Button size="sm" onClick={() => onFollow(player)}>{t('biblioteca.jugador_crear')}</Button>}
            {asset?.play_url && <Button size="sm" icon={<ScanSearch size={14} />} onClick={() => askAnalysis(p.id)}>{t(player?.is_me ? 'preparar.analizar_mi_tramo' : 'preparar.analizar_su_tramo')}</Button>}
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} busy={removing} onClick={() => remove()}>{t('preparar.quitar')}</Button>
          </div>
          {why && <Notice tone="warn">{why}</Notice>}
          <Details part={p} save={save.mutate} />
        </div>
      )}
    </li>
  )
}

function useRemove(p: Participation, mates: Participation[], explain: (why: string) => void) {
  const { match } = useSetup()
  return useMatchAction<void>(async () => {
    try {
      if (p.team_id) return await api.setLineup(match.id, { team_id: p.team_id, entries: mates.filter((x) => x.id !== p.id).map((x): LineupEntry => entryOf(x)) })
      // Sin equipo no hay alineación que mandar: se mira aquí si tiene jugadas.
      const { total } = await api.events({ match_id: [match.id], player_id: [p.player_id], limit: 1 })
      if (total) return explain(tn('preparar.quitar_con_jugadas', total, { nombre: p.player_name }))
      return await api.deleteParticipation(p.id)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) explain(e.message); else toastError(e)
    }
  })
}

/** Puesto, minutos y ratos en el campo, con otro dorsal si lo cambió a mitad. */
function Details({ part: p, save }: { part: Participation; save: (b: Partial<Participation>) => void }) {
  const { match } = useSetup()
  const periods = [...match.periods].sort((a, b) => a.ord - b.ord)
  const base = (periodId: string) => (match.clock_convention === 'continuous' ? periods.find((x) => x.id === periodId)?.clock_start_s ?? 0 : 0)
  const setStints = (stints: Participation['stints']) => save({ stints, ...(stints.length && p.played !== true && { played: true }) })
  const setStint = (i: number, b: Partial<Participation['stints'][number]>) => setStints(p.stints.map((s, k) => (k === i ? { ...s, ...b } : s)))
  return (
    <>
      <div className="cfg-grid">
        <Field label={t('biblioteca.jugador_rol')}>
          {(f) => <Select {...f} value={p.role ?? ''} onChange={(e) => save({ role: (e.target.value || null) as Role | null })}><option value="">{t('biblioteca.sin_indicar')}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`biblioteca.rol_${r}`)}</option>)}</Select>}
        </Field>
        <Field label={t('biblioteca.jugador_posicion')}>{(f) => <Input {...f} defaultValue={p.position_label} placeholder={t('biblioteca.jugador_posicion_ejemplo')} onBlur={(e) => { if (e.target.value.trim() !== p.position_label) save({ position_label: e.target.value.trim() }) }} />}</Field>
        <Field label={t('biblioteca.jugador_minutos')} hint={t('biblioteca.jugador_minutos_ayuda')}>
          {(f) => <Input {...f} type="number" min={0} step="any" defaultValue={p.minutes_declared ?? ''} onBlur={(e) => { const v = toNumber(e.target.value); if (v !== p.minutes_declared) save({ minutes_declared: v }) }} />}
        </Field>
      </div>
      <div className="cfg-stints">
        <span className="small">{t('biblioteca.tramos_jugados')}</span>
        <p className="xs muted">{t(periods.length ? 'preparar.ratos_ayuda' : 'biblioteca.tramos_jugados_sin_partes')}</p>
        {p.stints.map((s, i) => (
          <div key={i} className="row wrap">
            <Select className="cfg-auto" aria-label={t('biblioteca.tramo_parte')} value={s.period_id} onChange={(e) => setStint(i, { period_id: e.target.value, start_s: 0, end_s: null })}>
              {periods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            <TimeField clock label={t('biblioteca.tramo_entra')} value={base(s.period_id) + s.start_s} onCommit={(v) => setStint(i, { start_s: Math.max(0, v - base(s.period_id)) })} />
            <span aria-hidden>–</span>
            <TimeField clock label={t('biblioteca.tramo_sale')} placeholder={t('biblioteca.tramo_final')} value={s.end_s === null ? null : base(s.period_id) + s.end_s} onCommit={(v) => setStint(i, { end_s: Math.max(0, v - base(s.period_id)) })} onClear={() => setStint(i, { end_s: null })} />
            <Input className="cfg-dorsal" type="number" min={0} max={999} aria-label={t('preparar.rato_otro_dorsal')} title={t('preparar.rato_otro_dorsal')} placeholder={p.number?.toString() ?? t('biblioteca.dorsal_corto')} defaultValue={s.number ?? ''} key={`n${s.number}`}
              onBlur={(e) => { const n = toNumber(e.target.value); if (n !== (s.number ?? null)) setStint(i, { number: n }) }} />
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.tramo_jugado_quitar')} onClick={() => setStints(p.stints.filter((_, k) => k !== i))} />
          </div>
        ))}
        {periods.length > 0 && <Button size="sm" icon={<Plus size={14} />} onClick={() => setStints([...p.stints, { period_id: (periods[p.stints.length] ?? periods[0]).id, start_s: 0, end_s: null }])}>{t('biblioteca.tramo_jugado_anadir')}</Button>}
      </div>
    </>
  )
}

/** Un cambio: quién sale, quién entra y cuándo. El servidor cierra el rato de uno y abre el del otro. */
function Substitution({ rows }: { rows: Participation[] }) {
  const { match, asset } = useSetup()
  const periods = [...match.periods].sort((a, b) => a.ord - b.ord)
  const [d, setD] = useState<{ out: string; in: string; period: string; clock: number | null }>({ out: '', in: '', period: periods[1]?.id ?? periods[0]?.id ?? '', clock: null })
  const period = periods.find((p) => p.id === d.period)
  const save = useMatchAction((at_s: number) => api.substitute(match.id, { period_id: d.period, at_s, out_player_id: d.out || null, in_player_id: d.in || null }), () => { setD({ ...d, out: '', in: '' }); toast(t('preparar.cambio_hecho')) })
  if (!period) return null
  const onPitch = (p: Participation) => (p.stints.length ? p.stints.some((s) => s.end_s === null) : p.starter === true)
  const name = (p: Participation) => `${p.number ?? '–'} ${p.player_name}`
  const submit = () => {
    const at = d.clock === null ? null : clockToPeriod(period, d.clock, match.clock_convention)
    if (!d.out && !d.in) return toast(t('preparar.cambio_quien'), { tone: 'bad' })
    if (d.clock === null) return toast(t('preparar.cambio_cuando'), { tone: 'bad' })
    if (at === null) return toast(t('biblioteca.reloj_antes', { nombre: period.name, desde: `${Math.floor(period.clock_start_s / 60)}:00` }), { tone: 'bad' })
    save.mutate(at)
  }
  /** El minuto del fotograma que se está viendo, si ahí hay reloj de partido. */
  const fromVideo = () => {
    const now = asset && clockAt(match, asset.id, useFrame.getState().t)
    const m = now?.text && now.period ? match.segments.find((s) => s.asset_id === asset!.id && s.kind === 'play' && s.period_id === now.period!.id && s.t_start <= useFrame.getState().t && useFrame.getState().t <= s.t_end) : null
    if (!now?.period || !m) return toast(t('preparar.cambio_sin_reloj'), { tone: 'bad' })
    setD({ ...d, period: now.period.id, clock: Math.floor((match.clock_convention === 'continuous' ? now.period.clock_start_s : 0) + (m.period_start_s ?? 0) + useFrame.getState().t - m.t_start) })
  }
  return (
    <details className="cfg-details">
      <summary><ArrowLeftRight size={14} aria-hidden /> {t('preparar.cambio_titulo')}</summary>
      <div className="cfg-grid">
        <Field label={t('preparar.cambio_sale')}>{(f) => <Select {...f} value={d.out} onChange={(e) => setD({ ...d, out: e.target.value })}><option value="">{t('preparar.cambio_nadie_sale')}</option>{rows.filter((p) => onPitch(p) && p.player_id !== d.in).map((p) => <option key={p.id} value={p.player_id}>{name(p)}</option>)}</Select>}</Field>
        <Field label={t('preparar.cambio_entra')}>{(f) => <Select {...f} value={d.in} onChange={(e) => setD({ ...d, in: e.target.value })}><option value="">{t('preparar.cambio_nadie_entra')}</option>{rows.filter((p) => !onPitch(p) && p.player_id !== d.out).map((p) => <option key={p.id} value={p.player_id}>{name(p)}</option>)}</Select>}</Field>
        <Field label={t('preparar.cambio_parte')}>{(f) => <Select {...f} value={d.period} onChange={(e) => setD({ ...d, period: e.target.value })}>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
        <Field label={t('preparar.cambio_minuto')}>{(f) => <TimeField id={f.id} clock value={d.clock} placeholder="60:00" onCommit={(clock) => setD({ ...d, clock })} onClear={() => setD({ ...d, clock: null })} />}</Field>
      </div>
      <div className="row wrap">
        <Button busy={save.isPending} onClick={submit}>{t('preparar.cambio_guardar')}</Button>
        {asset?.play_url && <Button variant="ghost" size="sm" onClick={fromVideo}>{t('preparar.cambio_del_video')}</Button>}
      </div>
    </details>
  )
}
