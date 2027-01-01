/** Temporada de un equipo: lo que suma, qué parte no es de nadie todavía, sus jornadas y sus jugadores. */
import { useQuery } from '@tanstack/react-query'
import { CirclePlay } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Team, TeamSeason } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { ExposureBars } from '@/features/stats/ExposureBars'
import { Highlights } from '@/features/stats/MetricTable'
import { fmtMinutes, HIGHLIGHTS } from '@/features/stats/value'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, cx, Empty, ErrorBox, Loading, Notice } from '@/ui'
import { ExportSeason } from './ExportSeason'
import { forTeam, seasonQuery, useSeasonFilters } from './filters'
import { MatchdayTable, MetricCell } from './MatchdayTable'
import { metricOf, pickMetrics, tableMetrics } from './metrics'
import { SeasonEvidence, type Opened } from './SeasonEvidence'
import { SeasonFilterBar } from './SeasonFilterBar'
import './season.css'

/** `teams` es del contrato con la página del equipo; aquí los nombres ya vienen con las cifras. */
export function TeamSeasonPanel({ team }: { team: Team; teams: Team[] }) {
  const { filters: all, clear, active } = useSeasonFilters(), filters = forTeam(all)
  const q = useQuery({ queryKey: keys.teamSeason(team.id, filters), queryFn: () => api.teamSeason(team.id, filters), placeholderData: (old) => (old?.team.id === team.id ? old : undefined) })
  const [opened, setOpened] = useState<Opened | null>(null)
  const data = q.data, onVideo = (video: EvidenceRequest) => setOpened({ video })
  return (
    <div className="st-page st-body">
      <SeasonFilterBar projectId={team.project_id} teamId={team.id} />
      {q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : !data ? <Loading height={320} />
        : !data.matches.length ? <Empty title={t(active ? 'temporada.vacio' : 'temporada.equipo_vacio')} action={active && <Button onClick={clear}>{t('analisis.quitar_filtros')}</Button>}>{t(active ? 'temporada.vacio_texto' : 'temporada.equipo_vacio_texto')}</Empty> : (
          <div className={cx('st-page', 'st-body', q.isPlaceholderData && 'st-refetching')} aria-busy={q.isPlaceholderData}>
            <section><h2>{t('temporada.totales')}</h2>
              <p className="small muted">{t('temporada.totales_ayuda')}</p>
              {data.totals.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
              <Highlights metrics={pickMetrics(data.totals.metrics, HIGHLIGHTS.team)} onMetric={(m) => setOpened({ metric: m.id })} />
              <details className="se-more"><summary className="small">{t('temporada.min_detalle')}</summary><ExposureBars exposure={data.totals.exposure} each={data.matches.map((x) => x.exposure)} player={false} /></details>
            </section>
            <Unattributed rows={data.attribution} onVideo={onVideo} />
            <section><h2>{t('temporada.jornadas')}</h2><MatchdayTable rows={data.matches} totals={data.totals.metrics} who={{ team }} onVideo={onVideo} /></section>
            <Squad data={data} filters={seasonQuery({ ...filters, team_id: team.id })} onVideo={onVideo} />
            <ExportSeason filters={filters} who={{ team: team.id }} />
          </div>
        )}
      <SeasonEvidence opened={opened} totals={data?.totals.metrics ?? []} rows={data?.matches ?? []} onOpen={setOpened} />
    </div>
  )
}

/** Lo que falta por saber de quién es se ve y se puede abrir. No se reparte entre nadie. */
function Unattributed({ rows, onVideo }: { rows: TeamSeason['attribution']; onVideo: (r: EvidenceRequest) => void }) {
  const some = rows.filter((r) => r.total > 0)
  if (!some.length) return null
  return (
    <section><h2>{t('temporada.sin_dueno')}</h2><p className="small muted">{t('temporada.sin_dueno_ayuda')}</p>
      <div className="st-scroll"><table className="table se-owner">
        <thead><tr><th>{t('temporada.col_accion')}</th><th className="right">{t('temporada.col_equipo')}</th><th className="right">{t('temporada.col_atribuidas')}</th><th className="right">{t('temporada.col_sin_atribuir')}</th></tr></thead>
        <tbody>{some.map((r) => (
          <tr key={r.family}><th scope="row">{r.label}</th><td className="right num">{fmtNumber(r.total)}</td><td className="right num">{fmtNumber(r.attributed)}</td>
            <td className="right">{!r.unattributed ? <span className="small muted">{t('temporada.sin_dueno_ninguna')}</span> : !r.event_ids.length ? <span className="num">{fmtNumber(r.unattributed)}</span> : (
              <button type="button" className="st-figure num" aria-label={tn('temporada.sin_dueno_ver', r.unattributed, { accion: r.label })} onClick={() => onVideo({ title: t('temporada.sin_dueno_video', { accion: r.label }), event_ids: r.event_ids })}><span className="st-num">{fmtNumber(r.unattributed)}</span><CirclePlay size={14} aria-hidden /></button>
            )}</td></tr>
        ))}</tbody>
      </table></div>
    </section>
  )
}

function Squad({ data, filters, onVideo }: { data: TeamSeason; filters: string; onVideo: (r: EvidenceRequest) => void }) {
  const columns = tableMetrics(data.totals.metrics)
  return (
    <section><h2>{t('temporada.jugadores')}</h2>
      {!data.players.length ? <p className="muted">{t('temporada.jugadores_vacio')}</p> : <>
        {data.attribution.some((a) => a.unattributed > 0) && <p className="small muted">{t('temporada.jugadores_nota')}</p>}
        <div className="st-scroll"><table className="table se-squad">
          <thead><tr><th className="right">{t('biblioteca.dorsal_corto')}</th><th>{t('temporada.col_jugador')}</th><th className="right">{t('temporada.col_partidos')}</th><th className="right">{t('temporada.col_min_revisados')}</th>{columns.map((m) => <th key={m.id} className="right">{m.name}</th>)}</tr></thead>
          <tbody>{data.players.map((p) => (
            <tr key={p.player_id}><td className="right num">{p.number ?? '–'}</td><th scope="row"><Link to={`/jugadores/${p.player_id}${filters}`}>{p.name}</Link></th><td className="right num">{fmtNumber(p.matches)}</td><td className="right num small">{fmtMinutes(p.reviewed_min)}</td>
              {columns.map((c) => <td key={c.id} className="right"><MetricCell metric={metricOf(p, c.id)} onVideo={(r) => onVideo({ ...r, title: `${c.name} · ${p.name}` })} /></td>)}</tr>
          ))}</tbody>
        </table></div>
      </>}
    </section>
  )
}
