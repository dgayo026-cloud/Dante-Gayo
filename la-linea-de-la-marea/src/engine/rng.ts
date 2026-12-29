// Azar reproducible. El motor nunca usa Math.random ni la hora: el estado del generador viaja en la partida.
//
// hashSeed: FNV-1a de 32 bits sobre los códigos UTF-16 del texto.
// nextRandom: mulberry32 (Tommy Ettinger, dominio público). Un entero de 32 bits de estado, un número en [0, 1).

export function hashSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function nextRandom(state: number): { value: number; state: number } {
  const s = (state + 0x6d2b79f5) >>> 0
  let t = s
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: s }
}

/** Generador con estado propio, para construir escenarios. No se usa dentro de un turno. */
export class Rng {
  private s: number
  constructor(seed: string | number) { this.s = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed) }
  next(): number { const r = nextRandom(this.s); this.s = r.state; return r.value }
  /** Entero entre min y max, ambos incluidos. */
  int(min: number, max: number): number { return min + Math.floor(this.next() * (max - min + 1)) }
  chance(percent: number): boolean { return this.next() * 100 < percent }
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('pick: lista vacía')
    return items[Math.floor(this.next() * items.length)] as T
  }
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j] as T, out[i] as T]
    }
    return out
  }
}
