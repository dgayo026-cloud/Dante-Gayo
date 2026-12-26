/** Quién tiene el balón: marcarlo en un rango, o confirmar, cambiar y borrar lo que propuso el análisis. */
import { useQuery } from '@tanstack/react-query'
import { Check, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction } from '@/api/queries'
import type { ControlInterval, Id, MatchDetail } from '@/api/types'
import { labelAt, mapRange } from '@/features/player/matchClock'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Loading, Modal, Notice, Status } from '@/ui'
import { useEditor } from './context'
import { toastUndo } from './edits'
import { sidesOf } from './people'

const FREE = ['contested', 'out', 'unknown'] as const
const pending = (c: ControlInterval) => c.review_status === 'proposed' || c.review_status === 'deferred'
const holderOf = (c: Pick<ControlInterval, 'state' | 'team_id'>) => (c.state === 'team' ? `team:${c.team_id}` : c.state)
const bodyOf = (holder: string): Pick<ControlInterval, 'state' | 'team_id'> => (holder.startsWith('team:') ? { state: 'team', team_id: holder.slice(5) } : { state: holder as ControlInterval['state'], team_id: null })
/** Con el nombre del equipo cuando lo hay. */
const holderLabel = (match: MatchDetail, holder: string) => (holder.startsWith('team:') ? match.teams.find((x) => x.id === holder.slice(5))?.name ?? t('editor.equipo') : t(`editor.quien_${holder as (typeof FREE)[number]}`))

/** `id` es el intervalo tocado en la cronología. Sin él se trabaja con el rango marcado. */
export function ControlDialog({ id, onClose }: { id: Id | null; onClose: () => void }) {
  const { match } = useEditor()
  const q = useQuery({ queryKey: keys.derived(match.id, 'control'), queryFn: () => api.control(match.id) })
  if (!q.data) return <Modal open title={t('editor.balon_titulo')} onClose={onClose}>{q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</Modal>
  const one = q.data.find((c) => c.id === id)
  return id && !one ? null : <Editor all={q.data} one={one ?? null} onClose={onClose} />
}

function Editor({ all, one, onClose }: { all: ControlInterval[]; one: ControlInterval | null; onClose: () => void }) {
  const { match, asset, range } = useEditor()
  const [holder, setHolder] = useState(one ? holderOf(one) : '')
  const span = one ? { start: one.t_start, end: one.t_end } : range
  const inside = span && !one ? all.filter((c) => {
    const at = c.review_status === 'rejected' ? null : mapRange(match.assets, c.asset_id, asset.id, { start: c.t_start, end: c.t_end })
    return at && at.start < span.end && at.end > span.start
  }) : []
  const proposed = inside.filter(pending)
  // El servidor sustituye lo que pisa dentro del mismo vídeo. Si este momento está marcado en otra cámara, se guarda allí, o contaría dos veces.
  const other = new Set(inside.map((c) => c.asset_id)).size === 1 ? inside[0].asset_id : asset.id
  const there = span && mapRange(match.assets, asset.id, other, span), back = there && mapRange(match.assets, other, asset.id, there)
  const fits = !!back && Math.abs(back.start - span.start) + Math.abs(back.end - span.end) < 0.05
  const video = fits ? other : asset.id, target = fits ? there : span
  const kept = inside.some((c) => c.asset_id !== video)
  const sides = sidesOf(match)
  const done = (text: string) => { refreshMatch(match.id); void toastUndo(match.id, text); onClose() }
  const save = useAction(() => (one
    ? api.updateControl(one.id, holder === holderOf(one) ? { review_status: 'confirmed' } : { ...bodyOf(holder), review_status: one.source === 'auto' ? 'corrected' : 'confirmed' })
    : api.addControl(match.id, { asset_id: video, t_start: target!.start, t_end: target!.end, ...bodyOf(holder) })), { onSuccess: () => done(t('editor.balon_guardado', { x: holderLabel(match, holder) })) })
  const remove = useAction(() => api.deleteControl(one!.id), { onSuccess: () => done(t('editor.balon_borrado')) })
  const accept = useAction(() => api.updateControls(match.id, proposed.map((c) => c.id), 'confirmed'), { onSuccess: () => done(tn('editor.balon_confirmados', proposed.length)) })
  if (!span) return null
  return (
    <Modal open title={t('editor.balon_titulo')} onClose={onClose} footer={
      <>
        {one && <Button variant="danger" icon={<Trash2 size={15} />} busy={remove.isPending} onClick={() => remove.mutate()}>{t('comun.borrar')}</Button>}
        <span className="grow" />
        <Button onClick={onClose}>{t('comun.cancelar')}</Button>
        <Button variant="primary" busy={save.isPending} disabled={!holder || (!!one && !pending(one) && holder === holderOf(one))} onClick={() => save.mutate()}>{t(one && pending(one) && holder === holderOf(one) ? 'editor.confirmar' : 'comun.guardar')}</Button>
      </>}>
      <p className="row between"><span className="num">{labelAt(match, one?.asset_id ?? asset.id, span.start)} – {labelAt(match, one?.asset_id ?? asset.id, span.end)}</span>{one && <Status tone={pending(one) ? 'idle' : 'good'}>{t(`editor.estado_${one.review_status}`)}</Status>}</p>
      {proposed.length > 0 && (
        <Notice action={<Button size="sm" icon={<Check size={14} />} busy={accept.isPending} onClick={() => accept.mutate()}>{tn('editor.balon_aceptar', proposed.length)}</Button>}>{tn('editor.balon_propuestos', proposed.length)}</Notice>
      )}
      <fieldset className="ed-radios"><legend className="small">{t('editor.balon_quien')}</legend>
        {[...sides.map((s) => `team:${s.id}`), ...FREE].map((h) => <label key={h} className="check"><input type="radio" name="balon" checked={holder === h} onChange={() => setHolder(h)} />{holderLabel(match, h)}</label>)}
      </fieldset>
      {!sides.length && <p className="xs muted">{t('editor.balon_sin_equipos')}</p>}
      {(kept || inside.length > proposed.length) && <p className="xs muted">{t(kept ? 'editor.balon_otra_camara' : 'editor.balon_pisa')}</p>}
    </Modal>
  )
}
