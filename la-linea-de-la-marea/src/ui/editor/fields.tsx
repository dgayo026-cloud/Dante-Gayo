import { useId, type ReactNode } from 'react'
import type { Id, Scenario } from '../../engine/index.ts'
import { add, canRemove, isFull, items, nameOf, renewId, type Items, type Kind } from '../../scenarios/draft.ts'
import { turns } from '../../text/es.ts'
import { Button, cx } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { fieldKey, useBench, type At } from './bench.ts'

/** Una cifra que puede estar sin rellenar. */
export const figure = (n: number): string => (Number.isFinite(n) ? String(n) : '?')
export const span = (n: number): string => (Number.isFinite(n) ? turns(n) : '? turnos')

/** Junto al campo sobra «Estación «Mercado»: »: la ficha ya dice de quién es. */
const own = (message: string): string => { const m = message.replace(/^[^«:]+(«[^»]*»|número \d+): /, ''); return m[0]!.toUpperCase() + m.slice(1) }

interface Common { at: At; label: string; hint?: string }

function Field({ at, label, hint, children }: Common & { children: (input: { id: string; 'data-campo': string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode }) {
  const id = useId(), issue = useBench().issueAt(at), note = issue || hint ? `${id}-nota` : undefined
  return (
    <div className="dato">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'data-campo': fieldKey(at), 'aria-invalid': issue?.level === 'error', 'aria-describedby': note })}
      {issue ? <small id={note} className={issue.level === 'error' ? 'fallo' : 'fallo leve'}><Icon name="aviso" size={12} />{own(issue.message)}</small> : hint && <small id={note}>{hint}</small>}
    </div>
  )
}

/** Entero. Vacío vale NaN: el borrador lo guarda a medias y la revisión señala el campo. */
export function NumberField({ value, onChange, min = 0, max, ...rest }: Common & { value: number; onChange: (n: number) => void; min?: number; max: number }) {
  return <Field {...rest}>{input => <input {...input} type="number" inputMode="numeric" min={min} max={max} step={1} value={Number.isFinite(value) ? value : ''} onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />}</Field>
}
export function TextField({ value, onChange, max, long, ...rest }: Common & { value: string; onChange: (text: string) => void; max: number; long?: boolean }) {
  return <Field {...rest}>{input => long
    ? <textarea {...input} rows={3} maxLength={max} value={value} onChange={e => onChange(e.target.value)} />
    : <input {...input} type="text" maxLength={max} value={value} onChange={e => onChange(e.target.value)} />}</Field>
}
/** Lista desplegable. Si el valor guardado ya no existe, se ve cuál era en vez de fingir otro. */
export function SelectField<V extends string>({ value, options, onChange, ...rest }: Common & { value: V; options: readonly (readonly [V, string])[]; onChange: (v: V) => void }) {
  return <Field {...rest}>{input => (
    <select {...input} value={value} onChange={e => onChange(e.target.value as V)}>
      {!options.some(([v]) => v === value) && <option value={value}>{value ? `No existe: ${value}` : 'Elige'}</option>}
      {options.map(([v, name], i) => <option key={`${v}${i}`} value={v}>{name}</option>)}
    </select>
  )}</Field>
}
export function Check({ label, note, on, onChange, at }: { label: string; note?: string; on: boolean; onChange: (on: boolean) => void; at?: At }) {
  const issue = useBench().issueAt(at ?? { kind: 'general', field: '' })
  return <label className="casilla"><input type="checkbox" checked={on} data-campo={at && fieldKey(at)} onChange={e => onChange(e.target.checked)} /><span>{label}{note && <small>{note}</small>}
    {issue && <small className={issue.level === 'error' ? 'fallo' : 'fallo leve'}><Icon name="aviso" size={12} />{own(issue.message)}</small>}</span></label>
}
export function Segment<V extends string | number>({ legend, value, options, onChange }: { legend: string; value: V; options: readonly (readonly [V, string])[]; onChange: (v: V) => void }) {
  const name = useId()
  return (
    <fieldset className="segmento"><legend>{legend}</legend>
      {options.map(([v, text]) => <label key={v} className={v === value ? 'elegida' : ''}><input type="radio" className="vh" name={name} checked={v === value} onChange={() => onChange(v)} />{text}</label>)}
    </fieldset>
  )
}

export const optionsOf = (s: Scenario, kind: Kind): [Id, string][] => items(s, kind).map(x => [x.id, nameOf(s, kind, x)])

/** Señal de error o aviso. Se distingue por la forma y el texto, no solo por el color. */
export function Flag({ kind, id }: { kind: Exclude<Kind, 'radio'>; id: Id }) {
  const level = useBench().worst(kind, id)
  return level ? <span className={level === 'error' ? 'senal error' : 'senal'} title={level === 'error' ? 'Tiene errores' : 'Tiene avisos'}><Icon name="aviso" size={13} /><span className="vh">{level === 'error' ? 'Tiene errores' : 'Tiene avisos'}</span></span> : null
}

/** Pie de cada ficha: identificador, arreglo si está repetido y borrar. */
export function Foot({ kind, id }: { kind: Kind; id: Id }) {
  const { s, edit, remove, issueAt } = useBench(), at: At = { kind: kind === 'radio' ? 'general' : kind, id, field: 'id' }, issue = issueAt(at), may = canRemove(s, kind)
  return (
    <>
      {issue && <p className="alerta"><Icon name="aviso" /><span>{issue.message} <button className="enlace" data-campo={fieldKey(at)} onClick={() => edit(x => renewId(x, kind, id))}>Dar otro al repetido</button></span></p>}
      <p className="ficha-pie"><small>Identificador: {id}</small>
        <Button kind="suave" icon="papelera" disabled={!may} title={may ? undefined : `Tiene que quedar al menos ${kind === 'zona' ? 'una zona' : 'un sector'}`} onClick={() => remove(kind, id)}>Borrar</Button></p>
    </>
  )
}

/** Lista de elementos de una clase. El elegido se despliega ahí mismo con sus campos. */
export function Rows<K extends Exclude<Kind, 'estacion' | 'tramo' | 'tren'>>({ kind, list, summary, children }: { kind: K; list: readonly Items[K][]; summary: (x: Items[K]) => ReactNode; children: (x: Items[K]) => ReactNode }) {
  const { s, selection, select } = useBench()
  if (!list.length) return null
  return (
    <ul className="filas">
      {list.map((x, i) => {
        const open = selection?.kind === kind && selection.id === x.id
        return (
          <li key={`${x.id}:${i}`} className={cx(open && 'abierta')}>
            <button className="fila-titulo" aria-expanded={open} data-elemento={`${kind}/${x.id}`} onClick={() => select(open ? null : { kind, id: x.id })}>
              <b>{nameOf(s, kind, x)}</b><span>{summary(x)}</span>{kind !== 'radio' && <Flag kind={kind} id={x.id} />}
            </button>
            {open && <div className="fila-cuerpo">{children(x)}<Foot kind={kind} id={x.id} /></div>}
          </li>
        )
      })}
    </ul>
  )
}

/** Añade un elemento y lo deja abierto. Si no se puede, dice qué falta. */
export function Add({ kind, where, needs, children }: { kind: Exclude<Kind, 'estacion' | 'tramo'>; where?: Id; needs?: string; children: ReactNode }) {
  const { s, edit, select } = useBench(), next = isFull(s, kind) ? null : add(s, kind, where)
  return (
    <div className="anadir">
      <Button icon="mas" disabled={!next} onClick={() => { if (next) { edit(() => next.scenario); select({ kind, id: next.id }) } }}>{children}</Button>
      {!next && <small>{isFull(s, kind) ? 'No caben más.' : needs}</small>}
    </div>
  )
}
