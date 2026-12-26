/** Patrones de un rival: lo que se ha visto repetirse, cuántas veces, en cuántos partidos y los clips que lo contradicen. */
import { useQuery } from '@tanstack/react-query'
import { CirclePlay, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { refresh, useAction } from '@/api/queries'
import type { Id, Phase, RivalPattern } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { PHASES } from '@/features/stats/filters'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Field, Input, Loading, Modal, Select, Textarea, toast } from '@/ui'
import { ClipPicker } from './ClipPicker'
import './reports.css'

export function Patterns({ teamId, projectId, matchIds, onEvidence }: { teamId: Id; projectId: Id; matchIds: Id[]; onEvidence: (r: EvidenceRequest) => void }) {
  const q = useQuery({ queryKey: ['patterns', teamId], queryFn: () => api.rivalPatterns(teamId) })
  const [open, setOpen] = useState<RivalPattern | 'new' | null>(null)
  const done = () => refresh(['patterns'], ['reports'], ['report'])
  const remove = useAction((id: Id) => api.deletePattern(id), { onSuccess: done })
  // Lo que cuenta en la frecuencia es la etiqueta; se enseñan esas jugadas, no solo los clips elegidos.
  const show = useAction(async (p: RivalPattern) => {
    if (!p.tag) return { title: p.title, clip_ids: p.clip_ids }
    const [{ events }, ...sequences] = await Promise.all([api.events({ match_id: matchIds, tag: [p.tag], limit: 2000 }), ...matchIds.map(api.sequences)])
    const found = sequences.flat().filter((s) => s.tags.includes(p.tag!) && s.review_status !== 'rejected' && s.review_status !== 'proposed')
    return { title: p.title, event_ids: events.filter((e) => e.counts).map((e) => e.id), refs: found.map((s) => ({ kind: 'sequence' as const, id: s.id, label: s.title, match_id: s.match_id })) }
  }, { onSuccess: onEvidence })
  return (
    <section className="col" aria-labelledby="patrones">
      <header className="row wrap"><h2 id="patrones">{t('informes.patrones')}</h2><span className="grow" /><Button size="sm" icon={<Plus size={15} />} onClick={() => setOpen('new')}>{t('informes.patron_nuevo')}</Button></header>
      {q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Loading height={120} /> : !q.data.length ? <Empty title={t('informes.sin_patrones')}>{t('informes.sin_patrones_texto')}</Empty> : (
        <ul className="ob">{q.data.map((p) => (
          <li key={p.id}>
            <div className="grow">
              <h3>{p.title}</h3>
              <p className="small muted row wrap">{p.phase && <Chip outline>{t(`analisis.fase_${p.phase}`)}</Chip>}
                <span><strong className="num">{tn('informes.patron_veces', p.frequency)}</strong> {t('informes.patron_en', { n: p.n_matches, total: p.matches_observed })}</span>
                <span>{t('informes.patron_min', { n: fmtNumber(p.observed_min) })}</span>
                <span>{p.tag ? t('informes.patron_por_etiqueta', { x: p.tag }) : t('informes.patron_por_clips')}</span></p>
              {p.description && <p className="small">{p.description}</p>}
              <div className="row wrap">
                {p.frequency > 0 && <button type="button" className="ref-btn" disabled={show.isPending} onClick={() => show.mutate(p)}><CirclePlay size={14} aria-hidden />{t('informes.patron_verlo')}</button>}
                {p.tag && p.clip_ids.length > 0 && <button type="button" className="ref-btn" onClick={() => onEvidence({ title: p.title, clip_ids: p.clip_ids })}><CirclePlay size={14} aria-hidden />{tn('informes.patron_ejemplos', p.clip_ids.length)}</button>}
                {p.counter_clip_ids.length ? <button type="button" className="ref-btn" onClick={() => onEvidence({ title: t('informes.patron_contra_de', { x: p.title }), clip_ids: p.counter_clip_ids })}><CirclePlay size={14} aria-hidden />{tn('informes.patron_contra', p.counter_clip_ids.length)}</button> : <span className="xs muted">{t('informes.patron_sin_contra')}</span>}
              </div>
            </div>
            <div className="ob-side">
              <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={t('informes.patron_editar', { x: p.title })} title={t('comun.editar')} onClick={() => setOpen(p)} />
              <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('informes.patron_borrar', { x: p.title })} title={t('comun.borrar')} onClick={() => remove.mutate(p.id)} />
            </div>
          </li>
        ))}</ul>
      )}
      {open && <PatternDialog teamId={teamId} projectId={projectId} matchIds={matchIds} pattern={open === 'new' ? null : open} onClose={() => setOpen(null)} onSaved={() => { done(); setOpen(null) }} />}
    </section>
  )
}

function PatternDialog({ teamId, projectId, matchIds, pattern: p, onClose, onSaved }: { teamId: Id; projectId: Id; matchIds: Id[]; pattern: RivalPattern | null; onClose: () => void; onSaved: () => void }) {
  const tags = useQuery({ queryKey: ['tags', projectId], queryFn: () => api.tags(projectId) }).data ?? []
  const [form, setForm] = useState({ title: p?.title ?? '', phase: p?.phase ?? '', tag: p?.tag ?? '', description: p?.description ?? '', clip_ids: p?.clip_ids ?? [], counter_clip_ids: p?.counter_clip_ids ?? [] })
  const set = (x: Partial<typeof form>) => setForm((f) => ({ ...f, ...x }))
  const save = useAction(() => {
    const body = { ...form, title: form.title.trim(), phase: (form.phase || null) as Phase | null, tag: form.tag.trim() || null }
    return p ? api.updatePattern(p.id, body) : api.createPattern(teamId, body)
  }, { onSuccess: () => { toast(t('informes.patron_guardado')); onSaved() } })
  const theirs = (c: { match_id: Id }) => matchIds.includes(c.match_id)
  return (
    <Modal open wide title={t(p ? 'informes.patron_cambiar' : 'informes.patron_nuevo')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!form.title.trim()} busy={save.isPending} onClick={() => save.mutate()}>{t('comun.guardar')}</Button></>}>
      <div className="ob-form">
        <Field label={t('informes.patron_que')}>{(f) => <Input {...f} autoFocus maxLength={200} value={form.title} placeholder={t('informes.patron_ejemplo')} onChange={(e) => set({ title: e.target.value })} />}</Field>
        <div className="ob-two">
          <Field label={t('informes.patron_fase')}>{(f) => <Select {...f} value={form.phase} onChange={(e) => set({ phase: e.target.value })}><option value="">{t('informes.patron_fase_ninguna')}</option>{PHASES.map((x) => <option key={x} value={x}>{t(`analisis.fase_${x}`)}</option>)}</Select>}</Field>
          <Field label={t('informes.patron_etiqueta')} hint={t('informes.patron_etiqueta_ayuda')}>{(f) => <><Input {...f} list="patron-etiquetas" value={form.tag} onChange={(e) => set({ tag: e.target.value })} /><datalist id="patron-etiquetas">{tags.map((x) => <option key={x.tag} value={x.tag} />)}</datalist></>}</Field>
        </div>
        <Field label={t('informes.patron_descripcion')}>{(f) => <Textarea {...f} rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} />}</Field>
        <ClipPicker projectId={projectId} label={t('informes.patron_clips')} value={form.clip_ids} onChange={(clip_ids) => set({ clip_ids })} only={theirs} />
        <ClipPicker projectId={projectId} label={t('informes.patron_clips_contra')} value={form.counter_clip_ids} onChange={(counter_clip_ids) => set({ counter_clip_ids })} only={theirs} />
      </div>
    </Modal>
  )
}
