import { useQuery } from '@tanstack/react-query'
import { Pencil, Star } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, refreshMatch, useAction } from '@/api/queries'
import type { Id, PlayerProfile, Role } from '@/api/types'
import { useClipList } from '@/features/clips/useClips'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { fmtDate } from '@/features/library/format'
import { PlayerDialog } from '@/features/library/PeopleDialogs'
import { ROLES } from '@/features/library/roles'
import { Objectives } from '@/features/reports/Objectives'
import { ReportList } from '@/features/reports/ReportList'
import { evolutionOf } from '@/features/stats/evolution'
import { EvolutionChart } from '@/features/stats/EvolutionChart'
import { ExposureBars } from '@/features/stats/ExposureBars'
import { Highlights } from '@/features/stats/MetricTable'
import { fmtMinutes, HIGHLIGHTS } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Input, Loading, Notice, Select, toast } from '@/ui'

export function Component() {
  const { playerId = '' } = useParams()
  const q = useQuery({ queryKey: keys.player(playerId), queryFn: () => api.playerProfile(playerId) })
  if (q.isError) return <div className="page"><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></div>
  if (!q.data) return <div className="page"><Loading height={420} /></div>
  return <Profile key={playerId} data={q.data} />
}

function Profile({ data }: { data: PlayerProfile }) {
  const { player, matches, totals } = data
  const teams = useQuery({ queryKey: keys.teams(player.project_id), queryFn: () => api.teams(player.project_id) }).data ?? []
  const favorites = useClipList({ player_id: player.id, favorite: true })
  const [editing, setEditing] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const role = player.role ?? 'midfielder'
  const main = (HIGHLIGHTS[role] ?? HIGHLIGHTS.midfielder).flatMap((id) => totals.metrics.filter((m) => m.id === id))
  const evolutions = data.evolution_metrics.flatMap((id) => evolutionOf(matches, id) ?? []).filter((e) => e.points.some((p) => p.value !== null))
  const facts = [player.default_number !== null && t('analisis.dorsal', { n: player.default_number }), player.team_name, player.position_label || (player.role && t(`biblioteca.rol_${player.role}`)), player.dominant_foot && t(`analisis.pie_${player.dominant_foot}`)].filter(Boolean)
  return (
    <div className="st-page">
      <header className="pl-head">
        <div className="grow"><div className="row wrap"><h1>{player.name}</h1>{player.is_me && <Chip>{t('biblioteca.soy_yo')}</Chip>}</div><p className="muted">{facts.join(' · ')}</p></div>
        <Button icon={<Pencil size={16} />} onClick={() => setEditing(true)}>{t('analisis.editar_datos')}</Button>
      </header>
      {!matches.length ? <Empty title={t('analisis.jugador_sin_partidos')} action={<Link className="btn primary" to="/">{t('analisis.ir_a_partidos')}</Link>}>{t('analisis.jugador_sin_partidos_texto')}</Empty> : <>
        <section><h2>{tn('analisis.en_partidos', matches.length)}</h2>{totals.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}<ExposureBars exposure={totals.exposure} player /></section>
        <section><h2>{t('analisis.principales')}</h2><Highlights metrics={main} onEvidence={setEvidence} /></section>
        <section><h2>{t('analisis.evolucion')}</h2>
          {matches.length < 2 && <p className="small muted">{t('analisis.evolucion_un_partido')}</p>}
          {evolutions.length ? <div className="evos">{evolutions.map((e) => <EvolutionChart key={e.id} evolution={e} onEvidence={setEvidence} />)}</div> : <Empty title={t('analisis.evolucion_vacia')}>{t('analisis.sin_eventos_texto')}</Empty>}
        </section>
      </>}
      <Objectives projectId={player.project_id} playerId={player.id} objectives={data.objectives} onEvidence={setEvidence} />
      <section>
        <header className="row wrap"><h2>{t('analisis.mejores')}</h2><span className="grow" />{(favorites.data?.length ?? 0) > 1 && <Button size="sm" onClick={() => setEvidence({ title: t('analisis.mejores'), clip_ids: favorites.data!.map((c) => c.id) })}>{t('informes.ver_seguidos')}</Button>}</header>
        {favorites.isError ? <ErrorBox error={favorites.error} onRetry={() => void favorites.refetch()} /> : !favorites.data ? <Loading height={80} /> : !favorites.data.length ? <Empty title={t('analisis.mejores_vacio')}>{t('analisis.mejores_vacio_texto')}</Empty> : (
          <ul className="pl-clips">{favorites.data.map((c) => <li key={c.id}><button type="button" className="cl-main" onClick={() => setEvidence({ title: c.title, clip_ids: [c.id] })}><Star size={14} fill="currentColor" aria-hidden /><span className="num">{c.clock.label}</span><span className="grow truncate">{c.title}{c.comment && <span className="muted"> · {c.comment}</span>}</span><span className="small muted truncate">{c.match_title}</span></button></li>)}</ul>
        )}
      </section>
      {matches.length > 0 && <section><h2>{t('analisis.historial')}</h2><History matches={matches} playerId={player.id} /></section>}
      <section><h2>{t('comun.tab_informes')}</h2><ReportList filters={{ project_id: player.project_id, player_id: player.id }} empty={t('analisis.informes_del_partido')} /></section>
      {editing && <PlayerDialog projectId={player.project_id} player={player} teams={teams} onClose={() => { setEditing(false); refresh(['player']) }} />}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}

function History({ matches, playerId }: { matches: PlayerProfile['matches']; playerId: Id }) {
  // La ficha no trae la participación de cada partido: se busca al guardar, que es cuando hace falta.
  const save = useAction(async ({ matchId, patch }: { matchId: Id; patch: { role?: Role | null; position_label?: string } }) => {
    const found = (await api.match(matchId)).participations.find((p) => p.player_id === playerId)
    return found ? api.updateParticipation(found.id, patch) : api.addParticipation(matchId, { player_id: playerId, ...patch })
  }, { onSuccess: (_, { matchId }) => { refreshMatch(matchId); refresh(['player']); toast(t('biblioteca.guardado')) } })
  return (
    <div className="st-scroll"><table className="table pl-history">
      <thead><tr><th>{t('analisis.partido')}</th><th>{t('analisis.fecha')}</th><th>{t('analisis.rol')}</th><th>{t('analisis.posicion')}</th><th className="right">{t('analisis.exp_played')}</th><th className="right">{t('analisis.exp_visible')}</th><th className="right">{t('analisis.exp_reviewed')}</th></tr></thead>
      <tbody>{matches.map(({ match: m, role, position_label, exposure: x }) => (
        <tr key={m.id}>
          <td><Link to={`/partido/${m.id}/datos?quien=j:${playerId}`}>{m.title}</Link> <span className="xs muted">{m.format}</span></td>
          <td className="num small">{m.date ? fmtDate(m.date) : <span className="muted">{t('analisis.sin_fecha')}</span>}</td>
          <td data-label={t('analisis.rol')}><Select aria-label={t('analisis.rol_en', { x: m.title })} value={role ?? ''} disabled={save.isPending} onChange={(e) => save.mutate({ matchId: m.id, patch: { role: (e.target.value || null) as Role | null } })}><option value="">{t('analisis.sin_rol')}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`biblioteca.rol_${r}`)}</option>)}</Select></td>
          <td data-label={t('analisis.posicion')}><Input key={position_label} aria-label={t('analisis.posicion_en', { x: m.title })} defaultValue={position_label} maxLength={60} onBlur={(e) => { if (e.target.value !== position_label) save.mutate({ matchId: m.id, patch: { position_label: e.target.value } }) }} /></td>
          {(['played', 'visible', 'reviewed'] as const).map((k) => <td key={k} data-label={t(`analisis.exp_${k}`)} className="right num small">{fmtMinutes(x[`${k}_min`])}</td>)}
        </tr>
      ))}</tbody>
    </table></div>
  )
}
