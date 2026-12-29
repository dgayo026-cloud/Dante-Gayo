import { type ReactNode } from 'react'
import { CLASSES, type GateDef, type GroupKind, type Id, type StationDef, type TrackDef, type TrackKind, type TrainClass, type TrainDef } from '../../engine/index.ts'
import { add, find, groupSize, nameOf, patch, population, removal, resize, setRefuge, shelter, type Change, type Items, type Kind } from '../../scenarios/draft.ts'
import { PLAN } from '../../scenarios/geometry.ts'
import { LIMITS } from '../../scenarios/validate.ts'
import { people, TRACK_KIND } from '../../text/es.ts'
import { Button } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { useBench } from './bench.ts'
import { Add, Check, figure, Flag, Foot, NumberField, optionsOf, Segment, SelectField, span, TextField } from './fields.tsx'

/** Cambia un elemento. Teclear seguido en el mismo campo se deshace de una vez. */
export function usePatch<K extends Kind>(kind: K, id: Id): (change: Change<Items[K]>) => void {
  const { edit } = useBench()
  return change => edit(s => patch(s, kind, id, change), `${kind}/${id}/${Object.keys(change).join()}`)
}

const CLASS_NAMES = Object.entries(CLASSES).map(([k, c]) => [k as TrainClass, c.label] as const)

export function NetPanel() {
  const { s, selection } = useBench()
  if (selection?.kind === 'estacion') { const x = find(s, 'estacion', selection.id); if (x) return <Station st={x} /> }
  if (selection?.kind === 'tramo') { const x = find(s, 'tramo', selection.id); if (x) return <Track t={x} /> }
  if (selection?.kind === 'tren') { const x = find(s, 'tren', selection.id); if (x) return <Train t={x} /> }
  return <Overview />
}

function Overview() {
  const { s, startStation, startTrack } = useBench()
  return (
    <div className="ficha">
      <p>{people(population(s))} en la misión y {shelter(s)} plazas de refugio. El objetivo pide {figure(s.objective)}.</p>
      <p className="consejo">Pulsa una estación o una vía del plano para cambiarla. Arrastra las estaciones para moverlas.</p>
      <section><h3>Estaciones</h3>
        <Links list={s.stations} kind="estacion" note={x => (x.refuge ? `refugio, ${figure(x.refuge.capacity)} plazas` : groupSize(x.waiting) !== 0 ? `esperan ${figure(groupSize(x.waiting))}` : 'vacía')} />
        <Button icon="estacion" data-campo="general//stations" disabled={s.stations.length >= LIMITS.stations} onClick={startStation}>Añadir estación</Button></section>
      <section><h3>Vías</h3>
        <Links list={s.tracks} kind="tramo" note={x => `${TRACK_KIND[x.kind].toLowerCase()}, ${span(x.time)}`} />
        <Button icon="via" disabled={s.tracks.length >= LIMITS.tracks} onClick={() => startTrack(null)}>Unir dos estaciones</Button></section>
      <section data-campo="general//trains" tabIndex={-1}><h3>Trenes</h3>
        <Links list={s.trains} kind="tren" note={x => `${CLASSES[x.cls].label.toLowerCase()}, en ${find(s, 'estacion', x.at)?.name ?? x.at}`} />
        <Add kind="tren" needs="Antes hace falta una estación.">Añadir tren</Add></section>
    </div>
  )
}

function Links<K extends 'estacion' | 'tramo' | 'tren'>({ list, kind, note }: { list: readonly Items[K][]; kind: K; note: (x: Items[K]) => string }) {
  const { s, select } = useBench()
  if (!list.length) return null
  return <ul className="filas">{list.map((x, i) => <li key={`${x.id}:${i}`}><button className="fila-titulo" data-elemento={`${kind}/${x.id}`} onClick={() => select({ kind, id: x.id })}><b>{nameOf(s, kind, x) || 'Sin nombre'}</b><span>{note(x)}</span><Flag kind={kind} id={x.id} /></button></li>)}</ul>
}

function Sheet({ icon, title, kind, id, children }: { icon: string; title: string; kind: 'estacion' | 'tramo' | 'tren'; id: Id; children: ReactNode }) {
  const { select } = useBench()
  return (
    <div className="ficha" key={`${kind}/${id}`}>
      <div className="ficha-cabeza"><Icon name={icon} size={20} /><div><h2>{title}</h2></div><Button kind="suave" onClick={() => select(null)}>Ver toda la red</Button></div>
      {children}
      <Foot kind={kind} id={id} />
    </div>
  )
}

function Crowd({ of, groups, onChange }: { of: { kind: 'estacion' | 'tren'; id: Id; field: string }; groups: readonly { n: number; kind?: GroupKind; label?: string }[]; onChange: (g: ReturnType<typeof resize>) => void }) {
  const first = groups.find(g => g.kind === 'prioritario')
  return (
    <>
      <div className="par">
        <NumberField at={of} label="Personas" value={groupSize(groups, 'general')} max={LIMITS.people} onChange={n => onChange(resize(groups, 'general', n))} />
        <NumberField at={{ ...of, field: `${of.field}-p` }} label="Con prioridad" value={groupSize(groups, 'prioritario')} max={LIMITS.people} onChange={n => onChange(resize(groups, 'prioritario', n))} />
      </div>
      {first && <TextField at={{ ...of, field: `${of.field}-l` }} label="Quiénes tienen prioridad" value={first.label ?? ''} max={LIMITS.name} onChange={label => onChange(groups.map(g => { const { label: _, ...rest } = g; return g === first && label ? { ...rest, label } : g === first ? rest : g }))} hint="Por ejemplo, «pacientes». Si lo dejas vacío, el juego dice «prioritarios»." />}
    </>
  )
}

function Station({ st }: { st: StationDef }) {
  const { s, select, startTrack } = useBench(), set = usePatch('estacion', st.id), { edit } = useBench()
  const at = (field: string) => ({ kind: 'estacion' as const, id: st.id, field })
  const tracks = s.tracks.filter(t => t.a === st.id || t.b === st.id), trains = s.trains.filter(t => t.at === st.id)
  return (
    <Sheet icon={st.refuge ? 'refugio' : 'persona'} title={st.name || 'Estación sin nombre'} kind="estacion" id={st.id}>
      <TextField at={at('name')} label="Nombre" value={st.name} max={LIMITS.name} onChange={name => set({ name })} />
      <Check label="Es un refugio" note="Quien baja aquí está a salvo. En un refugio no espera nadie." on={!!st.refuge} onChange={on => edit(x => setRefuge(x, st.id, on))} />
      {st.refuge ? <NumberField at={at('refuge')} label="Aforo del refugio" value={st.refuge.capacity} max={LIMITS.people} onChange={capacity => set({ refuge: { capacity } })} />
        : <Crowd of={at('waiting')} groups={st.waiting} onChange={waiting => set({ waiting })} />}
      <h3>Agua</h3>
      <div className="par">
        <SelectField at={at('zone')} label="Zona" value={st.zone} options={optionsOf(s, 'zona')} onChange={zone => set({ zone })} />
        <NumberField at={at('cota')} label="Cota" value={st.cota} max={LIMITS.level} onChange={cota => set({ cota })} hint="Nivel de agua que la inunda." />
      </div>
      <h3>Andén</h3>
      <div className="par">
        <NumberField at={at('platform')} label="Personas que caben" value={st.platform} max={LIMITS.people} onChange={platform => set({ platform })} />
        <NumberField at={at('berths')} label="Trenes a la vez" value={st.berths} min={1} max={LIMITS.berths} onChange={berths => set({ berths })} />
      </div>
      <Check at={at('long')} label="Andén largo" note="El tren de evacuación solo abre puertas en andenes largos." on={st.long} onChange={long => set({ long })} />
      <Check at={at('transfer')} label="Permite transbordo" note="Un tren puede dejar gente para que la recoja otro." on={!!st.transfer} onChange={on => set({ transfer: on || undefined })} />
      <h3>Vías y trenes</h3>
      <ul className="filas">
        {tracks.map(t => <li key={t.id}><button className="fila-titulo" onClick={() => select({ kind: 'tramo', id: t.id })}><b>{find(s, 'estacion', t.a === st.id ? t.b : t.a)?.name ?? '?'}</b><span>{TRACK_KIND[t.kind].toLowerCase()}, {span(t.time)}</span><Flag kind="tramo" id={t.id} /></button></li>)}
        {trains.map(t => <li key={t.id}><button className="fila-titulo" onClick={() => select({ kind: 'tren', id: t.id })}><b>{t.name}</b><span>{CLASSES[t.cls].label.toLowerCase()}</span><Flag kind="tren" id={t.id} /></button></li>)}
      </ul>
      <div className="fila"><Button icon="via" onClick={() => startTrack(st.id)}>Unir con otra</Button><Add kind="tren" where={st.id}>Añadir tren aquí</Add></div>
      <h3>Sitio en el plano</h3>
      <div className="par">
        <NumberField at={at('x')} label="Horizontal" value={st.x} max={PLAN.width} onChange={x => set({ x })} />
        <NumberField at={at('y')} label="Vertical" value={st.y} max={PLAN.height} onChange={y => set({ y })} />
      </div>
    </Sheet>
  )
}

const KINDS = Object.entries(TRACK_KIND).map(([k, name]) => [k as TrackKind, name] as const)

function Track({ t }: { t: TrackDef }) {
  const { s, edit } = useBench(), set = usePatch('tramo', t.id)
  const at = (field: string) => ({ kind: 'tramo' as const, id: t.id, field }), gates = s.gates.filter(g => g.track === t.id)
  const admits = (c: TrainClass) => !t.classes || t.classes.includes(c)
  const toggle = (c: TrainClass, on: boolean) => { const next = CLASS_NAMES.map(([k]) => k).filter(k => (k === c ? on : admits(k))); set({ classes: next.length === CLASS_NAMES.length ? undefined : next }) }
  return (
    <Sheet icon="via" title={nameOf(s, 'tramo', t)} kind="tramo" id={t.id}>
      <div className="par">
        <SelectField at={at('a')} label="Desde" value={t.a} options={optionsOf(s, 'estacion')} onChange={a => set({ a })} />
        <SelectField at={at('b')} label="Hasta" value={t.b} options={optionsOf(s, 'estacion')} onChange={b => set({ b })} />
      </div>
      <Segment legend="Tipo" value={t.kind} options={KINDS} onChange={kind => set({ kind })} />
      <NumberField at={at('time')} label="Turnos de viaje" value={t.time} min={1} max={LIMITS.time} onChange={time => set({ time })} hint="Para el metropolitano. El ligero tarda uno menos si son dos o más." />
      <Check at={at('double')} label="Vía doble" note="Pasa un tren en cada sentido a la vez." on={t.double} onChange={double => set({ double })} />
      <h3>Agua y corriente</h3>
      <div className="par">
        <SelectField at={at('zone')} label="Zona" value={t.zone} options={optionsOf(s, 'zona')} onChange={zone => set({ zone })} />
        <NumberField at={at('cota')} label="Cota" value={t.cota} max={LIMITS.level} onChange={cota => set({ cota })} hint="Nivel de agua que la corta." />
      </div>
      <SelectField at={at('sector')} label="Sector que le da corriente" value={t.sector} options={optionsOf(s, 'sector')} onChange={sector => set({ sector })} />
      <Check label="Tiene compuerta" note="Al cerrarla frena el agua, pero también corta la vía." on={gates.length > 0}
        onChange={on => edit(x => (on ? add(x, 'compuerta', t.id)?.scenario ?? x : gates.reduce((y, g) => removal(y, 'compuerta', g.id).scenario, x)))} />
      {gates.map(g => <Gate key={g.id} g={g} />)}
      <h3>Límites</h3>
      <fieldset className="grupo" data-campo={`tramo/${t.id}/classes`} tabIndex={-1}><legend>Trenes que pueden pasar</legend>
        {CLASS_NAMES.map(([c, name]) => <Check key={c} label={name} on={admits(c)} onChange={on => toggle(c, on)} />)}</fieldset>
      <Check label="Aguanta un número de cruces" note="Al agotarlos, la vía se cierra." on={t.crossings !== undefined} onChange={on => set({ crossings: on ? 5 : undefined })} />
      {t.crossings !== undefined && <NumberField at={at('crossings')} label="Cruces" value={t.crossings} min={1} max={LIMITS.people} onChange={crossings => set({ crossings })} />}
      <h3>Curva</h3>
      <div className="par">
        <NumberField at={at('bend')} label="Desvío horizontal" value={t.bend?.x ?? 0} min={-PLAN.width} max={PLAN.width} onChange={x => set({ bend: x || t.bend?.y ? { x, y: t.bend?.y ?? 0 } : undefined })} />
        <NumberField at={at('bend-y')} label="Desvío vertical" value={t.bend?.y ?? 0} min={-PLAN.height} max={PLAN.height} onChange={y => set({ bend: y || t.bend?.x ? { x: t.bend?.x ?? 0, y } : undefined })} />
      </div>
      <p className="menor">Solo cambia el dibujo. También puedes arrastrar el punto del centro de la vía.</p>
    </Sheet>
  )
}

/** Campos de una compuerta. Se enseñan en su vía o, si no corta ninguna, en la pestaña del agua. */
export function Gate({ g }: { g: GateDef }) {
  const { s } = useBench(), set = usePatch('compuerta', g.id), at = (field: string) => ({ kind: 'compuerta' as const, id: g.id, field })
  return (
    <div className="dentro">
      <TextField at={at('name')} label="Nombre de la compuerta" value={g.name} max={LIMITS.name} onChange={name => set({ name })} />
      <SelectField at={at('link')} label="Paso de agua que cierra" value={g.link ?? ''} options={[['', 'Ninguno'], ...optionsOf(s, 'paso')]} onChange={link => set({ link: link || undefined })} />
      <Segment legend="Cuándo cierra" value={g.delay} options={[[0, 'En el turno de la orden'], [1, 'Un turno después']]} onChange={delay => set({ delay })} />
      <Check at={at('reversible')} label="Se puede volver a abrir" on={g.reversible} onChange={reversible => set({ reversible })} />
      <Check at={at('closed')} label="Empieza cerrada" on={!!g.closed} onChange={on => set({ closed: on || undefined })} />
    </div>
  )
}

function Train({ t }: { t: TrainDef }) {
  const { s } = useBench(), set = usePatch('tren', t.id), at = (field: string) => ({ kind: 'tren' as const, id: t.id, field }), cls = CLASSES[t.cls]
  return (
    <Sheet icon={t.cls} title={t.name || 'Tren sin nombre'} kind="tren" id={t.id}>
      <TextField at={at('name')} label="Nombre" value={t.name} max={LIMITS.name} onChange={name => set({ name })} />
      <Segment legend={`Clase: ${cls.capacity} plazas`} value={t.cls} options={CLASS_NAMES} onChange={c => set({ cls: c })} />
      <SelectField at={at('at')} label="Empieza en" value={t.at} options={optionsOf(s, 'estacion')} onChange={x => set({ at: x })} />
      <NumberField at={at('priority')} label="Prioridad" value={t.priority} max={LIMITS.priority} onChange={priority => set({ priority })} hint="Si dos trenes piden la misma vía, pasa antes el número más bajo." />
      <h3>Ya van a bordo</h3>
      <Crowd of={at('onboard')} groups={t.onboard ?? []} onChange={g => set({ onboard: g.length ? g : undefined })} />
    </Sheet>
  )
}
