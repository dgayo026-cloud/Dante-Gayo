// Agua: niveles enteros por zona. Todo se calcula sobre la foto del turno anterior, así que el orden de los datos no influye.
import type { Board } from './board.ts'
import { level, sectorPowered } from './network.ts'
import type { GameState, Id, WaterFlow } from './types.ts'

/** Un paso está abierto si ninguna de sus compuertas está cerrada. Una compuerta «cerrando» aún deja pasar agua. */
export const linkOpen = (b: Board, s: GameState, link: Id): boolean =>
  !(b.gatesOfLink.get(link) ?? []).some(g => s.gates[g.id] === 'cerrada')

/** Lo que entra desde fuera en este turno (los turnos se cuentan desde 1). */
export const sourceInflow = (b: Board, s: GameState, sourceId: Id, turn: number): number => {
  const src = b.source.get(sourceId)!
  return turn % src.every === 0 ? s.flows[sourceId] ?? 0 : 0
}

export const pumpRunning = (b: Board, s: GameState, id: Id): boolean => {
  const p = b.pump.get(id)!
  return (s.pumps[id]?.left ?? 0) > 0 && (!p.sector || sectorPowered(b, s, p.sector))
}

/** Avanza el agua un turno. `surge` es la suma de oleadas de este turno. Modifica `s.levels` y la autonomía de las bombas. */
export function stepWater(b: Board, s: GameState, turn: number, surge: number): { flows: WaterFlow[]; stopped: Id[] } {
  const before = { ...s.levels }
  const delta: Record<Id, number> = {}
  for (const z of b.zones) delta[z.id] = surge * z.exposure
  for (const src of b.sources) delta[src.zone] = (delta[src.zone] ?? 0) + sourceInflow(b, s, src.id, turn)

  const flows: WaterFlow[] = []
  const given: Record<Id, number> = {}, got: Record<Id, number> = {}
  for (const k of b.links) {
    if (!linkOpen(b, s, k.id)) continue
    const la = before[k.a] ?? 0, lb = before[k.b] ?? 0
    const [from, to, hi, lo] = la >= lb ? [k.a, k.b, la, lb] : [k.b, k.a, lb, la]
    if (hi <= k.sill) continue
    // Nunca se iguala más allá del punto medio ni sale más agua de la que había. Cuenta lo que ya ha entrado por otros pasos:
    // si no, dos zonas unidas por varios se pasarían el agua de una a otra cada turno sin asentarse.
    const n = Math.min(k.rate, Math.floor((hi - lo - (got[to] ?? 0)) / 2), hi - (given[from] ?? 0))
    if (n <= 0) continue
    given[from] = (given[from] ?? 0) + n
    got[to] = (got[to] ?? 0) + n
    delta[from]! -= n
    delta[to]! += n
    flows.push({ link: k.id, from, to, n })
  }

  const stopped: Id[] = []
  for (const p of b.pumps) {
    if (!pumpRunning(b, s, p.id)) continue
    delta[p.zone]! -= p.rate
    const st = s.pumps[p.id]!
    st.left -= 1
    if (st.left === 0) stopped.push(p.id)
  }
  for (const z of b.zones) s.levels[z.id] = Math.max(0, level(s, z.id) + delta[z.id]!)
  return { flows, stopped }
}
