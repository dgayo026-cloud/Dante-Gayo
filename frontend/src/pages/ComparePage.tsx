import { useQueries, useQuery } from '@tanstack/react-query'
import { Copy, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys, useMetricCards, useProject } from '@/api/queries'
import type { CompareResult, Id, Match, MatchDetail, Player, Team } from '@/api/types'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { COLUMN_ALL, COLUMN_FILTERS, COLUMN_LABEL, columnParam, columnQuery, filterOptions, isFlat, MAX_COLUMNS, parseColumn, proposal, validFilters, type Column } from '@/features/stats/columns'
import { parseSubject, subjectValue, type Subject } from '@/features/stats/filters'
import { MatchPicker } from '@/features/stats/MatchPicker'
import { Figure } from '@/features/stats/MetricTable'
import { MetricStatusTag } from '@/features/stats/MetricStatusTag'
import { commonText, fmtMinutes, fmtRate, fmtRatio, hasValue } from '@/features/stats/value'
import { t, tn } from '@/i18n'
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
  const zones = useMetricCards().data?.zones ?? []
  const optionsFor = (s: Subject) => { const team = s.kind === 'player' ? players.find((p) => p.id === s.id)?.team_id : s.kind === 'team' ? s.id : null; return filterOptions(teams.filter((x) => x.id !== team), zones) }
  const clean = (c: Column): Column => ({ ...c, filters: validFilters(c.filters, optionsFor(c.subject)) })
  const chosen = params.getAll('col').flatMap((x) => parseColumn(x) ?? []).slice(0, MAX_COLUMNS).map(clean)
  const put = (next: Column[]) => setParams((old) => { const p = new URLSearchParams(old); p.delete('col'); next.forEach((c) => p.append('col', columnParam(clean(c)))); return p }, { replace: true })
  const me = players.find((p) => p.is_me) ?? players.find((p) => matches.some((m) => m.main_player_id === p.id)), own = teams.find((x) => x.is_own) ?? teams[0]
  const first: Subject | null = me ? { kind: 'player', id: me.id } : own ? { kind: 'team', id: own.id } : players[0] ? { kind: 'player', id: players[0].id } : null

  // De un jugador, sus partidos; de un equipo, los suyos. Pedir los demás solo añadiría minutos vacíos.
  const people = [...new Map([...chosen.map((c) => c.subject), ...(first ? [first] : [])].map((s) => [subjectValue(s), s])).values()]
  const played = useQueries({ queries: people.map((s) => ({
    queryKey: keys.matches({ compare: subjectValue(s) }), queryFn: async () => ({ who: subjectValue(s), ids: (await api.matches(s.kind === 'player' ? { player_id: s.id } : { team_id: (s as { id: Id }).id })).map((m) => m.id) }),
  })) })
  const playedBy = (s: Subject) => played.find((q) => q.data?.who === subjectValue(s))?.data?.ids
  // Sin nada elegido se propone algo que ya diga algo: la página no se abre vacía. En la dirección solo queda lo que elige la persona.
  const mine = first && !chosen.length ? playedBy(first) : undefined
  const last = mine?.find((m) => matches.find((x) => x.id === m)?.n_events) ?? mine?.[0]
  const details = useQueries({ queries: [...new Set([...chosen.flatMap((c) => (c.matches.length === 1 ? c.matches : [])), ...(last ? [last] : [])])].map((m) => ({ queryKey: keys.match(m), queryFn: () => api.match(m) })) })
  const detailOf = (ids: Id[]) => (ids.length === 1 ? details.find((d) => d.data?.id === ids[0])?.data : undefined)
  const lastDetail = last ? detailOf([last]) : undefined
  const suggested = first && lastDetail ? proposal(first, lastDetail, mine ?? []) : null
  const suggesting = !chosen.length && !!first && (played.some((q) => q.isPending) || (!!last && !lastDetail && details.some((d) => d.isPending)))
  const columns = chosen.length ? chosen : suggested ?? []

  const nameOf = (c: Column) => (c.subject.kind === 'player' ? players.find((p) => p.id === (c.subject as { id: Id }).id)?.name : teams.find((x) => x.id === (c.subject as { id: Id }).id)?.name) ?? t('analisis.quien_desconocido')
  const labelOf = (c: Column) => {
    const options = optionsFor(c.subject)
    return [nameOf(c), !c.matches.length ? t('analisis.todos_los_partidos') : c.matches.length === 1 ? matches.find((m) => m.id === c.matches[0])?.title : tn('analisis.partidos_elegidos', c.matches.length),
      c.period && detailOf(c.matches)?.periods.find((p) => p.id === c.period)?.name, ...COLUMN_FILTERS.map((k) => c.filters[k] && options[k].find((o) => o.id === c.filters[k])?.label)].filter(Boolean).join(' · ')
  }
  const body = { columns: columns.map((c) => ({ label: labelOf(c), query: columnQuery(c, playedBy(c.subject) ?? []) })) }
  const ready = columns.length > 1 && body.columns.every((c) => c.query.match_ids.length) && details.every((d) => !d.isPending)
  const result = useQuery({ queryKey: keys.compare(body), queryFn: () => api.compare(body), enabled: ready, placeholderData: (old) => old })
  const noMatches = columns.filter((c) => !c.matches.length && playedBy(c.subject)?.length === 0)

  if (!first) return <div className="page"><h1>{t('comun.nav_comparar')}</h1><Empty title={t('analisis.comparar_nadie')}>{t('analisis.comparar_nadie_texto')}</Empty></div>
  return (
    <div className="st-page">
      <header className="pl-head"><h1 className="grow">{t('comun.nav_comparar')}</h1></header>
      <div className="cmp-cols">
        {columns.map((c, i) => <ColumnPicker key={i} n={i + 1} column={c} players={players} teams={teams} matches={matches.filter((m) => c.matches.includes(m.id) || (playedBy(c.subject)?.includes(m.id) ?? true))} detail={detailOf(c.matches)} options={optionsFor(c.subject)} onChange={(x) => put(columns.map((y, j) => (j === i ? x : y)))} onRemove={() => put(columns.filter((_, j) => j !== i))} onCopy={columns.length < MAX_COLUMNS ? () => put([...columns.slice(0, i + 1), c, ...columns.slice(i + 1)]) : undefined} />)}
        {columns.length < MAX_COLUMNS && !suggesting && <Button icon={<Plus size={16} />} onClick={() => put([...columns, columns.at(-1) ?? { subject: first, matches: [], period: null, filters: {} }])}>{t('analisis.comparar_anadir')}</Button>}
      </div>
      {suggested && !chosen.length && <p className="small muted">{t('analisis.comparar_propuesta')}</p>}
      {noMatches.length > 0 && <Notice tone="warn">{t('analisis.comparar_sin_partidos', { quien: noMatches.map(nameOf).join(', ') })}</Notice>}
      {suggesting ? <Loading height={360} /> : columns.length < 2 ? <Empty title={t('analisis.comparar_elige')}>{t('analisis.comparar_elige_texto')}</Empty>
        : result.isError ? <ErrorBox error={result.error} onRetry={() => void result.refetch()} /> : !result.data ? !noMatches.length && <Loading height={360} /> : <div className={cx(result.isPlaceholderData && 'st-refetching')}><Table data={result.data} onEvidence={setEvidence} /></div>}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}

function ColumnPicker({ n, column: c, players, teams, matches, detail, options, onChange, onRemove, onCopy }: { n: number; column: Column; players: Player[]; teams: Team[]; matches: Match[]; detail?: MatchDetail; options: ReturnType<typeof filterOptions>; onChange: (c: Column) => void; onRemove: () => void; onCopy?: () => void }) {
  const active = COLUMN_FILTERS.filter((k) => c.filters[k]).length
  const [open] = useState(active > 0)  // Abierto de entrada si ya filtran; después manda quien lo abre o lo cierra.
  return (
    <fieldset className="cmp-col"><legend className="small muted">{t('analisis.columna', { n })}</legend>
      <Select aria-label={t('analisis.f_quien')} value={subjectValue(c.subject)} onChange={(e) => onChange({ ...c, subject: parseSubject(e.target.value)! })}>
        {players.length > 0 && <optgroup label={t('comun.nav_jugadores')}>{players.map((p) => <option key={p.id} value={`j:${p.id}`}>{p.name}</option>)}</optgroup>}
        {teams.length > 0 && <optgroup label={t('comun.nav_equipos')}>{teams.map((x) => <option key={x.id} value={`e:${x.id}`}>{x.name}</option>)}</optgroup>}
      </Select>
      <MatchPicker matches={matches} value={c.matches} onChange={(ids) => onChange({ ...c, matches: ids, period: null })} />
      <Select aria-label={t('analisis.f_parte')} value={c.period ?? ''} disabled={!detail} onChange={(e) => onChange({ ...c, period: e.target.value || null })}><option value="">{t('analisis.f_todo')}</option>{detail?.periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
      <details className="cmp-more" open={open}>
        <summary className="small">{active ? t('analisis.comparar_mas_n', { n: active }) : t('analisis.comparar_mas')}</summary>
        {COLUMN_FILTERS.map((k) => options[k].length > 0 && (
          <Select key={k} aria-label={t(COLUMN_LABEL[k])} data-on={c.filters[k] ? '' : undefined} value={c.filters[k] ?? ''} onChange={(e) => onChange({ ...c, filters: { ...c.filters, [k]: e.target.value || undefined } })}>
            <option value="">{t(COLUMN_ALL[k])}</option>{options[k].map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        ))}
      </details>
      <div className="row">{onCopy && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={onCopy}>{t('analisis.duplicar')}</Button>}<Button size="sm" variant="ghost" icon={<X size={15} />} onClick={onRemove}>{t('comun.quitar')}</Button></div>
    </fieldset>
  )
}

export function Table({ data, onEvidence }: { data: CompareResult; onEvidence: (r: EvidenceRequest) => void }) {
  const cards = useMetricCards().data
  const [all, setAll] = useState(false)
  const areaOf = new Map(cards?.metrics.map((m) => [m.id, m.area])), n = data.columns.length
  const flat = data.rows.filter(isFlat).length, rows = all ? data.rows : data.rows.filter((r) => !isFlat(r))
  const groups = (cards?.areas ?? []).map((a) => ({ ...a, rows: rows.filter((r) => areaOf.get(r.metric_id) === a.id) })).filter((g) => g.rows.length)
  // Lo que se repite se lee una vez: las notas, arriba y numeradas; lo que comparten las cifras de una columna, en su cabecera. En la fila queda lo suyo.
  const notes = [...new Set(rows.flatMap((r) => r.note ?? []))].filter((x) => rows.filter((r) => r.note === x).length > 1)
  const noteOf = (note: string) => (notes.includes(note) ? t('analisis.comparar_nota_n', { n: notes.indexOf(note) + 1 }) : note)
  const common = data.columns.map((_, i) => { const cells = rows.map((r) => r.cells[i]).filter(hasValue); return { reason: commonText(cells.map((m) => m.reason)), rate: commonText(cells.flatMap((m) => m.rate?.label || [])) } })
  return (
    <div className="col">
      {data.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
      <p className="small muted">{t('analisis.comparar_nota')}</p>
      {notes.map((x) => <p key={x} className="small muted"><strong>{noteOf(x)}.</strong> {x}</p>)}
      {rows.length > 0 && <div className="cmp-scroll" tabIndex={0} role="region" aria-label={t('comun.nav_comparar')}><table className="table cmp">
        <thead><tr><th>{t('analisis.col_metrica')}</th>{data.columns.map((c, i) => (
          <th key={c.key} scope="col"><strong>{c.label}</strong><span className="xs muted">{[c.format, c.role && t(`biblioteca.rol_${c.role}` as 'biblioteca.rol_other')].filter(Boolean).join(' · ')}</span><span className="xs muted">{t(c.exposure.played_min === null ? 'analisis.comparar_minutos_sin' : 'analisis.comparar_minutos', { jugados: fmtMinutes(c.exposure.played_min), revisados: fmtMinutes(c.exposure.reviewed_min) })}</span>
            {[common[i].reason, common[i].rate && t('analisis.comparar_tasas', { texto: common[i].rate! })].map((x) => x && <span key={x} className="xs muted">{x}</span>)}{c.warnings.map((w) => <span key={w} className="xs">{w}</span>)}</th>
        ))}<th>{t('analisis.comparar_se_puede')}</th></tr></thead>
        {groups.map((g) => (
          <tbody key={g.id}><tr className="cmp-area"><th colSpan={n + 2} scope="colgroup">{g.label}</th></tr>
            {g.rows.map((r) => (
              <tr key={r.metric_id} className={cx(!r.comparable && 'cmp-no')}>
                <th scope="row">{r.name}</th>
                {r.cells.map((m, i) => <td key={i}><div className="cmp-top"><Figure metric={m} onEvidence={(e) => onEvidence({ ...e, title: `${r.name} · ${data.columns[i].label}` })} />{m.status !== 'ok' && <MetricStatusTag status={m.status} className="xs" title={m.reason} />}</div>
                  {(hasValue(m) ? [[fmtRatio(m), fmtRate(m.rate, common[i].rate)].filter(Boolean).join(' · '), m.reason !== common[i].reason && m.reason] : [m.reason]).map((x) => x && <span key={x} className="xs muted">{x}</span>)}</td>)}
                <td className="cmp-note small">{!r.comparable ? <Status tone="warn">{t('analisis.comparar_no')}</Status> : r.small_sample ? <Status tone="info">{t('analisis.comparar_muestra')}</Status> : null}{r.note && <span className="xs muted" title={r.note}>{noteOf(r.note)}</span>}</td>
              </tr>
            ))}</tbody>
        ))}
      </table></div>}
      {!data.rows.length ? <Empty title={t('analisis.comparar_vacio')}>{t('analisis.sin_eventos_texto')}</Empty> : !rows.length && <Empty title={t('analisis.comparar_todo_cero')}>{t('analisis.comparar_todo_cero_texto')}</Empty>}
      {flat > 0 && <Button className="cmp-flat" size="sm" onClick={() => setAll(!all)}>{all ? t('analisis.comparar_iguales_ocultar') : tn('analisis.comparar_iguales', flat)}</Button>}
    </div>
  )
}
