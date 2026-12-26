import { t } from '@/i18n'

/** Colores habituales de camiseta, con nombre: elegir uno no depende de distinguirlos a la vista. */
const KIT = [['#f2f2f0', 'blanco'], ['#1b1c1e', 'negro'], ['#c9202b', 'rojo'], ['#1f4fb2', 'azul'], ['#6cb4e4', 'celeste'], ['#1c8a43', 'verde'], ['#f3c913', 'amarillo'], ['#e8741c', 'naranja'], ['#7a1531', 'granate'], ['#5b2d8a', 'morado']] as const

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
