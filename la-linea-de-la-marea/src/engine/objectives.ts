// Objetivos, recuento de personas y puntuación.
import type { Board } from './board.ts'
import { SCORE } from './constants.ts'
import { stationFlooded, trainStatus } from './network.ts'
import { rescued } from './orders.ts'
import { count } from './state.ts'
import type { GameState, Group, Id, SecondaryDef } from './types.ts'

/** Dónde está cada persona. `total` es siempre la suma de las demás menos `pending`. */
export interface Balance {
  initial: number
  entered: number
  sheltered: number
  aboard: number
  aboardStalled: number
  waiting: number
  isolated: number
  /** Suma de refugiadas + a bordo + en andén + aisladas. */
  total: number
  /** Llegadas previstas que aún no han ocurrido. */
  pending: number
}

export const initialPeople = (b: Board): number =>
  b.stations.reduce((n, st) => n + (st.refuge ? 0 : st.waiting.reduce((m, g) => m + g.n, 0)), 0)
  + b.trains.reduce((n, t) => n + (t.onboard ?? []).reduce((m, g) => m + g.n, 0), 0)

/** Llegadas por suceso que aún no han ocurrido. Una falsa alarma ya resuelta no cuenta: esa gente nunca existió. */
const toCome = (b: Board, s: GameState, station?: Id): number =>
  b.events.reduce((n, e) => n + (e.type === 'personas' && e.turn > s.turn && e.turn <= b.scenario.turns && (!station || e.station === station) ? e.n : 0), 0)

export function balance(b: Board, s: GameState): Balance {
  let aboard = 0, aboardStalled = 0, waiting = 0, isolated = 0
  for (const t of b.trains) {
    const n = count(s.trains[t.id]!.onboard)
    if (trainStatus(b, s, t.id).kind === 'varado') aboardStalled += n; else aboard += n
  }
  for (const id in s.waiting) { const n = count(s.waiting[id]!); if (s.isolated.includes(id)) isolated += n; else waiting += n }
  const sheltered = rescued(s)
  const pending = s.phase === 'terminada' ? 0 : toCome(b, s)
  return { initial: initialPeople(b), entered: s.entered, sheltered, aboard, aboardStalled, waiting, isolated, total: sheltered + aboard + aboardStalled + waiting + isolated, pending }
}

/** Queda alguien por recoger, a bordo o por llegar. */
export function anyoneLeft(b: Board, s: GameState): boolean {
  for (const id in s.waiting) if (s.waiting[id]!.length) return true
  for (const id in s.trains) if (s.trains[id]!.onboard.length) return true
  return b.events.some(e => e.type === 'personas' && e.turn > s.turn && e.turn <= b.scenario.turns)
}

export type SecondaryStatus = 'cumplido' | 'pendiente' | 'perdido'

/** Cómo va un objetivo secundario. Con la misión terminada nunca devuelve «pendiente». */
export function secondaryStatus(b: Board, s: GameState, o: SecondaryDef): SecondaryStatus {
  const over = s.phase === 'terminada'
  const atEnd = (ok: boolean): SecondaryStatus => (over ? (ok ? 'cumplido' : 'perdido') : 'pendiente')
  switch (o.type) {
    case 'trenes-fuera': {
      const inside = b.trains.some(t => {
        const p = s.trains[t.id]!.place
        return p.kind === 'station' ? o.stations.includes(p.station) : o.tracks.includes(p.track)
      })
      return atEnd(!inside)
    }
    case 'espera-maxima': {
      if (b.trains.some(t => s.trains[t.id]!.waited >= o.turns)) return 'perdido'
      return atEnd(true)
    }
    case 'grupo-en-refugio': {
      const n = (s.sheltered[o.refuge] ?? []).reduce((m, g) => m + (g.kind === 'prioritario' ? g.n : 0), 0)
      return n >= o.n ? 'cumplido' : atEnd(false)
    }
    case 'estacion-seca': return s.stats.everFlooded.includes(o.station) ? 'perdido' : atEnd(true)
    case 'entrega-en-cesion': return s.stats.bestCessionDelivery >= o.n ? 'cumplido' : atEnd(false)
    case 'flota-a-salvo':
      return atEnd(b.trains.every(t => {
        const p = s.trains[t.id]!.place
        return p.kind === 'station' ? !stationFlooded(b, s, p.station) : trainStatus(b, s, t.id).kind !== 'varado'
      }))
    case 'evacuar-origen': {
      const { here, safe } = originTally(b, s, o.station)
      return here > 0 && safe >= here ? 'cumplido' : atEnd(false)
    }
    case 'pocas-intervenciones': return s.stats.fieldOrders > o.n ? 'perdido' : atEnd(true)
  }
}

/** Personas de una estación que ha habido o habrá, y cuántas están en un refugio. */
export function originTally(b: Board, s: GameState, station: Id): { here: number; safe: number } {
  const from = (groups: readonly Group[]) => count(groups.filter(g => g.origin === station))
  let here = toCome(b, s, station), safe = 0
  for (const id in s.waiting) here += from(s.waiting[id]!)
  for (const id in s.trains) here += from(s.trains[id]!.onboard)
  for (const id in s.sheltered) safe += from(s.sheltered[id]!)
  return { here: here + safe, safe }
}

/** Personas a salvo que valen una señal más: un quinto por encima del objetivo, o casi todas si no hay tantas. */
export const outstanding = (b: Board, s: GameState): number =>
  Math.max(b.scenario.objective, Math.min(b.refuges.reduce((n, r) => n + r.refuge!.capacity, 0), Math.ceil(b.scenario.objective * 1.2), Math.floor((initialPeople(b) + s.entered + toCome(b, s)) * 0.95)))

export interface Score {
  people: number
  secondary: { id: Id; done: boolean; points: number }[]
  turnsLeft: number
  total: number
  /** 0 = objetivo no cumplido; 1 a 3 señales encendidas. */
  signals: 0 | 1 | 2 | 3
}

export function score(b: Board, s: GameState): Score {
  const safe = rescued(s), win = safe >= b.scenario.objective
  const secondary = b.scenario.secondary.map(o => {
    const done = secondaryStatus(b, s, o) === 'cumplido'
    return { id: o.id, done, points: done ? SCORE.secondary : 0 }
  })
  const people = safe * SCORE.person
  const turnsLeft = win && s.phase === 'terminada' ? (b.scenario.turns - s.turn) * SCORE.turnLeft : 0
  const extras = secondary.every(x => x.done), many = safe >= outstanding(b, s)
  const signals = !win ? 0 : extras && many ? 3 : extras || many ? 2 : 1
  return { people, secondary, turnsLeft, total: people + secondary.reduce((n, x) => n + x.points, 0) + turnsLeft, signals }
}
