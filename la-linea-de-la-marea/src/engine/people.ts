// Embarque y desembarque. Primero bajan todos y después suben, así un transbordo se completa en el mismo turno.
import { must, type Board } from './board.ts'
import { CLASSES } from './constants.ts'
import { comparePriority } from './movement.ts'
import { canOpenDoors, stationFlooded } from './network.ts'
import { count, countKind } from './state.ts'
import type { GameEvent, GameState, Group } from './types.ts'

type Emit = (e: Omit<GameEvent, 'turn'>) => void

/** Pasa hasta `max` personas de una lista a otra, en orden. Devuelve cuántas han pasado. */
export function transfer(from: Group[], to: Group[], max: number, only?: Group['kind']): number {
  let moved = 0
  for (const g of from) {
    if (moved >= max) break
    if (only && g.kind !== only) continue
    const n = Math.min(g.n, max - moved)
    if (n <= 0) continue
    g.n -= n
    moved += n
    const same = to.find(x => x.id === g.id)
    if (same) same.n += n
    else to.push({ ...g, n })
  }
  for (let i = from.length - 1; i >= 0; i--) if (from[i]!.n === 0) from.splice(i, 1)
  return moved
}

export function exchange(b: Board, s: GameState, emit: Emit, cessionActive: boolean): void {
  const here = b.trains.map(d => s.trains[d.id]!).filter(t => t.place.kind === 'station').sort((p, q) => comparePriority(b, p, q))
  const open = here.filter(t => {
    const st = must(b.station, (t.place as { station: string }).station), cls = must(b.train, t.id).cls
    if (t.mode === 'pasa') return false
    const useful = st.refuge ? t.onboard.length > 0 : (s.waiting[st.id]!.length > 0 || t.mode === 'deja')
    if (stationFlooded(b, s, st.id)) { if (useful) emit({ type: 'sin-puertas', sev: 'aviso', train: t.id, station: st.id, reason: 'inundada' }); return false }
    if (!canOpenDoors(st, cls)) { if (useful) emit({ type: 'sin-puertas', sev: 'aviso', train: t.id, station: st.id, reason: 'anden-corto' }); return false }
    return true
  })
  const at = (t: (typeof open)[number]) => must(b.station, (t.place as { station: string }).station)

  for (const t of open) {
    const st = at(t)
    if (st.refuge) {
      if (!t.onboard.length) continue
      const inside = s.sheltered[st.id]!, room = st.refuge.capacity - count(inside)
      const only = t.mode === 'prioritario' ? 'prioritario' as const : undefined
      const wanted = only ? t.onboard.reduce((n, g) => n + (g.kind === only ? g.n : 0), 0) : count(t.onboard)
      const before = countKind(t.onboard, 'prioritario'), n = transfer(t.onboard, inside, Math.max(0, room), only)
      if (n > 0) {
        emit({ type: 'baja', sev: 'bueno', train: t.id, station: st.id, n, first: before - countKind(t.onboard, 'prioritario') || undefined, left: wanted - n })
        if (cessionActive) s.stats.bestCessionDelivery = Math.max(s.stats.bestCessionDelivery, n)
      }
      if (wanted > n) emit({ type: 'refugio-lleno', sev: 'aviso', train: t.id, station: st.id, n: wanted - n })
    } else if (t.mode === 'deja' && st.transfer && t.onboard.length) {
      const platform = s.waiting[st.id]!
      const n = transfer(t.onboard, platform, Math.max(0, st.platform - count(platform)))
      if (n > 0) emit({ type: 'transbordo', sev: 'info', train: t.id, station: st.id, n, left: count(t.onboard) })
    }
  }
  for (const t of open) {
    const st = at(t)
    if (st.refuge || t.mode === 'deja') continue
    const platform = s.waiting[st.id]!
    const room = CLASSES[must(b.train, t.id).cls].capacity - count(t.onboard)
    const before = countKind(platform, 'prioritario'), n = transfer(platform, t.onboard, room, t.mode === 'prioritario' ? 'prioritario' : undefined)
    if (n > 0) emit({ type: 'sube', sev: 'bueno', train: t.id, station: st.id, n, first: before - countKind(platform, 'prioritario') || undefined, left: count(platform) })
  }
}
