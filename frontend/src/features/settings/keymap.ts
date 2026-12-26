import { resolveBindings, type Scope, type ShortcutDef } from '@/features/editor/shortcuts'

export type Keymap = Record<string, string>
const SCOPES: Scope[] = ['editor', 'revision', 'recibir']

export const keyOf = (def: ShortcutDef, map: Keymap) => map[def.id] ?? def.key
/** Otras acciones que ya usan esa tecla en alguna pantalla compartida. En pantallas distintas la tecla puede repetirse. */
export const usedBy = (defs: ShortcutDef[], map: Keymap, id: string, key: string): ShortcutDef[] => {
  const own = defs.find((d) => d.id === id)
  return key ? defs.filter((d) => d.id !== id && keyOf(d, map) === key && d.scopes.some((s) => own?.scopes.includes(s))) : []
}
/** Asigna la tecla y se la quita a quien la tuviera. Lo que coincide con lo de fábrica no se guarda. */
export function assign(defs: ShortcutDef[], map: Keymap, id: string, key: string): Keymap {
  const next = { ...map }
  for (const d of usedBy(defs, map, id, key)) next[d.id] = ''
  if (defs.find((d) => d.id === id)?.key === key) delete next[id]
  else next[id] = key
  return next
}
/** Acciones que se han quedado sin efecto porque otra se lleva su tecla. */
export const clashes = (defs: ShortcutDef[], map: Keymap): Set<string> =>
  new Set(SCOPES.flatMap((s) => resolveBindings(defs, map, s).conflicts.flatMap((c) => [c.winner, ...c.losers])))
