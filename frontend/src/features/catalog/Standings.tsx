import type { CatalogGroup, Id } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { t } from '@/i18n'
import { OutLink } from './Provenance'

/** Los puntos, junto al equipo: en un móvil no caben todas y es la que se busca. */
const COLUMNS = ['points', 'played', 'won', 'drawn', 'lost', 'goals_for', 'goals_against'] as const

/** Clasificación tal como venía en el archivo, con su fecha. No se calcula: si falta, se dice dónde mirarla. */
export function Standings({ rows, on, url, mine }: { rows: CatalogGroup['standings']; on: string | null; url: string; mine: Id[] }) {
  if (!rows.length) return <p className="small muted cal-from"><span>{t('calendario.sin_clasificacion')}</span>{url && <OutLink href={url}>{t('calendario.ver_grupo_origen')}</OutLink>}</p>
  return (
    <div className="col">
      <p className="small muted cal-from"><span>{on ? t('calendario.clasificacion_del', { fecha: fmtDate(on) }) : t('calendario.clasificacion_sin_fecha')}</span>{url && <OutLink href={url}>{t('calendario.ver_grupo_origen')}</OutLink>}</p>
      <div className="lib-table">
        <table className="table cal-standings">
          <thead><tr><th className="right">{t('calendario.c_position')}</th><th>{t('calendario.c_team')}</th>{COLUMNS.map((c) => <th key={c} className="right"><abbr title={t(`calendario.c_${c}_largo`)}>{t(`calendario.c_${c}`)}</abbr></th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.entry_id} className={mine.includes(r.entry_id) ? 'cal-mine' : undefined}>
              <td className="right num">{r.position}</td><td>{mine.includes(r.entry_id) ? <strong>{r.name}</strong> : r.name}</td>{COLUMNS.map((c) => <td key={c} className="right num">{r[c] ?? '–'}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  )
}
