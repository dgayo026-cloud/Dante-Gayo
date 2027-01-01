/**
 * Los filtros de temporada viven en la dirección: al recargar, volver atrás o pegar el enlace se ve lo mismo. Son los mismos en la ficha,
 * el equipo, el comparador y la exportación, y quien filtra es siempre el servidor.
 */
import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import type { SeasonFilters } from '@/api/types'
import { ROLES } from '@/features/library/roles'

/** Los nombres salen en la dirección. `partido`, `rol`, `rival` y `sede` son los de los enlaces de la versión anterior. */
const PARAM = {
  season: 'temporada', competition: 'competicion', group: 'grupo', kind: 'tipo', venue: 'sede', rival_id: 'rival', team_id: 'equipo',
  from: 'desde', to: 'hasta', role: 'rol', part: 'parte', format: 'formato', match_id: 'partido',
} as const satisfies Record<keyof SeasonFilters, string>
const KEYS = Object.keys(PARAM) as (keyof SeasonFilters)[]
/** Lo que no es ninguna de las opciones se ignora: el servidor rechazaría la consulta entera. */
const ALLOWED: Partial<Record<keyof SeasonFilters, readonly string[]>> = { kind: ['league', 'cup', 'friendly'], venue: ['home', 'away'], role: ROLES, part: ['H1', 'H2', 'ET1', 'ET2', 'PENS', 'Q', 'BLOCK'], format: ['F11', 'F7', 'sala', 'custom'] }
/** Al teclear un año, el campo pasa por 0002, 0020 y 0202: ninguno es la fecha que se quiere. */
export const isDate = (v: string) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const valid = (key: keyof SeasonFilters, v: string) => !!v && (ALLOWED[key]?.includes(v) ?? true) && ((key !== 'from' && key !== 'to') || isDate(v))

export function readSeasonFilters(params: URLSearchParams): SeasonFilters {
  const out: Record<string, string | string[]> = {}
  for (const key of KEYS) {
    const values = params.getAll(PARAM[key]).filter((v) => valid(key, v))
    if (values.length) out[key] = key === 'match_id' ? [...new Set(values)] : values[0]
  }
  return out as SeasonFilters
}
/** Conserva los demás parámetros de la página. */
export function writeSeasonFilters(params: URLSearchParams, filters: SeasonFilters): URLSearchParams {
  const p = new URLSearchParams(params)
  for (const key of KEYS) {
    p.delete(PARAM[key])
    for (const v of [filters[key] ?? []].flat()) if (v) p.append(PARAM[key], v)
  }
  return p
}
/** Otra temporada deja sin sentido la competición, el grupo y los partidos sueltos de la anterior; otra competición, su grupo. */
function patched(old: SeasonFilters, patch: Partial<SeasonFilters>): SeasonFilters {
  const dependents: Partial<SeasonFilters> = 'season' in patch ? { competition: undefined, group: undefined, match_id: undefined } : 'competition' in patch ? { group: undefined } : {}
  return { ...old, ...dependents, ...patch }
}
export const countFilters = (f: SeasonFilters): number => KEYS.filter((k) => f[k]?.length).length

/** De un equipo son todos sus partidos, los juegue quien los juegue: el rol de una persona y «con qué equipo» no se le aplican. */
export const forTeam = ({ team_id: _team, role: _role, ...rest }: SeasonFilters): SeasonFilters => rest
/** «?temporada=…» para enlazar a otra pantalla con lo mismo elegido. */
export const seasonQuery = (filters: SeasonFilters): string => { const s = writeSeasonFilters(new URLSearchParams(), filters).toString(); return s && `?${s}` }

export function useSeasonFilters(): { filters: SeasonFilters; setFilters: (patch: Partial<SeasonFilters>) => void; clear: () => void; active: boolean } {
  const [params, setParams] = useSearchParams()
  const text = params.toString(), filters = useMemo(() => readSeasonFilters(new URLSearchParams(text)), [text])
  return {
    filters, active: countFilters(filters) > 0,
    setFilters: (patch) => setParams((old) => writeSeasonFilters(old, patched(readSeasonFilters(old), patch)), { replace: true }),
    clear: () => setParams((old) => writeSeasonFilters(old, {}), { replace: true }),
  }
}
