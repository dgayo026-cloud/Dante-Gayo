// Previsión: el mismo motor sobre una copia. No cambia la partida ni gasta su azar.
//
// Solo sabe lo que ya se ha anunciado. Lo seguro se simula; lo que depende de una probabilidad se cuenta aparte.
import { compile, type Board } from './board.ts'
import { applyOrders, validateOrders } from './orders.ts'
import { cloneState } from './state.ts'
import { sectorPowered, stationFlooded, trackFlooded } from './network.ts'
import { resolveTurn } from './turn.ts'
import type { EventDef, GameEvent, GameState, HoldReason, Id, Order, OrderIssue, Scenario, TrainMove } from './types.ts'

export interface ForecastStep { turn: number; state: GameState; events: GameEvent[]; moves: TrainMove[] }

export interface Forecast {
  /** Si la cola no se puede aplicar, por qué. En ese caso se simula sin órdenes. */
  issues: OrderIssue[]
  /** steps[0] es el próximo turno con las órdenes en cola; los demás, sin tocar nada más. */
  steps: ForecastStep[]
  /** Estado que rige durante el movimiento de cada turno: con la cola ya aplicada y los trenes aún sin mover. */
  during: GameState[]
  /** Turnos con previsión fiable. Más allá solo se conocen los tiempos de viaje. */
  horizon: number
  /** Sucesos ya anunciados y seguros. */
  known: EventDef[]
  /** Sucesos anunciados que pueden no ocurrir. No están en `steps`. */
  uncertain: EventDef[]
  /** Turno al final del cual se corta cada tramo, dentro del horizonte. */
  cutAt: Record<Id, number>
  floodAt: Record<Id, number>
  /** Turno al final del cual cada sector se queda sin corriente, dentro del horizonte. */
  darkAt: Record<Id, number>
}

/** Sucesos que el puesto de control ya conoce al planificar. */
export const announced = (b: Board, s: GameState): EventDef[] =>
  b.events.filter(e => e.turn > s.turn && e.turn <= b.scenario.turns && e.turn - s.turn <= e.notice)
    .sort((p, q) => p.turn - q.turn || (p.id < q.id ? -1 : 1))

/** `span` son los turnos que se simulan; por defecto, lo que queda de misión. */
export function forecast(source: Scenario | Board, state: GameState, orders: readonly Order[], span?: number): Forecast {
  const b = 'scenario' in source ? source : compile(source)
  const heard = announced(b, state)
  const known = heard.filter(e => e.chance === undefined || e.chance >= 100)
  const uncertain = heard.filter(e => e.chance !== undefined && e.chance < 100)
  const issues = validateOrders(b, state, orders)
  const queue = issues.length ? [] : orders
  const horizon = Math.min(b.scenario.horizon, b.scenario.turns - state.turn)
  const n = Math.max(1, Math.min(span ?? b.scenario.turns - state.turn, b.scenario.turns - state.turn))

  const steps: ForecastStep[] = []
  const during: GameState[] = []
  const cutAt: Forecast['cutAt'] = {}, floodAt: Forecast['floodAt'] = {}, darkAt: Forecast['darkAt'] = {}
  let s = state
  for (let i = 0; i < n && s.phase === 'jugando'; i++) {
    const now = cloneState(s)
    for (const g of b.gates) if (now.gates[g.id] === 'cerrando') now.gates[g.id] = 'cerrada'
    const list = i === 0 ? queue : []
    applyOrders(b, now, list, () => {})
    during.push(now)
    const r = resolveTurn(b, s, list, { events: known })
    if (!r.ok) break
    steps.push({ turn: s.turn + 1, state: r.state, events: r.events, moves: r.moves })
    if (i < horizon) {
      for (const t of b.tracks) if (!trackFlooded(b, s, t.id) && trackFlooded(b, r.state, t.id)) cutAt[t.id] ??= r.state.turn
      for (const t of b.stations) if (!stationFlooded(b, s, t.id) && stationFlooded(b, r.state, t.id)) floodAt[t.id] ??= r.state.turn
      for (const x of b.sectors) if (sectorPowered(b, now, x.id) && !sectorPowered(b, r.state, x.id)) darkAt[x.id] ??= r.state.turn
    }
    s = r.state
  }
  return { issues, steps, during, horizon, known, uncertain, cutAt, floodAt, darkAt }
}

export type Danger = 'segura' | 'riesgo' | 'cortada'

/** Los tres estados de peligro del mapa: cortada ahora, en riesgo (dos turnos o un nivel de margen) o segura. */
export function trackDanger(b: Board, s: GameState, f: Forecast | null, id: Id): Danger {
  const t = b.track.get(id)!
  const margin = t.cota - (s.levels[t.zone] ?? 0)
  if (margin <= 0) return 'cortada'
  const cut = f?.cutAt[id]
  return margin === 1 || (cut !== undefined && cut - s.turn <= 2) ? 'riesgo' : 'segura'
}
export function stationDanger(b: Board, s: GameState, f: Forecast | null, id: Id): Danger {
  const t = b.station.get(id)!
  const margin = t.cota - (s.levels[t.zone] ?? 0)
  if (margin <= 0) return 'cortada'
  const cut = f?.floodAt[id]
  return margin === 1 || (cut !== undefined && cut - s.turn <= 2) ? 'riesgo' : 'segura'
}

export interface Arrival { station: Id; turn: number }
/** Paradas que hará un tren según la previsión, con el turno de llegada de cada una. */
export function arrivals(f: Forecast, train: Id): Arrival[] {
  return f.steps.flatMap(x => x.moves.filter(m => m.train === train && m.arrived).map(m => ({ station: m.to, turn: x.turn })))
}

/** Por qué no se cumple una ruta: hasta qué tramo llega el tren y qué lo detiene desde entonces. */
export interface Trouble { leg: number; turn: number; reason: HoldReason | 'plazo'; by?: Id }
/** Null si, según la previsión, el tren recorre todos los tramos que le quedan. */
export function tripTrouble(f: Forecast, train: Id): Trouble | null {
  const last = f.steps.at(-1)?.state.trains[train]
  if (!last || (last.place.kind === 'station' && !last.route.length)) return null
  // Cuenta el motivo con el que empezó la espera que ya no se acaba: el agua que llega después no es la causa.
  let turn = f.steps.at(-1)!.turn, hold = last.hold
  for (const x of [...f.steps].reverse()) {
    const h = x.state.trains[train]!.hold
    if (!h) break
    turn = x.turn
    hold = h
  }
  const leg = arrivals(f, train).length - (f.during[0]?.trains[train]?.place.kind === 'track' ? 1 : 0)
  return hold ? { leg, turn, reason: hold.reason, ...(hold.by ? { by: hold.by } : {}) } : { leg, turn: f.steps.at(-1)!.turn, reason: 'plazo' }
}
