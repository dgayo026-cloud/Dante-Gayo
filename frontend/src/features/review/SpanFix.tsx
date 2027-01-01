/** Corregir de aquí a aquí sin salir de la bandeja: quién es una persona en un trozo, o los límites de un corte. */
import { useQuery } from '@tanstack/react-query'
import { Check, UserX } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, MatchDetail } from '@/api/types'
import { PersonSelect } from '@/features/editor/EventFields'
import type { Person } from '@/features/editor/people'
import { fmtNumber, t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, ErrorBox, Kbd, Notice } from '@/ui'
import { spanLacks, type Span } from './review'

export function SpanFix({ span, match, assetId, people, keyOf, onMark, onWho, onSave, onCancel }: {
  span: Span; match: MatchDetail; assetId: Id; people: Person[]; keyOf: (id: string) => string
  onMark: (side: 'start' | 'end') => void; onWho: (id: Id | null) => void; onSave: (what: 'is' | 'is_not') => void; onCancel: () => void
}) {
  const root = useRef<HTMLElement>(null)
  // Con varios candidatos encima, al abrirlo con la tecla quedaría fuera de la vista.
  useEffect(() => { void root.current?.scrollIntoView?.({ block: 'nearest' }) }, [])
  const identity = span.kind === 'identity', lacks = spanLacks(span)
  const name = people.find((p) => p.id === span.who)?.name ?? t('editor.jugador')
  const reach = { ...(span.start !== null && { t_start: span.start }), ...(span.end !== null && { t_end: span.end }) }
  const preview = useQuery({
    queryKey: keys.derived(match.id, 'link-preview', span.trackId, span.who, reach), enabled: identity && !lacks, retry: false,
    queryFn: () => api.previewLink(assetId, { track_id: span.trackId!, player_id: span.who!, ...reach }),
  })
  const elsewhere = preview.data?.conflicts.some((c) => c.player_id === span.who)
  const others = [...new Set(preview.data?.conflicts.filter((c) => c.player_id !== span.who).map((c) => c.player_name ?? t('editor.jugador')))]
  const end = (s: number | null, open: 'editor.rv_tramo_principio' | 'editor.rv_tramo_final') => (s === null ? (identity ? t(open) : '–') : fmtTime(s, 1))
  return (
    <section ref={root} className="rv-correct" aria-label={t('editor.at_tramo')}>
      <p className="small">{t(identity ? 'editor.rv_tramo_ayuda' : 'editor.rv_tramo_corte_ayuda')}</p>
      {identity && <PersonSelect aria-label={t('editor.id_quien_es')} people={people} match={match} value={span.who} onChange={onWho} empty={t('editor.id_elige')} />}
      <div className="ed-two">
        <Button onClick={() => onMark('start')}>{t('editor.rv_tramo_desde')} <Kbd>{keyOf('rango.inicio')}</Kbd></Button>
        <Button onClick={() => onMark('end')}>{t('editor.rv_tramo_hasta')} <Kbd>{keyOf('rango.fin')}</Kbd></Button>
      </div>
      <div className="small" role="status">
        {(span.start !== null || span.end !== null) && <p className="num">{t('editor.rv_tramo_marcado', { a: end(span.start, 'editor.rv_tramo_principio'), b: end(span.end, 'editor.rv_tramo_final') })}</p>}
        {lacks && <p className="muted">{t(lacks)}</p>}
        {preview.data && !lacks && <p>{t('editor.id_efecto', { x: name, a: fmtTime(preview.data.t_start, 1), b: fmtTime(preview.data.t_end, 1), n: fmtNumber(preview.data.seconds, 1) })}{preview.data.affected_events > 0 && ` ${tn('editor.id_eventos_afectados', preview.data.affected_events)}`}</p>}
      </div>
      {preview.isError && !lacks && <ErrorBox error={preview.error} />}
      {elsewhere && !lacks && <Notice tone="info">{t('editor.id_por_otro_lado', { x: name })}</Notice>}
      {others.length > 0 && !lacks && <Notice tone="warn">{t('editor.id_conflictos', { x: others.join(', ') })}</Notice>}
      <div className="rv-actions">
        <Button variant="primary" icon={<Check size={16} />} disabled={!!lacks} onClick={() => onSave('is')}>{identity ? t('editor.rv_tramo_es', { x: name }) : t('editor.rv_tramo_corte')} <Kbd>{keyOf('revision.aceptar')}</Kbd></Button>
        {identity && <Button icon={<UserX size={15} />} disabled={!!lacks} onClick={() => onSave('is_not')}>{t('editor.rv_tramo_no_es', { x: name })} <Kbd>{keyOf('revision.rechazar')}</Kbd></Button>}
        <Button variant="ghost" onClick={onCancel}>{t('comun.cancelar')} <Kbd>{keyOf('rango.quitar')}</Kbd></Button>
      </div>
    </section>
  )
}
