import { useQuery } from '@tanstack/react-query'
import { Layers3, Pencil, Star, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh } from '@/api/queries'
import type { Id, PlayerSeason, SeasonMatchRow } from '@/api/types'
import { useClipList } from '@/features/clips/useClips'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { PlayerDialog } from '@/features/library/PeopleDialogs'
import { Objectives } from '@/features/reports/Objectives'
import { ReportList } from '@/features/reports/ReportList'
import { AppearanceDialog } from '@/features/season/AppearanceDialog'
import { ExportSeason } from '@/features/season/ExportSeason'
import { useSeasonFilters } from '@/features/season/filters'
import { MatchdayTable } from '@/features/season/MatchdayTable'
import { MergeDialog, MergedPlayers } from '@/features/season/MergePlayers'
import { pickMetrics } from '@/features/season/metrics'
import { SeasonCollection } from '@/features/season/SeasonCollection'
import { SeasonCounts } from '@/features/season/SeasonCounts'
import { SeasonEvidence, type Opened } from '@/features/season/SeasonEvidence'
import { SeasonFilterBar } from '@/features/season/SeasonFilterBar'
import { evolutionOf } from '@/features/stats/evolution'
import { EvolutionChart } from '@/features/stats/EvolutionChart'
import { ExposureBars } from '@/features/stats/ExposureBars'
import { Highlights } from '@/features/stats/MetricTable'
import { HIGHLIGHTS, positionText } from '@/features/stats/value'
import { t } from '@/i18n'
import { Button, Chip, cx, Empty, ErrorBox, Loading, Notice } from '@/ui'

export function Component() {
  const { playerId = '' } = useParams()
  return <PlayerSeasonPage key={playerId} id={playerId} />
}

function PlayerSeasonPage({ id }: { id: Id }) {
  // Los filtros van enteros al servidor: es quien sabe con qué equipo, dorsal y rol jugó cada día.
  const { filters, active, clear } = useSeasonFilters()
  const q = useQuery({ queryKey: keys.player(id, { season: filters }), queryFn: () => api.playerSeason(id, filters), placeholderData: (old) => old })
  const player = q.data?.player
  const teams = useQuery({ queryKey: keys.teams(player?.project_id ?? ''), queryFn: () => api.teams(player!.project_id), enabled: !!player }).data ?? []
  const favorites = useClipList({ player_id: id, favorite: true })
  const [dialog, setDialog] = useState<'edit' | 'merge' | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [day, setDay] = useState<SeasonMatchRow | null>(null)
  const [collecting, setCollecting] = useState<{ metric: string | null } | null>(null)
  if (!player) return <div className="page">{q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : <Loading height={420} />}</div>
  const data = q.data!, onVideo = (video: EvidenceRequest) => setOpened({ video })
  const facts = [player.default_number !== null && t('analisis.dorsal', { n: player.default_number }), player.team_name, positionText(player), player.dominant_foot && t(`analisis.pie_${player.dominant_foot}`)].filter(Boolean)
  return (
    <div className="st-page">
      <header className="pl-head">
        <div className="grow"><div className="row wrap"><h1>{player.name}</h1>{player.is_me && <Chip>{t('biblioteca.soy_yo')}</Chip>}</div><p className="muted">{facts.join(' · ')}</p></div>
        <Button variant="ghost" icon={<Users size={16} />} onClick={() => setDialog('merge')}>{t('temporada.unir')}</Button>
        <Button icon={<Pencil size={16} />} onClick={() => setDialog('edit')}>{t('analisis.editar_datos')}</Button>
      </header>
      <SeasonFilterBar projectId={player.project_id} playerId={player.id} />
      {q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
        : data.matches.length ? <div className={cx('st-page', 'st-body', q.isPlaceholderData && 'st-refetching')} aria-busy={q.isPlaceholderData}><Season data={data} onOpen={setOpened} onCollect={() => setCollecting({ metric: null })} />
          <section><h2>{t('temporada.jornadas')}</h2><MatchdayTable rows={data.matches} totals={data.totals.metrics} who={{ player }} onVideo={onVideo} onEdit={setDay} /></section>
          <ExportSeason filters={filters} who={{ player_id: [player.id] }} />
        </div>
          : active ? <Empty title={t('temporada.vacio')} action={<Button onClick={clear}>{t('analisis.quitar_filtros')}</Button>}>{t('temporada.vacio_texto')}</Empty>
            : <Empty title={t('analisis.jugador_sin_partidos')} action={<Link className="btn primary" to="/">{t('analisis.ir_a_partidos')}</Link>}>{t('analisis.jugador_sin_partidos_texto')}</Empty>}
      <Objectives projectId={player.project_id} playerId={player.id} objectives={data.objectives} onEvidence={onVideo} />
      <section>
        <header className="row wrap"><h2>{t('analisis.mejores')}</h2><span className="grow" />{(favorites.data?.length ?? 0) > 1 && <Button size="sm" onClick={() => onVideo({ title: t('analisis.mejores'), clip_ids: favorites.data!.map((c) => c.id) })}>{t('informes.ver_seguidos')}</Button>}</header>
        {favorites.isError ? <ErrorBox error={favorites.error} onRetry={() => void favorites.refetch()} /> : !favorites.data ? <Loading height={80} /> : !favorites.data.length ? <Empty title={t('analisis.mejores_vacio')}>{t('analisis.mejores_vacio_texto')}</Empty> : (
          <ul className="pl-clips">{favorites.data.map((c) => <li key={c.id}><button type="button" className="cl-main" onClick={() => onVideo({ title: c.title, clip_ids: [c.id] })}><Star size={14} fill="currentColor" aria-hidden /><span className="num">{c.clock.label}</span><span className="grow truncate">{c.title}{c.comment && <span className="muted"> · {c.comment}</span>}</span><span className="small muted truncate">{c.match_title}</span></button></li>)}</ul>
        )}
      </section>
      <section><h2>{t('comun.tab_informes')}</h2><ReportList filters={{ project_id: player.project_id, player_id: player.id }} empty={t('analisis.informes_del_partido')} /></section>
      <MergedPlayers player={player} teams={teams} />
      <SeasonEvidence opened={opened} totals={data.totals.metrics} rows={data.matches} onOpen={setOpened} onCollect={(metric) => setCollecting({ metric })} />
      {dialog === 'edit' && <PlayerDialog projectId={player.project_id} player={player} teams={teams} onClose={() => { setDialog(null); refresh(['player']) }} />}
      {dialog === 'merge' && <MergeDialog player={player} onClose={() => setDialog(null)} />}
      {day && <AppearanceDialog row={day} playerId={player.id} onClose={() => setDay(null)} />}
      {collecting && <SeasonCollection totals={data.totals.metrics} preset={collecting.metric} name={[player.name, filters.season].filter(Boolean).join(' · ')} onClose={() => setCollecting(null)} />}
    </div>
  )
}

function Season({ data, onOpen, onCollect }: { data: PlayerSeason; onOpen: (o: Opened) => void; onCollect: () => void }) {
  const { totals, matches } = data, main = pickMetrics(totals.metrics, HIGHLIGHTS[data.player.role ?? 'midfielder'] ?? HIGHLIGHTS.midfielder)
  const evolutions = data.evolution_metrics.flatMap((id) => evolutionOf(matches, id) ?? []).filter((e) => e.points.some((p) => p.value !== null))
  return (
    <>
      <section><h2 className="sr-only">{t('temporada.mi_temporada')}</h2><SeasonCounts data={data} />
        <details className="se-more"><summary className="small">{t('temporada.min_detalle')}</summary><ExposureBars exposure={totals.exposure} each={matches.map((x) => x.exposure)} player /></details>
      </section>
      <section><header className="row wrap"><h2 className="grow">{t('temporada.totales')}</h2>{totals.metrics.some((m) => m.event_ids.length) && <Button size="sm" icon={<Layers3 size={15} />} onClick={onCollect}>{t('temporada.coleccion_crear')}</Button>}</header>
        <p className="small muted">{t('temporada.totales_ayuda')}</p>
        {totals.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
        <Highlights metrics={main} onMetric={(m) => onOpen({ metric: m.id })} />
      </section>
      <section><h2>{t('temporada.evolucion')}</h2>
        {matches.length < 2 && <p className="small muted">{t('analisis.evolucion_un_partido')}</p>}
        {evolutions.length ? <div className="evos">{evolutions.map((e) => <EvolutionChart key={e.id} evolution={e} onEvidence={(video) => onOpen({ video })} />)}</div> : <Empty title={t('analisis.evolucion_vacia')}>{t('analisis.sin_eventos_texto')}</Empty>}
      </section>
    </>
  )
}
