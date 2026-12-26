import { useQuery } from '@tanstack/react-query'
import { FileVideo, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { api } from '@/api/client'
import { keys, refresh, refreshMatch, useAction } from '@/api/queries'
import type { Id, Match, VideoAsset } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Check, ErrorBox, Field, Input, Loading, Modal, Notice, Segmented, toast } from '@/ui'
import { fmtBytes } from './format'
import { draftOf, draftPayload, MatchFields } from './MatchFields'

export function EditMatchDialog({ match, onClose }: { match: Match; onClose: () => void }) {
  const [draft, setDraft] = useState(() => draftOf(match))
  const [ready, setReady] = useState(match.review_state === 'ready')
  const formId = useId()
  const save = useAction(() => api.updateMatch(match.id, { ...draftPayload(draft), review_state: ready ? 'ready' : 'open' }), {
    onSuccess: () => { refreshMatch(match.id); refresh(['tags']); toast(t('biblioteca.guardado')); onClose() },
  })
  const noTitle = !draft.title.trim()
  return (
    <Modal open wide title={t('biblioteca.editar_titulo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={formId} busy={save.isPending} disabled={noTitle}>{t('comun.guardar')}</Button></>}>
      <form id={formId} className="col" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label={t('biblioteca.campo_title')} error={noTitle ? t('biblioteca.titulo_falta') : null}>
          {(p) => <Input {...p} value={draft.title} maxLength={200} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}
        </Field>
        <Segmented label={t('biblioteca.campo_kind')} value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })}
          options={(['match', 'training', 'free'] as const).map((k) => ({ value: k, label: t(`biblioteca.tipo_${k}`) }))} />
        <MatchFields draft={draft} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} />
        <p className="small muted">{t('biblioteca.editar_equipos')}</p>
        <Check label={t('biblioteca.marcar_listo')} checked={ready} onChange={(e) => setReady(e.target.checked)} />
      </form>
      {match.n_assets > 0 && <MatchVideos matchId={match.id} />}
    </Modal>
  )
}

/** Los archivos del partido: ponerles nombre o quitar el que sobra. */
function MatchVideos({ matchId }: { matchId: Id }) {
  const detail = useQuery({ queryKey: keys.match(matchId), queryFn: () => api.match(matchId) })
  const [removing, setRemoving] = useState<VideoAsset | null>(null)
  const changed = () => { refreshMatch(matchId); refresh(['storage']) }
  const rename = useAction((b: { id: Id; label: string }) => api.updateAsset(b.id, { label: b.label }), { onSuccess: changed })
  // Lo exportado son archivos aparte: no se van con el vídeo si no se pide.
  const exports = useQuery({ queryKey: keys.exports({ match_id: matchId }), queryFn: () => api.exports({ match_id: matchId }), enabled: !!removing })
  const made = exports.data?.filter((e) => (e.params.clips as { asset_id: Id }[] | undefined)?.some((c) => c.asset_id === removing?.id)) ?? []
  const [alsoMade, setAlsoMade] = useState(false)
  const remove = useAction(async (a: VideoAsset) => { await api.deleteAsset(a.id); if (alsoMade) await Promise.all(made.map((e) => api.deleteExport(e.id))) }, {
    onSuccess: (_, a) => { changed(); refresh(['clips'], ['jobs'], ['exports']); toast(t('biblioteca.borrado', { titulo: a.filename })); setRemoving(null) },
  })
  if (detail.isError) return <ErrorBox error={detail.error} onRetry={() => void detail.refetch()} />
  if (!detail.data) return <Loading height={60} />
  return (
    <section className="col">
      <h4>{t('biblioteca.videos_titulo')}</h4>
      <ul className="lib-files">
        {detail.data.assets.map((a) => (
          <li key={a.id}>
            <FileVideo size={18} aria-hidden />
            <span className="grow truncate" title={a.filename}>{a.filename}</span>
            <span className="num small muted">{fmtBytes(a.size_bytes)}</span>
            <Input className="lib-file-label" defaultValue={a.label} placeholder={t('biblioteca.video_etiqueta_ejemplo')} aria-label={t('biblioteca.video_etiqueta', { nombre: a.filename })}
              onBlur={(e) => { const label = e.target.value.trim(); if (label !== a.label) rename.mutate({ id: a.id, label }) }} />
            <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('biblioteca.video_borrar_de', { nombre: a.label || a.filename })} onClick={() => { setAlsoMade(false); setRemoving(a) }} />
          </li>
        ))}
      </ul>
      {removing && (
        <div className="lib-confirm" ref={(el) => { el?.scrollIntoView?.({ block: 'nearest' }) }}><Notice tone="warn">
          <p><strong>{t('biblioteca.video_borrar', { nombre: removing.label || removing.filename })}</strong></p>
          <p>{t(removing.storage === 'linked' ? 'biblioteca.video_borrar_enlazado' : 'biblioteca.video_borrar_copia')} {t('biblioteca.video_borrar_texto')}</p>
          {made.length > 0 && <Check label={tn('biblioteca.video_borrar_exportado', made.length)} checked={alsoMade} onChange={(e) => setAlsoMade(e.target.checked)} />}
          <div className="row wrap" style={{ marginTop: 8 }}>
            <Button size="sm" onClick={() => setRemoving(null)}>{t('biblioteca.borrar_no')}</Button>
            <Button size="sm" variant="danger" busy={remove.isPending} onClick={() => remove.mutate(removing)}>{t('biblioteca.video_borrar_si')}</Button>
          </div>
        </Notice></div>
      )}
    </section>
  )
}

/** Dice exactamente qué desaparece y qué se queda. No se puede deshacer. */
export function DeleteMatchDialog({ match, onClose }: { match: Match; onClose: () => void }) {
  const detail = useQuery({ queryKey: keys.match(match.id), queryFn: () => api.match(match.id) })
  const storage = useQuery({ queryKey: ['storage'], queryFn: api.storage })
  const clips = useQuery({ queryKey: keys.clips({ match_id: match.id }), queryFn: () => api.clips({ match_id: match.id }) })
  const remove = useAction(() => api.deleteMatch(match.id), {
    onSuccess: () => { refresh(['matches'], ['jobs'], ['storage'], ['clips'], ['collections'], ['exports'], ['reports'], ['player']); toast(t('biblioteca.borrado', { titulo: match.title })); onClose() },
  })
  const size = storage.data?.matches.find((m) => m.match_id === match.id)
  const copied = detail.data?.assets.filter((a) => a.storage === 'copied') ?? []
  const linked = detail.data?.assets.filter((a) => a.storage === 'linked') ?? []
  const bytes = size ? size.originals_bytes + size.derived_bytes + size.exports_bytes : null
  return (
    <Modal open title={t('biblioteca.borrar_titulo', { titulo: match.title })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('biblioteca.borrar_no')}</Button>
        <Button variant="danger" busy={remove.isPending} disabled={detail.isPending} onClick={() => remove.mutate()}>{bytes ? t('biblioteca.borrar_si_tamano', { tamano: fmtBytes(bytes) }) : t('biblioteca.borrar_si')}</Button></>}>
      {detail.isPending ? <Loading height={80} /> : detail.isError ? <ErrorBox error={detail.error} onRetry={() => void detail.refetch()} /> : (
        <>
          <div>
            <p>{t('biblioteca.borrar_se_borra')}</p>
            <ul className="lib-delete">
              {copied.map((a) => <li key={a.id}>{t('biblioteca.borrar_video', { nombre: a.filename, tamano: fmtBytes(a.size_bytes) })}</li>)}
              <li>{match.n_events ? t('biblioteca.borrar_etiquetas', { jugadas: tn('biblioteca.jugadas', match.n_events) }) : t('biblioteca.borrar_configuracion')}</li>
              <li>{clips.data?.length ? tn('biblioteca.borrar_clips', clips.data.length) : t('biblioteca.borrar_exportaciones')}</li>
              <li>{t('biblioteca.borrar_derivados')}</li>
            </ul>
          </div>
          <div>
            <p>{t('biblioteca.borrar_se_queda')}</p>
            <ul className="lib-delete">
              {linked.map((a) => <li key={a.id}>{t('biblioteca.borrar_enlazado', { nombre: a.filename })}</li>)}
              <li>{t('biblioteca.borrar_jugadores')}</li>
            </ul>
          </div>
          <p><strong>{t('biblioteca.borrar_definitivo')}</strong></p>
        </>
      )}
    </Modal>
  )
}
