/** Un clip abierto: verlo, ajustarlo y exportarlo. */
import { SquarePen, Star, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { useAction, useMatch } from '@/api/queries'
import type { Clip, ClipRender } from '@/api/types'
import { editorUrl } from '@/features/editor/openInEditor'
import { itemOfClip } from '@/features/evidence/chain'
import { ChainPlayer, type ChainHandle } from '@/features/evidence/ChainPlayer'
import { TimeSource } from '@/features/player/timeSource'
import { t } from '@/i18n'
import { Button, Field, Input, Modal, Textarea, toast } from '@/ui'
import { ExportList } from './ExportList'
import { Framing } from './Framing'
import { Margins } from './Margins'
import { RenderSettings } from './RenderSettings'
import { refreshClips, useExports, useFollowable } from './useClips'
import './clips.css'

export function ClipEditor({ clip, onDeleted }: { clip: Clip; onDeleted: () => void }) {
  const match = useMatch(clip.match_id).data
  const chain = useRef<ChainHandle>(null)
  const [time] = useState(() => new TimeSource())
  const [title, setTitle] = useState(clip.title)
  const [comment, setComment] = useState(clip.comment)
  const [render, setRender] = useState(clip.render)
  const [confirm, setConfirm] = useState(false)
  const asset = match?.assets.find((a) => a.id === clip.asset_id)
  const known = (match?.participations ?? []).filter((p) => p.player_id === clip.player_id || p.player_id === match?.main_player_id).map((p) => ({ id: p.player_id, name: p.player_name }))
  const people = useFollowable(clip, known)
  // El servidor solo devuelve las exportaciones de este clip dentro del clip; mientras alguna está en marcha hay que volver a preguntar.
  const exports = useExports({ match_id: clip.match_id }).data?.filter((e) => clip.exports.some((x) => x.id === e.id) || (e.params.clips as { id: string }[] | undefined)?.some((c) => c.id === clip.id && e.kind === 'clip')) ?? clip.exports

  const save = useAction((patch: Partial<Clip>) => api.updateClip(clip.id, patch), { onSuccess: refreshClips })
  const send = useAction(async () => {
    // Lo que se ve es lo que se exporta: primero se guarda el encuadre que aún no ha dado tiempo a guardar.
    if (JSON.stringify(render) !== JSON.stringify(clip.render)) await api.updateClip(clip.id, { render })
    return api.exportClip(clip.id)
  }, { onSuccess: () => { refreshClips(); toast(t('informes.exp_empezada')) } })
  const remove = useAction(() => api.deleteClip(clip.id), { onSuccess: () => { refreshClips(); onDeleted() } })

  // Arrastrar el encuadre cambia muchas veces por segundo; se guarda al parar.
  const saveRef = useRef(save.mutate)
  saveRef.current = save.mutate
  useEffect(() => {
    if (JSON.stringify(render) === JSON.stringify(clip.render)) return
    const id = window.setTimeout(() => saveRef.current({ render }), 500)
    return () => window.clearTimeout(id)
  }, [render, clip.render])
  const change = (patch: Partial<ClipRender>) => setRender((r) => ({ ...r, ...patch }))

  return (
    <div className="ce">
      <ChainPlayer ref={chain} time={time} items={[itemOfClip(clip)]} index={0} onIndex={() => undefined}
        overlay={(_, box, at, a) => <Framing clip={clip} render={render} asset={a} box={box} time={at} onChange={(crop) => change({ crop })} onGrab={() => chain.current?.player()?.pause()} />} />
      <div className="ce-form">
        <Margins clip={clip} duration={asset?.duration_s ?? null} time={time} onChange={(range, edge) => { save.mutate(range); chain.current?.player()?.seek(edge === 'start' ? range.t_start : Math.max(range.t_start, range.t_end - 1.5)) }} />
        <Field label={t('informes.titulo')}>{(p) => <Input {...p} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() && title !== clip.title) save.mutate({ title }); else setTitle(title.trim() ? title : clip.title) }} />}</Field>
        <Field label={t('informes.comentario')} hint={t('informes.comentario_ayuda')}>{(p) => <Textarea {...p} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} onBlur={() => { if (comment !== clip.comment) save.mutate({ comment }) }} />}</Field>
        <div className="row wrap">
          <Button size="sm" pressed={clip.favorite} icon={<Star size={15} fill={clip.favorite ? 'currentColor' : 'none'} />} onClick={() => save.mutate({ favorite: !clip.favorite })}>{t(clip.favorite ? 'informes.favorito_si' : 'informes.favorito_no')}</Button>
          <Link className="btn sm" to={editorUrl(clip.match_id, { asset: clip.asset_id, t: clip.t_start, evento: clip.event_id })}><SquarePen size={14} aria-hidden />{t('analisis.ev_abrir_editor')}</Link>
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setConfirm(true)}>{t('informes.borrar_clip')}</Button>
        </div>
        <h3>{t('informes.exportar')}</h3>
        <RenderSettings render={render} onChange={change} people={people} time={time} onSeek={(x) => chain.current?.player()?.seek(x)} />
        <Button variant="primary" icon={<Upload size={16} />} busy={send.isPending} onClick={() => send.mutate()}>{t('informes.exportar_clip')}</Button>
        <ExportList items={exports} onAgain={() => send.mutate()} />
      </div>
      <Modal open={confirm} title={t('informes.borrar_clip')} onClose={() => setConfirm(false)} footer={<><Button onClick={() => setConfirm(false)}>{t('comun.cancelar')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t('informes.borrar_clip')}</Button></>}>{t('informes.borrar_clip_texto')}</Modal>
    </div>
  )
}
