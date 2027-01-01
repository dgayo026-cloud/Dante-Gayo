/** Dos o más columnas, la misma fila para cada dato. Sirve igual para el comparador por columnas y para el de compañeros. */
import { useState } from 'react'
import { useMetricCards } from '@/api/queries'
import type { CompareResult } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { t, tn } from '@/i18n'
import { Button, cx, Empty, Notice, Status } from '@/ui'
import { isFlat } from './columns'
import { Figure } from './MetricTable'
import { MetricStatusTag } from './MetricStatusTag'
import { commonText, fmtMinutes, fmtRate, fmtRatio, hasValue } from './value'

export function CompareTable({ data, onEvidence }: { data: CompareResult; onEvidence: (r: EvidenceRequest) => void }) {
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
