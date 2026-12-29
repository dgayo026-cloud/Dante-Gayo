import type { Id, Scenario } from '../../engine/index.ts'
import { find } from '../../scenarios/draft.ts'
import { LIMITS } from '../../scenarios/validate.ts'
import { useBench } from './bench.ts'
import { Add, figure, NumberField, optionsOf, Rows, SelectField, span, TextField } from './fields.tsx'
import { Gate, usePatch } from './NetPanel.tsx'

const zoneName = (s: Scenario, id: Id) => find(s, 'zona', id)?.name ?? id
const levels = (n: number) => (n === 1 ? '1 nivel' : `${figure(n)} niveles`)

export function WaterPanel() {
  const { s } = useBench()
  /** Lo más bajo de una zona: ahí empieza a hacer daño el agua. */
  const lowest = (zone: Id) => Math.min(...[...s.stations, ...s.tracks].filter(x => x.zone === zone).map(x => x.cota).filter(Number.isFinite))
  return (
    <div className="ficha">
      <section><h3>Zonas</h3>
        <Rows kind="zona" list={s.zones} summary={z => `nivel ${figure(z.level)}${Number.isFinite(lowest(z.id)) ? `, primera cota ${lowest(z.id)}` : ', sin usar'}`}>{z => <Zone id={z.id} />}</Rows>
        <Add kind="zona">Añadir zona</Add></section>
      <section><h3>Entradas de agua</h3>
        <Rows kind="fuente" list={s.sources} summary={f => `${zoneName(s, f.zone)}, ${levels(f.flow)} ${f.every === 1 ? 'por turno' : `cada ${span(f.every)}`}`}>{f => <Source id={f.id} />}</Rows>
        <Add kind="fuente" needs="Antes hace falta una zona.">Añadir entrada</Add></section>
      <section><h3>Pasos entre zonas</h3>
        <Rows kind="paso" list={s.links} summary={k => `por encima de ${figure(k.sill)}, ${levels(k.rate)}`}>{k => <Link id={k.id} />}</Rows>
        <Add kind="paso" needs="Hacen falta dos zonas.">Añadir paso</Add></section>
      <section><h3>Compuertas sin vía</h3>
        <Rows kind="compuerta" list={s.gates.filter(g => g.track === undefined)} summary={g => { const k = g.link && find(s, 'paso', g.link); return k ? `${zoneName(s, k.a)}–${zoneName(s, k.b)}` : 'no corta nada' }}>{g => <Gate g={g} />}</Rows>
        <Add kind="compuerta" needs="Antes hace falta un paso de agua.">Añadir compuerta</Add>
        <p className="menor">Las que cortan una vía están en la ficha de esa vía.</p></section>
      <section><h3>Bombas</h3>
        <Rows kind="bomba" list={s.pumps} summary={p => `${zoneName(s, p.zone)}, baja ${figure(p.rate)} por turno`}>{p => <Pump id={p.id} />}</Rows>
        <Add kind="bomba" needs="Antes hace falta una zona.">Añadir bomba</Add></section>
    </div>
  )
}

function Zone({ id }: { id: Id }) {
  const z = find(useBench().s, 'zona', id)!, set = usePatch('zona', id), at = (field: string) => ({ kind: 'zona' as const, id, field })
  return (
    <>
      <TextField at={at('name')} label="Nombre" value={z.name} max={LIMITS.name} onChange={name => set({ name })} />
      <div className="par">
        <NumberField at={at('level')} label="Nivel al empezar" value={z.level} max={LIMITS.level} onChange={level => set({ level })} />
        <NumberField at={at('exposure')} label="Exposición a oleadas" value={z.exposure} max={LIMITS.level} onChange={exposure => set({ exposure })} hint="0: a cubierto." />
      </div>
    </>
  )
}
function Source({ id }: { id: Id }) {
  const { s } = useBench(), f = find(s, 'fuente', id)!, set = usePatch('fuente', id), at = (field: string) => ({ kind: 'fuente' as const, id, field })
  return (
    <>
      <TextField at={at('name')} label="Nombre" value={f.name} max={LIMITS.name} onChange={name => set({ name })} />
      <SelectField at={at('zone')} label="Zona donde entra" value={f.zone} options={optionsOf(s, 'zona')} onChange={zone => set({ zone })} />
      <div className="par">
        <NumberField at={at('flow')} label="Niveles que suma" value={f.flow} max={LIMITS.level} onChange={flow => set({ flow })} />
        <NumberField at={at('every')} label="Cada cuántos turnos" value={f.every} min={1} max={LIMITS.turns} onChange={every => set({ every })} />
      </div>
    </>
  )
}
function Link({ id }: { id: Id }) {
  const { s } = useBench(), k = find(s, 'paso', id)!, set = usePatch('paso', id), at = (field: string) => ({ kind: 'paso' as const, id, field })
  return (
    <>
      <div className="par">
        <SelectField at={at('a')} label="Entre" value={k.a} options={optionsOf(s, 'zona')} onChange={a => set({ a })} />
        <SelectField at={at('b')} label="Y" value={k.b} options={optionsOf(s, 'zona')} onChange={b => set({ b })} />
      </div>
      <div className="par">
        <NumberField at={at('sill')} label="Umbral" value={k.sill} max={LIMITS.level} onChange={sill => set({ sill })} hint="Pasa cuando el nivel lo supera." />
        <NumberField at={at('rate')} label="Máximo por turno" value={k.rate} max={LIMITS.level} onChange={rate => set({ rate })} hint="Niveles que cruzan." />
      </div>
    </>
  )
}
function Pump({ id }: { id: Id }) {
  const { s } = useBench(), p = find(s, 'bomba', id)!, set = usePatch('bomba', id), at = (field: string) => ({ kind: 'bomba' as const, id, field })
  return (
    <>
      <TextField at={at('name')} label="Nombre" value={p.name} max={LIMITS.name} onChange={name => set({ name })} />
      <SelectField at={at('zone')} label="Zona que achica" value={p.zone} options={optionsOf(s, 'zona')} onChange={zone => set({ zone })} />
      <div className="par">
        <NumberField at={at('rate')} label="Niveles por turno" value={p.rate} min={1} max={LIMITS.level} onChange={rate => set({ rate })} />
        <NumberField at={at('duration')} label="Turnos en marcha" value={p.duration} min={1} max={LIMITS.turns} onChange={duration => set({ duration })} />
        <NumberField at={at('uses')} label="Arranques" value={p.uses} min={1} max={LIMITS.level} onChange={uses => set({ uses })} />
        <SelectField at={at('sector')} label="Corriente" value={p.sector ?? ''} options={[['', 'Propia'], ...optionsOf(s, 'sector')]} onChange={sector => set({ sector: sector || undefined })} />
      </div>
    </>
  )
}
