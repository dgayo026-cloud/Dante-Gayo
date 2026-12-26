import { Download } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '@/api/client'
import { useAction, useMetricCards } from '@/api/queries'
import type { MetricValue } from '@/api/types'
import { AssistantBox } from '@/features/assistant/AssistantBox'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { ExposureBars } from '@/features/stats/ExposureBars'
import { FilterBar, useMetrics } from '@/features/stats/FilterBar'
import { scopeOf, useFilters } from '@/features/stats/filters'
import { Highlights, MetricTable } from '@/features/stats/MetricTable'
import { hasValue, HIGHLIGHTS } from '@/features/stats/value'
import { t } from '@/i18n'
import { saveFrom } from '@/lib/download'
import { Button, cx, Empty, ErrorBox, Loading, Notice } from '@/ui'
import { Link } from 'react-router'
import { useMatchContext } from './AppShell'

export function Component() {
  const match = useMatchContext()
  const state = useFilters(match)
  const { filters, query, params, setParam } = state
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const cards = useMetricCards()
  const csv = useAction(() => saveFrom(api.statsCsvUrl(match.id, scopeOf(filters)), `estadisticas-${match.id}.csv`))
  const result = useMetrics(match.id, { ...query, include_proposed: true })
  const byId = useMemo(() => new Map(cards.data?.metrics.map((c) => [c.id, c])), [cards.data])

  const { subject } = filters
  const player = subject.kind === 'player' ? match.participations.find((p) => p.player_id === subject.id) : undefined
  const role = subject.kind === 'player' ? player?.role ?? 'midfielder' : subject.kind
  const metrics = result.data?.metrics ?? []
  const areas = (cards.data?.areas ?? []).filter((a) => a.id !== 'exposure').map((a) => ({ ...a, metrics: metrics.filter((m) => m.area === a.id) })).filter((a) => a.metrics.length)
  const wanted = params.get('metrica')
  const area = areas.find((a) => a.id === params.get('area')) ?? areas.find((a) => a.metrics.some((m) => m.id === wanted)) ?? areas[0]
  const main = (HIGHLIGHTS[role] ?? HIGHLIGHTS.midfielder).flatMap((id): MetricValue[] => metrics.filter((m) => m.id === id))

  return (
    <div className="st-page">
      <FilterBar match={match} state={state}>
        <Button icon={<Download size={16} />} busy={csv.isPending} onClick={() => csv.mutate()}>{t('analisis.csv')}</Button>
      </FilterBar>

      {result.isError ? <ErrorBox error={result.error} onRetry={() => void result.refetch()} /> : cards.isError ? <ErrorBox error={cards.error} onRetry={() => void cards.refetch()} />
        : !result.data || !cards.data ? <><Loading height={220} /><Loading height={320} /></> : (
          <div className={cx('st-page', 'st-body', result.isPlaceholderData && 'st-refetching')} aria-busy={result.isPlaceholderData}>
            {result.data.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
            <section aria-labelledby="exposicion">
              <h2 id="exposicion">{t('analisis.exposicion')}</h2>
              <ExposureBars exposure={result.data.exposure} player={subject.kind === 'player'} />
            </section>
            {!match.n_events ? (
              <Empty title={t('analisis.sin_eventos')} action={<Link className="btn primary" to="../editor">{t('analisis.ir_al_editor')}</Link>}>{t('analisis.sin_eventos_texto')}</Empty>
            ) : (
              <>
                <section aria-labelledby="principales">
                  <h2 id="principales">{t('analisis.principales')}</h2>
                  <Highlights metrics={main} onEvidence={setEvidence} />
                </section>
                <AssistantBox matchIds={[match.id]} playerId={subject.kind === 'player' ? subject.id : null} teamId={subject.kind === 'team' ? subject.id : null} onEvidence={setEvidence} />
                <section aria-label={t('analisis.por_areas')}>
                  <div className="st-areas" role="group" aria-label={t('analisis.por_areas')}>
                    {areas.map((a) => <button key={a.id} type="button" aria-pressed={a.id === area?.id} onClick={() => setParam('area', a.id)}>{a.label} <span className="num xs muted">{a.metrics.filter(hasValue).length}/{a.metrics.length}</span></button>)}
                  </div>
                  {area && <MetricTable key={area.id} metrics={area.metrics} cards={byId} criteria={cards.data.criteria} onEvidence={setEvidence} reviewTo="../revision" />}
                </section>
              </>
            )}
          </div>
        )}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}
