/** Todas las métricas de un área: las que tienen dato en una tabla densa, y las que no, agrupadas por lo que les falta. */
import { ChevronDown, ChevronRight, CirclePlay, ListTodo } from 'lucide-react'
import { Fragment, useId, useState } from 'react'
import { Link } from 'react-router'
import type { CriteriaCard, Id, MetricCard, MetricValue, Ref } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { fmtNumber, t, tn } from '@/i18n'
import { Chip, cx } from '@/ui'
import { MetricStatusTag } from './MetricStatusTag'
import { beyondMinutes, commonText, fmtCoverage, fmtFigure, fmtPart, fmtRate, fmtRatio, fmtSeen, hasValue, shortUnit, STATUS, withUnit } from './value'
import './stats.css'

export type OpenEvidence = (r: EvidenceRequest) => void

/** Lo que se abre en vídeo detrás de una cifra: sus jugadas y las secuencias que no tienen ninguna. */
export function videoOf(x: { event_ids?: Id[]; sequences?: { id: Id; match_id: Id }[] }) {
  const event_ids = x.event_ids ?? [], refs: Ref[] = (x.sequences ?? []).map((s) => ({ kind: 'sequence', id: s.id, match_id: s.match_id, label: t('analisis.secuencia') }))
  return { n: event_ids.length + refs.length, event_ids, ...(refs.length > 0 && { refs }) }
}

/** La cifra. Si hay vídeo detrás, es un botón que lo abre. */
export function Figure({ metric: m, onEvidence, big }: { metric: MetricValue; onEvidence?: OpenEvidence; big?: boolean }) {
  const text = <><span className={big ? 'st-big' : 'st-num'}>{fmtFigure(m.value, m.unit)}</span>{m.value !== null && shortUnit(m.unit) && <span className="st-unit">{shortUnit(m.unit)}</span>}</>
  const { n, ...video } = videoOf(m)
  if (!onEvidence || !n) return <span className="st-figure num">{text}</span>
  return (
    <button type="button" className="st-figure num" aria-label={t('analisis.ver_jugadas_de', { nombre: m.name, valor: withUnit(m.value, m.unit), n })}
      onClick={() => onEvidence({ title: m.name, ...video, note: m.status === 'partial' ? m.reason ?? undefined : undefined })}>
      {text}<CirclePlay size={big ? 16 : 14} aria-hidden />
    </button>
  )
}

/** Al lado de la cifra: 100 % de dos pases no dice lo mismo que de cuarenta, y tiene que verse sin abrir nada. */
const SmallSample = ({ metric: m }: { metric: MetricValue }) => (m.small_sample ? <Chip outline title={m.reason ?? undefined}>{t('analisis.comparar_muestra')}</Chip> : null)

export function MetricTable({ metrics, cards, criteria, onEvidence, reviewTo }: {
  metrics: MetricValue[]; cards: Map<string, MetricCard>; criteria: CriteriaCard[]
  onEvidence: OpenEvidence; reviewTo: string
}) {
  const withData = metrics.filter(hasValue), without = metrics.filter((m) => !hasValue(m)), common = commonText(withData.map((m) => beyondMinutes(m.reason)))
  return (
    <>
      <CommonReason metrics={withData} text={common} />
      {withData.length > 0 && (
        <div className="st-scroll"><table className="table st-table">
          <thead><tr><th>{t('analisis.col_metrica')}</th><th className="right">{t('analisis.col_valor')}</th><th className="right">{t('analisis.col_de')}</th><th>{t('analisis.col_tasa')}</th><th className="right">{t('analisis.col_muestra')}</th><th>{t('analisis.col_cobertura')}</th><th>{t('analisis.col_estado')}</th></tr></thead>
          <tbody>{withData.map((m) => <MetricRow key={m.id} metric={m} common={common} card={cards.get(m.id)} criteria={criteria} onEvidence={onEvidence} reviewTo={reviewTo} />)}</tbody>
        </table></div>
      )}
      {without.length > 0 && <Missing metrics={without} cards={cards} open={!withData.length} />}
    </>
  )
}

function MetricRow({ metric: m, common, card, criteria, onEvidence, reviewTo }: { metric: MetricValue; common: string | null; card?: MetricCard; criteria: CriteriaCard[]; onEvidence: OpenEvidence; reviewTo: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const ratio = m.coverage.ratio, more = beyondMinutes(m.reason)
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <Fragment>
      <tr className={cx(open && 'st-open')}>
        <th scope="row"><button type="button" className="st-name" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><Chevron size={15} aria-hidden />{m.name}</button>
          {!!m.proposed && <Link className="st-proposed xs" to={reviewTo}><ListTodo size={13} aria-hidden />{tn('analisis.propuestas', m.proposed)}</Link>}</th>
        <td className="right"><Figure metric={m} onEvidence={onEvidence} /><span className="st-block"><SmallSample metric={m} /></span></td>
        <td className="right num" data-label={t('analisis.col_de')}>{fmtRatio(m)}{!!m.unknown && <span className="xs muted st-block">{t('analisis.sin_resultado', { n: fmtNumber(m.unknown) })}</span>}</td>
        <td data-label={t('analisis.col_tasa')}>{m.rate && (m.rate.value === null ? <span className="xs muted">{m.rate.label}</span> : <><span className="num">{fmtSeen(m.rate.value)}</span> <span className="xs muted">{m.rate.label}</span></>)}</td>
        <td className="right num" data-label={t('analisis.col_muestra')}>{fmtNumber(m.n)}</td>
        <td data-label={t('analisis.col_cobertura')}>{ratio !== null && <span className="st-cover" aria-hidden><i style={{ width: `${Math.min(100, ratio * 100)}%` }} /></span>}<span className="num xs muted">{fmtCoverage(m.coverage) ?? t('comun.no_disponible')}</span></td>
        <td data-label={t('analisis.col_estado')}><MetricStatusTag status={m.status} title={m.reason} />{more && more !== common && <span className="xs muted st-block">{more}</span>}</td>
      </tr>
      {open && <tr className="st-detail"><td colSpan={7} id={id}><Detail metric={m} card={card} criteria={criteria} onEvidence={onEvidence} /></td></tr>}
    </Fragment>
  )
}

function Detail({ metric: m, card, criteria, onEvidence }: { metric: MetricValue; card?: MetricCard; criteria: CriteriaCard[]; onEvidence: OpenEvidence }) {
  const top = Math.max(...m.breakdown.map((b) => b.value ?? 0), 0)
  return (
    <div className="st-sheet">
      <div className="col">
        {m.reason && <p><MetricStatusTag status={m.status} /> <span>{m.reason}</span></p>}
        {m.breakdown.length > 0 && (
          <ul className="st-breakdown">{m.breakdown.map((b) => { const { n, ...video } = videoOf(b); return (
            <li key={b.key}>
              <span>{b.label}</span>
              <span className="st-bar" aria-hidden>{top > 0 && b.value !== null && <i style={{ width: `${(100 * b.value) / top}%` }} />}</span>
              {n ? <button type="button" className="st-figure num" aria-label={t('analisis.ver_jugadas_de', { nombre: `${m.name}: ${b.label}`, valor: fmtPart(b.value), n })} onClick={() => onEvidence({ title: `${m.name}: ${b.label.toLocaleLowerCase()}`, ...video })}>{fmtPart(b.value)}<CirclePlay size={13} aria-hidden /></button> : <span className="num">{fmtPart(b.value)}</span>}
            </li>
          ) })}</ul>
        )}
        <p className="xs muted">{t('analisis.fuentes', { manual: m.sources.manual, auto: m.sources.auto, importado: m.sources.import })}</p>
      </div>
      {card && <CardSheet card={card} criteria={criteria} version={m.criteria_version} />}
    </div>
  )
}

/** Ficha de definición: qué cuenta, qué no y con qué umbrales. */
export function CardSheet({ card, criteria, version }: { card: MetricCard; criteria: CriteriaCard[]; version?: number }) {
  const used = card.criteria.flatMap((k) => criteria.find((c) => c.key === k) ?? [])
  const rows: [string, string | null][] = [
    [t('analisis.ficha_numerador'), card.numerator], [t('analisis.ficha_denominador'), card.denominator], [t('analisis.ficha_necesita'), card.inputs.join(', ') || null], [t('analisis.ficha_fuente'), card.source],
  ]
  return (
    <div className="st-card small">
      <p>{card.definition}</p>
      <dl>{rows.map(([k, v]) => v && <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
        {used.length > 0 && <><dt>{t('analisis.ficha_criterios')}</dt><dd>{used.map((c) => c.label).join(', ')}. <Link to="/ajustes?seccion=criterios">{t('analisis.ficha_cambiar')}</Link></dd></>}
        <dt>{t('analisis.ficha_version')}</dt><dd className="num">{card.version}{version !== undefined && ` · ${t('analisis.ficha_version_criterios', { v: version })}`}</dd>
      </dl>
    </div>
  )
}

/** Lo que no tiene dato, junto a las que les falta lo mismo: se lee qué hacer una vez, no veinte. */
export function groupByReason(metrics: MetricValue[]): { status: MetricValue['status']; reason: string; metrics: MetricValue[] }[] {
  const groups = new Map<string, { status: MetricValue['status']; reason: string; metrics: MetricValue[] }>()
  for (const m of metrics) {
    const reason = m.reason ?? t('analisis.sin_motivo'), key = `${m.status}|${reason}`
    const g = groups.get(key) ?? { status: m.status, reason, metrics: [] }
    g.metrics.push(m)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => b.metrics.length - a.metrics.length)
}

function Missing({ metrics, cards, open }: { metrics: MetricValue[]; cards: Map<string, MetricCard>; open: boolean }) {
  const [shown, setShown] = useState(open)
  const [card, setCard] = useState<string | null>(null)
  return (
    <div className="st-missing">
      <button type="button" className="st-name small" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}{tn('analisis.sin_dato', metrics.length)}</button>
      {shown && <ul>{groupByReason(metrics).map((g) => {
        const Icon = STATUS[g.status].icon
        return (
          <li key={g.status + g.reason}>
            <Icon size={15} aria-hidden />
            <div>
              <p className="small">{g.metrics.map((m, i) => <Fragment key={m.id}>{i > 0 && ', '}<button type="button" className="st-link" aria-expanded={card === m.id} title={t('analisis.ver_ficha')} onClick={() => setCard(card === m.id ? null : m.id)}>{m.name}</button></Fragment>)}</p>
              <p className="small muted"><strong>{t(`comun.estado_${g.status}`)}.</strong> {g.reason}</p>
              {g.metrics.some((m) => m.id === card) && cards.get(card!) && <CardSheet card={cards.get(card!)!} criteria={[]} />}
            </div>
          </li>
        )
      })}</ul>}
    </div>
  )
}

/** Pocas cifras grandes, según la posición de la persona. Con `onMetric`, pulsar una no abre el vídeo: avisa de cuál es, para enseñar antes de qué partidos sale. */
export function Highlights({ metrics, onEvidence, onMetric }: { metrics: MetricValue[] } & ({ onEvidence: OpenEvidence; onMetric?: undefined } | { onEvidence?: undefined; onMetric: (m: MetricValue) => void })) {
  const known = metrics.filter(hasValue), common = commonText(known.map((m) => m.reason)), rate = commonText(known.flatMap((m) => m.rate?.label || [])), rated = known.some((m) => m.rate?.label === rate && m.rate?.value !== null)
  return (<>
    <ul className="st-high">{metrics.map((m) => (
      <li key={m.id}>
        <span className="small muted">{m.name}</span>
        <Figure metric={m} onEvidence={onMetric ? () => onMetric(m) : onEvidence} big />
        <span className="xs muted">{hasValue(m) ? [fmtRatio(m), fmtRate(m.rate, rate)].filter(Boolean).join(' · ') || fmtCoverage(m.coverage) : m.reason}</span>
        <span className="row wrap"><MetricStatusTag status={m.status} title={m.reason} /><SmallSample metric={m} /></span>
        {hasValue(m) && m.reason && m.reason !== common && <span className="xs muted">{m.reason}</span>}
        {!!m.proposed && <span className="xs muted">{tn('analisis.propuestas', m.proposed)}</span>}
      </li>
    ))}</ul>
    <CommonReason metrics={known} text={common} />
    {rate && <p className="small muted">{rated ? t('analisis.comparar_tasas', { texto: rate }) : rate}</p>}
  </>)
}

/** Lo que les falta a casi todas las cifras de al lado, dicho una sola vez y con la misma marca que llevan ellas. */
function CommonReason({ metrics, text }: { metrics: MetricValue[]; text: string | null }) {
  const from = text && metrics.find((m) => m.reason?.endsWith(text))
  return from ? <p className="small muted st-common"><MetricStatusTag status={from.status} /> {text}</p> : null
}
