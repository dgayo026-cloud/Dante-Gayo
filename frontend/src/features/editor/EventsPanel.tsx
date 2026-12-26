import { Check, Download, Film, FolderInput, GitMerge, MoreHorizontal, Pencil, Route, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/api/client'
import { refreshMatch, useAction } from '@/api/queries'
import type { EventInput, Id, MatchEvent } from '@/api/types'
import { byMatchOrder } from '@/features/player/matchClock'
import { t, tn } from '@/i18n'
import { Button, Check as CheckBox, Empty, Field, Input, Kbd, Modal, Select, toast } from '@/ui'
import { useEditor } from './context'
import { toastUndo } from './edits'
import { PersonSelect } from './EventFields'
import { EventForm } from './EventForm'
import { EventRow } from './EventRow'
import { ImportEvents } from './ImportEvents'
import { SequenceDialog } from './SequenceDialog'
import { outcomeLabel, typeOf } from './taxonomy'
import { VirtualList } from './VirtualList'

export interface ListFilter { what: string; status: 'active' | 'proposed' | 'rejected' | 'all'; mine: boolean; text: string }
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** `what` es "family:<id>", "type:<id>" o vacío. */
export function filterEvents(events: MatchEvent[], f: ListFilter, playerId: Id | null): MatchEvent[] {
  const [kind, id] = f.what.split(/:(.*)/s), words = plain(f.text).split(/\s+/).filter(Boolean)
  return events.filter((e) => {
    if (kind === 'family' && e.family !== id) return false
    if (kind === 'type' && e.type !== id) return false
    if (f.status === 'active' && e.review_status === 'rejected') return false
    if (f.status === 'proposed' && e.review_status !== 'proposed' && e.review_status !== 'deferred') return false
    if (f.status === 'rejected' && e.review_status !== 'rejected') return false
    if (f.mine && playerId && e.player_id !== playerId && !e.participants.some((p) => p.player_id === playerId)) return false
    if (!words.length) return true
    const text = plain([e.type_label, e.player_name, e.notes, e.clock.label, ...e.tags, ...e.participants.map((p) => p.player_name)].join(' '))
    return words.every((w) => text.includes(w))
  })
}

/** El evento más cercano a un instante del vídeo: por ahí se empieza a leer la lista. */
export const nearestTo = (events: MatchEvent[], assetId: Id, t: number): Id | null =>
  events.reduce<MatchEvent | null>((best, e) => (e.asset_id === assetId && e.review_status !== 'rejected' && (!best || Math.abs(e.t - t) < Math.abs(best.t - t)) ? e : best), null)?.id ?? null

/** `createdId` es la última jugada etiquetada: la lista va hasta ella. */
export function EventsPanel({ selected, createdId, onDelete }: { selected: MatchEvent | null; createdId: Id | null; onDelete: (e: MatchEvent) => void }) {
  const ed = useEditor(), { tax, events, playerId } = ed
  const [filter, setFilter] = useState<ListFilter>({ what: '', status: 'active', mine: false, text: '' })
  const [checked, setChecked] = useState<Set<Id>>(new Set())
  const [anchor, setAnchor] = useState<Id | null>(null)
  const list = useMemo(() => filterEvents(events, filter, playerId).sort(byMatchOrder(ed.match, (e) => e.t)), [ed.match, events, filter, playerId])
  const picked = useMemo(() => events.filter((e) => checked.has(e.id)), [events, checked])
  const [currentId, setCurrentId] = useState<Id | null>(() => selected?.id ?? nearestTo(events, ed.asset.id, ed.time.t)), top = useRef(0)
  useEffect(() => { if (selected) setCurrentId(selected.id) }, [selected])
  useEffect(() => { if (createdId) setCurrentId(createdId) }, [createdId])
  const [importing, setImporting] = useState(false)
  if (selected) return <EventForm key={selected.id} event={selected} onDelete={onDelete} />

  const set = (p: Partial<ListFilter>) => setFilter({ ...filter, ...p })
  const toggle = (e: MatchEvent, extend: boolean) => {
    const next = new Set(checked), from = extend && anchor ? list.findIndex((x) => x.id === anchor) : -1, to = list.findIndex((x) => x.id === e.id)
    if (from >= 0) for (const x of list.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x.id)
    else if (!next.delete(e.id)) next.add(e.id)
    setChecked(next); setAnchor(e.id)
  }
  const used = new Set(events.map((e) => e.type))
  return (
    <div className="ed-fill">
      <div className="ed-filters">
        <Input type="search" aria-label={t('editor.buscar_eventos')} placeholder={t('editor.buscar_eventos')} value={filter.text} onChange={(e) => set({ text: e.target.value })} />
        <div className="ed-two">
          <Select aria-label={t('editor.tipo')} value={filter.what} onChange={(e) => set({ what: e.target.value })}>
            <option value="">{t('editor.todos_los_tipos')}</option>
            {tax.families.map((f) => {
              const types = tax.types.filter((x) => x.family === f.id && used.has(x.id))
              return types.length > 0 && <optgroup key={f.id} label={f.label}><option value={`family:${f.id}`}>{t('editor.toda_familia', { x: f.label })}</option>{types.map((x) => <option key={x.id} value={`type:${x.id}`}>{x.label}</option>)}</optgroup>
            })}
          </Select>
          <Select aria-label={t('editor.revision_humana')} value={filter.status} onChange={(e) => set({ status: e.target.value as ListFilter['status'] })}>
            <option value="active">{t('editor.ver_vigentes')}</option><option value="proposed">{t('editor.ver_propuestos')}</option><option value="rejected">{t('editor.ver_rechazados')}</option><option value="all">{t('editor.ver_todos')}</option>
          </Select>
        </div>
        <div className="row between">
          <CheckBox label={t('editor.solo_jugador')} checked={filter.mine} disabled={!playerId} onChange={(e) => set({ mine: e.target.checked })} />
          <span className="row"><span className="xs muted">{tn('editor.n_eventos', list.length)}</span><FileMenu onImport={() => setImporting(true)} /></span>
        </div>
      </div>
      {picked.length > 0 && <BulkBar picked={picked} onClear={() => setChecked(new Set())} />}
      {list.length ? (
        <VirtualList items={list} rowHeight={42} label={t('editor.eventos')} keyOf={(e) => e.id} current={currentId} top={top} render={(e) => (
          <EventRow event={e} selected={e.id === currentId} outcome={outcomeLabel(tax, e.outcome)} onOpen={() => ed.select(e.id)}
            leading={<label className="ed-tick"><input type="checkbox" checked={checked.has(e.id)} aria-label={t('editor.seleccionar_x', { x: `${e.type_label} ${e.clock.label}` })} onChange={(c) => toggle(e, (c.nativeEvent as MouseEvent).shiftKey)} /></label>} />
        )} />
      ) : events.length ? (
        <div className="ed-pad"><Empty title={t('editor.filtro_vacio')} action={<Button size="sm" onClick={() => setFilter({ what: '', status: 'active', mine: false, text: '' })}>{t('editor.quitar_filtros')}</Button>} /></div>
      ) : (
        <div className="ed-pad"><Empty title={t('editor.sin_eventos')} action={<Button size="sm" icon={<FolderInput size={14} />} onClick={() => setImporting(true)}>{t('editor.importar_eventos')}</Button>}>{t('editor.sin_eventos_ayuda_1')} <Kbd>R</Kbd> {t('editor.sin_eventos_ayuda_2')} <Kbd>P</Kbd> {t('editor.sin_eventos_ayuda_3')}</Empty></div>
      )}
      {importing && <ImportEvents matchId={ed.match.id} assetId={ed.asset.id} onClose={() => setImporting(false)} />}
    </div>
  )
}

/** Descargar todos los eventos vigentes, o traerlos de un archivo. */
function FileMenu({ onImport }: { onImport: () => void }) {
  const { match, events } = useEditor()
  const ref = useRef<HTMLDetailsElement>(null)
  const close = () => { if (ref.current) ref.current.open = false }
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [])
  return (
    <details ref={ref} className="ed-menu" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      <summary aria-label={t('editor.mas_acciones')} title={t('editor.mas_acciones')}><MoreHorizontal size={17} aria-hidden /></summary>
      <div onClick={close}>
        {events.length > 0 && (['csv', 'json'] as const).map((f) => <a key={f} href={api.exportEventsUrl(match.id, f)} download><Download size={15} aria-hidden />{t(`editor.exportar_${f}`)}</a>)}
        <button type="button" onClick={onImport}><FolderInput size={15} aria-hidden />{t('editor.importar_eventos')}</button>
      </div>
    </details>
  )
}

function BulkBar({ picked, onClear }: { picked: MatchEvent[]; onClear: () => void }) {
  const { match } = useEditor()
  const [dialog, setDialog] = useState<'edit' | 'merge' | 'sequence' | null>(null)
  const ids = picked.map((e) => e.id)
  const done = (text: string) => { refreshMatch(match.id); onClear(); void toastUndo(match.id, text) }
  const bulk = useAction((b: { action: 'confirm' | 'reject' | 'delete' }) => api.bulkEvents(match.id, { ids, action: b.action }), {
    onSuccess: (r, b) => done(tn(b.action === 'confirm' ? 'editor.confirmados' : b.action === 'reject' ? 'editor.rechazados' : 'editor.borrados', (r as { n: number }).n)),
  })
  const clips = useAction(() => api.clipsFromEvents({ event_ids: ids, merge_overlaps: false }), { onSuccess: (r) => { refreshMatch(match.id); onClear(); toast(tn('editor.clips_creados', r.clips.length)) } })
  return (
    <div className="ed-bulk" role="toolbar" aria-label={tn('editor.seleccionados', picked.length)}>
      <strong className="small">{tn('editor.seleccionados', picked.length)}</strong>
      <Button size="sm" icon={<Check size={14} />} onClick={() => bulk.mutate({ action: 'confirm' })}>{t('editor.confirmar')}</Button>
      <Button size="sm" icon={<X size={14} />} onClick={() => bulk.mutate({ action: 'reject' })}>{t('editor.rechazar')}</Button>
      <Button size="sm" icon={<Pencil size={14} />} onClick={() => setDialog('edit')}>{t('editor.cambiar')}</Button>
      <Button size="sm" icon={<Film size={14} />} busy={clips.isPending} onClick={() => clips.mutate()}>{t('editor.crear_clips')}</Button>
      {picked.length > 1 && <Button size="sm" icon={<GitMerge size={14} />} onClick={() => setDialog('merge')}>{t('editor.fusionar')}</Button>}
      {picked.length > 1 && <Button size="sm" icon={<Route size={14} />} disabled={new Set(picked.map((e) => e.asset_id)).size > 1} onClick={() => setDialog('sequence')}>{t('editor.sec_unir')}</Button>}
      <Button size="sm" variant="danger" icon={<Trash2 size={14} />} onClick={() => bulk.mutate({ action: 'delete' })}>{t('comun.borrar')}</Button>
      <Button size="sm" variant="ghost" onClick={onClear}>{t('editor.quitar_seleccion')}</Button>
      {dialog === 'edit' && <BulkEdit picked={picked} onClose={() => setDialog(null)} onDone={(n) => done(tn('editor.cambiados', n))} />}
      {dialog === 'sequence' && <SequenceDialog events={picked} onClose={() => setDialog(null)} onDone={onClear} />}
      {dialog === 'merge' && <MergeDialog picked={picked} onClose={() => setDialog(null)} onDone={() => done(tn('editor.fusionados', picked.length))} />}
    </div>
  )
}

/** Solo se cambia lo que se rellena: lo demás queda como está en cada evento. */
function BulkEdit({ picked, onClose, onDone }: { picked: MatchEvent[]; onClose: () => void; onDone: (n: number) => void }) {
  const { match, tax, people } = useEditor()
  const [player, setPlayer] = useState<Id | null>(null), [outcome, setOutcome] = useState(''), [tag, setTag] = useState('')
  const oneType = new Set(picked.map((e) => e.type)).size === 1 ? typeOf(tax, picked[0].type) : null
  const patch: Partial<EventInput> = { ...(player && { player_id: player }), ...(outcome && { outcome }) }
  const save = useAction(async () => {
    let n = 0
    if (Object.keys(patch).length) n = (await api.bulkEvents(match.id, { ids: picked.map((e) => e.id), action: 'update', patch })).n
    // Las etiquetas se añaden a las de cada evento, así que hay que agrupar por las que ya tienen.
    if (tag.trim()) {
      const groups = new Map<string, MatchEvent[]>()
      for (const e of picked) if (!e.tags.includes(tag.trim())) { const k = JSON.stringify(e.tags); groups.set(k, [...(groups.get(k) ?? []), e]) }
      for (const g of groups.values()) n = Math.max(n, (await api.bulkEvents(match.id, { ids: g.map((e) => e.id), action: 'update', patch: { tags: [...g[0].tags, tag.trim()] } })).n)
    }
    return n
  }, { onSuccess: onDone })
  return (
    <Modal open title={tn('editor.cambiar_n', picked.length)} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" busy={save.isPending} disabled={!Object.keys(patch).length && !tag.trim()} onClick={() => save.mutate()}>{t('editor.aplicar_cambios')}</Button></>}>
      <p className="small muted">{t('editor.cambiar_ayuda')}</p>
      <Field label={t('editor.jugador')}>{(p) => <PersonSelect {...p} people={people} match={match} value={player} onChange={setPlayer} empty={t('editor.dejar_igual')} />}</Field>
      {oneType && oneType.outcomes.length > 0 && <Field label={t('editor.resultado')}>{(p) => <Select {...p} value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="">{t('editor.dejar_igual')}</option>{oneType.outcomes.map((o) => <option key={o} value={o}>{outcomeLabel(tax, o)}</option>)}</Select>}</Field>}
      <Field label={t('editor.anadir_etiqueta')}>{(p) => <Input {...p} value={tag} onChange={(e) => setTag(e.target.value)} />}</Field>
    </Modal>
  )
}

function MergeDialog({ picked, onClose, onDone }: { picked: MatchEvent[]; onClose: () => void; onDone: () => void }) {
  const { match } = useEditor()
  const [keep, setKeep] = useState((picked.find((e) => e.review_status === 'confirmed' || e.review_status === 'corrected') ?? picked[0]).id)
  const merge = useAction(() => api.mergeEvents(match.id, { keep_id: keep, merge_ids: picked.map((e) => e.id).filter((id) => id !== keep) }), { onSuccess: onDone })
  return (
    <Modal open title={t('editor.fusionar_titulo')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" busy={merge.isPending} onClick={() => merge.mutate()}>{tn('editor.fusionar_n', picked.length)}</Button></>}>
      <p className="small muted">{t('editor.fusionar_ayuda')}</p>
      <fieldset className="ed-radios"><legend className="small">{t('editor.cual_se_queda')}</legend>
        {picked.map((e) => <label key={e.id} className="check"><input type="radio" name="keep" checked={keep === e.id} onChange={() => setKeep(e.id)} />{[e.clock.label, e.type_label, e.player_name, t(`editor.estado_${e.review_status}`)].filter(Boolean).join(' · ')}</label>)}
      </fieldset>
    </Modal>
  )
}
