import { t } from '@/i18n'
import { Button, Modal } from '@/ui'
import type { Known } from './names'

/** Se ha escrito un nombre que ya existe. Se enseñan los que hay, con lo que los distingue, y decide la persona: ninguno viene elegido. */
export function SameName({ kind, name, options, busy, onSame, onOther, onClose }: {
  kind: 'persona' | 'equipo'; name: string; options: Known[]; busy?: boolean; onSame: (k: Known) => void; onOther: () => void; onClose: () => void
}) {
  return (
    <Modal open title={t(`preparar.mismo_${kind}`)} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button busy={busy} onClick={onOther}>{t(`preparar.mismo_${kind}_no`)}</Button></>}>
      <p>{t(`preparar.mismo_${kind}_texto`, { nombre: name })}</p>
      <ul className="cfg-list">
        {options.map((k) => (
          <li key={k.id}>
            <span className="cfg-named"><strong>{k.name}</strong><span className="small muted">{k.blocked ?? k.detail}</span></span>
            <Button size="sm" busy={busy} disabled={!!k.blocked} aria-label={t(`preparar.mismo_${kind}_si_de`, { detalle: `${k.name}, ${k.detail}` })} onClick={() => onSame(k)}>{t(`preparar.mismo_${kind}_si`)}</Button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
