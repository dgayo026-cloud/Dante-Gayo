import type { Order } from '../../engine/types.ts'

/** Partidas de referencia de una misión. Las pruebas y `npm run catalogo` las reproducen con el motor. */
export interface ReferenceGames {
  /** Cumple el objetivo. */
  win: { orders: Order[][]; people: number; note: string }
  /** Juega de verdad y no llega: el error que la misión castiga. */
  loss: { orders: Order[][]; people: number; note: string }
  /** Otra manera distinta de ganar, si la hay. */
  other?: { orders: Order[][]; people: number; note: string }
}
