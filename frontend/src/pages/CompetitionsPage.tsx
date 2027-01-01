/** Competiciones: lo que hay en los calendarios importados. Aquí no se busca en ninguna web, y se dice. */
import { useQuery } from '@tanstack/react-query'
import { CalendarPlus, ChevronLeft, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, useProject } from '@/api/queries'
import type { CatalogFilterQuery, CatalogPreview, Id } from '@/api/types'
import { useCatalogAddress } from '@/features/catalog/address'
import '@/features/catalog/catalog.css'
import { GroupView } from '@/features/catalog/GroupView'
import { ImportCatalogDialog } from '@/features/catalog/ImportCatalogDialog'
import { EntryList } from '@/features/catalog/LinkEntry'
import { OutLink } from '@/features/catalog/Provenance'
import { Sources, useSources } from '@/features/catalog/Sources'
import { SearchBox } from '@/features/library/Filters'
import '@/features/library/library.css'
import { t, tn } from '@/i18n'
import { Button, Empty, ErrorBox, Loading, Select } from '@/ui'

const FCF = 'https://www.fcf.cat/ca/competicio'
const LIMIT = 100

export function Component() {
  const project = useProject(), projectId = project.project?.id
  const address = useCatalogAddress()
  const sources = useSources()
  const [importing, setImporting] = useState(false)
  const failed = project.error ?? sources.error
  /** Lo recién importado, a la vista: su temporada y, si solo hay una, su competición. */
  const done = (groups: CatalogPreview['groups']) => {
    const only = (key: 'season' | 'competition') => { const all = [...new Set(groups.map((g) => g[key]))]; return all.length === 1 ? all[0] : undefined }
    setImporting(false)
    address.show({ season: only('season'), competition: only('season') && only('competition') })
  }
  const start = <Button variant="primary" icon={<CalendarPlus size={16} />} onClick={() => setImporting(true)}>{t('calendario.importar')}</Button>
  return (
    <div className="page lib-page">
      <header className="page-head">
        <div className="col cal-tight"><Link className="small cal-back" to="/equipos"><ChevronLeft size={15} aria-hidden />{t('comun.nav_equipos')}</Link><h1>{t('calendario.competiciones')}</h1></div>
        {start}
      </header>
      {failed ? <ErrorBox error={failed} onRetry={() => { void project.refetch(); void sources.refetch() }} /> : !sources.data || !projectId ? <Loading height={320} />
        : !sources.data.length ? <Empty title={t('calendario.vacio_titulo')} action={<div className="row wrap">{start}<OutLink href={FCF} button>{t('calendario.abrir_fcf')}</OutLink></div>}><p>{t('calendario.vacio_texto')}</p></Empty>
        : <>
          <p className="small muted cal-from"><span>{t('calendario.solo_importado')}</span><OutLink href={FCF}>fcf.cat</OutLink></p>
          <Browser projectId={projectId} {...address} />
          <Sources list={sources.data} />
        </>}
      {importing && <ImportCatalogDialog onClose={() => setImporting(false)} onDone={done} />}
    </div>
  )
}

function Browser({ projectId, filters, search, matchday, active, setLevel, setSearch, setMatchday, clear }: { projectId: Id } & ReturnType<typeof useCatalogAddress>) {
  const levels = useQuery({ queryKey: keys.catalog('filters', filters), queryFn: () => api.catalogFilters(filters), placeholderData: (old) => old })
  return (
    <>
      <div className="lib-filters" role="search">
        <SearchBox value={search} label={t('calendario.buscar_equipo')} onChange={setSearch} />
        <div className="lib-selects">{levels.data?.levels.map((l) => (
          <Select key={l.key} aria-label={l.label} title={l.label} value={filters[l.key] ?? ''} onChange={(e) => setLevel(l.key, e.target.value)}>
            <option value="">{l.label}</option>
            {/* Un enlace viejo puede pedir algo que ya no está: se ve, para poder quitarlo. */}
            {filters[l.key] && !l.options.some((o) => o.value === filters[l.key]) && <option value={filters[l.key]}>{t('calendario.ya_no_esta')}</option>}
            {l.options.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.n})</option>)}
          </Select>
        ))}</div>
        {(active || search) && <Button variant="ghost" icon={<X size={15} />} onClick={clear}>{t('biblioteca.filtro_quitar')}</Button>}
      </div>
      {levels.isError && <ErrorBox error={levels.error} onRetry={() => void levels.refetch()} />}
      {filters.group_id ? <GroupView key={filters.group_id} id={filters.group_id} projectId={projectId} matchday={matchday} onMatchday={setMatchday} />
        : search || active ? <Results projectId={projectId} filters={filters} search={search} />
        : <p className="muted">{t('calendario.elige_o_busca')}</p>}
    </>
  )
}

/** «Cabrils» puede ser varios equipos: salen todos, con lo que los distingue. Ninguno se elige solo. */
function Results({ projectId, filters, search }: { projectId: Id; filters: CatalogFilterQuery; search: string }) {
  const query = { project_id: projectId, ...filters, q: search || undefined, limit: LIMIT }
  const q = useQuery({ queryKey: keys.catalog('entries', query), queryFn: () => api.catalogEntries(query), placeholderData: (old) => old })
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={200} />
  const { entries, total } = q.data
  if (!entries.length) return <Empty title={t('calendario.sin_equipos')}>{t('calendario.sin_equipos_texto')}</Empty>
  return (
    <section className="col">
      <p className="small muted" role="status">{total > entries.length ? t('calendario.primeros_equipos', { n: entries.length, total }) : tn('calendario.n_equipos', total)}</p>
      <EntryList entries={entries} projectId={projectId} />
    </section>
  )
}
