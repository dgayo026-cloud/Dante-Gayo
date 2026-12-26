import { useQuery } from '@tanstack/react-query'
import { FolderPlus, ListVideo } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, useAction, useProject } from '@/api/queries'
import { ExportList } from '@/features/clips/ExportList'
import '@/features/clips/clips.css'
import { isVideo, useClipList, useExports } from '@/features/clips/useClips'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { fmtDate } from '@/features/library/format'
import { fmtTime } from '@/lib/time'
import { t, tn } from '@/i18n'
import { Button, Empty, ErrorBox, Field, Input, Loading, Modal } from '@/ui'

export function Component() {
  const project = useProject()
  const id = project.project?.id ?? ''
  const go = useNavigate()
  const list = useQuery({ queryKey: keys.collections(id), queryFn: () => api.collections(id), enabled: !!id })
  const favorites = useClipList({ project_id: id, favorite: true }, !!id)
  const exports = useExports({ project_id: id }, !!id)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const create = useAction(() => api.createCollection({ project_id: id, name: name.trim() }), { onSuccess: (c) => { refresh(['collections']); void go(`/clips/${c.id}`) } })
  const videos = exports.data?.filter(isVideo) ?? []
  const failed = project.isError ? project : list.isError ? list : null
  return (
    <div className="page">
      <header className="page-head"><h1>{t('informes.colecciones')}</h1><span className="grow" />
        {!!favorites.data?.length && id && <Button icon={<ListVideo size={16} />} onClick={() => setEvidence({ title: t('informes.favoritos'), clip_ids: favorites.data.map((c) => c.id) })}>{tn('informes.ver_favoritos', favorites.data.length)}</Button>}
        <Button variant="primary" icon={<FolderPlus size={16} />} disabled={!id} onClick={() => setCreating(true)}>{t('informes.coleccion_crear')}</Button>
      </header>
      {failed ? <ErrorBox error={failed.error} onRetry={() => void failed.refetch()} /> : !list.data ? <Loading height={200} /> : !list.data.length ? (
        <Empty title={t('informes.sin_colecciones')} >{t('informes.sin_colecciones_texto')}</Empty>
      ) : (
        <ul className="kl">{list.data.map((c) => (
          <li key={c.id}><Link to={`/clips/${c.id}`}>
            <span className="kl-name"><strong className="truncate">{c.name}</strong>{c.description && <span className="small muted truncate">{c.description}</span>}</span>
            <span className="num small">{tn('informes.n_clips', c.n_items)}</span><span className="num small muted">{fmtTime(c.duration_s)}</span><span className="small muted kl-date">{fmtDate(c.updated_at)}</span>
          </Link></li>
        ))}</ul>
      )}
      {videos.length > 0 && <section className="kl-exports"><h2>{t('informes.exportaciones')}</h2><ExportList items={videos} /></section>}
      <Modal open={creating} title={t('informes.coleccion_crear')} onClose={() => setCreating(false)} footer={<><Button onClick={() => setCreating(false)}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!name.trim()} busy={create.isPending} onClick={() => create.mutate()}>{t('informes.coleccion_crear')}</Button></>}>
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate() }}><Field label={t('analisis.ev_coleccion_nombre')}>{(p) => <Input {...p} autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field></form>
      </Modal>
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}
