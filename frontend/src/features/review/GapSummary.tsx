/** Encima de la bandeja: qué ratos el análisis no vio o no tiene claros. Lo que no se ha calculado se dice; nunca es un cero. */
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, MatchDetail, ReviewGapKind, ReviewSummary } from '@/api/types'
import { editorUrl } from '@/features/editor/openInEditor'
import { fmtNumber, t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { cx, ErrorBox, Loading } from '@/ui'
import './review.css'

type Total = ReviewSummary['totals'][number]
/** Su detalle ya empieza por lo que dura. */
const TOLD: ReviewGapKind[] = ['no_ball', 'player_lost']

export function useReviewSummary(match: MatchDetail) {
  const player = match.main_player_id ?? undefined
  return useQuery({ queryKey: keys.derived(match.id, 'review', 'summary', player), queryFn: () => api.reviewSummary(match.id, player), placeholderData: (old) => old })
}

/** Como lo dice la bandeja: segundos hasta minuto y medio, y luego minutos. */
export const lasting = (s: number) => (s < 90 ? t('editor.rg_segundos', { n: fmtNumber(s, s < 10 ? 1 : 0) }) : t('editor.rg_minutos', { x: fmtTime(s) }))

/** La cifra y, debajo, cuánto es de lo analizado o por qué no la hay. */
export function totalText({ kind, seconds, n, ratio, reason }: Total): { value: string; note: string } {
  if (seconds === null && n === null) return { value: t('editor.rg_sin_dato'), note: reason ?? t('editor.rg_no_calculado') }
  if (!seconds && !n) return { value: t('editor.rg_ninguno'), note: reason ?? '' }
  // De los cortes se cuentan los cambios de plano; el tiempo es el de las repeticiones y los planos en los que no se sigue el juego.
  if (kind === 'cut' && n) return { value: tn('editor.rg_cambios', n), note: [seconds && t('editor.rg_fuera_de_juego', { x: lasting(seconds) }), reason].filter(Boolean).join(' · ') }
  const share = ratio === null || !seconds ? null : ratio < 0.01 ? t('editor.rg_menos') : t('editor.rg_parte', { n: fmtNumber(ratio * 100, 0) })
  const times = n ? tn('editor.rg_veces', n) : null
  return seconds ? { value: lasting(seconds), note: [share, times, reason].filter(Boolean).join(' · ') } : { value: times!, note: reason ?? '' }
}

export function GapSummary({ match, q, current = null, inTray, onItem }: {
  match: MatchDetail; q: UseQueryResult<ReviewSummary>; /** Asunto que se está viendo. */ current?: Id | null
  /** Si ese asunto está ahora en la bandeja: solo entonces se puede abrir ahí. */
  inTray?: (id: Id) => boolean; onItem?: (id: Id) => void
}) {
  const [shown, setShown] = useState<ReviewGapKind | null>(null)
  if (q.isPending) return <div className="rv-gaps"><Loading height={64} /></div>
  if (q.isError) return <div className="rv-gaps"><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></div>
  const { totals, gaps, analysed_s, gaps_left_out } = q.data
  const who = match.participations.find((p) => p.player_id === match.main_player_id)?.player_name
  const label = (k: ReviewGapKind) => (k === 'player_lost' && who ? t('editor.rg_player_lost_x', { x: who }) : t(`editor.rg_${k}`))
  const list = gaps.filter((g) => g.kind === shown)
  return (
    <section className="rv-gaps" aria-label={t('editor.rg_titulo')}>
      <p className="small"><strong>{t('editor.rg_titulo')}</strong> <span className="muted">{analysed_s > 0 ? t('editor.rg_de', { x: lasting(analysed_s) }) : t('editor.rg_sin_analizar')}</span></p>
      <ul className="rv-gap-kinds">
        {totals.map((x) => {
          const { value, note } = totalText(x), body = <><span className="xs muted truncate">{label(x.kind)}</span><strong>{value}</strong><span className="xs muted rv-gap-note" title={note}>{note}</span></>
          return (
            <li key={x.kind}>
              {gaps.some((g) => g.kind === x.kind)
                ? <button type="button" className="rv-gap" aria-expanded={shown === x.kind} aria-controls="rv-gap-list" onClick={() => setShown(shown === x.kind ? null : x.kind)}>{body}</button>
                : <div className="rv-gap">{body}</div>}
            </li>
          )
        })}
      </ul>
      {shown && (
        <div id="rv-gap-list" className="rv-gap-list">
          {!!gaps_left_out && <p className="xs muted">{t('editor.rg_no_caben')}</p>}
          <ol aria-label={t('editor.rg_intervalos', { x: label(shown) })}>
            {list.map((g) => {
              const here = !!g.item_id && !!onItem && !!inTray?.(g.item_id)
              const body = <><span className="num">{g.clock.label}</span>{!TOLD.includes(g.kind) && g.t_end > g.t_start && <span className="num muted">{lasting(g.t_end - g.t_start)}</span>}<span className="grow truncate">{g.detail}</span><span className="xs muted">{t(here ? 'editor.rg_en_bandeja' : 'editor.rg_en_video')}</span></>
              return (
                <li key={`${g.asset_id}:${g.t_start}:${g.t_end}`}>
                  {here ? <button type="button" className={cx('rv-gap-row', g.item_id === current && 'on')} aria-current={g.item_id === current || undefined} onClick={() => onItem(g.item_id!)}>{body}</button>
                    : <Link className="rv-gap-row" to={editorUrl(match.id, { asset: g.asset_id, t: g.t_start })}>{body}</Link>}
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
