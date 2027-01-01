/** Un partido por fila, con lo que consta de aquel día: el dorsal, el equipo y el rol salen del partido y no de la ficha de hoy. */
import { Pencil } from 'lucide-react'
import { Link } from 'react-router'
import type { Coverage, LocalState, Match, MetricValue, Player, SeasonMatchRow, Team } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { fmtDate } from '@/features/library/format'
import { Figure } from '@/features/stats/MetricTable'
import { MetricStatusTag } from '@/features/stats/MetricStatusTag'
import { commonText, fmtRatio, fmtSeen, positionText } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button, Status, type Tone } from '@/ui'
import { known, matchName, metricOf, tableMetrics } from './metrics'
import './season.css'

const TONE: Record<LocalState, Tone> = { none: 'idle', imported: 'info', analysing: 'busy', to_review: 'warn', reviewed: 'good' }
function VideoState({ state, match: m }: { state: LocalState; match: Match }) {
  return m.status === 'error' ? <Status tone="bad" title={m.status_detail}>{t('biblioteca.estado_error')}</Status> : <Status tone={TONE[state]}>{t(`temporada.estado_${state}`)}</Status>
}
function Reviewed({ coverage: c }: { coverage: Coverage }) {
  return (
    <>
      {c.ratio !== null && <span className="st-cover" aria-hidden><i style={{ width: `${Math.min(100, c.ratio * 100)}%` }} /></span>}
      <span className="num small">{c.scope_min === null ? t('comun.minutos', { n: fmtSeen(c.reviewed_min) }) : t('analisis.min_de_min', { n: fmtSeen(c.reviewed_min), m: fmtSeen(c.scope_min) })}</span>
      {c.explanation && <span className="xs muted st-block">{c.explanation}</span>}
    </>
  )
}

type Who = { player: Player } | { team: Team }
export function MatchdayTable({ rows, totals, who, onVideo, onEdit }: { rows: SeasonMatchRow[]; totals: MetricValue[]; who: Who; onVideo: (r: EvidenceRequest) => void; onEdit?: (row: SeasonMatchRow) => void }) {
  const columns = tableMetrics(totals.length ? totals : rows.flatMap((r) => r.metrics)), player = 'player' in who ? who.player : null
  const subject = player ? `j:${player.id}` : `e:${(who as { team: Team }).team.id}`
  const severalTeams = new Set(rows.flatMap((r) => r.team_id ?? [])).size > 1
  return (
    <div className="st-scroll"><table className="table se-table">
      <thead><tr>
        <th>{t('temporada.jornada')}</th><th>{t('temporada.partido')}</th>{player && <th>{t('temporada.ese_dia')}</th>}<th>{t('temporada.video')}</th><th>{t('temporada.cobertura')}</th>
        {columns.map((m) => <th key={m.id} className="right">{m.name}</th>)}{player && <th>{t('temporada.antes_de_recibir')}</th>}{onEdit && <th><span className="sr-only">{t('comun.editar')}</span></th>}
      </tr></thead>
      <tbody>{rows.map((row) => {
        const { match: m } = row, cells = columns.map((c) => metricOf(row, c.id)), some = cells.some((x) => known(x) || !!x?.proposed)
        return (
          <tr key={m.id}>
            <td className="num se-day">{row.matchday !== null && <strong>{t('temporada.jornada_corta', { n: row.matchday })}</strong>}<span className="small muted">{m.date ? fmtDate(m.date) : t('analisis.sin_fecha')}</span></td>
            <td className="se-match"><Link to={`/partido/${m.id}/datos?quien=${subject}`}>{m.title}</Link><span className="xs muted st-block">{[row.rival_name && t('temporada.contra', { rival: row.rival_name }), row.venue && t(row.venue === 'home' ? 'analisis.local' : 'analisis.visitante')].filter(Boolean).join(' · ')}</span></td>
            {player && <td data-label={t('temporada.ese_dia')}><ThatDay row={row} team={severalTeams} /></td>}
            <td data-label={t('temporada.video')}><VideoState state={row.state} match={m} /></td>
            <td data-label={t('temporada.cobertura')} className="se-cover">{row.state === 'none' ? <span className="small muted">{row.coverage.explanation || t('temporada.estado_none')}</span> : <Reviewed coverage={row.coverage} />}</td>
            {some || !columns.length ? cells.map((metric, i) => <td key={columns[i].id} data-label={columns[i].name} className="right"><MetricCell metric={metric} onVideo={(r) => onVideo({ ...r, title: `${columns[i].name} · ${matchName(row)}` })} /></td>)
              : <td colSpan={columns.length} className="small muted se-nothing"><strong>{t('comun.sin_datos')}.</strong> {row.state === 'none' ? t('temporada.estado_none') : commonText(cells.map((x) => x?.reason)) ?? cells.find((x) => x?.reason)?.reason ?? t('analisis.sin_motivo')}</td>}
            {player && <td data-label={t('temporada.antes_de_recibir')}>{row.before_receiving?.total ? <Link className="num small" to={`/partido/${m.id}/antes-de-recibir?jugador=${player.id}`}>{tn('temporada.miradas', row.before_receiving.reviewed, { m: row.before_receiving.total })}</Link> : <span className="small muted">{t(metricOf(row, 'receptions')?.value === 0 ? 'temporada.sin_recepciones' : 'comun.sin_datos')}</span>}</td>}
            {onEdit && <td className="se-edit"><Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={t('temporada.editar_dia', { x: matchName(row) })} onClick={() => onEdit(row)} /></td>}
          </tr>
        )
      })}</tbody>
    </table></div>
  )
}

function ThatDay({ row, team }: { row: SeasonMatchRow; team: boolean }) {
  const main = [row.number !== null && t('analisis.dorsal', { n: row.number }), positionText(row)].filter(Boolean).join(' · ')
  const start = row.played === false ? t('temporada.no_jugo') : row.starter === null ? null : t(row.starter ? 'temporada.titular_si' : 'temporada.suplente')
  return <>{main || <span className="muted">{t('analisis.sin_rol')}</span>}<span className="xs muted st-block">{[start, team && row.team_name && t('temporada.con_equipo', { equipo: row.team_name })].filter(Boolean).join(' · ')}</span></>
}

/** Sin dato no es cero: se dice, con su motivo. El cero solo sale cuando se ha mirado el partido y no hubo ninguna. Lo propuesto sin confirmar, aparte. */
export function MetricCell({ metric: m, onVideo }: { metric: MetricValue | null; onVideo: (r: EvidenceRequest) => void }) {
  return <><Value metric={m} onVideo={onVideo} />{!!m?.proposed && <span className="xs muted st-block">{tn('temporada.por_confirmar', m.proposed)}</span>}</>
}
function Value({ metric: m, onVideo }: { metric: MetricValue | null; onVideo: (r: EvidenceRequest) => void }) {
  if (!known(m)) return <span className="xs muted" title={m?.reason ?? undefined}>{t('comun.sin_datos')}{m?.reason && <span className="sr-only">: {m.reason}</span>}</span>
  return <><Figure metric={m} onEvidence={onVideo} />{m.status !== 'ok' && <MetricStatusTag status={m.status} className="xs" title={m.reason} />}{fmtRatio(m) && <span className="xs muted num st-block">{fmtRatio(m)}</span>}</>
}
