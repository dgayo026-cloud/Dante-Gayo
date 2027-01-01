import { useQuery } from '@tanstack/react-query'
import { FilePlus2, Pencil, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, useAction, useProject } from '@/api/queries'
import type { Team } from '@/api/types'
import { TeamCalendar } from '@/features/catalog/TeamCalendar'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { Kit } from '@/features/library/ColorField'
import '@/features/library/library.css'
import { PlayerDialog, TeamDialog } from '@/features/library/PeopleDialogs'
import { Patterns } from '@/features/reports/Patterns'
import { ReportList } from '@/features/reports/ReportList'
import { TeamSeasonPanel } from '@/features/season/TeamSeasonPanel'
import '@/features/stats/stats.css'
import { positionText } from '@/features/stats/value'
import { t } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Loading, Segmented } from '@/ui'

const VIEWS = ['calendario', 'plantilla', 'temporada'] as const
type View = (typeof VIEWS)[number]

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
  const [params, setParams] = useSearchParams(), asked = params.get('vista') as View, view = VIEWS.includes(asked) ? asked : 'calendario'
  // Los filtros de temporada valen en las dos vistas que los usan: se conservan al pasar de una a otra.
  const setView = (v: View) => setParams((old) => { const p = new URLSearchParams(old); p.set('vista', v); return p }, { replace: true })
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

      <div className="row"><Segmented label={t('calendario.vistas')} value={view} onChange={setView} options={VIEWS.map((v) => ({ value: v, label: t(`calendario.vista_${v}`) }))} /></div>
      {view === 'calendario' && <TeamCalendar team={team} />}
      {view === 'temporada' && <>
        <TeamSeasonPanel team={team} teams={teams} />
        <Patterns teamId={team.id} projectId={team.project_id} matchIds={ids} onEvidence={setEvidence} />
        <section><h2>{t('comun.tab_informes')}</h2><TeamReports team={team} /></section>
      </>}
      {view === 'plantilla' && <section>
        <header className="row wrap"><h2>{t('analisis.plantilla')}</h2><span className="grow" /><Button size="sm" icon={<UserPlus size={15} />} onClick={() => setDialog('player')}>{t('analisis.anadir_jugador')}</Button></header>
        {players.isError ? <ErrorBox error={players.error} onRetry={() => void players.refetch()} /> : !players.data ? <Loading height={100} /> : !players.data.length ? <Empty title={t('analisis.plantilla_vacia')}>{t('analisis.plantilla_vacia_texto')}</Empty> : (
          <ul className="tm-squad">{players.data.toSorted((a, b) => (a.default_number ?? 999) - (b.default_number ?? 999) || a.name.localeCompare(b.name)).map((p) => <li key={p.id}><Link to={`/jugadores/${p.id}`}><span className="num tm-n">{p.default_number ?? '–'}</span><strong className="truncate">{p.name}</strong><span className="small muted truncate">{positionText(p)}</span></Link></li>)}</ul>
        )}
      </section>}
      {dialog === 'team' && <TeamDialog projectId={team.project_id} team={team} onClose={() => setDialog(null)} />}
      {dialog === 'player' && <PlayerDialog projectId={team.project_id} player={null} teams={teams} onClose={() => { setDialog(null); refresh(['players']) }} />}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}

function TeamReports({ team }: { team: Team }) {
  return <ReportList filters={{ project_id: team.project_id, kind: team.is_own ? 'team' : 'rival' }} keep={(r) => r.team_id === team.id} empty={t('informes.sin_informes_equipo')} />
}
