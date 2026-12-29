// Lecturas del estado que comparten varios paneles: riesgo principal, efectos de una compuerta y agrupación de la previsión.
import {
  canOpenDoors, CLASSES, count, forecast, isField, orderKey, routeOrigin, stationFlooded, trackFlooded,
  type Board, type Forecast, type GameEvent, type GameState, type Id, type Order,
} from '../engine/index.ts'
import { people, sectorName, stationName, trackName, trainName, turns } from '../text/es.ts'
import type { RouteOverlay, Selection } from './map/CityMap.tsx'

export interface Risk { text: string; sev: 'aviso' | 'grave'; focus: Selection | null }

/** Lo más urgente que sabe la previsión, en una frase. */
export function mainRisk(b: Board, s: GameState, f: Forecast): Risk | null {
  const near = f.steps.slice(0, f.horizon)
  const find = (type: GameEvent['type']) => { for (const x of near) { const e = x.events.find(y => y.type === type && (y.n ?? 0) > 0); if (e) return { e, turn: x.turn } } return null }
  const when = (turn: number) => (turn - s.turn <= 1 ? 'En este turno' : `En ${turns(turn - s.turn)}`)
  // Si se cierra el servicio, la previsión acaba en ese turno.
  const last = near[0]?.state, left = last?.outcome?.early ? b.trains.reduce((n, d) => n + count(last.trains[d.id]!.onboard), 0) : 0
  if (left) return { sev: 'grave', focus: null, text: left === 1 ? 'Si cierras en este turno, 1 persona se queda a bordo y no cuenta.' : `Si cierras en este turno, ${left} personas se quedan a bordo y no cuentan.` }
  const stuck = find('parado')
  if (stuck) return { sev: 'grave', focus: { kind: 'tren', id: stuck.e.train! }, text: `${when(stuck.turn)} ${trainName(b, stuck.e.train)} se queda ${stuck.e.reason === 'agua' ? 'varado' : 'sin corriente'} con ${people(stuck.e.n!)} a bordo.` }
  const trap = find('atrapado')
  if (trap) return { sev: 'grave', focus: { kind: 'tren', id: trap.e.train! }, text: `${when(trap.turn)} ${trainName(b, trap.e.train)} se queda sin salida con ${people(trap.e.n!)} a bordo.` }
  const lost = find('aislada')
  if (lost) return { sev: 'grave', focus: { kind: 'estacion', id: lost.e.station! }, text: `${when(lost.turn)} ${stationName(b, lost.e.station)} queda aislada con ${people(lost.e.n!)}.` }
  const cuts = Object.entries(f.cutAt).sort((p, q) => p[1] - q[1] || (p[0] < q[0] ? -1 : 1))
  if (cuts[0]) {
    const [id, turn] = cuts[0], left = turn - s.turn
    return { sev: 'aviso', focus: { kind: 'tramo', id }, text: left <= 1 ? `En este turno se corta ${trackName(b, id)}.` : `Faltan ${turns(left)} para que se corte ${trackName(b, id)}.` }
  }
  return null
}

const QUIET = new Set<GameEvent['type']>(['agua-sube', 'agua-baja', 'salida', 'falsa-alarma', 'fin'])
/** Sucesos que merece la pena contar. Una llegada sobra si en la misma parada sube o baja gente. */
export function worthTelling(events: readonly GameEvent[], confirmed = false): GameEvent[] {
  return events.filter(e => {
    if (e.type === 'llegada') return !events.some(o => o.train === e.train && (o.type === 'sube' || o.type === 'baja' || o.type === 'transbordo'))
    if (e.type === 'estacion-inundada') return !events.some(o => o.type === 'aislada' && o.station === e.station)
    return confirmed ? e.type !== 'agua-sube' && e.type !== 'agua-baja' && e.type !== 'salida' : !QUIET.has(e.type)
  })
}

export interface Missed { text: string; sev: 'info' | 'aviso'; train: Id; station: Id; n: number }
/** Gente que un tren deja en un andén teniendo sitio: porque sale antes de abrir puertas o porque tiene orden de pasar de largo. */
export function missed(b: Board, f: Forecast, at: number): Missed[] {
  const x = f.steps[at], before = f.during[at]
  if (!x || !before) return []
  return x.moves.flatMap((m): Missed[] => {
    const def = b.train.get(m.train)!, passing = m.arrived && x.state.trains[m.train]!.mode === 'pasa'
    const leaving = m.p0 === 0 && m.p1 > 0 && before.trains[m.train]!.mode !== 'pasa'
    const station = leaving && !passing ? m.from : passing ? m.to : null
    if (!station) return []
    const st = b.station.get(station)!, n = count(x.state.waiting[station] ?? []), left = station === m.from ? Math.min(n, count(before.waiting[station] ?? [])) : n
    const room = CLASSES[def.cls].capacity - count(x.state.trains[m.train]!.onboard)
    if (!left || room <= 0 || !canOpenDoors(st, def.cls) || stationFlooded(b, before, station)) return []
    return [station === m.from
      ? { text: `${def.name} sale ya de ${st.name} y deja a ${people(left)} en el andén.`, sev: 'aviso', train: m.train, station, n: left }
      : { text: `${def.name} pasará de largo por ${st.name}: ${people(left)} se ${left === 1 ? 'queda' : 'quedan'}.`, sev: 'info', train: m.train, station, n: left }]
  })
}

export const focusOf = (e: GameEvent): Selection | null =>
  e.station ? { kind: 'estacion', id: e.station } : e.gate ? { kind: 'compuerta', id: e.gate } : e.track ? { kind: 'tramo', id: e.track } : e.train ? { kind: 'tren', id: e.train } : e.zone ? { kind: 'zona', id: e.zone } : null

/** Tramos que le quedan a cada tren, con la cola ya aplicada. */
export function overlays(b: Board, s: GameState, queue: readonly Order[], f: Forecast, selected: Id | null): RouteOverlay[] {
  return b.trains.flatMap(d => {
    const t = s.trains[d.id]!, order = queue.find(o => o.type === 'ruta' && o.train === d.id)
    const legs = order?.type === 'ruta' ? order.legs : t.route
    if (!legs.length) return []
    let from = routeOrigin(t)
    const out = legs.map(l => { const x = { track: l.track, from }; from = l.to; return x })
    const risk = f.steps.slice(0, f.horizon + 1).some(x => x.events.some(e => e.type === 'parado' && e.train === d.id))
    return [{ train: d.id, legs: out, strong: d.id === selected, risk }]
  })
}

/** De qué depende un paso de la ruta. Es grave si la previsión ya cuenta con que el tren no pasa. */
export function legConditions(b: Board, s: GameState, f: Forecast, track: Id, to: Id, arrive: number | null): { text: string; sev: 'info' | 'aviso' | 'grave' }[] {
  const out: { text: string; sev: 'info' | 'aviso' | 'grave' }[] = [], t = b.track.get(track)!
  const missed = (turn: number) => (arrive === null || arrive > turn ? 'grave' : 'aviso')
  const cut = f.cutAt[track]
  if (trackFlooded(b, s, track)) out.push({ text: 'La vía está bajo el agua.', sev: 'grave' })
  else if (cut !== undefined) out.push({ text: `La vía se inunda al acabar el turno ${cut}.`, sev: missed(cut) })
  for (const g of b.gatesOfTrack.get(track) ?? []) if (s.gates[g.id] === 'abierta') out.push({ text: b.gates.length === 1 ? 'Solo si la compuerta sigue abierta.' : `Solo si sigue abierta ${g.name}.`, sev: 'info' })
  const left = s.tracks[track]!.crossings
  if (left !== null && left <= 2) out.push({ text: left === 1 ? 'Al puente le queda un cruce.' : left ? 'Al puente le quedan dos cruces.' : 'El puente no aguanta más cruces.', sev: left ? 'aviso' : 'grave' })
  const dark = f.darkAt[t.sector]
  if (dark !== undefined) out.push({ text: `${sectorName(b, t.sector)} se queda sin corriente al acabar el turno ${dark}.`, sev: missed(dark) })
  const drowned = stationFlooded(b, s, to) ? s.turn : f.floodAt[to]
  if (drowned !== undefined) out.push(arrive !== null && arrive > drowned
    ? { text: `${stationName(b, to)} ya estará bajo el agua: no podrá abrir puertas.`, sev: 'grave' } : { text: `${stationName(b, to)} se inunda al acabar el turno ${drowned}.`, sev: 'aviso' })
  for (const e of f.known) if (e.type === 'obstaculo' && e.track === track && e.turn > s.turn) out.push({ text: `Habrá un obstáculo entre los turnos ${e.turn + 1} y ${e.turn + e.turns}.`, sev: 'aviso' })
  return out
}

export interface GateEffect { station?: Id; track?: Id; open: number | null; closed: number | null }
/** Qué cambia si se mueve ahora: turno en que se inunda cada sitio con la compuerta abierta y cerrada. */
export function gateEffects(b: Board, s: GameState, queue: readonly Order[], gate: Id, span: number): { effects: GateEffect[]; stranded: { stations: Id[]; trains: Id[]; people: number } } {
  const now = s.gates[gate], move: Order = { type: 'compuerta', gate, action: now === 'abierta' ? 'cerrar' : 'abrir' }
  const rest = queue.filter(o => orderKey(o) !== orderKey(move))
  const still = forecast(b, s, rest, span), moved = forecast(b, s, [move, ...rest.filter(o => !isField(o)), ...rest.filter(isField).slice(0, b.scenario.interventions - 1)], span)
  const [open, closed] = now === 'abierta' ? [still, moved] : [moved, still]
  const first = (f: Forecast, hit: (x: GameState) => boolean) => (hit(s) ? 0 : f.steps.find(x => hit(x.state))?.turn ?? null)
  const effects: GateEffect[] = []
  for (const st of b.stations) {
    const o = first(open, x => stationFlooded(b, x, st.id)), c = first(closed, x => stationFlooded(b, x, st.id))
    if (o !== c) effects.push({ station: st.id, open: o, closed: c })
  }
  for (const t of b.tracks) {
    if (b.gate.get(gate)?.track === t.id) continue
    const o = first(open, x => trackFlooded(b, x, t.id)), c = first(closed, x => trackFlooded(b, x, t.id))
    if (o !== c) effects.push({ track: t.id, open: o, closed: c })
  }
  effects.sort((p, q) => Math.min(p.open ?? 99, p.closed ?? 99) - Math.min(q.open ?? 99, q.closed ?? 99))
  // Lo que se queda sin salida de más si se mueve.
  const was = still.steps[0]?.state ?? s, then = moved.steps[0]?.state ?? s
  const stations = then.isolated.filter(id => !was.isolated.includes(id)), trains = then.trapped.filter(id => !was.trapped.includes(id))
  return { effects, stranded: { stations, trains, people: stations.reduce((n, id) => n + count(then.waiting[id] ?? []), 0) + trains.reduce((n, id) => n + count(then.trains[id]!.onboard), 0) } }
}
