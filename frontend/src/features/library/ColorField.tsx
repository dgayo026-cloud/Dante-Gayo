import type { MatchDetail } from '@/api/types'
import { t } from '@/i18n'

/** Colores habituales de camiseta, con nombre: elegir uno no depende de distinguirlos a la vista. */
const KIT = [['#f2f2f0', 'blanco'], ['#1b1c1e', 'negro'], ['#c9202b', 'rojo'], ['#1f4fb2', 'azul'], ['#6cb4e4', 'celeste'], ['#1c8a43', 'verde'], ['#f3c913', 'amarillo'], ['#e8741c', 'naranja'], ['#7a1531', 'granate'], ['#5b2d8a', 'morado']] as const

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
/** El color habitual más cercano, para decir con palabras uno visto en el vídeo. */
export function colorName(hex: string): string {
  const a = rgb(hex), far = (b: string) => rgb(b).reduce((s, v, i) => s + (v - a[i]) ** 2, 0)
  return t(`biblioteca.color_${KIT.reduce((best, k) => (far(k[0]) < far(best[0]) ? k : best))[1]}`)
}
/** Camiseta de un lado en este partido. Si no se ha dicho, la habitual del equipo. */
export const shirtOf = (m: Pick<MatchDetail, 'kits' | 'teams' | 'home_team_id' | 'away_team_id'>, side: 'home' | 'away'): string | null =>
  m.kits[side]?.shirt ?? m.teams.find((x) => x.id === m[`${side}_team_id`])?.color_primary ?? null

export function ColorField({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  const known = KIT.find(([hex]) => hex === value)
  return (
    <fieldset className="lib-color">
      <legend className="small muted">{label}: {value ? (known ? t(`biblioteca.color_${known[1]}`) : t('biblioteca.color_otro')) : t('biblioteca.sin_indicar')}</legend>
      <div className="row wrap">
        {KIT.map(([hex, name]) => (
          <button key={hex} type="button" className="lib-swatch" style={{ background: hex }} aria-pressed={hex === value} aria-label={t(`biblioteca.color_${name}`)} title={t(`biblioteca.color_${name}`)}
            onClick={() => onChange(hex === value ? null : hex)} />
        ))}
        <input type="color" className="lib-swatch custom" value={value ?? '#808080'} aria-label={t('biblioteca.color_otro')} title={t('biblioteca.color_otro')} onChange={(e) => onChange(e.target.value)} />
      </div>
    </fieldset>
  )
}
/** Camiseta en miniatura para listas. Siempre va junto al nombre del equipo. */
export const Kit = ({ primary, secondary }: { primary: string | null; secondary: string | null }) => (
  <i className="lib-kit" aria-hidden style={{ background: primary ?? undefined, boxShadow: secondary ? `inset -7px 0 0 ${secondary}` : undefined }} />
)
