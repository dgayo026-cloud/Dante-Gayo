/** Lo elegido en Competiciones vive en la dirección: al recargar, volver atrás o pegar el enlace se ve el mismo grupo. */
import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import type { CatalogEntry, CatalogFilterQuery } from '@/api/types'

/** En orden: cada nivel depende de los anteriores. */
const PARAM = { season: 'temporada', branch: 'rama', discipline: 'disciplina', competition: 'competicion', category: 'categoria', division: 'division', group_id: 'grupo' } as const satisfies Record<keyof CatalogFilterQuery, string>
export type Level = keyof typeof PARAM
const LEVELS = Object.keys(PARAM) as Level[]
const SEARCH = 'buscar', MATCHDAY = 'jornada'

export function readCatalog(p: URLSearchParams): CatalogFilterQuery {
  const out: CatalogFilterQuery = {}
  for (const k of LEVELS) { const v = p.get(PARAM[k]); if (v) out[k] = v }
  return out
}
/** Cambiar un nivel quita los que dependían de él: sus opciones ya son otras. */
export function withLevel(old: URLSearchParams, level: Level, value: string): URLSearchParams {
  const p = new URLSearchParams(old)
  for (const k of LEVELS.slice(LEVELS.indexOf(level))) p.delete(PARAM[k])
  p.delete(MATCHDAY)
  if (value) p.set(PARAM[level], value)
  if (level === 'group_id' && value) p.delete(SEARCH)     // quien elige un grupo quiere verlo, no seguir en la lista de resultados
  return p
}
export function withSearch(old: URLSearchParams, text: string): URLSearchParams {
  const p = new URLSearchParams(old)
  for (const name of [SEARCH, PARAM.group_id, MATCHDAY]) p.delete(name)
  if (text.trim()) p.set(SEARCH, text.trim())
  return p
}
/** El grupo de un equipo, con todos sus niveles puestos. */
export function groupAddress(e: Pick<CatalogEntry, 'season' | 'branch' | 'discipline' | 'competition' | 'category' | 'division' | 'group_id'>): string {
  const p = new URLSearchParams()
  for (const k of LEVELS) if (e[k]) p.set(PARAM[k], e[k])
  return `/equipos/competiciones?${p}`
}
export const searchAddress = (text: string) => `/equipos/competiciones?${withSearch(new URLSearchParams(), text)}`

export function useCatalogAddress() {
  const [params, setParams] = useSearchParams()
  const text = params.toString(), filters = useMemo(() => readCatalog(new URLSearchParams(text)), [text])
  const set = (fn: (p: URLSearchParams) => URLSearchParams) => setParams(fn, { replace: true })
  return {
    filters, search: params.get(SEARCH) ?? '', matchday: params.get(MATCHDAY), active: LEVELS.some((k) => filters[k]),
    setLevel: (level: Level, value: string) => set((p) => withLevel(p, level, value)),
    setSearch: (value: string) => set((p) => withSearch(p, value)),
    setMatchday: (value: string) => set((old) => { const p = new URLSearchParams(old); p.set(MATCHDAY, value); return p }),
    clear: () => set((p) => withSearch(withLevel(p, 'season', ''), '')),
    /** Tras importar: lo que acaba de entrar, a la vista. */
    show: (f: CatalogFilterQuery) => set(() => { const p = new URLSearchParams(); for (const k of LEVELS) if (f[k]) p.set(PARAM[k], f[k]); return p }),
  }
}
