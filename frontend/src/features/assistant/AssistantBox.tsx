/** Preguntas sobre lo etiquetado. Responde con reglas y enlaza cada frase a su vídeo; no redacta nada que no salga de los datos. */
import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { refresh, refreshMatch, useAction, useProject } from '@/api/queries'
import type { AssistantAnswer, EventFilters, Id } from '@/api/types'
import { useTaxonomy } from '@/features/editor/taxonomy'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { StatementLine } from '@/features/reports/StatementLine'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Input, Loading, Notice, toast } from '@/ui'
import { chipsOf, isOn, sameRefs, without } from './answer'
import './assistant.css'

const SUGGESTIONS = ['informes.pregunta_1', 'informes.pregunta_2', 'informes.pregunta_3', 'informes.pregunta_4', 'informes.pregunta_5', 'informes.pregunta_6', 'informes.pregunta_7'] as const

/** Frase con la que el servidor avisa de que la colección es solo una propuesta. Deja de ser verdad al guardarla. */
const DRAFT = 'collection:draft'

export function AssistantBox({ matchIds, playerId, team, onEvidence }: { matchIds: Id[]; playerId: Id | null; /** Hay un equipo elegido en los filtros. La pregunta no lo tiene en cuenta: se dice. */ team?: boolean; onEvidence: (r: EvidenceRequest) => void }) {
  const [text, setText] = useState('')
  const id = useId()
  const ask = useAction((question: string) => api.ask({ question, match_ids: matchIds, player_id: playerId }), { onError: () => undefined })
  const send = (question: string) => { setText(question); if (question.trim()) ask.mutate(question.trim()) }
  const submit = (e: FormEvent) => { e.preventDefault(); send(text) }
  const suggestions = ask.data?.suggestions.length ? ask.data.suggestions : ask.data ? [] : SUGGESTIONS.map((k) => t(k))
  return (
    <section className="as" aria-labelledby={id}>
      <h2 id={id}>{t('informes.preguntar')}</h2>
      <form className="as-ask" onSubmit={submit} role="search">
        <Input value={text} onChange={(e) => setText(e.target.value)} aria-labelledby={id} placeholder={t('informes.pregunta_1')} maxLength={500} />
        <Button type="submit" icon={<Search size={16} />} busy={ask.isPending} disabled={!text.trim()}>{t('comun.buscar')}</Button>
      </form>
      {team && <p className="xs muted">{t('informes.solo_partido')}</p>}
      {ask.isError ? <ErrorBox error={ask.error} onRetry={() => send(text)} /> : ask.isPending ? <Loading height={90} /> : ask.data && (
        <Answer key={ask.submittedAt} answer={ask.data} matchIds={matchIds} playerId={playerId} onEvidence={onEvidence} onClose={() => { ask.reset(); setText('') }} />
      )}
      {suggestions.length > 0 && <div className="as-try"><span className="small muted">{t(ask.data ? 'informes.prueba_con' : 'informes.por_ejemplo')}</span>{suggestions.map((s) => <button key={s} type="button" className="as-sug" onClick={() => send(s)}>{s}</button>)}</div>}
    </section>
  )
}

function Answer({ answer, matchIds, playerId, onEvidence, onClose }: { answer: AssistantAnswer; matchIds: Id[]; playerId: Id | null; onEvidence: (r: EvidenceRequest) => void; onClose: () => void }) {
  const tax = useTaxonomy(useProject().project?.id).taxonomy
  /** Filtros después de quitar alguno. null = los de la respuesta, tal cual. */
  const [changed, setChanged] = useState<EventFilters | null>(null)
  const [saved, setSaved] = useState<Id | null>(answer.created_collection_id)
  const filters = changed ?? answer.filters
  const chips = chipsOf(answer, tax)
  // Con otros filtros, la pregunta ya no describe lo que se ve: el nombre sale de los que quedan.
  const title = changed ? chips.filter((c) => c.keys.length && isOn(changed, c)).map((c) => c.value).join(' · ') || t('analisis.col_muestra') : answer.question
  const change = (next: EventFilters | null) => { setChanged(next); setSaved(next ? null : answer.created_collection_id) }
  const again = useQuery({ queryKey: ['evidence', 'filters', changed], enabled: !!changed, queryFn: async () => (await api.events({ ...changed, limit: 2000 })).events.filter((e) => e.counts) })
  const events = changed ? again.data : answer.events
  const proposal = !changed && answer.statements.some((s) => s.id === DRAFT)
  const save = useAction(async () => {
    // Una colección propuesta se guarda tal como se ha explicado; con otra pregunta, son los clips de las jugadas encontradas.
    if (proposal) return (await api.ask({ question: answer.question, match_ids: matchIds, player_id: playerId, create_collection: true })).created_collection_id
    return (await api.clipsFromEvents({ event_ids: events!.map((e) => e.id), merge_overlaps: true, collection_name: title })).collection_id
  }, { onSuccess: (id) => { matchIds.forEach(refreshMatch); refresh(['collections']); setSaved(id); toast(t('informes.coleccion_creada')) } })

  if (!answer.understood && !answer.missing.length) return <Notice action={<Button size="sm" onClick={onClose}>{t('comun.cerrar')}</Button>}>{t('informes.no_entendido')}</Notice>
  return (
    <div className="as-answer" aria-live="polite">
      <div className="as-chips">
        {chips.map((c) => c.keys.length ? (isOn(filters, c) && (
          <span key={c.label} className="chip">{c.label}: <strong>{c.value}</strong><button type="button" aria-label={t('informes.quitar_filtro', { filtro: `${c.label}: ${c.value}` })} onClick={() => change(without(filters, c))}><X size={13} aria-hidden /></button></span>
        )) : <span key={c.label} className="chip outline">{c.label}: {c.value}</span>)}
        <span className="grow" />
        <Button size="sm" variant="ghost" aria-label={t('informes.cerrar_respuesta')} icon={<X size={16} />} onClick={onClose} />
      </div>
      {changed ? (
        again.isError ? <ErrorBox error={again.error} onRetry={() => void again.refetch()} /> : !events ? <Loading height={60} /> : (
          <p className="row wrap">{tn('informes.jugadas_con_filtros', events.length)}<Button size="sm" variant="ghost" onClick={() => change(null)}>{t('informes.volver_respuesta')}</Button></p>
        )
      ) : <div className="as-lines">{answer.statements.map((s, i, all) => <StatementLine key={s.id} statement={s} text={saved && s.id === DRAFT ? t('informes.coleccion_guardada') : undefined} onEvidence={onEvidence} matchId={matchIds[0]} hideMatches hideRefs={sameRefs(s, all[i + 1])} />)}</div>}
      {!!events?.length && (
        <div className="row wrap">
          <Button variant="primary" size="sm" onClick={() => onEvidence({ title, events })}>{tn('informes.ver_jugadas', events.length)}</Button>
          {saved ? <Link className="btn sm" to={`/clips/${saved}`}>{t('informes.abrir_coleccion')}</Link> : <Button size="sm" busy={save.isPending} onClick={() => save.mutate()}>{t('informes.guardar_coleccion')}</Button>}
        </div>
      )}
      {!changed && answer.missing.length > 0 && <div className="as-missing"><h4>{t('informes.que_falta')}</h4>{answer.missing.map((s) => <StatementLine key={s.id} statement={s} onEvidence={onEvidence} hideMatches />)}</div>}
    </div>
  )
}
