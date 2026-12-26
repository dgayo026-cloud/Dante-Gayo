import { t } from '@/i18n'
import type { Side } from './periods'

/** El campo como se ve desde la grada: la banda lejana arriba, la cámara abajo. */
export function AttackPitch({ side, proposed, label }: { side: Side | null; proposed: boolean; label: string }) {
  return (
    <svg viewBox="0 0 320 118" className="cfg-pitch" role="img" aria-label={label}>
      <g className="lines">
        <path d="M58 14 H262 L306 92 H14 Z" />
        <path d="M160 14 V92" />
        <ellipse cx="160" cy="48" rx="30" ry="13" />
        <path d="M50 28 H80 L66 70 H26" />
        <path d="M270 28 H240 L254 70 H294" />
      </g>
      {side && (
        <g className={proposed ? 'arrow proposed' : 'arrow'} transform={side === 'left' ? 'matrix(-1 0 0 1 320 0)' : undefined}>
          <path d="M104 48 H206" /><path d="M194 36 L212 48 L194 60" />
        </g>
      )}
      <text x="160" y="110" textAnchor="middle">{t('biblioteca.sentido_camara')}</text>
    </svg>
  )
}
