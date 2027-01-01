import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { fmtNumber, t } from '@/i18n'
import { fmtDate } from '@/features/library/format'
import { cx } from '@/ui'
import { segmentsOf, type Evolution } from './evolution'
import { niceMax } from './ExposureBars'
import type { OpenEvidence } from './MetricTable'
import { NO_VALUE } from './value'
import './stats.css'

/** Una métrica, un punto por partido. Debajo de cada punto, de cuánto sale. */
export function EvolutionChart({ evolution: e, onEvidence }: { evolution: Evolution; onEvidence: OpenEvidence }) {
  const n = e.points.length, top = e.unit === '%' ? 100 : niceMax(Math.max(0, ...e.points.map((p) => p.value ?? 0)))
  const x = (i: number) => ((i + 0.5) / n) * 100, y = (v: number) => 100 - (v / top) * 100
  const mixed = new Set(e.points.filter((p) => p.value !== null).map((p) => p.format)).size > 1
  // Si no caben todos, se abre por los últimos partidos.
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => { if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth }, [n])
  return (
    <figure className="evo">
      <figcaption><strong>{e.name}</strong> {!e.name.includes(e.unit) && <span className="small muted">{e.unit}</span>}</figcaption>
      <div ref={strip} className="evo-scroll"><div className="evo-in" style={{ minWidth: n * 84 }}>
        <div className="evo-plot">
          {[top, top / 2, 0].map((v) => <span key={v} className="evo-grid" style={{ top: `${y(v)}%` }}><i className="num xs muted">{fmtNumber(v)}</i></span>)}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>{segmentsOf(e).map((s) => <polyline key={s[0]} points={s.map((i) => `${x(i)},${y(e.points[i].value!)}`).join(' ')} fill="none" stroke="var(--s1)" strokeWidth={2} vectorEffect="non-scaling-stroke" />)}</svg>
          {e.points.map((p, i) => p.value === null ? <span key={p.match_id} className="evo-none" style={{ left: `${x(i)}%` }} title={p.reason ?? undefined}>{NO_VALUE}</span> : (
            <button key={p.match_id} type="button" className="evo-point" style={{ left: `${x(i)}%`, top: `${y(p.value)}%` }} disabled={!p.metric!.event_ids.length} title={`${p.title}: ${fmtNumber(p.value)} · ${p.base}`}
              aria-label={t('analisis.evo_punto', { partido: p.title, valor: fmtNumber(p.value), unidad: e.unit, base: p.base })} onClick={() => onEvidence({ title: `${e.name} · ${p.title}`, event_ids: p.metric!.event_ids })}><b className="num">{fmtNumber(p.value)}</b><i /></button>
          ))}
        </div>
        <ol className="evo-x">{e.points.map((p) => <li key={p.match_id}><Link to={`/partido/${p.match_id}/datos`} title={p.title}>{p.matchday !== null && <b className="num">{t('temporada.jornada_corta', { n: p.matchday })} </b>}{p.date ? fmtDate(p.date) : t('analisis.sin_fecha')}</Link><span className={cx('num', p.value === null && 'muted')}>{p.value === null ? t('analisis.sin_dato_corto') : p.base}</span>{mixed && <span className="muted">{p.format}</span>}</li>)}</ol>
      </div></div>
      {!e.joinable && e.points.some((p) => p.value !== null) && n > 1 && <p className="xs muted">{t('analisis.evo_sin_unir')}</p>}
    </figure>
  )
}
