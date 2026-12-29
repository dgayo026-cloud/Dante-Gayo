// Rutas que se ofrecen al jugador. El buscador propone y la previsión lo comprueba con la orden puesta: así una ruta que
// se bloquea de frente con otro tren, o que deja a otro sin paso, no se ofrece como buena.
import {
  count, forecast, idleOrder, lastWayBack, orderKey, planRoutes, toLegs, tripTrouble,
  type Forecast, type Id, type Leg, type Order, type RouteFailure, type RouteOption, type StopMode,
} from '../engine/index.ts'
import type { Session } from '../game/session.ts'
import { stationName, trackName, trainName, troubleText } from '../text/es.ts'

export interface Choice extends RouteOption {
  key: string
  /** La previsión la da por buena y no estropea la ruta de nadie. */
  fine: boolean
  /** Lo que falla, en una frase corta. */
  note: string | null
  /** Llevaría gente y, al ritmo de ahora, desde allí ya no le da tiempo a volver a un refugio. */
  oneWay: boolean
}
export type Choices = { ok: true; options: Choice[] } | { ok: false; failure: RouteFailure }

export const routeKey = (legs: readonly { track: Id }[]): string => legs.map(l => l.track).join('/')

interface Memo { version: number; bases: Map<Id, { rest: Order[]; f: Forecast; broken: ReadonlySet<Id> }>; plans: Map<string, Choices> }
const memo = new WeakMap<Session, Memo>()
/** Lo ya calculado para la cola actual. La ficha del tren, la de la estación y el plano preguntan por lo mismo. */
function memoOf(session: Session): Memo {
  let m = memo.get(session)
  if (m?.version !== session.version) memo.set(session, m = { version: session.version, bases: new Map(), plans: new Map() })
  return m!
}

/** La cola sin la ruta de este tren, y lo que pasaría con él quieto. */
function baseOf(session: Session, train: Id) {
  const { bases } = memoOf(session), known = bases.get(train)
  if (known) return known
  const t = session.state.trains[train]!
  const rest = session.queue.filter(o => orderKey(o) !== `ruta:${train}` && o.type !== 'fin')
  const f = forecast(session.board, session.state, t.route.length ? [...rest, idleOrder(t)] : rest)
  const base = { rest, f, broken: new Set(session.board.trains.filter(d => d.id !== train && tripTrouble(f, d.id)).map(d => d.id)) }
  bases.set(train, base)
  return base
}

/** Formas de llevar un tren a una estación, pasando antes por `via`. La primera es la que se pone al elegir el destino. */
export function choices(session: Session, train: Id, to: Id, via: readonly Id[] = [], here: StopMode = 'para'): Choices {
  const { plans } = memoOf(session), id = [train, here, ...via, to].join('>'), known = plans.get(id)
  if (known) return known
  const b = session.board, s = session.state, { rest, f, broken } = baseOf(session, train)
  const plan = planRoutes(b, s, f, train, to, via)
  const out: Choices = !plan.ok ? plan : { ok: true, options: plan.options.map(o => {
    const after = forecast(b, s, [...rest, { type: 'ruta', train, legs: toLegs(o.legs), here }])
    const own = tripTrouble(after, train), risk = o.legs.find(l => l.risk)
    const hurt = b.trains.filter(d => d.id !== train && !broken.has(d.id) && tripTrouble(after, d.id)).map(d => d.name)
    const arrive = after.steps.flatMap(x => x.moves.filter(m => m.train === train && m.arrived).map(() => x.turn)).at(-1) ?? o.arrive
    const note = risk ? `${trackName(b, risk.track)} se corta antes de que pase`
      : own ? (own.by ? `Se queda esperando a ${trainName(b, own.by)}` : own.reason === 'plazo' ? 'No llega antes de que acabe la misión' : troubleText(b, own, o.legs[Math.max(0, own.leg)]?.from ?? to, s.turn + f.horizon).replace(/\.$/, ''))
        : o.trouble === 'anden' ? 'Hay un andén lleno en el camino y no se despeja a tiempo'
          : o.trouble === 'inundada' ? `${stationName(b, to)} ya estará bajo el agua al llegar`
            : hurt.length ? `Deja sin paso a ${hurt.join(' y ')}` : null
    const load = count(s.waiting[to] ?? []) + count(s.trains[train]!.onboard), stop = b.station.get(to)!
    const oneWay = !note && !stop.refuge && load > 0 && lastWayBack(b, after, b.train.get(train)!.cls, to, arrive, arrive + 1) === null
    return { ...o, key: routeKey(o.legs), note, oneWay, fine: !note, ...(own ? {} : { arrive, turns: arrive - s.turn }) }
  }) }
  // Primero lo que funciona; el resto conserva el orden del buscador.
  if (out.ok) out.options.sort((p, q) => Number(q.fine) - Number(p.fine))
  plans.set(id, out)
  return out
}

/** Paradas que pidió el jugador antes de la última. Si no constan, porque la partida viene de un guardado, se cuentan los
 *  refugios del camino y las estaciones por las que se pasa dos veces. */
export function stopsBefore(session: Session, legs: readonly Leg[], asked: readonly Id[] | undefined): Id[] {
  const last = legs.at(-1)?.to
  const want = asked && asked.at(-1) === last ? asked.slice(0, -1)
    : legs.slice(0, -1).filter(l => session.board.station.get(l.to)?.refuge || legs.filter(o => o.to === l.to).length > 1).map(l => l.to)
  // Solo valen las que siguen por delante, en su orden.
  let at = 0
  return want.filter(st => { const i = legs.findIndex((l, k) => k >= at && k < legs.length - 1 && l.to === st); if (i < 0) return false; at = i + 1; return true })
}
/** Estaciones de la ruta actual hasta la última parada pedida: ese trecho se respeta tal como está. */
export function headOf(legs: readonly Leg[], stops: readonly Id[]): Id[] {
  let at = 0
  for (const st of stops) at = legs.findIndex((l, k) => k >= at && l.to === st) + 1
  return legs.slice(0, at).map(l => l.to)
}
/** Una ruta nueva con las paradas que ya estaban elegidas en la anterior, mientras el camino sea el mismo. */
export function keepModes(option: RouteOption, before: readonly Leg[]): Leg[] {
  const legs = toLegs(option.legs)
  for (let i = 0; i < legs.length && legs[i]!.track === before[i]?.track; i++) legs[i] = before[i]!
  return legs
}
