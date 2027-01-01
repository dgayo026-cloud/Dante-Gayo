/** De una cifra de temporada a las jornadas de las que sale y, desde cada una, a sus jugadas en vídeo. */
import { Film, Layers3, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { MetricValue, SeasonMatchRow } from '@/api/types'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import '@/features/evidence/evidence.css'
import { MetricStatusTag } from '@/features/stats/MetricStatusTag'
import { videoOf } from '@/features/stats/MetricTable'
import { fmtRatio, withUnit } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button } from '@/ui'
import { known, matchName, metricOf } from './metrics'
import './season.css'

/** `metric`: la cifra de la que se viene; con ella, el vídeo tiene a dónde volver. */
export interface Opened { metric?: string; video?: EvidenceRequest }

export function SeasonEvidence({ opened, totals, rows, onOpen, onCollect }: { opened: Opened | null; totals: MetricValue[]; rows: SeasonMatchRow[]; onOpen: (o: Opened | null) => void; onCollect?: (metric: string) => void }) {
  const metric = totals.find((m) => m.id === opened?.metric), close = () => onOpen(null)
  // Al cerrar, el foco vuelve a la última cifra pulsada en la página, aunque entre medias se haya pasado de un panel a otro.
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const now = document.activeElement
    if (!opened) { if (opener.current?.isConnected) opener.current.focus(); opener.current = null } else if (now instanceof HTMLElement && now !== document.body && !now.closest('.ev')) opener.current = now
  }, [opened])
  if (opened?.video) return <EvidenceDrawer request={opened.video} onClose={close} onBack={metric && { label: t('temporada.cifra_volver'), run: () => onOpen({ metric: metric.id }) }} />
  if (!metric) return null
  return <Matchdays metric={metric} rows={rows} onClose={close} onVideo={(video) => onOpen({ metric: metric.id, video })} onCollect={onCollect && (() => onCollect(metric.id))} />
}

function Matchdays({ metric, rows, onClose, onVideo, onCollect }: { metric: MetricValue; rows: SeasonMatchRow[]; onClose: () => void; onVideo: (r: EvidenceRequest) => void; onCollect?: () => void }) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => panel.current?.focus(), [metric.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const days = rows.map((row) => ({ row, value: metricOf(row, metric.id) })), from = days.filter((d) => known(d.value)).length
  const { n, ...video } = videoOf(metric)
  return (
    <aside ref={panel} className="ev" role="dialog" aria-label={metric.name} tabIndex={-1}>
      <header className="ev-head">
        <div className="grow"><h3>{metric.name}: <span className="num">{withUnit(metric.value, metric.unit)}</span></h3><p className="small muted">{[fmtRatio(metric), tn('temporada.cifra_jornadas', from, { m: rows.length })].filter(Boolean).join(' · ')}</p></div>
        <Button variant="ghost" aria-label={t('comun.cerrar')} icon={<X size={18} />} onClick={onClose} />
      </header>
      <div className="ev-actions row wrap">
        {n > 0 && <Button size="sm" icon={<Film size={14} />} onClick={() => onVideo({ title: metric.name, ...video })}>{tn('temporada.cifra_ver_todas', n)}</Button>}
        {metric.event_ids.length > 0 && onCollect && <Button size="sm" icon={<Layers3 size={14} />} onClick={onCollect}>{t('temporada.coleccion_crear')}</Button>}
      </div>
      {metric.unit === '%' && <p className="ev-pad small muted">{t('temporada.cifra_pct')}</p>}
      <ol className="ev-list">
        {days.map(({ row, value: m }) => {
          const name = matchName(row), { n: plays, ...from } = m ? videoOf(m) : { n: 0 }
          const text = <span className="grow ev-text"><span className="truncate">{name}</span><span className="xs muted">{known(m) ? [fmtRatio(m), plays > 0 && tn('temporada.cifra_jugadas', plays)].filter(Boolean).join(' · ') || m.reason : row.state === 'none' ? t('temporada.estado_none') : m?.reason ?? t('analisis.sin_motivo')}</span></span>
          const figure = known(m) ? <span className="se-day-value"><strong className="num">{withUnit(m.value, m.unit)}</strong>{m.status !== 'ok' && <MetricStatusTag status={m.status} className="xs" />}</span> : <span className="small muted">{t('comun.sin_datos')}</span>
          return (
            <li key={row.match.id}>
              {plays && m ? <button type="button" className="ev-item" aria-label={t('temporada.cifra_ver_en', { partido: name, valor: withUnit(m.value, m.unit) })} onClick={() => onVideo({ title: `${metric.name} · ${name}`, ...from, note: m.status === 'partial' ? m.reason ?? undefined : undefined })}>{text}{figure}</button>
                : <div className="ev-item se-still">{text}{figure}</div>}
            </li>
          )
        })}
      </ol>
    </aside>
  )
}
