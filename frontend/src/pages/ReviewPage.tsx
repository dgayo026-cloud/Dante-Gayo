import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { MatchDetail } from '@/api/types'
import { useTaxonomy } from '@/features/editor/taxonomy'
import { Proposals, useProposals } from '@/features/jobs/Proposals'
import { GapSummary, useReviewSummary } from '@/features/review/GapSummary'
import { ReviewDesk } from '@/features/review/ReviewDesk'
import { t, tn } from '@/i18n'
import { Button, cx, Empty, ErrorBox, Loading } from '@/ui'
import { useMatchContext } from './AppShell'
import '@/features/editor/editor.css'

export function Component() {
  const match = useMatchContext()
  const [deferred, setDeferred] = useState(false)
  const status = deferred ? 'deferred' : 'open'
  const itemsKey = keys.derived(match.id, 'review', status)
  const items = useQuery({ queryKey: itemsKey, queryFn: () => api.reviewItems(match.id, { status }) })
  const tax = useTaxonomy(match.project_id)
  const summary = useReviewSummary(match)
  if (items.isError || tax.isError) return <div className="rv-empty"><ErrorBox error={items.error ?? tax.error} onRetry={() => { void items.refetch(); void tax.refetch() }} /></div>
  if (!items.data || !tax.taxonomy) return <Loading height={480} />
  if (!items.data.length || !match.assets.length) return deferred
    ? <div className="rv-empty"><Empty title={t('editor.rv_sin_aplazados')} action={<Button onClick={() => setDeferred(false)}>{t('editor.rv_ver_pendientes')}</Button>} /></div>
    : <NothingPending match={match} onDeferred={() => setDeferred(true)} />
  return <ReviewDesk match={match} tax={tax.taxonomy} items={items.data} itemsKey={itemsKey} deferred={deferred} onDeferred={setDeferred}
    summary={(current, open) => <GapSummary match={match} q={summary} current={current} inTray={(id) => items.data.some((i) => i.id === id)} onItem={open} />} />
}

/** Bandeja vacía: puede estar todo respondido, no haberse analizado, no haberse buscado jugadas o no haber salido ninguna. No es lo mismo. */
function NothingPending({ match, onDeferred }: { match: MatchDetail; onDeferred: () => void }) {
  const runs = useQuery({ queryKey: keys.derived(match.id, 'runs'), queryFn: () => api.runs(match.id) })
  const p = useProposals(match)
  const summary = useReviewSummary(match)
  const later = useQuery({ queryKey: keys.derived(match.id, 'review', 'deferred'), queryFn: () => api.reviewItems(match.id, { status: 'deferred' }) })
  if (runs.isPending) return <Loading height={160} />
  if (runs.isError) return <div className="rv-empty"><ErrorBox error={runs.error} onRetry={() => void runs.refetch()} /></div>
  const state = !p.tracked.length ? 'sin_analisis' : p.job || !p.last ? 'sin_propuestas' : !p.last.proposed ? 'nada_encontrado' : 'vacia'
  return (
    <div className="rv-empty">
      {!!summary.data?.analysed_s && <GapSummary match={match} q={summary} />}
      <Empty title={t(`editor.rv_${state}`)}
        action={<>{state !== 'sin_analisis' && <Proposals match={match} primary />}<div className="row wrap">
          {state === 'sin_analisis' && <Link className="btn primary" to={`/partido/${match.id}/configurar?paso=jugador`}>{t('editor.rv_analizar')}</Link>}
          <Link className={cx('btn', state === 'vacia' && 'primary')} to={`/partido/${match.id}/editor`}>{t('editor.rv_ir_editor')}</Link></div></>}>
        {t(`editor.rv_${state}_ayuda`)}
      </Empty>
      {!!later.data?.length && <p className="small">{tn('editor.rv_hay_aplazados', later.data.length)} <Button size="sm" onClick={onDeferred}>{t('editor.rv_ver_aplazados')}</Button></p>}
    </div>
  )
}
