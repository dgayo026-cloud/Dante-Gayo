import { must, type Board } from './board.ts'
import { classAllowed, sectorAlive, sectorPowered, trainsOn } from './network.ts'
import { count } from './state.ts'
import type { GameEvent, GameState, Id, Order, OrderIssue, TrainState } from './types.ts'

export const isField = (o: Order): boolean => o.type === 'compuerta' || o.type === 'bomba' || o.type === 'cesion'
export const fieldCount = (orders: readonly Order[]): number => orders.reduce((n, o) => n + (isField(o) ? 1 : 0), 0)

/** Dos órdenes con la misma clave se pisan: en la cola solo puede haber una. */
export function orderKey(o: Order): string {
  switch (o.type) {
    case 'ruta': return `ruta:${o.train}`
    case 'compuerta': return `compuerta:${o.gate}`
    case 'bomba': return `bomba:${o.pump}`
    case 'cesion': return `cesion:${o.feeder}`
    case 'fin': return 'fin'
  }
}

/** Estación desde la que empieza cualquier ruta nueva: donde está el tren o a la que llega. */
export const routeOrigin = (t: TrainState): Id => (t.place.kind === 'station' ? t.place.station : t.place.to)

export const rescued = (s: GameState): number => { let n = 0; for (const id in s.sheltered) n += count(s.sheltered[id]!); return n }

/** Comprueba la cola entera contra el estado actual. No modifica nada. */
export function validateOrders(b: Board, s: GameState, orders: readonly Order[]): OrderIssue[] {
  const issues: OrderIssue[] = []
  if (s.phase === 'terminada') return [{ index: -1, code: 'terminada', refs: {} }]
  if (fieldCount(orders) > b.scenario.interventions) issues.push({ index: -1, code: 'presupuesto', refs: {} })
  const seen = new Set<string>()
  const touched = new Set<Id>() // sectores ya comprometidos en una cesión de esta cola
  orders.forEach((o, index) => {
    const add = (code: OrderIssue['code'], refs: OrderIssue['refs']) => issues.push({ index, code, refs })
    const key = orderKey(o)
    if (seen.has(key)) return add('repetida', {})
    seen.add(key)
    switch (o.type) {
      case 'ruta': {
        const def = b.train.get(o.train), t = s.trains[o.train]
        if (!def || !t) return add('no-existe', { train: o.train })
        let here = routeOrigin(t)
        if (o.here === 'deja' && !b.station.get(here)?.transfer) return add('transbordo', { train: o.train, station: here })
        for (const leg of o.legs) {
          const track = b.track.get(leg.track)
          if (!track) return add('no-existe', { train: o.train, track: leg.track })
          if (!((track.a === here && track.b === leg.to) || (track.b === here && track.a === leg.to)))
            return add('ruta-rota', { train: o.train, track: leg.track })
          if (!classAllowed(track, def.cls)) return add('clase', { train: o.train, track: leg.track })
          if (leg.mode === 'deja' && !b.station.get(leg.to)?.transfer) return add('transbordo', { train: o.train, station: leg.to })
          here = leg.to
        }
        return
      }
      case 'compuerta': {
        const g = b.gate.get(o.gate), st = s.gates[o.gate]
        if (!g || !st) return add('no-existe', { gate: o.gate })
        if (o.action === 'abrir') {
          if (!g.reversible) return add('no-reversible', { gate: g.id })
          if (st === 'abierta') return add('ya-abierta', { gate: g.id })
          return
        }
        if (st !== 'abierta') return add('ya-cerrada', { gate: g.id })
        const inside = g.track ? trainsOn(s, g.track)[0] : undefined
        if (inside) return add('tren-dentro', { gate: g.id, train: inside.id, track: g.track! })
        return
      }
      case 'bomba': {
        const p = b.pump.get(o.pump), st = s.pumps[o.pump]
        if (!p || !st) return add('no-existe', { pump: o.pump })
        if (st.left > 0) return add('ya-activa', { pump: p.id })
        if (st.uses <= 0) return add('sin-usos', { pump: p.id })
        // Las cesiones de esta misma cola se aplican antes de que la bomba trabaje: cuentan, para bien y para mal.
        const lent = orders.flatMap(x => (x.type === 'cesion' ? [b.feeder.get(x.feeder)] : []))
        const fed = lent.some(f => f?.to === p.sector), drained = lent.some(f => f?.from === p.sector)
        if (p.sector && (drained || (!fed && !sectorPowered(b, s, p.sector)))) return add('sin-corriente', { pump: p.id, sector: p.sector })
        return
      }
      case 'cesion': {
        const f = b.feeder.get(o.feeder)
        if (!f || !s.feeders[o.feeder]) return add('no-existe', { feeder: o.feeder })
        if (s.feeders[f.id]!.left > 0) return add('ya-activa', { feeder: f.id })
        if (!sectorAlive(b, s, f.from)) return add('sin-corriente', { feeder: f.id, sector: f.from })
        const busy = (x: Id) => touched.has(x) || b.feeders.some(g => s.feeders[g.id]!.left > 0 && (g.from === x || g.to === x))
        if (busy(f.from)) return add('cesion-cruzada', { feeder: f.id, sector: f.from })
        if (busy(f.to)) return add('cesion-cruzada', { feeder: f.id, sector: f.to })
        touched.add(f.from); touched.add(f.to)
        return
      }
      case 'fin':
        if (rescued(s) < b.scenario.objective) add('objetivo-pendiente', {})
    }
  })
  return issues
}

/** Aplica una cola ya validada sobre `s`, que se modifica. Las compuertas mandan sobre las salidas de este turno. */
export function applyOrders(b: Board, s: GameState, orders: readonly Order[], emit: (e: Omit<GameEvent, 'turn'>) => void): void {
  for (const o of orders) {
    switch (o.type) {
      case 'ruta': {
        const t = s.trains[o.train]!
        t.route = [...o.legs]
        t.mode = o.here
        // Dentro de una vía sigue parado o en marcha igual que antes: la orden solo cambia lo que hará al llegar.
        if (t.place.kind === 'station') t.hold = null
        t.since = null
        break
      }
      case 'compuerta': {
        const g = must(b.gate, o.gate)
        s.stats.fieldOrders++
        if (o.action === 'abrir') {
          s.gates[g.id] = 'abierta'
          emit({ type: 'compuerta-abierta', sev: 'info', gate: g.id, track: g.track })
        } else if (g.delay === 0) {
          s.gates[g.id] = 'cerrada'
          emit({ type: 'compuerta-cerrada', sev: 'aviso', gate: g.id, track: g.track })
        } else {
          s.gates[g.id] = 'cerrando'
          emit({ type: 'compuerta-orden', sev: 'info', gate: g.id, track: g.track })
        }
        break
      }
      case 'bomba': {
        const p = must(b.pump, o.pump), st = s.pumps[o.pump]!
        s.stats.fieldOrders++
        st.left = p.duration
        st.uses -= 1
        emit({ type: 'bomba-on', sev: 'bueno', pump: p.id, zone: p.zone, n: p.duration })
        break
      }
      case 'cesion': {
        const f = must(b.feeder, o.feeder)
        s.stats.fieldOrders++
        s.feeders[f.id]!.left = f.duration
        emit({ type: 'cesion-on', sev: 'info', feeder: f.id, sector: f.to, n: f.duration })
        break
      }
      case 'fin': break
    }
  }
}
