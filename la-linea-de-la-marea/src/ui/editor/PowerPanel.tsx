import type { Id } from '../../engine/index.ts'
import { find } from '../../scenarios/draft.ts'
import { LIMITS } from '../../scenarios/validate.ts'
import { useBench } from './bench.ts'
import { Add, Check, NumberField, optionsOf, Rows, SelectField, span, TextField } from './fields.tsx'
import { usePatch } from './NetPanel.tsx'

export function PowerPanel() {
  const { s } = useBench(), name = (id: Id) => find(s, 'sector', id)?.name ?? id
  return (
    <div className="ficha">
      <section><h3>Sectores</h3>
        <Rows kind="sector" list={s.sectors} summary={x => { const n = s.tracks.filter(t => t.sector === x.id).length; return `${n === 1 ? '1 vía' : `${n} vías`}${x.powered ? '' : ', apagado'}` }}>{x => <Sector id={x.id} />}</Rows>
        <Add kind="sector">Añadir sector</Add></section>
      <section><h3>Cesiones de corriente</h3>
        <p className="menor">Gastan una intervención: un sector se apaga unos turnos y le da su corriente a otro.</p>
        <Rows kind="cesion" list={s.feeders} summary={f => `de ${name(f.from)} a ${name(f.to)}, ${span(f.duration)}`}>{f => <Feeder id={f.id} />}</Rows>
        <Add kind="cesion" needs="Hacen falta dos sectores.">Añadir cesión</Add></section>
    </div>
  )
}

function Sector({ id }: { id: Id }) {
  const { s } = useBench(), x = find(s, 'sector', id)!, set = usePatch('sector', id), at = (field: string) => ({ kind: 'sector' as const, id, field }), sub = x.substation
  return (
    <>
      <TextField at={at('name')} label="Nombre" value={x.name} max={LIMITS.name} onChange={name => set({ name })} />
      <Check at={at('powered')} label="Tiene corriente al empezar" on={x.powered} onChange={powered => set({ powered })} />
      <Check label="Depende de una subestación" note="Si se inunda, el sector se queda sin corriente." on={!!sub} onChange={on => set({ substation: on ? { zone: s.zones[0]?.id ?? '', cota: 5 } : undefined })} />
      {sub && <div className="par">
        <SelectField at={at('substation')} label="Zona de la subestación" value={sub.zone} options={optionsOf(s, 'zona')} onChange={zone => set({ substation: { ...sub, zone } })} />
        <NumberField at={at('substation-cota')} label="Cota" value={sub.cota} max={LIMITS.level} onChange={cota => set({ substation: { ...sub, cota } })} />
      </div>}
    </>
  )
}
function Feeder({ id }: { id: Id }) {
  const { s } = useBench(), f = find(s, 'cesion', id)!, set = usePatch('cesion', id), at = (field: string) => ({ kind: 'cesion' as const, id, field })
  return (
    <>
      <TextField at={at('name')} label="Nombre" value={f.name} max={LIMITS.name} onChange={name => set({ name })} />
      <div className="par">
        <SelectField at={at('from')} label="Se apaga" value={f.from} options={optionsOf(s, 'sector')} onChange={from => set({ from })} />
        <SelectField at={at('to')} label="Recibe la corriente" value={f.to} options={optionsOf(s, 'sector')} onChange={to => set({ to })} />
      </div>
      <NumberField at={at('duration')} label="Turnos que dura" value={f.duration} min={1} max={LIMITS.turns} onChange={duration => set({ duration })} />
    </>
  )
}
