/** Objetivos de trabajo: salen de un partido y se comprueban en otro, con clips de los dos. */
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, CirclePlay, CircleX, Pencil, Plus, Target, Trash2, TrendingUp } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, useAction } from '@/api/queries'
import type { Id, Objective } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { t, tn } from '@/i18n'
import { Button, Empty, Field, Input, Modal, Segmented, Select, Textarea, toast } from '@/ui'
import { ClipPicker } from './ClipPicker'
import './reports.css'

const STATUS = {
  open: { icon: Target, tone: 'info' }, improving: { icon: TrendingUp, tone: 'good' }, achieved: { icon: CheckCircle2, tone: 'good' }, dropped: { icon: CircleX, tone: 'idle' },
} as const
const ORDER = ['open', 'improving', 'achieved', 'dropped'] as const

export function Objectives({ projectId, playerId, objectives, onEvidence }: { projectId: Id; playerId: Id; objectives: Objective[]; onEvidence: (r: EvidenceRequest) => void }) {
  const [open, setOpen] = useState<Objective | 'new' | null>(null)
  const matches = useQuery({ queryKey: keys.matches({ project_id: projectId }), queryFn: () => api.matches({ project_id: projectId }) }).data
  const name = (id: Id | null) => matches?.find((m) => m.id === id)?.title
  const done = () => refresh(['player'], ['objectives'])
  const update = useAction(({ id, status }: { id: Id; status: Objective['status'] }) => api.updateObjective(id, { status }), { onSuccess: done })
  const remove = useAction((id: Id) => api.deleteObjective(id), { onSuccess: done })
  const list = objectives.toSorted((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || b.updated_at.localeCompare(a.updated_at))
  return (
    <section className="col" aria-labelledby="objetivos">
      <header className="row wrap"><h2 id="objetivos">{t('informes.objetivos')}</h2><span className="grow" /><Button size="sm" icon={<Plus size={15} />} onClick={() => setOpen('new')}>{t('informes.objetivo_nuevo')}</Button></header>
      {!list.length ? <Empty title={t('informes.sin_objetivos')}>{t('informes.sin_objetivos_texto')}</Empty> : <ul className="ob">{list.map((o) => {
        const { icon: I, tone } = STATUS[o.status]
        return (
          <li key={o.id} data-status={o.status}>
            <div className="grow">
              <h3>{o.title}</h3>
              {o.description && <p className="small">{o.description}</p>}
              <p className="xs muted">
                {name(o.origin_match_id) && <>{t('informes.objetivo_sale_de')} <Link to={`/partido/${o.origin_match_id}/datos`}>{name(o.origin_match_id)}</Link></>}
                {name(o.review_match_id) && <> · {t('informes.objetivo_revisado_en')} <Link to={`/partido/${o.review_match_id}/datos`}>{name(o.review_match_id)}</Link></>}
              </p>
              {o.review_notes && <p className="small ob-review">{o.review_notes}</p>}
              {o.clip_ids.length > 0 && <button type="button" className="ref-btn" onClick={() => onEvidence({ title: o.title, clip_ids: o.clip_ids })}><CirclePlay size={14} aria-hidden />{tn('informes.ver_clips', o.clip_ids.length)}</button>}
            </div>
            <div className="ob-side">
              <span className={`status ${tone}`}><I size={15} aria-hidden /><Select className="ob-status" aria-label={t('informes.objetivo_estado', { x: o.title })} value={o.status} onChange={(e) => update.mutate({ id: o.id, status: e.target.value as Objective['status'] })}>{ORDER.map((s) => <option key={s} value={s}>{t(`informes.objetivo_${s}`)}</option>)}</Select></span>
              <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={t('informes.objetivo_editar', { x: o.title })} title={t('comun.editar')} onClick={() => setOpen(o)} />
              <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('informes.objetivo_borrar', { x: o.title })} title={t('comun.borrar')} onClick={() => remove.mutate(o.id)} />
            </div>
          </li>
        )
      })}</ul>}
      {open && <ObjectiveDialog projectId={projectId} playerId={playerId} objective={open === 'new' ? null : open} matches={matches ?? []} onClose={() => setOpen(null)} onSaved={() => { done(); setOpen(null) }} />}
    </section>
  )
}

function ObjectiveDialog({ projectId, playerId, objective: o, matches, onClose, onSaved }: { projectId: Id; playerId: Id; objective: Objective | null; matches: { id: Id; title: string }[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ title: o?.title ?? '', description: o?.description ?? '', origin_match_id: o?.origin_match_id ?? '', review_match_id: o?.review_match_id ?? '', review_notes: o?.review_notes ?? '', status: o?.status ?? 'open' as Objective['status'], clip_ids: o?.clip_ids ?? [] })
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }))
  const save = useAction(() => {
    const body = { ...form, title: form.title.trim(), origin_match_id: form.origin_match_id || null, review_match_id: form.review_match_id || null }
    return o ? api.updateObjective(o.id, body) : api.createObjective({ ...body, player_id: playerId })
  }, { onSuccess: () => { toast(t('informes.objetivo_guardado')); onSaved() } })
  const matchField = (key: 'origin_match_id' | 'review_match_id', label: string, without?: string) => (
    <Field label={label}>{(p) => <Select {...p} value={form[key]} onChange={(e) => set({ [key]: e.target.value })}><option value="">{t('informes.sin_partido')}</option>{matches.filter((m) => m.id !== without).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</Select>}</Field>
  )
  return (
    <Modal open wide title={t(o ? 'informes.objetivo_cambiar' : 'informes.objetivo_nuevo')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!form.title.trim()} busy={save.isPending} onClick={() => save.mutate()}>{t('comun.guardar')}</Button></>}>
      <div className="ob-form">
        <Field label={t('informes.objetivo_que')}>{(p) => <Input {...p} autoFocus maxLength={200} value={form.title} placeholder={t('informes.objetivo_ejemplo')} onChange={(e) => set({ title: e.target.value })} />}</Field>
        <Field label={t('informes.objetivo_como')}>{(p) => <Textarea {...p} rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} />}</Field>
        <div className="ob-two">{matchField('origin_match_id', t('informes.objetivo_origen'))}{matchField('review_match_id', t('informes.objetivo_revision'), form.origin_match_id)}</div>
        {form.review_match_id && <Field label={t('informes.objetivo_notas')}>{(p) => <Textarea {...p} rows={2} value={form.review_notes} onChange={(e) => set({ review_notes: e.target.value })} />}</Field>}
        <Segmented label={t('informes.objetivo_estado_corto')} value={form.status} onChange={(status) => set({ status })} options={ORDER.map((s) => ({ value: s, label: t(`informes.objetivo_${s}`) }))} />
        <ClipPicker projectId={projectId} label={t('informes.objetivo_clips')} value={form.clip_ids} onChange={(clip_ids) => set({ clip_ids })} only={(c) => !(form.origin_match_id || form.review_match_id) || c.match_id === form.origin_match_id || c.match_id === form.review_match_id} />
      </div>
    </Modal>
  )
}
