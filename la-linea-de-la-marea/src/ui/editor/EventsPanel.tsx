import { Fragment } from 'react'
import type { EventDef, EventType, GroupKind } from '../../engine/index.ts'
import { eventOf, nameOf, patch, items, type Change } from '../../scenarios/draft.ts'
import { LIMITS } from '../../scenarios/validate.ts'
import { useBench } from './bench.ts'
import { Add, Check, figure, Flag, Foot, NumberField, optionsOf, Segment, SelectField, span, TextField } from './fields.tsx'
import { usePatch } from './NetPanel.tsx'

const TYPES: readonly (readonly [EventType, string])[] = [
  ['personas', 'Llega gente'], ['corte', 'Corte de corriente'], ['restablece', 'Vuelve la corriente'], ['oleada', 'Oleada'], ['caudal', 'Cambia una entrada de agua'], ['obstaculo', 'Obstáculo en una vía'],
]
const notice = (n: number) => (n === 0 ? 'por sorpresa' : `${span(n)} antes`)

export function EventsPanel() {
  const { s, selection, select } = useBench()
  const list = [...s.events].sort((p, q) => (Number.isFinite(p.turn) ? p.turn : 99) - (Number.isFinite(q.turn) ? q.turn : 99))
  return (
    <div className="ficha">
      <p>Lo que ocurre al acabar un turno, haga lo que haga quien juega.</p>
      {list.length > 0 && (
        <table className="tabla sucesos-editor">
          <thead><tr><th scope="col">Turno</th><th scope="col">Qué pasa</th><th scope="col">Se avisa</th></tr></thead>
          <tbody>
            {list.map((e, i) => {
              const open = selection?.kind === 'suceso' && selection.id === e.id
              return (
                <Fragment key={`${e.id}:${i}`}>
                  <tr className={open ? 'abierta' : undefined}><td className="cifra">{figure(e.turn)}</td>
                    <td><button className="enlace" aria-expanded={open} data-elemento={`suceso/${e.id}`} onClick={() => select(open ? null : { kind: 'suceso', id: e.id })}>{nameOf(s, 'suceso', e).replace(/^Turno .+?: /, '')}</button>{e.chance !== undefined && <small> ({figure(e.chance)} %)</small>} <Flag kind="suceso" id={e.id} /></td>
                    <td>{notice(e.notice)}</td></tr>
                  {open && <tr className="abierta"><td colSpan={3}><Event e={e} /></td></tr>}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
      <Add kind="suceso">Añadir suceso</Add>
    </div>
  )
}

function Event({ e }: { e: EventDef }) {
  const { s, edit } = useBench(), set = usePatch('suceso', e.id) as (change: Record<string, unknown>) => void
  const at = (field: string) => ({ kind: 'suceso' as const, id: e.id, field })
  const retype = (type: EventType) => edit(x => ({ ...x, events: items(x, 'suceso').map(y => (y.id === e.id ? eventOf(x, y, type) : y)) }))
  return (
    <div className="fila-cuerpo">
      <SelectField at={at('type')} label="Qué pasa" value={e.type} options={TYPES} onChange={retype} />
      <div className="par">
        <NumberField at={at('turn')} label="Al acabar el turno" value={e.turn} min={1} max={s.turns || LIMITS.turns} onChange={turn => set({ turn })} />
        <NumberField at={at('notice')} label="Turnos de aviso" value={e.notice} max={LIMITS.turns} onChange={n => set({ notice: n })} hint="0: por sorpresa." />
      </div>
      {e.type === 'personas' && <>
        <SelectField at={at('station')} label="Estación" value={e.station} options={optionsOf(s, 'estacion')} onChange={station => set({ station })} />
        <NumberField at={at('n')} label="Personas" value={e.n} min={1} max={LIMITS.people} onChange={n => set({ n })} />
        <Segment<GroupKind> legend="Quiénes son" value={e.kind ?? 'general'} options={[['general', 'Público'], ['prioritario', 'Con prioridad']]} onChange={kind => edit(x => patch(x, 'suceso', e.id, { kind: kind === 'general' ? undefined : kind, label: kind === 'general' ? undefined : e.label } as Change<EventDef>))} />
        {e.kind === 'prioritario' && <TextField at={at('label')} label="Nombre del grupo" value={e.label ?? ''} max={LIMITS.name} onChange={label => set({ label: label || undefined })} />}
      </>}
      {(e.type === 'corte' || e.type === 'restablece') && <SelectField at={at('sector')} label="Sector" value={e.sector} options={optionsOf(s, 'sector')} onChange={sector => set({ sector })} />}
      {e.type === 'oleada' && <NumberField at={at('amount')} label="Fuerza" value={e.amount} min={1} max={LIMITS.level} onChange={amount => set({ amount })} hint="Cada zona sube este número por su exposición." />}
      {e.type === 'caudal' && <div className="par">
        <SelectField at={at('source')} label="Entrada" value={e.source} options={optionsOf(s, 'fuente')} onChange={source => set({ source })} />
        <NumberField at={at('flow')} label="Pasa a sumar" value={e.flow} max={LIMITS.level} onChange={flow => set({ flow })} hint="0: deja de entrar." />
      </div>}
      {e.type === 'obstaculo' && <div className="par">
        <SelectField at={at('track')} label="Vía" value={e.track} options={optionsOf(s, 'tramo')} onChange={track => set({ track })} />
        <NumberField at={at('turns')} label="Turnos cortada" value={e.turns} min={1} max={LIMITS.turns} onChange={turns => set({ turns })} />
      </div>}
      <Check label="Puede no ocurrir" note="Se anuncia con su probabilidad." on={e.chance !== undefined} onChange={on => set({ chance: on ? 50 : undefined })} />
      {e.chance !== undefined && <NumberField at={at('chance')} label="Probabilidad, en tanto por ciento" value={e.chance} min={1} max={100} onChange={chance => set({ chance })} />}
      <TextField at={at('text')} label="Texto propio para el parte" value={e.text ?? ''} max={LIMITS.text} long onChange={text => set({ text: text || undefined })} />
      <Foot kind="suceso" id={e.id} />
    </div>
  )
}
