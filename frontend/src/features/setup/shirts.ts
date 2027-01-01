/** Qué es cada grupo de camisetas antes de confirmarlo. La muestra propone; lo guardado es lo que confirma la persona. */
import type { Shirts } from '@/api/types'
import type { api } from '@/api/client'

export type Side = 'home' | 'away'
export const SIDES: Side[] = ['home', 'away']
export type Role = Side | 'home_keeper' | 'away_keeper' | 'other'
export type Roles = Record<string, Role | null>
export type Example = NonNullable<Parameters<typeof api.confirmShirts>[1]['examples']>[number]
type Group = Shirts['groups'][number]
/** Con menos de dos señalados de cada equipo no hay con qué comparar. */
export const MIN_EXAMPLES = 2
/** Los que admite el servidor. Al pasar de ahí se olvidan los primeros. */
export const MAX_EXAMPLES = 24

export const startRoles = (groups: Group[]): Roles => Object.fromEntries(groups.map((g) => [g.key,
  g.side && g.kind === 'team' ? g.side : g.side && g.kind === 'goalkeeper' ? (`${g.side}_keeper` as const) : g.kind === 'referee' || g.kind === 'other' ? 'other' : null]))

/** Cada sitio es de un solo grupo. Al decir cuál es un equipo, el otro grupo de equipo que quede libre pasa a ser el otro. */
export function assign(roles: Roles, groups: Group[], key: string, role: Role | null): Roles {
  const next: Roles = Object.fromEntries(Object.entries(roles).map(([k, r]) => [k, k === key ? role : r === role && role !== 'other' ? null : r]))
  if (role !== 'home' && role !== 'away') return next
  const rival: Side = role === 'home' ? 'away' : 'home'
  const free = groups.filter((g) => g.kind === 'team' && g.key !== key && !next[g.key])
  return Object.values(next).includes(rival) || free.length !== 1 ? next : { ...next, [free[0].key]: rival }
}

const REVERSED: Partial<Record<Role, Role>> = { home: 'away', away: 'home', home_keeper: 'away_keeper', away_keeper: 'home_keeper' }
export const reversed = (roles: Roles): Roles => Object.fromEntries(Object.entries(roles).map(([k, r]) => [k, r && (REVERSED[r] ?? r)]))

export const sameRoles = (a: Roles, b: Roles) => Object.keys({ ...a, ...b }).every((k) => (a[k] ?? null) === (b[k] ?? null))

/** Lo que se manda: el grupo de cada equipo y el color de su portero. Lo que tenía y ya no tiene va en blanco; lo que nadie ha dicho no va. */
export function confirmation(roles: Roles, groups: Group[], examples: Example[] = []): Parameters<typeof api.confirmShirts>[1] {
  const of = (role: Role) => groups.find((g) => roles[g.key] === role)
  const had = Object.values(startRoles(groups))
  const side = (s: Side) => {
    const shirt = of(s), keeper = of(`${s}_keeper`)
    const said = { ...(shirt ? { group: shirt.key } : had.includes(s) && { shirt: null }), ...(keeper ? { keeper: keeper.hex } : had.includes(`${s}_keeper`) && { keeper: null }) }
    return Object.keys(said).length ? said : undefined
  }
  const home = side('home'), away = side('away')
  return { ...(home && { home }), ...(away && { away }), ...(examples.length && { examples }) }
}
export const enoughExamples = (x: Example[]) => SIDES.every((s) => x.filter((e) => e.side === s).length >= MIN_EXAMPLES)

/** Recorte de una persona en un fotograma, con aire alrededor. `video`: ancho partido por alto; `shape`: lo mismo del hueco en que se enseña. */
export function cropStyle(box: Group['samples'][number]['box'], video: number, shape = 0.6): { backgroundSize: string; backgroundPosition: string } {
  const h = Math.min(1, Math.max(box.h * 1.3, (box.w * 1.3 * video) / shape)), w = Math.min(1, (h * shape) / video)
  const start = (from: number, size: number, part: number) => Math.min(1 - part, Math.max(0, from + size / 2 - part / 2))
  const place = (at: number, part: number) => (part >= 1 ? 0 : (at / (1 - part)) * 100)
  const pct = (n: number) => `${Number(n.toFixed(3))}%`
  return { backgroundSize: `${pct(100 / w)} ${pct(100 / h)}`, backgroundPosition: `${pct(place(start(box.x, box.w, w), w))} ${pct(place(start(box.y, box.h, h), h))}` }
}
