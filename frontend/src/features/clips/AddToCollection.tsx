import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, useAction } from '@/api/queries'
import type { Id } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Field, Input, Modal, Select, toast } from '@/ui'
import { refreshClips } from './useClips'

/** Añade clips al final de una colección. Los que ya están no se repiten. */
export function AddToCollection({ projectId, clipIds, onClose }: { projectId: Id; clipIds: Id[]; onClose: () => void }) {
  const list = useQuery({ queryKey: keys.collections(projectId), queryFn: () => api.collections(projectId) })
  const [chosen, setChosen] = useState<string | null>(null)
  const [name, setName] = useState('')
  const target = chosen ?? list.data?.[0]?.id ?? ''
  const add = useAction(async () => {
    if (!target) return { id: (await api.createCollection({ project_id: projectId, name: name.trim(), clip_ids: clipIds })).id, added: clipIds.length }
    const old = await api.collection(target), has = new Set(old.items.map((i) => i.clip.id)), fresh = clipIds.filter((id) => !has.has(id))
    if (fresh.length) await api.setCollectionItems(target, { items: [...old.items.map((i) => ({ clip_id: i.clip.id, comment: i.comment })), ...fresh.map((clip_id) => ({ clip_id }))] })
    return { id: target, added: fresh.length }
  }, {
    onSuccess: ({ id, added }) => {
      refreshClips()
      toast(added ? tn('informes.anadidos', added) : t('informes.ya_estaban'), { action: { label: t('informes.abrir_coleccion'), run: () => { void import('@/router').then(({ router }) => router.navigate(`/clips/${id}`)) } } })
      onClose()
    },
  })
  return (
    <Modal open title={tn('informes.anadir_a_coleccion', clipIds.length)} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" busy={add.isPending} disabled={!list.data || (!target && !name.trim())} onClick={() => add.mutate()}>{t('comun.anadir')}</Button></>}>
      {list.isError ? <ErrorBox error={list.error} onRetry={() => void list.refetch()} /> : <>
        <Field label={t('informes.coleccion')}>{(p) => <Select {...p} value={target} onChange={(e) => setChosen(e.target.value)}>{list.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="">{t('informes.coleccion_nueva')}</option></Select>}</Field>
        {!target && <Field label={t('analisis.ev_coleccion_nombre')}>{(p) => <Input {...p} autoFocus value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />}</Field>}
      </>}
    </Modal>
  )
}
