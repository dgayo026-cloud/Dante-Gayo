/** Las fuentes importadas: qué versión hay, cómo fue el último intento, y actualizar o quitar cada una. */
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError } from '@/api/client'
import { keys, refreshCatalog, useAction } from '@/api/queries'
import type { CatalogSource } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { t, tn } from '@/i18n'
import { Button, Modal, Notice, Status, toast, toastError } from '@/ui'
import './catalog.css'
import { OutLink, Synthetic } from './Provenance'

export const useSources = () => useQuery({ queryKey: keys.catalog('sources'), queryFn: api.catalogSources })

export function Sources({ list }: { list: CatalogSource[] }) {
  const [removing, setRemoving] = useState<CatalogSource | null>(null)
  // También si falla: el servidor apunta el intento y su motivo, y eso es lo que hay que ver.
  const update = useAction((s: CatalogSource) => api.refreshSource(s.id), { onSuccess: () => toast(t('calendario.fuente_actualizada')), onSettled: refreshCatalog })
  return (
    <section className="col" aria-labelledby="fuentes">
      <h2 id="fuentes">{t('calendario.fuentes')}</h2>
      <ul className="cal-list">{list.map((s) => (
        <li key={s.id}>
          <div className="grow cal-facts">
            <p className="row wrap"><strong>{s.name}</strong>{s.is_synthetic && <Synthetic />}<span className="small muted">{tn('calendario.n_grupos', s.n_groups)} · {tn('calendario.n_encuentros', s.n_fixtures)}</span></p>
            <p className="small muted cal-dots">
              {s.snapshot ? <><span>{t('calendario.foto', { version: s.snapshot.version || t('calendario.sin_version'), fecha: fmtDate(s.snapshot.consulted_at) || t('calendario.sin_fecha') })}</span>{s.snapshot.filename && <span className="cal-any">{s.snapshot.filename}</span>}</> : <span>{t('calendario.sin_foto')}</span>}
              {s.last_attempt_at && <span>{t('calendario.ultimo_intento', { fecha: fmtDate(s.last_attempt_at) })}</span>}
            </p>
            {s.permission_note && <p className="small muted">{t('calendario.permiso', { nota: s.permission_note })}</p>}
            {s.reference_url && <p className="small"><OutLink href={s.reference_url}>{t('calendario.ver_origen')}</OutLink></p>}
            {s.last_error && <p className="small"><Status tone="bad">{s.last_error.message} {t('calendario.sigue_lo_anterior')}</Status></p>}
            {!s.can_refresh && !s.is_synthetic && <p className="small muted">{t('calendario.fuente_archivo')}</p>}
          </div>
          <div className="row wrap cal-actions">
            {s.can_refresh && <Button size="sm" icon={<RefreshCw size={15} />} busy={update.isPending && update.variables?.id === s.id} onClick={() => update.mutate(s)}>{t('calendario.actualizar')}</Button>}
            <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('calendario.quitar_fuente', { nombre: s.name })} onClick={() => setRemoving(s)} />
          </div>
        </li>
      ))}</ul>
      {removing && <RemoveSource source={removing} onClose={() => setRemoving(null)} />}
    </section>
  )
}

function RemoveSource({ source: s, onClose }: { source: CatalogSource; onClose: () => void }) {
  // Con equipos o partidos vinculados el servidor se niega y dice cuántos. Con eso a la vista, se puede insistir.
  const [inUse, setInUse] = useState<string | null>(null)
  const remove = useAction((force: boolean) => api.deleteSource(s.id, force), {
    onSuccess: () => { refreshCatalog(); toast(t('biblioteca.borrado', { titulo: s.name })); onClose() },
    onError: (e) => { if (e instanceof ApiError && e.status === 409) setInUse(e.message); else toastError(e) },
  })
  return (
    <Modal open title={t('calendario.quitar_fuente_titulo', { nombre: s.name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(inUse !== null)}>{t(inUse ? 'calendario.quitar_igualmente' : 'calendario.quitar_fuente_boton')}</Button></>}>
      <p>{tn('calendario.quitar_fuente_texto', s.n_fixtures)}</p>
      {inUse && <Notice tone="warn">{inUse}</Notice>}
    </Modal>
  )
}
