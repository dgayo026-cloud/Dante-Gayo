/** Cuánto falla la situación del campo en cada zona. Un error medio bueno puede esconder una banda entera sin comprobar. */
import type { Calibration } from '@/api/types'
import { t } from '@/i18n'
import { cx } from '@/ui'
import { metres } from './calibration'

const CELLS = ['far', 'mid', 'near'].flatMap((y) => ['left', 'middle', 'right'].map((x) => `${y}_${x}`))
export function ZoneErrors({ zones }: { zones: Calibration['zones'] }) {
  if (!zones?.length) return null
  return (
    <figure className="cfg-zones">
      <ul>{CELLS.map((id) => {
        const z = zones.find((x) => x.zone === id)
        return <li key={id} aria-hidden={!z || undefined} className={cx(!z ? 'off' : z.check_max_m === null ? 'unknown' : undefined)}>{z && <><span className="sr-only">{z.label}: </span>{z.check_max_m === null ? t('biblioteca.zona_sin_comprobar') : <strong className="num">{metres(z.check_max_m)}</strong>}</>}</li>
      })}</ul>
      <figcaption className="xs muted">{t('biblioteca.zonas_pie')}</figcaption>
    </figure>
  )
}
