/** Equipos del calendario y con cuál de los tuyos se corresponde cada uno. Lo dice la persona: un nombre parecido no decide nada. */
import { useQuery } from '@tanstack/react-query'
import { Link2, Unlink } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/api/client'
import { keys, refreshCatalog, useAction } from '@/api/queries'
import type { CatalogEntry, Id } from '@/api/types'
import { t } from '@/i18n'
import { Button, Check, ErrorBox, Loading, Modal, toast, toastError } from '@/ui'
import { useKeepFocus } from '@/ui/focus'
import { groupAddress } from './address'
import './catalog.css'
import { entryName } from './labels'
import { Synthetic } from './Provenance'

/** Club, letra, competición, grupo y temporada: lo que distingue a dos equipos que se llaman igual. */
const clubFact = (e: CatalogEntry) => !entryName(e).includes(e.club_name) && e.club_name
export const entryFacts = (e: CatalogEntry) => [clubFact(e), e.letter && t('calendario.letra', { x: e.letter }), [e.category, e.division].filter(Boolean).join(' · '), e.competition, e.group_name, e.season].filter(Boolean)

export function EntryList({ entries, projectId, inGroup }: { entries: CatalogEntry[]; projectId: Id; /** Ya se está viendo su grupo. */ inGroup?: boolean }) {
  const [linking, setLinking] = useState<CatalogEntry | null>(null)
  const unlink = useUnlink(projectId), list = useKeepFocus<HTMLUListElement>('li')
  return (
    <>
      <ul ref={list} className="cal-list">{entries.map((e) => (
        <li key={e.id}>
          <div className="grow cal-facts">
            <p className="row wrap"><strong>{entryName(e)}</strong>{e.is_synthetic && <Synthetic />}</p>
            <p className="small muted cal-dots">{(inGroup ? [clubFact(e), e.letter && t('calendario.letra', { x: e.letter })].filter(Boolean) : entryFacts(e)).map((x, i) => <span key={i}>{x}</span>)}</p>
            {e.team_id && <p className="small">{t('calendario.es_tu')} <Link to={`/equipos/${e.team_id}?vista=calendario`}>{e.team_name}</Link></p>}
          </div>
          <div className="row wrap cal-actions">
            {!inGroup && <Link className="btn sm" to={groupAddress(e)}>{t('calendario.ver_grupo')}</Link>}
            {/* Con `key` son dos botones distintos: al vincular, el foco no se queda en «quitar». */}
            {e.team_id ? <Button key="quitar" size="sm" variant="ghost" icon={<Unlink size={15} />} aria-label={t('calendario.quitar_vinculo_de', { equipo: entryName(e) })} busy={unlink.isPending && unlink.variables?.id === e.id} onClick={() => unlink.mutate(e)} />
              : <Button key="vincular" size="sm" icon={<Link2 size={15} />} aria-label={t('calendario.vincular_a', { equipo: [entryName(e), ...entryFacts(e)].join(', ') })} onClick={() => setLinking(e)}>{t('calendario.vincular')}</Button>}
          </div>
        </li>
      ))}</ul>
      {linking && <LinkEntryDialog entry={linking} projectId={projectId} onClose={() => setLinking(null)} />}
    </>
  )
}

export const useUnlink = (projectId: Id) => useAction((e: CatalogEntry) => api.unlinkEntry(e.id, projectId), {
  onSuccess: (_, e) => {
    refreshCatalog()
    const back = () => { api.linkEntry(e.id, { project_id: projectId, team_id: e.team_id }).then(() => { refreshCatalog(); toast(t('calendario.equipo_vinculado', { equipo: e.team_name ?? entryName(e) })) }, toastError) }
    toast(t('calendario.equipo_desvinculado'), { action: { label: t('comun.deshacer'), run: back } })
  },
})

const NEW = 'new'
export function LinkEntryDialog({ entry, projectId, onClose }: { entry: CatalogEntry; projectId: Id; onClose: () => void }) {
  const nav = useNavigate(), formId = useId()
  const teams = useQuery({ queryKey: keys.teams(projectId), queryFn: () => api.teams(projectId) })
  const [choice, setChoice] = useState<Id | typeof NEW | null>(null)
  const [own, setOwn] = useState(true)
  const save = useAction(() => api.linkEntry(entry.id, { project_id: projectId, ...(choice === NEW ? { team_id: null, is_own: own } : { team_id: choice }) }), {
    onSuccess: (e) => { refreshCatalog(); toast(t('calendario.equipo_vinculado', { equipo: e.team_name ?? entryName(e) }), { action: e.team_id ? { label: t('calendario.ver_calendario'), run: () => void nav(`/equipos/${e.team_id}?vista=calendario`) } : undefined }); onClose() },
  })
  const list = teams.data?.toSorted((a, b) => Number(b.is_own) - Number(a.is_own) || a.name.localeCompare(b.name))
  return (
    <Modal open title={t('calendario.vincular_titulo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={formId} busy={save.isPending} disabled={!choice}>{t('calendario.vincular_boton')}</Button></>}>
      <div className="cal-facts"><p className="row wrap"><strong>{entryName(entry)}</strong>{entry.is_synthetic && <Synthetic />}</p><p className="small muted cal-dots">{entryFacts(entry).map((x, i) => <span key={i}>{x}</span>)}</p></div>
      <p className="small">{t('calendario.vincular_ayuda')}</p>
      {teams.isError ? <ErrorBox error={teams.error} onRetry={() => void teams.refetch()} /> : !list ? <Loading height={100} /> : (
        <form id={formId} onSubmit={(e) => { e.preventDefault(); if (choice) save.mutate() }}>
          <fieldset className="lib-radio">
            <legend className="sr-only">{t('calendario.vincular_titulo')}</legend>
            {list.map((x) => (
              <label key={x.id}><input type="radio" name="equipo" checked={choice === x.id} onChange={() => setChoice(x.id)} />
                <span><strong>{x.name}</strong><span className="small muted">{[t(x.is_own ? 'biblioteca.equipo_mio_corto' : 'analisis.rival'), x.notes].filter(Boolean).join(' · ')}</span></span></label>
            ))}
            <label><input type="radio" name="equipo" checked={choice === NEW} onChange={() => setChoice(NEW)} /><span><strong>{t('calendario.equipo_nuevo')}</strong><span className="small muted">{t('calendario.equipo_nuevo_ayuda')}</span></span></label>
          </fieldset>
          {choice === NEW && <p className="cal-under"><Check label={t('biblioteca.equipo_mio')} checked={own} onChange={(e) => setOwn(e.target.checked)} /></p>}
        </form>
      )}
    </Modal>
  )
}
