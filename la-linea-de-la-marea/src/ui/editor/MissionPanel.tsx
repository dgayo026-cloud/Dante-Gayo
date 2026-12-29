import type { HardVariant, RadioDef, Scenario, SecondaryDef, Speaker } from '../../engine/index.ts'
import { find, items, objectiveOf, population, shelter } from '../../scenarios/draft.ts'
import { LIMITS } from '../../scenarios/validate.ts'
import { people } from '../../text/es.ts'
import { useBench } from './bench.ts'
import { Add, Check, figure, NumberField, optionsOf, Rows, SelectField, span, TextField } from './fields.tsx'
import { usePatch } from './NetPanel.tsx'

const general = (field: string) => ({ kind: 'general' as const, field })
const OBJECTIVES: readonly (readonly [SecondaryDef['type'], string])[] = [
  ['trenes-fuera', 'Sacar los trenes de un sitio'], ['flota-a-salvo', 'Acabar con los trenes a salvo'], ['estacion-seca', 'Que no se inunde una estación'], ['evacuar-origen', 'Vaciar una estación'],
  ['grupo-en-refugio', 'Llevar gente con prioridad a un refugio'], ['espera-maxima', 'Que ningún tren espere mucho'], ['pocas-intervenciones', 'Gastar pocas intervenciones'], ['entrega-en-cesion', 'Bajar gente durante una cesión'],
]
const SPEAKERS: Record<Speaker, string> = { alma: 'Alma', vera: 'Vera', nico: 'Nico', control: 'Control' }

export function MissionPanel() {
  const { s, edit } = useBench()
  const set = (change: Partial<Scenario>) => edit(x => ({ ...x, ...change }), `mision/${Object.keys(change).join()}`)
  const hard = (change: HardVariant) => edit(x => ({ ...x, hard: { ...x.hard, ...change } }), `temporal/${Object.keys(change).join()}`)
  const drop = (key: 'hard' | 'tutorial') => edit(x => { const { [key]: _, ...rest } = x; return rest })
  return (
    <div className="ficha">
      <section><h3>Objetivo y plazos</h3>
        <NumberField at={{ kind: 'objetivo', field: 'objective' }} label="Personas que hay que salvar" value={s.objective} min={1} max={LIMITS.people} onChange={objective => set({ objective })} hint={`Hay ${people(population(s))} y ${shelter(s)} plazas de refugio.`} />
        <div className="par">
          <NumberField at={general('turns')} label="Turnos" value={s.turns} min={1} max={LIMITS.turns} onChange={turns => set({ turns })} hint="De tres minutos cada uno." />
          <NumberField at={general('interventions')} label="Intervenciones" value={s.interventions} max={LIMITS.interventions} onChange={interventions => set({ interventions })} hint="Por turno." />
          <NumberField at={general('horizon')} label="Previsión" value={s.horizon} min={1} max={LIMITS.turns} onChange={horizon => set({ horizon })} hint="Turnos que se ven por delante." />
          <TextField at={general('clock')} label="Hora de inicio" value={s.clock} max={5} onChange={clock => set({ clock })} hint="Como 00:17." />
        </div></section>
      <section><h3>Objetivos secundarios</h3>
        <Rows kind="objetivo" list={s.secondary} summary={() => null}>{o => <Secondary o={o} />}</Rows>
        <Add kind="objetivo">Añadir objetivo</Add></section>
      <section><h3>Presentación</h3>
        <TextField at={general('name')} label="Nombre" value={s.name} max={LIMITS.name} onChange={name => set({ name })} />
        <TextField at={general('tagline')} label="La misión en una frase" value={s.tagline} max={LIMITS.tagline} long onChange={tagline => set({ tagline })} />
        <TextField at={general('briefing')} label="Encargo" value={s.briefing} max={LIMITS.briefing} long onChange={briefing => set({ briefing })} hint="Lo primero que se lee: qué pasa y qué se puede hacer." />
        <TextField at={general('seed')} label="Semilla" value={s.seed} max={LIMITS.seed} onChange={seed => set({ seed })} hint="Decide los sucesos que pueden no ocurrir." /></section>
      <section><h3>Mensajes de radio</h3>
        <Rows kind="radio" list={s.radio} summary={r => `${SPEAKERS[r.who]}, ${r.turn === undefined ? 'cuando ocurre algo' : r.turn === 0 ? 'al empezar' : `tras el turno ${figure(r.turn)}`}`}>{r => <Message r={r} />}</Rows>
        <Add kind="radio">Añadir mensaje</Add></section>
      <section data-campo="general//hard" tabIndex={-1}><h3>Dificultad Temporal</h3>
        <Check at={general('hard')} label="Tiene cifras propias" note="Lo que dejes vacío queda igual que en Guardia." on={!!s.hard} onChange={on => (on ? edit(x => ({ ...x, hard: {} })) : drop('hard'))} />
        {s.hard && <div className="par">{([['objective', 'Objetivo', LIMITS.people], ['turns', 'Turnos', LIMITS.turns], ['interventions', 'Intervenciones', LIMITS.interventions], ['horizon', 'Previsión', LIMITS.turns]] as const).map(([k, label, max]) => (
          <NumberField key={k} at={general(`hard-${k}`)} label={label} value={s.hard?.[k] ?? NaN} max={max} onChange={n => (Number.isFinite(n) ? hard({ [k]: n }) : edit(x => { const { [k]: _, ...rest } = x.hard ?? {}; return { ...x, hard: rest } }))} />
        ))}</div>}</section>
      {s.tutorial && <section data-campo="general//tutorial" tabIndex={-1}><h3>Tutorial</h3>
        <Check at={general('tutorial')} label={`Tiene tutorial, de ${s.tutorial.length} pasos`} note="Aquí no se puede cambiar. Al quitarlo, la misión empieza sin guía." on onChange={() => drop('tutorial')} /></section>}
    </div>
  )
}

function Secondary({ o }: { o: SecondaryDef }) {
  const { s, edit } = useBench(), set = usePatch('objetivo', o.id) as (change: Record<string, unknown>) => void
  const at = (field: string) => ({ kind: 'objetivo' as const, id: o.id, field })
  const retype = (type: SecondaryDef['type']) => edit(x => ({ ...x, secondary: items(x, 'objetivo').map(y => (y.id === o.id ? objectiveOf(x, o.id, type) : y)) }))
  const stations = optionsOf(s, 'estacion'), refuges = stations.filter(([id]) => find(s, 'estacion', id)?.refuge), common = stations.filter(([id]) => !find(s, 'estacion', id)?.refuge)
  const pick = (field: 'stations' | 'tracks', chosen: readonly string[], options: [string, string][], legend: string) => (
    <fieldset className="grupo" data-campo={`objetivo/${o.id}/${field}`} tabIndex={-1}><legend>{legend}</legend>
      {[...options, ...chosen.filter(id => !options.some(([v]) => v === id)).map((id): [string, string] => [id, `No existe: ${id}`])].map(([id, name]) => <Check key={id} label={name} on={chosen.includes(id)} onChange={on => set({ [field]: on ? [...chosen, id] : chosen.filter(x => x !== id) })} />)}
    </fieldset>
  )
  return (
    <>
      <SelectField at={at('type')} label="Qué hay que conseguir" value={o.type} options={OBJECTIVES} onChange={retype} />
      <TextField at={at('text')} label="Cómo se lo cuentas a quien juega" value={o.text} max={LIMITS.text} onChange={text => set({ text })} />
      {(o.type === 'estacion-seca' || o.type === 'evacuar-origen') && <SelectField at={at('station')} label="Estación" value={o.station} options={o.type === 'evacuar-origen' ? common : stations} onChange={station => set({ station })} />}
      {o.type === 'grupo-en-refugio' && <SelectField at={at('refuge')} label="Refugio" value={o.refuge} options={refuges} onChange={refuge => set({ refuge })} />}
      {(o.type === 'grupo-en-refugio' || o.type === 'entrega-en-cesion' || o.type === 'pocas-intervenciones') && <NumberField at={at('n')} label={o.type === 'pocas-intervenciones' ? 'Como mucho' : 'Personas'} value={o.n} max={LIMITS.people} onChange={n => set({ n })} />}
      {o.type === 'espera-maxima' && <NumberField at={at('turns')} label="Falla si un tren espera estos turnos" value={o.turns} min={1} max={LIMITS.turns} onChange={turns => set({ turns })} />}
      {o.type === 'trenes-fuera' && <>{pick('stations', o.stations, stations, 'Estaciones que tienen que quedar sin trenes')}{pick('tracks', o.tracks, optionsOf(s, 'tramo'), 'Vías que tienen que quedar sin trenes')}</>}
    </>
  )
}

function Message({ r }: { r: RadioDef }) {
  const set = usePatch('radio', r.id), at = { kind: 'general' as const, id: r.id, field: 'radio' }
  return (
    <>
      <SelectField at={{ ...at, field: 'radio-who' }} label="Quién habla" value={r.who} options={Object.entries(SPEAKERS) as [Speaker, string][]} onChange={who => set({ who })} />
      <TextField at={at} label="Mensaje" value={r.text} max={LIMITS.text} long onChange={text => set({ text })} />
      {r.turn === undefined ? <p className="menor">Suena cuando ocurre algo concreto en la partida. Ese momento no se puede cambiar aquí.</p>
        : <NumberField at={{ ...at, field: 'radio-turn' }} label="Turnos jugados cuando suena" value={r.turn} max={LIMITS.turns} onChange={turn => set({ turn })} hint={r.turn === 0 ? 'Al abrir la misión.' : `Después de ${span(r.turn)}.`} />}
    </>
  )
}
