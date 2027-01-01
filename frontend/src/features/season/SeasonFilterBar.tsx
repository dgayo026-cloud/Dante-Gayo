/** La misma fila de filtros en la ficha, el equipo y el comparador. Solo enseña lo que separa algo: con una sola temporada, elegirla no dice nada. */
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, FilterX } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, SeasonFilters, SeasonOption, SeasonOptions } from '@/api/types'
import { MatchPicker } from '@/features/stats/MatchPicker'
import { t, type TextKey } from '@/i18n'
import { Button, cx, ErrorBox, Input, Select } from '@/ui'
import { countFilters, forTeam, isDate, useSeasonFilters } from './filters'
import './season.css'

type OneOf = Exclude<keyof SeasonFilters, 'match_id' | 'from' | 'to'>
const LABEL: Record<OneOf, TextKey> = {
  season: 'temporada.f_temporada', competition: 'temporada.f_competicion', group: 'temporada.f_grupo', kind: 'temporada.f_tipo', venue: 'analisis.f_sede', rival_id: 'analisis.rival',
  team_id: 'temporada.f_equipo', role: 'analisis.rol', part: 'analisis.f_parte', format: 'temporada.f_formato',
}
const ALL: Record<OneOf, TextKey> = {
  season: 'temporada.f_temporada_todas', competition: 'temporada.f_competicion_todas', group: 'temporada.f_grupo_todos', kind: 'temporada.f_tipo_todos', venue: 'analisis.f_sede_todas', rival_id: 'analisis.f_rival_todos',
  team_id: 'temporada.f_equipo_todos', role: 'analisis.f_rol_todos', part: 'temporada.f_parte_todas', format: 'temporada.f_formato_todos',
}
/** Los que se ven siempre; el resto, en «Más filtros». */
const FIRST: OneOf[] = ['season', 'team_id', 'competition', 'group']
const MORE: OneOf[] = ['kind', 'venue', 'rival_id', 'role', 'part', 'format']

export function SeasonFilterBar({ projectId, playerId, teamId }: { projectId: Id; playerId?: Id; teamId?: Id }) {
  const { filters: all, setFilters, clear } = useSeasonFilters(), filters = teamId ? forTeam(all) : all
  const who = { project_id: projectId, player_id: playerId, team_id: teamId }
  const query = { ...who, season: filters.season, competition: filters.competition }
  const options = useQuery({ queryKey: keys.seasonOptions(query), queryFn: () => api.seasonOptions(query), placeholderData: (old) => old })
  const played = useQuery({ queryKey: keys.matches({ ...who, season: filters.season, kind: 'match' }), queryFn: () => api.matches({ ...who, season: filters.season, kind: 'match' }), placeholderData: (old) => old })
  const more = [...MORE, 'from', 'to', 'match_id'] as (keyof SeasonFilters)[], active = more.filter((k) => filters[k]?.length).length
  const [open, setOpen] = useState(active > 0)
  const id = useId()

  if (options.isError) return <ErrorBox error={options.error} onRetry={() => void options.refetch()} />
  const pick = (key: OneOf) => {
    const value = filters[key], given = optionsOf(options.data, key).filter((o) => o.value)
    if ((teamId && (key === 'team_id' || key === 'role')) || (given.length < 2 && !value)) return null
    // Lo que venía en el enlace y ya no se puede elegir se enseña igual: si filtra, tiene que verse.
    const shown = value && options.data && !given.some((o) => o.value === value) ? [...given, { value, label: key.endsWith('_id') ? t('temporada.f_no_esta') : value, n: 0 }] : given
    return (
      <Select key={key} aria-label={t(LABEL[key])} data-on={value ? '' : undefined} value={value ?? ''} onChange={(e) => setFilters({ [key]: e.target.value || undefined })}>
        <option value="">{t(ALL[key])}</option>{shown.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    )
  }
  const matches = played.data ?? [], dated = matches.length > 1 || filters.from || filters.to
  const second = [
    ...MORE.map(pick),
    (matches.length > 1 || filters.match_id) && <MatchPicker key="match_id" matches={matches} value={filters.match_id ?? []} onChange={(ids) => setFilters({ match_id: ids })} />,
    ...(dated ? (['from', 'to'] as const).map((key) => (
      <DateFilter key={key} label={t(key === 'from' ? 'temporada.f_desde' : 'temporada.f_hasta')} value={filters[key] ?? ''} onChange={(v) => setFilters({ [key]: v || undefined })} />
    )) : []),
  ].filter(Boolean)
  const first = FIRST.map(pick).filter(Boolean), Chevron = open ? ChevronDown : ChevronRight
  if (!first.length && !second.length) return null
  return (
    <div className="se-filters" role="group" aria-label={t('temporada.filtros')}>
      <div className="st-filters">
        {first}
        {second.length > 0 && <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={id} icon={<Chevron size={15} aria-hidden />} onClick={() => setOpen(!open)}>{active ? t('analisis.comparar_mas_n', { n: active }) : t('analisis.comparar_mas')}</Button>}
        {countFilters(filters) > 0 && <Button size="sm" variant="ghost" icon={<FilterX size={15} />} onClick={clear}>{t('analisis.quitar_filtros')}</Button>}
      </div>
      {open && second.length > 0 && <div id={id} className={cx('st-filters', 'pl-filters')}>{second}</div>}
    </div>
  )
}

/** Mientras se teclea, la fecha a medias se queda en el campo: solo filtra cuando está entera, y al salir se ve la que de verdad filtra. */
function DateFilter({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const change = (el: HTMLInputElement) => { setText(el.value); if (el.value ? isDate(el.value) : !el.validity.badInput) onChange(el.value) }
  return <label className="se-date small">{label}<Input type="date" data-on={value ? '' : undefined} value={text} onChange={(e) => change(e.target)} onBlur={() => setText(value)} /></label>
}

const LISTS: Record<Exclude<OneOf, 'venue'>, keyof SeasonOptions> = { season: 'seasons', competition: 'competitions', group: 'groups', kind: 'kinds', rival_id: 'rivals', team_id: 'teams', role: 'roles', part: 'parts', format: 'formats' }
function optionsOf(options: SeasonOptions | undefined, key: OneOf): SeasonOption[] {
  if (key === 'venue') return [{ value: 'home', label: t('analisis.en_casa'), n: 0 }, { value: 'away', label: t('analisis.fuera_de_casa'), n: 0 }]
  return options?.[LISTS[key]] ?? []
}
