import { useQuery } from '@tanstack/react-query'
import { FilePlus2, Pencil, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, useAction, useProject } from '@/api/queries'
import type { Id, Match, Team } from '@/api/types'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { Kit } from '@/features/library/ColorField'
import { fmtDate } from '@/features/library/format'
import '@/features/library/library.css'
import { PlayerDialog, TeamDialog } from '@/features/library/PeopleDialogs'
import { Patterns } from '@/features/reports/Patterns'
import { ReportList } from '@/features/reports/ReportList'
import { ExposureBars } from '@/features/stats/ExposureBars'
import { Highlights } from '@/features/stats/MetricTable'
import { HIGHLIGHTS } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Loading, Notice } from '@/ui'

export function Component() {
  const { teamId = '' } = useParams()
  const project = useProject(), projectId = project.project?.id
  const teams = useQuery({ queryKey: keys.teams(projectId ?? ''), queryFn: () => api.teams(projectId!), enabled: !!projectId })
  const failed = project.isError ? project : teams.isError ? teams : null
  if (failed) return <div className="page"><ErrorBox error={failed.error} onRetry={() => void failed.refetch()} /></div>
  if (!teams.data) return <div className="page"><Loading height={420} /></div>
  const team = teams.data.find((x) => x.id === teamId)
  if (!team) return <div className="page"><Empty title={t('analisis.equipo_no_existe')} action={<Link className="btn" to="/equipos">{t('analisis.ver_equipos')}</Link>} /></div>
  return <TeamView key={team.id} team={team} teams={teams.data} />
}

function TeamView({ team, teams }: { team: Team; teams: Team[] }) {
  const go = useNavigate(), filters = { project_id: team.project_id, team_id: team.id }
  const players = useQuery({ queryKey: keys.players(team.project_id, { team_id: team.id }), queryFn: () => api.players(filters) })
  const matches = useQuery({ queryKey: keys.matches(filters), queryFn: () => api.matches(filters) })
  const [dialog, setDialog] = useState<'team' | 'player' | null>(null)
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const ids = matches.data?.map((m) => m.id) ?? []
  const kind = team.is_own ? 'team' as const : 'rival' as const
  const create = useAction(() => api.createReport({ project_id: team.project_id, kind, team_id: team.id, match_ids: ids }), { onSuccess: (r) => { refresh(['reports']); void go(`/informes/${r.id}`) } })
  return (
    <div className="st-page">
      <header className="pl-head">
        <Kit primary={team.color_primary} secondary={team.color_secondary} />
        <div className="grow"><div className="row wrap"><h1>{team.name}</h1><Chip outline>{t(team.is_own ? 'biblioteca.equipo_mio_corto' : 'analisis.rival')}</Chip></div>{team.notes && <p className="small muted">{team.notes}</p>}</div>
        <Button icon={<Pencil size={16} />} onClick={() => setDialog('team')}>{t('analisis.editar_datos')}</Button>
        <Button variant="primary" icon={<FilePlus2 size={16} />} disabled={!ids.length} busy={create.isPending} onClick={() => create.mutate()}>{t(team.is_own ? 'informes.crear_equipo' : 'informes.crear_rival')}</Button>
      </header>

      <section><h2>{t('analisis.partidos')}</h2>
        {matches.isError ? <ErrorBox error={matches.error} onRetry={() => void matches.refetch()} /> : !matches.data ? <Loading height={100} /> : !matches.data.length ? <Empty title={t('analisis.equipo_sin_partidos')} action={<Link className="btn primary" to="/">{t('analisis.ir_a_partidos')}</Link>}>{t('analisis.equipo_sin_partidos_texto')}</Empty> : <Matches list={matches.data} teamId={team.id} />}
      </section>
      {ids.length > 0 && <TeamNumbers team={team} matchIds={ids} onEvidence={setEvidence} />}
      <Patterns teamId={team.id} projectId={team.project_id} matchIds={ids} onEvidence={setEvidence} />
      <section>
        <header className="row wrap"><h2>{t('analisis.plantilla')}</h2><span className="grow" /><Button size="sm" icon={<UserPlus size={15} />} onClick={() => setDialog('player')}>{t('analisis.anadir_jugador')}</Button></header>
        {players.isError ? <ErrorBox error={players.error} onRetry={() => void players.refetch()} /> : !players.data ? <Loading height={100} /> : !players.data.length ? <Empty title={t('analisis.plantilla_vacia')}>{t('analisis.plantilla_vacia_texto')}</Empty> : (
          <ul className="tm-squad">{players.data.toSorted((a, b) => (a.default_number ?? 999) - (b.default_number ?? 999) || a.name.localeCompare(b.name)).map((p) => <li key={p.id}><Link to={`/jugadores/${p.id}`}><span className="num tm-n">{p.default_number ?? '–'}</span><strong className="truncate">{p.name}</strong><span className="small muted truncate">{p.position_label || (p.role && t(`biblioteca.rol_${p.role}`))}</span></Link></li>)}</ul>
        )}
      </section>
      <section><h2>{t('comun.tab_informes')}</h2><TeamReports team={team} /></section>
      {dialog === 'team' && <TeamDialog projectId={team.project_id} team={team} onClose={() => setDialog(null)} />}
      {dialog === 'player' && <PlayerDialog projectId={team.project_id} player={null} teams={teams} onClose={() => { setDialog(null); refresh(['players']) }} />}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}

function Matches({ list, teamId }: { list: Match[]; teamId: Id }) {
  return (
    <ul className="tm-matches">{list.map((m) => {
      const home = m.home_team_id === teamId, score = m.score_home === null || m.score_away === null ? null : `${m.score_home}–${m.score_away}`
      return <li key={m.id}><Link to={`/partido/${m.id}/datos?quien=e:${teamId}`}><span className="num small muted">{m.date ? fmtDate(m.date) : t('analisis.sin_fecha')}</span><strong className="truncate">{m.title}</strong><span className="num">{score ?? <span className="small muted">{t('analisis.sin_marcador')}</span>}</span><span className="small muted">{t(home ? 'analisis.local' : 'analisis.visitante')}</span><span className="small muted num">{tn('analisis.n_jugadas', m.n_events)}</span></Link></li>
    })}</ul>
  )
}

function TeamNumbers({ team, matchIds, onEvidence }: { team: Team; matchIds: Id[]; onEvidence: (r: EvidenceRequest) => void }) {
  const q = useQuery({ queryKey: ['compare', 'team', team.id, matchIds], queryFn: () => api.metrics({ match_ids: matchIds, team_id: team.id, metric_ids: HIGHLIGHTS.team }) })
  return (
    <section><h2>{tn('analisis.en_partidos', matchIds.length)}</h2>
      {q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Loading height={160} /> : <>
        {q.data.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
        <ExposureBars exposure={q.data.exposure} player={false} /><Highlights metrics={q.data.metrics} onEvidence={onEvidence} />
      </>}
    </section>
  )
}

function TeamReports({ team }: { team: Team }) {
  return <ReportList filters={{ project_id: team.project_id, kind: team.is_own ? 'team' : 'rival' }} keep={(r) => r.team_id === team.id} empty={t('informes.sin_informes_equipo')} />
}
