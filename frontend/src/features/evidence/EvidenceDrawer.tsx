/** Panel lateral que reproduce los eventos o clips que sostienen una cifra. No bloquea la pantalla: se puede pulsar otra cifra con él abierto. */
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Clapperboard, SquarePen, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router'
import { refresh, refreshMatch, useAction, useProject } from '@/api/queries'
import type { Id, MatchEvent, Ref } from '@/api/types'
import { editorUrl } from '@/features/editor/openInEditor'
import { outcomeLabel, useTaxonomy } from '@/features/editor/taxonomy'
import { t, tn } from '@/i18n'
import { Button, Check, cx, Empty, ErrorBox, Field, Input, Loading, Notice, toast } from '@/ui'
import { itemOfEvent, loadChain, neighbour, saveChain, wantedOf, type ChainItem } from './chain'
import { ChainPlayer } from './ChainPlayer'
import './evidence.css'

export interface EvidenceRequest {
  title: string
  event_ids?: Id[]; events?: MatchEvent[]; clip_ids?: Id[]
  /** Referencias de una frase de informe o de una respuesta. */
  refs?: Ref[]
  /** Aclaración bajo el título: de dónde sale la cifra o qué le falta. */
  note?: string
}

function useEvidence(request: EvidenceRequest | null) {
  const labels = useTaxonomy(useProject().project?.id), tax = labels.taxonomy
  const wanted = useMemo(() => {
    const w = wantedOf(request?.refs ?? [])
    return { ...w, event_ids: [...new Set([...(request?.event_ids ?? []), ...w.event_ids])], clip_ids: [...new Set([...(request?.clip_ids ?? []), ...w.clip_ids])] }
  }, [request])
  const label = (id: string | null) => (id === 'unknown' ? null : outcomeLabel(tax, id))
  const q = useQuery({
    // Espera a los nombres de los resultados: cargar antes sin ellos obligaba a repetirlo todo, y el vídeo parpadeaba.
    queryKey: ['evidence', wanted, !!tax], queryFn: () => loadChain(wanted, label), staleTime: 0,
    enabled: !!request && !request.events && (!!tax || labels.isError) && wanted.event_ids.length + wanted.clip_ids.length + wanted.sequences.length > 0,
  })
  const given = useMemo(() => request?.events?.map((e) => itemOfEvent(e, label(e.outcome))), [request, tax]) // eslint-disable-line react-hooks/exhaustive-deps
  return given ? { items: given, lost: 0, isError: false, error: null, refetch: q.refetch, isPending: false } : { items: q.data?.items, lost: q.data?.lost ?? 0, isError: q.isError, error: q.error, refetch: q.refetch, isPending: !q.data && !q.isError && (q.fetchStatus !== 'idle' || (!tax && !labels.isError)) }
}

/** `onBack`: de dónde se viene, cuando estas jugadas son una parte de otra lista. */
type Props = { onClose: () => void; onBack?: { label: string; run: () => void } }
export function EvidenceDrawer({ request, ...rest }: Props & { request: EvidenceRequest | null }) {
  if (!request) return null
  return <Drawer request={request} {...rest} />
}

function Drawer({ request, onClose, onBack }: Props & { request: EvidenceRequest }) {
  const panel = useRef<HTMLElement>(null)
  const { items, lost, isError, error, refetch, isPending } = useEvidence(request)
  const [index, setIndex] = useState(0)
  const [saving, setSaving] = useState(false)
  const first = Math.max(0, items?.findIndex((i) => i.asset_id) ?? 0)
  const at = Math.min(Math.max(index, first), Math.max(0, (items?.length ?? 1) - 1))

  /** El dato que abrió el panel. Al cerrarlo, quien va con el teclado sigue donde estaba y no al principio de la página. */
  const opener = useRef<Element | null>(null)
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) opener.current = document.activeElement
    setIndex(0); setSaving(false); panel.current?.focus()
  }, [request])
  useEffect(() => () => { if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus() }, [])
  useEffect(() => {
    // Un diálogo abierto encima (guardar, borrar…) se queda con su propia tecla.
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const item = items?.[at]
  return (
    <aside ref={panel} className="ev" role="dialog" aria-label={request.title} tabIndex={-1}>
      <header className="ev-head">
        {onBack && <Button variant="ghost" aria-label={onBack.label} icon={<ArrowLeft size={18} />} onClick={onBack.run} />}
        <div className="grow"><h3>{request.title}</h3><p className="small muted">{items ? tn('analisis.ev_n', items.length) : t('comun.cargando')}{request.note && ` · ${request.note}`}</p></div>
        <Button variant="ghost" aria-label={t('comun.cerrar')} icon={<X size={18} />} onClick={onClose} />
      </header>
      {isError ? <div className="ev-pad"><ErrorBox error={error} onRetry={() => void refetch()} /></div> : isPending ? <div className="ev-pad"><Loading height={240} /></div>
        : !items?.length || !item ? <div className="ev-pad"><Empty title={t('analisis.ev_vacio')}>{t('analisis.ev_vacio_texto')}</Empty></div> : (
          <>
            <ChainPlayer key={request.title + items[0].key} items={items} index={at} onIndex={setIndex} autoPlay />
            <div className="ev-actions">
              {item.asset_id && <Link className="btn sm" to={editorUrl(item.match_id, { asset: item.asset_id, t: item.at, evento: item.event?.id ?? item.clip?.event_id })}><SquarePen size={14} aria-hidden />{t('analisis.ev_abrir_editor')}</Link>}
              <Button size="sm" icon={<Clapperboard size={14} />} pressed={saving} onClick={() => setSaving(!saving)}>{t(items.every((i) => i.clip) ? 'analisis.ev_guardar_coleccion' : 'analisis.ev_guardar_clips')}</Button>
              <span className="grow" /><span className="num small muted">{at + 1} / {items.length}</span>
            </div>
            {saving && <SaveForm items={items} title={request.title} onDone={() => setSaving(false)} />}
            {lost > 0 && <div className="ev-pad"><Notice>{tn('analisis.ev_perdidos', lost)}</Notice></div>}
            <ChainList items={items} index={at} onIndex={setIndex} />
          </>
        )}
    </aside>
  )
}

export function ChainList({ items, index, onIndex }: { items: ChainItem[]; index: number; onIndex: (i: number) => void }) {
  const list = useRef<HTMLOListElement>(null), current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest' })
    if (list.current?.contains(document.activeElement)) current.current?.focus()
  }, [index])
  const onKeyDown = (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : null
    if (!dir) return
    e.preventDefault()
    const to = neighbour(items, index, dir)
    if (to !== null) onIndex(to)
  }
  return (
    <ol className="ev-list" ref={list} onKeyDown={onKeyDown}>
      {items.map((i, n) => (
        <li key={i.key}>
          <button type="button" ref={n === index ? current : undefined} className={cx('ev-item', n === index && 'on')} aria-current={n === index || undefined} disabled={!i.asset_id} onClick={() => onIndex(n)}>
            <span className="num ev-clock">{i.clock}</span>
            <span className="grow ev-text"><span className="truncate">{i.title}</span><span className="xs muted truncate">{i.asset_id ? i.detail : t('analisis.ev_sin_video_corto')}</span></span>
          </button>
        </li>
      ))}
    </ol>
  )
}

function SaveForm({ items, title, onDone }: { items: ChainItem[]; title: string; onDone: () => void }) {
  const project = useProject().project
  const onlyClips = items.every((i) => i.clip)
  const [name, setName] = useState(title)
  const [collect, setCollect] = useState(true)
  const [merge, setMerge] = useState(true)
  const save = useAction(() => saveChain(items, { project_id: project!.id, name: collect ? name.trim() : '', merge }), {
    onSuccess: ({ n, collection_id }) => {
      for (const id of new Set(items.map((i) => i.match_id))) refreshMatch(id)
      refresh(['evidence'])
      toast(tn('analisis.ev_guardados', n), collection_id ? { action: { label: t('analisis.ev_ver_coleccion'), run: () => { void import('@/router').then(({ router }) => router.navigate(`/clips/${collection_id}`)) } } } : {})
      onDone()
    },
  })
  return (
    <form className="ev-save" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
      {!onlyClips && <Check label={t('analisis.ev_en_coleccion')} checked={collect} onChange={(e) => setCollect(e.target.checked)} />}
      {collect && <Field label={t('analisis.ev_coleccion_nombre')}>{(p) => <Input {...p} autoFocus required value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
      {!onlyClips && <Check label={t('analisis.ev_unir')} checked={merge} onChange={(e) => setMerge(e.target.checked)} />}
      <div className="row"><Button type="submit" variant="primary" size="sm" busy={save.isPending} disabled={!project || (collect && !name.trim())}>{t('comun.guardar')}</Button><Button size="sm" onClick={onDone}>{t('comun.cancelar')}</Button></div>
    </form>
  )
}
