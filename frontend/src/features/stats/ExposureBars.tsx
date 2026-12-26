/** Cuánto tiempo respalda los datos: seis medidas sobre un mismo eje de minutos. */
import type { Exposure } from '@/api/types'
import { fmtNumber, t, type TextKey } from '@/i18n'
import { fmtMinutes } from './value'
import './stats.css'

const ROWS = ['played', 'recorded', 'visible', 'reliable', 'calibrated', 'reviewed'] as const
type Key = (typeof ROWS)[number]

/** Final del eje: el primer número redondo que cubre el mayor. */
export function niceMax(v: number): number {
  if (v <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((k) => k >= v - 1e-9)!
}

function meaning(key: Key, x: Exposure, each: Exposure[]): string {
  // Sin dato en un partido no hay total. El motivo no puede ser el de un partido suelto: en otros sí se sabe, y se dice cuánto.
  const known = each.flatMap((e) => e[`${key}_min`] ?? [])
  if (x[`${key}_min`] === null && known.length) return t('analisis.exp_falta_en', { n: each.length - known.length, m: each.length, x: fmtMinutes(known.reduce((a, b) => a + b, 0)) })
  if (key === 'played') return t(`analisis.exp_played_${x.played_source}`)
  const value = x[`${key}_min`]
  return t((value === null ? `analisis.exp_${key}_falta` : `analisis.exp_${key}_es`) as TextKey)
}

/** `each`: lo de cada partido, cuando `exposure` suma varios. */
export function ExposureBars({ exposure, player, each = [] }: { exposure: Exposure; player: boolean; each?: Exposure[] }) {
  // Sin jugador elegido, «en imagen», «fiable» y «calibrado» no significan nada: no se enseñan vacíos.
  const rows = ROWS.filter((k) => player || k === 'recorded' || k === 'reviewed' || (k === 'played' && exposure.played_min !== null))
  const max = niceMax(Math.max(...rows.map((k) => exposure[`${k}_min`] ?? 0)))
  const several = exposure.by_period.length > 1
  return (
    <div className="exp">
      <ul className="exp-rows">
        {rows.map((k) => {
          const value = exposure[`${k}_min`]
          return (
            <li key={k} className="exp-row">
              <span className="exp-name"><strong>{t(`analisis.exp_${k}`)}</strong><span className="xs muted">{meaning(k, exposure, each)}</span></span>
              <span className="exp-track" aria-hidden>{value !== null && <i style={{ width: `${(100 * value) / max}%` }} data-ref={k === 'played' || k === 'recorded' ? '' : undefined} />}</span>
              <span className="num exp-value">{fmtMinutes(value)}</span>
            </li>
          )
        })}
      </ul>
      <div className="exp-axis num xs muted" aria-hidden>{[0, 0.5, 1].map((f) => <span key={f}>{fmtNumber(max * f)}{f === 1 && ` ${t('comun.min')}`}</span>)}</div>
      {several && (
        <details className="exp-periods small"><summary>{t('analisis.exp_por_partes')}</summary>
          <div className="st-scroll"><table className="table num">
            <thead><tr><th>{t('analisis.f_parte')}</th>{(['played', 'recorded', 'visible', 'reviewed'] as const).map((k) => <th key={k} className="right">{t(`analisis.exp_${k}`)}</th>)}</tr></thead>
            <tbody>{exposure.by_period.map((p) => <tr key={p.period_id}><td>{p.name}</td>{[p.played_min, p.recorded_min, p.visible_min, p.reviewed_min].map((v, i) => <td key={i} className="right">{fmtMinutes(v)}</td>)}</tr>)}</tbody>
          </table></div>
        </details>
      )}
    </div>
  )
}
