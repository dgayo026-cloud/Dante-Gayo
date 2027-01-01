/** Cuántos partidos y minutos hay detrás de la temporada. Lo que no consta se dice: no se cuenta como cero. */
import type { ReactNode } from 'react'
import type { PlayerSeason } from '@/api/types'
import { capital, fmtMinutes } from '@/features/stats/value'
import { fmtNumber, t, tn } from '@/i18n'
import './season.css'

export function SeasonCounts({ data: { counts: c, matches } }: { data: PlayerSeason }) {
  const starterKnown = matches.filter((m) => m.starter !== null).length
  const none = <span className="se-none">{t('comun.sin_datos')}</span>
  const items: [string, ReactNode, string | false][] = [
    [t('temporada.jugados'), fmtNumber(c.played), tn('temporada.jugados_de', c.matches)],
    [t('temporada.convocatorias'), c.called === null ? none : fmtNumber(c.called), c.called === null && t('temporada.convocatorias_no')],
    [t('temporada.titular'), c.starts === null || !starterKnown ? none : fmtNumber(c.starts), c.starts === null || !starterKnown ? t('temporada.titular_no') : tn('temporada.titular_de', starterKnown)],
    [t('temporada.revisados'), fmtNumber(c.reviewed), [c.partial > 0 && tn('temporada.a_medias', c.partial), c.without_video > 0 && tn('temporada.sin_video', c.without_video)].filter(Boolean).join(' · ')],
    [t('temporada.min_jugados'), c.played_min === null ? none : fmtMinutes(c.played_min), c.played_min === null ? t('temporada.min_jugados_no') : c.played_known_in < c.played && tn('temporada.min_jugados_de', c.played, { k: c.played_known_in })],
    [t('temporada.min_visibles'), c.visible_min === null ? none : fmtMinutes(c.visible_min), c.visible_min === null && t('analisis.exp_visible_falta')],
    [t('temporada.min_revisados'), fmtMinutes(c.reviewed_min), c.reviewed_min === 0 && t('analisis.exp_reviewed_falta')],
  ]
  return (
    <dl className="se-counts">
      {items.map(([label, value, note]) => <div key={label}><dt className="small muted">{label}</dt><dd><span className="se-count num">{value}</span>{note && <span className="xs muted">{note}</span>}</dd></div>)}
      <div><dt className="small muted">{t('temporada.posiciones')}</dt><dd>{c.positions.length ? <ul>{c.positions.map((p) => <li key={p.label}>{capital(p.label)} <span className="num muted">{fmtNumber(p.n)}</span></li>)}</ul> : <span className="se-count se-none">{t('temporada.posiciones_no')}</span>}</dd></div>
    </dl>
  )
}
