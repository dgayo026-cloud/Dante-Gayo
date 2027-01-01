import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, Match } from '@/api/types'
import { t, type TextKey } from '@/i18n'
import { Button, Input, Select } from '@/ui'

/** Filtros en la dirección de la página: al volver atrás o compartir el enlace siguen ahí. */
const PARAMS = { q: 'q', season: 'temporada', team_id: 'equipo', rival_id: 'rival', player_id: 'jugador', tag: 'etiqueta', status: 'estado', kind: 'tipo' } as const
type FilterKey = keyof typeof PARAMS
export type LibraryFilters = Partial<Record<FilterKey, string>>

export function useLibraryFilters() {
  const [params, setParams] = useSearchParams()
  const filters: LibraryFilters = {}
  for (const [key, name] of Object.entries(PARAMS)) { const v = params.get(name); if (v) filters[key as FilterKey] = v }
  const set = (key: FilterKey, value: string) => setParams((p) => { if (value) p.set(PARAMS[key], value); else p.delete(PARAMS[key]); return p }, { replace: true })
  const clear = () => setParams((p) => { Object.values(PARAMS).forEach((n) => p.delete(n)); return p }, { replace: true })
  return { filters, set, clear, active: Object.keys(filters).length > 0 }
}

export function Filters({ projectId, all, filters, set, clear, active }: { projectId: Id; all: Match[] } & ReturnType<typeof useLibraryFilters>) {
  const teams = useQuery({ queryKey: keys.teams(projectId), queryFn: () => api.teams(projectId) }).data ?? []
  const players = useQuery({ queryKey: keys.players(projectId), queryFn: () => api.players({ project_id: projectId }) }).data ?? []
  const tags = useQuery({ queryKey: ['tags', projectId], queryFn: () => api.tags(projectId) }).data ?? []
  const seasons = [...new Set(all.map((m) => m.season).filter(Boolean))].sort().reverse()
  const pick = (key: FilterKey, label: TextKey, options: { value: string; label: string }[]) => (options.length > 0 || filters[key]) && (
    <Select key={key} aria-label={t(label)} value={filters[key] ?? ''} onChange={(e) => set(key, e.target.value)}>
      <option value="">{t(label)}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  )
  return (
    <div className="lib-filters" role="search">
      <SearchBox value={filters.q ?? ''} onChange={(v) => set('q', v)} />
      <div className="lib-selects">
        {pick('season', 'biblioteca.filtro_temporada', seasons.map((s) => ({ value: s, label: s })))}
        {pick('team_id', 'biblioteca.filtro_equipo', teams.map((x) => ({ value: x.id, label: x.name })))}
        {pick('rival_id', 'biblioteca.filtro_rival', teams.filter((x) => !x.is_own).map((x) => ({ value: x.id, label: x.name })))}
        {pick('player_id', 'biblioteca.filtro_jugador', players.map((x) => ({ value: x.id, label: x.name })))}
        {pick('tag', 'biblioteca.filtro_etiqueta', tags.map((x) => ({ value: x.tag, label: `${x.tag} (${x.n})` })))}
        {pick('status', 'biblioteca.filtro_estado', (['pending', 'processing', 'to_review', 'ready', 'error'] as const).map((s) => ({ value: s, label: t(`biblioteca.estado_${s}`) })))}
        {pick('kind', 'biblioteca.filtro_tipo', (['match', 'training', 'free'] as const).map((s) => ({ value: s, label: t(`biblioteca.tipo_${s}`) })))}
      </div>
      {active && <Button variant="ghost" icon={<X size={15} />} onClick={clear}>{t('biblioteca.filtro_quitar')}</Button>}
    </div>
  )
}

export function SearchBox({ value, onChange, label = t('biblioteca.buscar') }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  useEffect(() => {
    if (text === value) return
    const id = setTimeout(() => onChange(text), 250)
    return () => clearTimeout(id)
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  return <span className="lib-search"><Search size={16} aria-hidden /><Input type="search" value={text} aria-label={label} placeholder={label} onChange={(e) => setText(e.target.value)} /></span>
}
