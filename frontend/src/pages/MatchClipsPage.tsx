import { ArrowLeft, Clapperboard, FolderPlus, ListVideo, Plus, Star, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { useAction } from '@/api/queries'
import type { Clip, Id } from '@/api/types'
import { AddToCollection } from '@/features/clips/AddToCollection'
import { ClipEditor } from '@/features/clips/ClipEditor'
import '@/features/clips/clips.css'
import { CreateFromEvents } from '@/features/clips/CreateFromEvents'
import { ExportList } from '@/features/clips/ExportList'
import { isVideo, refreshClips, useClipList, useExports } from '@/features/clips/useClips'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { byMatchOrder } from '@/features/player/matchClock'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, cx, Empty, ErrorBox, Loading, Modal, Segmented } from '@/ui'
import { useMatchContext } from './AppShell'

export function Component() {
  const match = useMatchContext()
  const [params, setParams] = useSearchParams()
  const clips = useClipList({ match_id: match.id })
  const exports = useExports({ match_id: match.id })
  const videos = exports.data?.filter(isVideo) ?? []
  const [only, setOnly] = useState<'all' | 'fav'>('all')
  const [picked, setPicked] = useState<Set<Id>>(new Set())
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const list = useMemo(() => (clips.data ?? []).filter((c) => only === 'all' || c.favorite).toSorted(byMatchOrder(match, (c) => c.t_start)), [clips.data, match, only])
  const open = list.find((c) => c.id === params.get('clip')) ?? null
  const show = (id: Id | null) => setParams((old) => { const p = new URLSearchParams(old); if (id) p.set('clip', id); else p.delete('clip'); return p }, { replace: true })
  const chosen = list.filter((c) => picked.has(c.id))
  const toggle = (id: Id) => setPicked((old) => { const s = new Set(old); if (!s.delete(id)) s.add(id); return s })
  const star = useAction((c: Clip) => api.updateClip(c.id, { favorite: !c.favorite }), { onSuccess: refreshClips })
  const remove = useAction((ids: Id[]) => Promise.all(ids.map(api.deleteClip)), { onSettled: () => { refreshClips(); setPicked(new Set()); setDeleting(false) } })

  if (clips.isError) return <div className="page"><ErrorBox error={clips.error} onRetry={() => void clips.refetch()} /></div>
  if (!clips.data) return <div className="page"><Loading height={320} /></div>
  return (
    <div className={cx('cp', !clips.data.length && 'none', open && 'open')}>
      <section className="cp-list" aria-label={t('informes.clips')}>
        <div className="row wrap cp-tools">
          <Button variant="primary" icon={<Clapperboard size={16} />} disabled={!match.n_events} onClick={() => setCreating(true)}>{t('informes.crear_de_jugadas')}</Button>
          <Link className="btn" to="../editor"><Plus size={16} aria-hidden />{t('informes.crear_en_editor')}</Link>
          <span className="grow" />
          <Segmented label={t('informes.que_clips')} value={only} onChange={setOnly} options={[{ value: 'all', label: t('comun.todos') }, { value: 'fav', label: t('informes.favoritos') }]} />
        </div>
        {chosen.length > 0 && (
          <div className="row wrap cp-bulk">
            <strong className="small">{tn('informes.elegidos', chosen.length)}</strong>
            <Button size="sm" icon={<ListVideo size={15} />} onClick={() => setEvidence({ title: tn('informes.elegidos', chosen.length), clip_ids: chosen.map((c) => c.id) })}>{t('informes.ver_seguidos')}</Button>
            <Button size="sm" icon={<FolderPlus size={15} />} onClick={() => setAdding(true)}>{t('informes.a_coleccion')}</Button>
            <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} onClick={() => setDeleting(true)}>{t('comun.borrar')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>{t('informes.quitar_eleccion')}</Button>
          </div>
        )}
        {!list.length ? (clips.data.length ? <Empty title={t('informes.sin_favoritos')} /> : <Empty title={t('informes.sin_clips')}>{t(match.n_events ? 'informes.sin_clips_texto' : 'informes.sin_clips_ni_jugadas')}</Empty>) : (
          <ul className="cl">{list.map((c) => (
            <li key={c.id} className={cx('cl-row', c.id === open?.id && 'on')}>
              <label className="cl-check"><input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={t('informes.elegir', { x: c.title })} /></label>
              <button type="button" className="cl-main" aria-current={c.id === open?.id || undefined} onClick={() => show(c.id)}>
                <span className="num cl-clock">{c.clock.label}</span>
                <span className="cl-text"><span className="truncate">{c.title}</span>{c.comment && <span className="xs muted truncate">{c.comment}</span>}</span>
                <span className="num xs muted">{t('comun.segundos', { n: fmtNumber(c.t_end - c.t_start, 0) })}</span>
              </button>
              <Button size="sm" variant="ghost" pressed={c.favorite} aria-label={t(c.favorite ? 'informes.quitar_favorito' : 'informes.favorito_no')} icon={<Star size={16} fill={c.favorite ? 'currentColor' : 'none'} />} onClick={() => star.mutate(c)} />
            </li>
          ))}</ul>
        )}
        {videos.length > 0 && <section className="cp-exports"><h3>{t('informes.exportaciones')}</h3><ExportList items={videos} /></section>}
        {exports.isError && <ErrorBox error={exports.error} onRetry={() => void exports.refetch()} />}
      </section>
      {clips.data.length > 0 && <section className="cp-open" aria-label={t('informes.clip')}>{open ? <><div className="cp-back"><Button size="sm" variant="ghost" icon={<ArrowLeft size={15} />} onClick={() => show(null)}>{t('informes.volver_clips')}</Button></div><ClipEditor key={open.id} clip={open} onDeleted={() => show(null)} /></> : list.length > 0 && <Empty title={t('informes.elige_clip')}>{t('informes.elige_clip_texto')}</Empty>}</section>}

      {creating && <CreateFromEvents match={match} onClose={() => setCreating(false)} onDone={(ids) => { setCreating(false); setPicked(new Set(ids)); if (ids[0]) show(ids[0]) }} />}
      {adding && <AddToCollection projectId={match.project_id} clipIds={chosen.map((c) => c.id)} onClose={() => setAdding(false)} />}
      <Modal open={deleting} title={tn('informes.borrar_clips', chosen.length)} onClose={() => setDeleting(false)} footer={<><Button onClick={() => setDeleting(false)}>{t('comun.cancelar')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(chosen.map((c) => c.id))}>{t('comun.borrar')}</Button></>}>{t('informes.borrar_clip_texto')}</Modal>
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}
