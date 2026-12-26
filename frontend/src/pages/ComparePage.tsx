import { useQueries, useQuery } from '@tanstack/react-query'
import { Copy, Plus, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys, useMetricCards, useProject } from '@/api/queries'
import type { CompareResult, Id, Match, MatchDetail, Player, Team } from '@/api/types'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { columnParam, columnQuery, MAX_COLUMNS, parseColumn, type Column } from '@/features/stats/columns'
import { parseSubject, subjectValue } from '@/features/stats/filters'
import { Figure } from '@/features/stats/MetricTable'
import { MetricStatusTag } from '@/features/stats/MetricStatusTag'
import { fmtMinutes, fmtRatio, hasValue } from '@/features/stats/value'
import { fmtNumber, t } from '@/i18n'
import { Button, cx, Empty, ErrorBox, Loading, Notice, Select, Status } from '@/ui'

export function Component() {
  const project = useProject(), id = project.project?.id ?? ''
  const players = useQuery({ queryKey: keys.players(id), queryFn: () => api.players({ project_id: id }), enabled: !!id })
  const teams = useQuery({ queryKey: keys.teams(id), queryFn: () => api.teams(id), enabled: !!id })
  const matches = useQuery({ queryKey: keys.matches({ project_id: id }), queryFn: () => api.matches({ project_id: id }), enabled: !!id })
  const failed = [project, players, teams, matches].find((q) => q.isError)
  if (failed) return <div className="page"><ErrorBox error={failed.error} onRetry={() => void failed.refetch()} /></div>
  if (!players.data || !teams.data || !matches.data) return <div className="page"><Loading height={420} /></div>
  return <Compare players={players.data} teams={teams.data} matches={matches.data} />
}

function Compare({ players, teams, matches }: { players: Player[]; teams: Team[]; matches: Match[] }) {
  const [params, setParams] = useSearchParams()
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const columns = useMemo(() => params.getAll('col').flatMap((x) => parseColumn(x) ?? []).slice(0, MAX_COLUMNS), [params])
  const put = (next: Column[]) => setParams((old) => { const p = new URLSearchParams(old); p.delete('col'); next.forEach((c) => p.append('col', columnParam(c))); return p }, { replace: true })
  const me = players.find((p) => p.is_me) ?? players.find((p) => matches.some((m) => m.main_player_id === p.id)) ?? players[0]
  const first: Column | null = me ? { subject: { kind: 'player', id: me.id }, match: null, period: null } : teams[0] ? { subject: { kind: 'team', id: teams[0].id }, match: null, period: null } : null

  const details = useQueries({ queries: [...new Set(columns.flatMap((c) => c.match ?? []))].map((m) => ({ queryKey: keys.match(m), queryFn: () => api.match(m) })) })
  const detailOf = (m: Id | null) => details.find((d) => d.data?.id === m)?.data
  const nameOf = (c: Column) => (c.subject.kind === 'player' ? players.find((p) => p.id === (c.subject as { id: Id }).id)?.name : teams.find((x) => x.id === (c.subject as { id: Id }).id)?.name) ?? t('analisis.quien_desconocido')
  const labelOf = (c: Column) => [nameOf(c), c.match ? matches.find((m) => m.id === c.match)?.title : t('analisis.todos_los_partidos'), c.period && detailOf(c.match)?.periods.find((p) => p.id === c.period)?.name].filter(Boolean).join(' · ')
  // De un jugador, sus partidos; de un equipo, los suyos. Pedir los demás solo añadiría minutos vacíos.
  const played = useQueries({ queries: [...new Map(columns.filter((c) => !c.match).map((c) => [subjectValue(c.subject), c.subject])).values()].map((s) => ({
    queryKey: keys.matches({ compare: subjectValue(s) }), queryFn: async () => ({ who: subjectValue(s), ids: (await api.matches(s.kind === 'player' ? { player_id: s.id } : { team_id: (s as { id: Id }).id })).map((m) => m.id) }),
  })) })
  const body = { columns: columns.map((c) => ({ label: labelOf(c), query: columnQuery(c, played.find((q) => q.data?.who === subjectValue(c.subject))?.data?.ids ?? []) })) }
  const ready = columns.length > 1 && body.columns.every((c) => c.query.match_ids.length) && details.every((d) => !d.isPending)
  const result = useQuery({ queryKey: keys.compare(body), queryFn: () => api.compare(body), enabled: ready, placeholderData: (old) => old })
  const noMatches = columns.filter((c) => !c.match && played.find((q) => q.data?.who === subjectValue(c.subject))?.data?.ids.length === 0)

  if (!first) return <div className="page"><h1>{t('comun.nav_comparar')}</h1><Empty title={t('analisis.comparar_nadie')}>{t('analisis.comparar_nadie_texto')}</Empty></div>
  return (
    <div className="st-page">
      <header className="pl-head"><h1 className="grow">{t('comun.nav_comparar')}</h1></header>
      <div className="cmp-cols">
        {columns.map((c, i) => <ColumnPicker key={i} n={i + 1} column={c} players={players} teams={teams} matches={matches} detail={detailOf(c.match)} onChange={(x) => put(columns.map((y, j) => (j === i ? x : y)))} onRemove={() => put(columns.filter((_, j) => j !== i))} onCopy={columns.length < MAX_COLUMNS ? () => put([...columns.slice(0, i + 1), c, ...columns.slice(i + 1)]) : undefined} />)}
        {columns.length < MAX_COLUMNS && <Button icon={<Plus size={16} />} onClick={() => put([...columns, columns.at(-1) ?? first])}>{t('analisis.comparar_anadir')}</Button>}
      </div>
      {noMatches.length > 0 && <Notice tone="warn">{t('analisis.comparar_sin_partidos', { quien: noMatches.map(nameOf).join(', ') })}</Notice>}
      {columns.length < 2 ? <Empty title={t('analisis.comparar_elige')}>{t('analisis.comparar_elige_texto')}</Empty>
        : result.isError ? <ErrorBox error={result.error} onRetry={() => void result.refetch()} /> : !result.data ? !noMatches.length && <Loading height={360} /> : <div className={cx(result.isPlaceholderData && 'st-refetching')}><Table data={result.data} onEvidence={setEvidence} /></div>}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}

function ColumnPicker({ n, column: c, players, teams, matches, detail, onChange, onRemove, onCopy }: { n: number; column: Column; players: Player[]; teams: Team[]; matches: Match[]; detail?: MatchDetail; onChange: (c: Column) => void; onRemove: () => void; onCopy?: () => void }) {
  return (
    <fieldset className="cmp-col"><legend className="small muted">{t('analisis.columna', { n })}</legend>
      <Select aria-label={t('analisis.f_quien')} value={subjectValue(c.subject)} onChange={(e) => onChange({ ...c, subject: parseSubject(e.target.value)! })}>
        {players.length > 0 && <optgroup label={t('comun.nav_jugadores')}>{players.map((p) => <option key={p.id} value={`j:${p.id}`}>{p.name}</option>)}</optgroup>}
        {teams.length > 0 && <optgroup label={t('comun.nav_equipos')}>{teams.map((x) => <option key={x.id} value={`e:${x.id}`}>{x.name}</option>)}</optgroup>}
      </Select>
      <Select aria-label={t('analisis.partido')} value={c.match ?? ''} onChange={(e) => onChange({ ...c, match: e.target.value || null, period: null })}><option value="">{t('analisis.todos_los_partidos')}</option>{matches.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</Select>
      <Select aria-label={t('analisis.f_parte')} value={c.period ?? ''} disabled={!detail} onChange={(e) => onChange({ ...c, period: e.target.value || null })}><option value="">{t('analisis.f_todo')}</option>{detail?.periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
      <div className="row">{onCopy && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={onCopy}>{t('analisis.duplicar')}</Button>}<Button size="sm" variant="ghost" icon={<X size={15} />} onClick={onRemove}>{t('comun.quitar')}</Button></div>
    </fieldset>
  )
}

function Table({ data, onEvidence }: { data: CompareResult; onEvidence: (r: EvidenceRequest) => void }) {
  const cards = useMetricCards().data
  const areaOf = new Map(cards?.metrics.map((m) => [m.id, m.area])), n = data.columns.length
  const groups = (cards?.areas ?? []).map((a) => ({ ...a, rows: data.rows.filter((r) => areaOf.get(r.metric_id) === a.id) })).filter((g) => g.rows.length)
  return (
    <div className="col">
      {data.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
      <p className="small muted">{t('analisis.comparar_nota')}</p>
      <div className="cmp-scroll" tabIndex={0} role="region" aria-label={t('comun.nav_comparar')}><table className="table cmp">
        <thead><tr><th>{t('analisis.col_metrica')}</th>{data.columns.map((c) => (
          <th key={c.key} scope="col"><strong>{c.label}</strong><span className="xs muted">{[c.format, c.role && t(`biblioteca.rol_${c.role}` as 'biblioteca.rol_other')].filter(Boolean).join(' · ')}</span><span className="xs muted">{t(c.exposure.played_min === null ? 'analisis.comparar_minutos_sin' : 'analisis.comparar_minutos', { jugados: fmtMinutes(c.exposure.played_min), revisados: fmtMinutes(c.exposure.reviewed_min) })}</span>{c.warnings.map((w) => <span key={w} className="xs">{w}</span>)}</th>
        ))}<th>{t('analisis.comparar_se_puede')}</th></tr></thead>
        {groups.map((g) => (
          <tbody key={g.id}><tr className="cmp-area"><th colSpan={n + 2} scope="colgroup">{g.label}</th></tr>
            {g.rows.map((r) => (
              <tr key={r.metric_id} className={cx(!r.comparable && 'cmp-no')}>
                <th scope="row">{r.name}</th>
                {r.cells.map((m, i) => <td key={i}><div className="cmp-top"><Figure metric={m} onEvidence={(e) => onEvidence({ ...e, title: `${r.name} · ${data.columns[i].label}` })} />{m.status !== 'ok' && <MetricStatusTag status={m.status} className="xs" title={m.reason} />}</div><span className="xs muted" title={m.rate?.label}>{hasValue(m) ? [fmtRatio(m), m.rate?.value != null && t('analisis.comparar_tasa', { v: fmtNumber(m.rate.value), n: m.rate.per_min })].filter(Boolean).join(' · ') : m.reason}</span></td>)}
                <td className="cmp-note small">{!r.comparable ? <Status tone="warn">{t('analisis.comparar_no')}</Status> : r.small_sample ? <Status tone="info">{t('analisis.comparar_muestra')}</Status> : null}{r.note && <span className="xs muted">{r.note}</span>}</td>
              </tr>
            ))}</tbody>
        ))}
      </table></div>
      {!data.rows.length && <Empty title={t('analisis.comparar_vacio')}>{t('analisis.sin_eventos_texto')}</Empty>}
    </div>
  )
}
