import type { Criteria, CriteriaCard } from '@/api/types'

export type Value = CriteriaCard['default']
export type Overrides = Partial<Criteria>

export const showNumber = (v: number) => String(Number(v.toFixed(4))).replace('.', ',')
export const parseNumber = (s: string): number | null => { const n = Number(s.trim().replace(',', '.')); return s.trim() === '' || Number.isNaN(n) ? null : n }

/** Solo se guarda lo que se aparta del valor de fábrica: así una mejora futura del valor por defecto llega a quien no lo tocó. */
export function withValue(overrides: Overrides, card: CriteriaCard, value: Value): Overrides {
  const { [card.key]: _, ...rest } = overrides
  const same = typeof value === 'number' && typeof card.default === 'number' ? Math.abs(value - card.default) < 1e-9 || showNumber(value) === showNumber(card.default) : value === card.default
  return (same ? rest : { ...rest, [card.key]: value }) as Overrides
}
export const sameOverrides = (a: Overrides, b: Overrides) => {
  const clean = (o: Overrides) => JSON.stringify(Object.entries(o).filter(([k]) => k !== 'version').sort())
  return clean(a) === clean(b)
}
