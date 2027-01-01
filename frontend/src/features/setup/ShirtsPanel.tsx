import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, Shirt, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Shirts } from '@/api/types'
import { JobRow } from '@/features/jobs/JobRow'
import { relevantJobs } from '@/features/jobs/useJobs'
import { ColorField, colorName, shirtOf } from '@/features/library/ColorField'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Notice, Segmented, Select, Status, toast } from '@/ui'
import { useKeepFocus } from '@/ui/focus'
import { StageOverlay, useFrame, useMatchAction, useSetup } from './context'
import { assign, confirmation, cropStyle, enoughExamples, MAX_EXAMPLES, MIN_EXAMPLES, reversed, sameRoles, SIDES, startRoles, type Example, type Role, type Roles, type Side } from './shirts'

const useSideNames = () => {
  const { match } = useSetup()
  return { home: match.home_team_name || t('biblioteca.campo_home'), away: match.away_team_name || t('biblioteca.campo_away') }
}

/** De qué color viste cada uno en este partido. Se miran unos fotogramas, se enseña lo que hay y se confirma de una vez. */
export function ShirtsPanel() {
  const { match } = useSetup()
  const shirts = useQuery({ queryKey: keys.derived(match.id, 'shirts'), queryFn: () => api.shirts(match.id), retry: false })
  const sample = useMatchAction(() => api.sampleShirts(match.id))
  const job = relevantJobs(match.jobs).find((j) => j.kind === 'shirts')
  const video = match.assets.some((a) => a.play_url), d = shirts.data
  const box = useKeepFocus<HTMLElement>()
  const seen = !!d?.groups.length      // también mientras se vuelve a mirar: lo de antes sigue valiendo
  return (
    <section ref={box} className="cfg-section" aria-label={t('preparar.camisetas_titulo')}>
      <h4>{t('preparar.camisetas_titulo')}</h4>
      <p className="small muted">{t('preparar.camisetas_texto')}</p>
      {shirts.isError && <ErrorBox error={shirts.error} onRetry={() => void shirts.refetch()} />}
      {d?.status === 'unclear' && d.reason && <Notice tone="warn">{d.reason}</Notice>}
      {job && <JobRow job={job} />}
      {seen && <Groups key={d.groups.map((g) => `${g.key}${g.side}`).join()} data={d} />}
      {!job && (video ? (
        <div className="row wrap">
          <Button size={seen ? 'sm' : undefined} icon={<Shirt size={16} />} busy={sample.isPending} onClick={() => sample.mutate()}>{t(seen ? 'preparar.camisetas_otra_vez' : 'preparar.camisetas_mirar')}</Button>
          {!seen && <span className="small muted">{t('preparar.camisetas_mirar_texto')}</span>}
        </div>
      ) : <p className="small muted">{t('preparar.camisetas_sin_video')}</p>)}
      <ByHand open={!seen} />
    </section>
  )
}

const ROLE_KEYS = { home: 'preparar.rol_home', away: 'preparar.rol_away', home_keeper: 'preparar.rol_home_keeper', away_keeper: 'preparar.rol_away_keeper', other: 'preparar.rol_other' } as const

function Groups({ data }: { data: Shirts }) {
  const { match } = useSetup()
  const saved = startRoles(data.groups)
  const [roles, setRoles] = useState<Roles>(saved)
  const [examples, setExamples] = useState<Example[]>([])
  const dirty = !sameRoles(roles, saved)
  const confirm = useMatchAction(() => api.confirmShirts(match.id, confirmation(roles, data.groups, examples)), (r) => {
    setExamples([])
    toast(t(r.similar && !r.confirmed ? 'preparar.camisetas_siguen_igual' : 'preparar.camisetas_guardadas'), { tone: r.similar && !r.confirmed ? 'warn' : 'good' })
  })
  const swap = useMatchAction(() => api.swapShirts(match.id), () => toast(t('preparar.camisetas_giradas')))
  // Lo confirmado lo gira el servidor, con lo ya analizado. Lo que aún se está diciendo, solo aquí.
  const turn = () => (data.confirmed && !dirty ? swap.mutate() : setRoles(reversed(roles)))
  const change = (key: string, role: Role | null) => setRoles(assign(roles, data.groups, key, role))
  const main = data.groups.filter((g) => g.kind === 'team' || roles[g.key] === 'home' || roles[g.key] === 'away'), rest = data.groups.filter((g) => !main.includes(g))
  // Con jugadores señalados de los dos equipos hay bastante, aunque el vídeo los junte en un solo grupo.
  const ready = enoughExamples(examples) || (SIDES.some((s) => Object.values(roles).includes(s)) && (!data.similar || data.confirmed))
  const sided = SIDES.some((s) => Object.values(roles).includes(s)), both = SIDES.every((s) => Object.values(roles).includes(s))
  const card = (g: Shirts['groups'][number]) => <GroupCard key={g.key} group={g} role={roles[g.key] ?? null} onRole={(r) => change(g.key, r)} />
  return (
    <>
      <ul className="cfg-shirts">{main.map(card)}</ul>
      {sided && <Button className="cfg-turn" icon={<ArrowLeftRight size={17} />} busy={swap.isPending} onClick={turn}>{t('preparar.camisetas_reves')}</Button>}
      {rest.length > 0 && (
        <details className="cfg-details">
          <summary>{tn('preparar.camisetas_resto', rest.length)}</summary>
          <p className="xs muted">{t('preparar.camisetas_resto_texto')}</p>
          <ul className="cfg-shirts">{rest.map(card)}</ul>
        </details>
      )}
      {data.similar && !data.confirmed && <Examples value={examples} onChange={setExamples} />}
      {data.similar && data.confirmed && <details className="cfg-details"><summary>{t('preparar.parecidas_otra_vez')}</summary><Examples value={examples} onChange={setExamples} /></details>}
      <div className="row wrap">
        {data.confirmed && !dirty && !examples.length ? <Status tone="good">{t('preparar.camisetas_confirmadas')}</Status> : (
          <Button variant="primary" busy={confirm.isPending} disabled={!ready} onClick={() => confirm.mutate()}>{t('preparar.camisetas_confirmar')}</Button>
        )}
        {!both && <span className="small muted">{t(sided ? 'preparar.camisetas_falta_una' : 'preparar.camisetas_falta')}</span>}
      </div>
    </>
  )
}

function GroupCard({ group: g, role, onRole }: { group: Shirts['groups'][number]; role: Role | null; onRole: (r: Role | null) => void }) {
  const { match } = useSetup()
  const color = colorName(g.hex), name = t('preparar.camiseta_color', { color: color.toLowerCase() })
  const shape = (id: string) => { const a = match.assets.find((x) => x.id === id); return a?.width && a.height ? a.width / a.height : 16 / 9 }
  return (
    <li aria-label={name}>
      <div className="cfg-crops" role="img" aria-label={t('preparar.camiseta_muestras', { color: color.toLowerCase() })}>
        {g.samples.slice(0, 5).map((s) => <i key={`${s.asset_id}${s.t}${s.box.x}`} style={{ backgroundImage: `url("${api.frameUrl(s.asset_id, s.t, 1920)}")`, ...cropStyle(s.box, shape(s.asset_id)) }} />)}
      </div>
      <p className="row small"><i className="lib-kit" aria-hidden style={{ background: g.hex }} /><strong>{color}</strong><span className="muted">{tn('preparar.camiseta_gente', g.people)}</span></p>
      <div className="row wrap">
        {SIDES.map((s) => <Button key={s} size="sm" pressed={role === s} aria-label={t(`preparar.es_${s}_de`, { color: color.toLowerCase() })} onClick={() => onRole(role === s ? null : s)}>{t(`preparar.es_${s}`)}</Button>)}
        <Select className="cfg-auto" aria-label={t('preparar.camiseta_que_es', { color: color.toLowerCase() })} value={role ?? ''} onChange={(e) => onRole((e.target.value || null) as Role | null)}>
          <option value="">{t('preparar.rol_none')}</option>
          {(Object.keys(ROLE_KEYS) as Role[]).map((r) => <option key={r} value={r}>{t(ROLE_KEYS[r])}</option>)}
        </Select>
      </div>
    </li>
  )
}

/** Con camisetas parecidas el color no basta: se señalan varios jugadores de cada equipo sobre la imagen, y se comparan con ellos. */
function Examples({ value, onChange }: { value: Example[]; onChange: (x: Example[]) => void }) {
  const { asset, player } = useSetup()
  const names = useSideNames()
  const [side, setSide] = useState<Side | null>(null)
  const time = useFrame((s) => s.t)
  const count = (s: Side) => value.filter((e) => e.side === s).length
  const begin = (s: Side) => { player.current?.pause(); setSide(s) }
  return (
    <div className="cfg-cal">
      <p className="small">{t('preparar.parecidas_texto', { n: MIN_EXAMPLES })}</p>
      <p className="row wrap small">{SIDES.map((s) => <Status key={s} tone={count(s) >= MIN_EXAMPLES ? 'good' : 'idle'}>{t('preparar.parecidas_van', { equipo: names[s], n: count(s) })}</Status>)}</p>
      {!asset?.play_url ? <p className="small muted">{t('preparar.camisetas_sin_video')}</p> : side === null ? (
        <div className="row"><Button size="sm" onClick={() => begin(SIDES.find((s) => count(s) < MIN_EXAMPLES) ?? 'home')}>{t('preparar.parecidas_senalar')}</Button></div>
      ) : (
        <>
          <Segmented<Side> label={t('preparar.parecidas_quien')} value={side} onChange={setSide} options={SIDES.map((s) => ({ value: s, label: names[s] }))} />
          <p className="small">{t('preparar.parecidas_toca', { equipo: names[side] })}</p>
          <div className="row wrap">
            <Button size="sm" icon={<Undo2 size={14} />} disabled={!value.length} onClick={() => onChange(value.slice(0, -1))}>{t('preparar.parecidas_quitar')}</Button>
            <Button size="sm" onClick={() => setSide(null)}>{t('preparar.parecidas_fin')}</Button>
          </div>
          <StageOverlay>
            <div className="cfg-pick draw" onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect(), n = (v: number) => Math.min(1, Math.max(0, v))
              onChange([...value, { asset_id: asset.id, t: time, x: n((e.clientX - r.left) / r.width), y: n((e.clientY - r.top) / r.height), side }].slice(-MAX_EXAMPLES))
            }}>
              {value.filter((e) => e.asset_id === asset.id && Math.abs(e.t - time) < 0.05).map((e) => <span key={`${e.x}-${e.y}`} className="cfg-mark" style={{ left: `${e.x * 100}%`, top: `${e.y * 100}%` }}>{t(`preparar.parecidas_marca_${e.side}`)}</span>)}
            </div>
          </StageOverlay>
        </>
      )}
    </div>
  )
}

/** Sin muestra, o si no acierta: el color de cada uno, a mano. Vale para este partido; el habitual del club está en su ficha. */
function ByHand({ open }: { open: boolean }) {
  const { match } = useSetup()
  const names = useSideNames()
  const save = useMatchAction(({ side, ...b }: { side: Side; shirt?: string | null; keeper?: string | null }) => api.confirmShirts(match.id, { [side]: b }))
  return (
    <details className="cfg-details" open={open || undefined}>
      <summary>{t('preparar.camisetas_a_mano')}</summary>
      {SIDES.map((side) => {
        const kit = match.kits[side], team = match[`${side}_team_id`], usual = !kit?.shirt && !!shirtOf(match, side)
        return (
          <div key={side} className="cfg-team">
            <ColorField label={t('preparar.camiseta_de', { equipo: names[side] })} value={shirtOf(match, side)} onChange={(shirt) => save.mutate({ side, shirt })} />
            {usual && <p className="xs muted">{t('preparar.camiseta_habitual')} {team && <Link to={`/equipos/${team}`}>{t('preparar.camiseta_ficha')}</Link>}</p>}
            <ColorField label={t('preparar.portero_de', { equipo: names[side] })} value={kit?.keeper ?? null} onChange={(keeper) => save.mutate({ side, keeper })} />
          </div>
        )
      })}
    </details>
  )
}
