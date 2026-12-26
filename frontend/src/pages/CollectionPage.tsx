import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, SquarePen, Trash2, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '@/api/client'
import { keys, queryClient, useAction } from '@/api/queries'
import type { ClipRender, CollectionDetail, Id } from '@/api/types'
import '@/features/clips/clips.css'
import { Framing } from '@/features/clips/Framing'
import { ExportList } from '@/features/clips/ExportList'
import { AspectField } from '@/features/clips/RenderSettings'
import { follow, move, placeAfter } from '@/features/clips/reorder'
import { SortableList } from '@/features/clips/SortableList'
import { editCollection, refreshClips, useExports } from '@/features/clips/useClips'
import { itemOfClip } from '@/features/evidence/chain'
import { ChainPlayer, type ChainHandle } from '@/features/evidence/ChainPlayer'
import { fmtNumber, t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Check, cx, Empty, ErrorBox, Input, Loading, Modal, Textarea, toast } from '@/ui'

type Items = CollectionDetail['items']
/** Un gesto sobre un clip de la lista. Se guarda el gesto y no su resultado. */
interface Change { id: Id; edit: (items: Items) => Items }
const sign = (items: Items) => JSON.stringify(items.map((i) => [i.id, i.comment]))

export function Component() {
  const { collectionId = '' } = useParams()
  const q = useQuery({ queryKey: keys.collection(collectionId), queryFn: () => api.collection(collectionId) })
  if (q.isError) return <div className="page"><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></div>
  if (!q.data) return <div className="page"><Loading height={320} /></div>
  return <Collection key={q.data.id} data={q.data} />
}

function Collection({ data }: { data: CollectionDetail }) {
  const go = useNavigate()
  const chain = useRef<ChainHandle>(null)
  const [index, setIndex] = useState(0)
  // Mientras no se escriben, siguen a lo guardado: con el texto de hace un rato, salir del campo desharía lo cambiado en otra pestaña.
  const [name, setName] = useState<string | null>(null), [description, setDescription] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  /** Ajustes comunes a todo el montaje. null: cada clip sale como esté configurado. */
  const [same, setSame] = useState<ClipRender | null>(null)
  const [titles, setTitles] = useState(false)
  const items = data.items
  const at = Math.min(index, Math.max(0, items.length - 1)), current = items[at]
  const chainItems = useMemo(() => items.map((i) => ({ ...itemOfClip(i.clip, i.comment), key: i.id })), [items])
  const exports = useExports({ project_id: data.project_id }).data?.filter((e) => e.params.collection_id === data.id) ?? []

  const key = keys.collection(data.id), saving = ['coleccion', data.id]
  /** Lo último que se sabe que hay guardado: sirve para notar que otra pestaña lo ha cambiado. */
  const stored = useRef(sign(items))
  useEffect(() => { if (!queryClient.isMutating({ mutationKey: saving })) stored.current = sign(items) })
  const order = useAction(async ({ id, edit }: Change) => {
    let elsewhere = false
    const saved = await editCollection(data.id, (now) => {
      elsewhere = sign(now) !== stored.current
      return now.some((i) => i.id === id) ? edit(now).map((i) => ({ clip_id: i.clip.id, comment: i.comment })) : null
    })
    if (!saved) { toast(t('informes.coleccion_sin_clip'), { tone: 'warn', ms: 6000 }); return }
    if (elsewhere) toast(t('informes.coleccion_cambiada'), { tone: 'info', ms: 6000 })
    stored.current = sign(saved.items)
  }, {
    // El orden cambia al soltar, sin esperar al servidor; si falla, se recupera el que hay guardado. Varios cambios seguidos se guardan de uno en uno.
    mutationKey: saving, scope: { id: saving.join() },
    onMutate: async ({ edit }) => { await queryClient.cancelQueries({ queryKey: key }); queryClient.setQueryData<CollectionDetail>(key, (old) => old && { ...old, items: edit(old.items) }) },
    onSettled: () => { if (queryClient.isMutating({ mutationKey: saving }) === 1) refreshClips() },
  })
  const save = useAction((b: { name?: string; description?: string }) => api.updateCollection(data.id, b), {
    onSuccess: (now, b) => {
      queryClient.setQueryData<CollectionDetail>(key, (old) => old && { ...old, name: now.name, description: now.description }); refreshClips()
      if (b.name !== undefined) setName((x) => (x?.trim() === b.name ? null : x))
      if (b.description !== undefined) setDescription((x) => (x === b.description ? null : x))
    },
  })
  const send = useAction(() => api.exportCollection(data.id, { render: same ?? {}, titles }), { onSuccess: () => { refreshClips(); toast(t('informes.exp_empezada')) } })
  const remove = useAction(() => api.deleteCollection(data.id), { onSuccess: () => { refreshClips(); void go('/clips') } })
  const set = (patch: ClipRender) => setSame((s) => ({ ...s, ...patch }))
  const total = items.reduce((s, i) => s + i.clip.t_end - i.clip.t_start, 0)

  return (
    <div className="page co">
      <header className="co-head">
        <Link className="small" to="/clips"><ArrowLeft size={14} aria-hidden /> {t('informes.colecciones')}</Link>
        <div className="row"><Input className="co-name" aria-label={t('analisis.ev_coleccion_nombre')} value={name ?? data.name} maxLength={200} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name?.trim() && name.trim() !== data.name) save.mutate({ name: name.trim() }); else setName(null) }} />
          <Button variant="ghost" icon={<Trash2 size={16} />} aria-label={t('informes.borrar_coleccion')} title={t('informes.borrar_coleccion')} onClick={() => setConfirm(true)} /></div>
        <Textarea rows={1} aria-label={t('informes.descripcion')} placeholder={t('informes.descripcion_ejemplo')} value={description ?? data.description} onChange={(e) => setDescription(e.target.value)} onBlur={() => { if (description !== null && description !== data.description) save.mutate({ description }); else setDescription(null) }} />
      </header>
      {!items.length || !current ? <Empty title={t('informes.coleccion_vacia')}>{t('informes.coleccion_vacia_texto')}</Empty> : (
        <div className="co-body">
          <section aria-label={t('informes.orden')}>
            <p className="small muted">{tn('informes.n_clips', items.length)} · <span className="num">{fmtTime(total)}</span> · {t('informes.orden_ayuda')}</p>
            <SortableList items={items} label={t('informes.orden')} nameOf={(i) => i.clip.title} onMove={(from, to) => { const id = items[from].id, after = move(items, from, to)[to - 1]?.id ?? null; setIndex(follow(at, from, to)); order.mutate({ id, edit: (list) => placeAfter(list, id, after) }) }}>
              {(i, n) => (
                <div className={cx('co-item', n === at && 'on')}>
                  <button type="button" className="cl-main" aria-current={n === at || undefined} onClick={() => setIndex(n)}>
                    <span className="num cl-clock">{i.clip.clock.label}</span>
                    <span className="cl-text"><span className="truncate">{i.clip.title}</span><span className="xs muted truncate">{i.clip.match_title}</span></span>
                    <span className="num xs muted">{t('comun.segundos', { n: fmtNumber(i.clip.t_end - i.clip.t_start, 0) })}</span>
                  </button>
                  <CommentField value={i.comment} name={i.clip.title} onSave={(comment) => order.mutate({ id: i.id, edit: (list) => list.map((x) => (x.id === i.id ? { ...x, comment } : x)) })} />
                  <Link className="btn sm ghost icon" to={`/partido/${i.clip.match_id}/clips?clip=${i.clip.id}`} aria-label={t('informes.editar_clip', { x: i.clip.title })} title={t('informes.ajustar_clip')}><SquarePen size={15} /></Link>
                  <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('informes.sacar', { x: i.clip.title })} title={t('informes.sacar_titulo')} onClick={() => order.mutate({ id: i.id, edit: (list) => list.filter((x) => x.id !== i.id) })} />
                </div>
              )}
            </SortableList>
          </section>
          <section className="co-side" aria-label={t('informes.montaje')}>
            <div className="co-player"><ChainPlayer ref={chain} items={chainItems} index={at} onIndex={setIndex}
              overlay={(item, box, time, asset) => <Framing clip={item.clip!} render={{ ...item.clip!.render, ...same }} asset={asset} box={box} time={time} />} /></div>
            <p className="xs muted">{t('informes.previa_montaje')}</p>
            <h2>{t('informes.exportar')}</h2>
            <Check label={t('informes.montaje_rotulos')} checked={titles} onChange={(e) => setTitles(e.target.checked)} />
            <Check label={t('informes.montaje_propios')} checked={!same} onChange={(e) => setSame(e.target.checked ? null : { aspect: 'source', annotations: false, audio: 'original' })} />
            {same && <>
              <AspectField render={same} onChange={set} />
              <Check label={t('informes.con_dibujos')} checked={same.annotations ?? false} onChange={(e) => set({ annotations: e.target.checked })} />
              <Check label={t('informes.con_sonido')} checked={same.audio === 'original'} onChange={(e) => set({ audio: e.target.checked ? 'original' : 'mute' })} />
            </>}
            <Button variant="primary" icon={<Upload size={16} />} busy={send.isPending} onClick={() => send.mutate()}>{t('informes.exportar_montaje')}</Button>
            <ExportList items={exports} onAgain={() => send.mutate()} />
          </section>
        </div>
      )}
      <Modal open={confirm} title={t('informes.borrar_coleccion')} onClose={() => setConfirm(false)} footer={<><Button onClick={() => setConfirm(false)}>{t('comun.cancelar')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t('informes.borrar_coleccion')}</Button></>}>{t('informes.borrar_coleccion_texto')}</Modal>
    </div>
  )
}

function CommentField({ value, name, onSave }: { value: string; name: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return <Input className="co-comment" aria-label={t('informes.comentario_de', { x: name })} placeholder={t('informes.comentario_corto')} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== value) onSave(text) }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}
