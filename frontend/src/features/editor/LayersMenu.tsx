import { Layers } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t } from '@/i18n'
import { Button, Check } from '@/ui'
import { LAYERS, usePrefs } from './prefs'

/** Interruptor y opacidad de cada capa. Se recuerda en este navegador. */
export function LayersMenu() {
  const [open, setOpen] = useState(false)
  const { layers, setLayer } = usePrefs()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])
  return (
    <div ref={root} className="ed-pop-root" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) } }}>
      <Button variant="ghost" size="sm" icon={<Layers size={16} />} aria-expanded={open} pressed={open} onClick={() => setOpen(!open)}>{t('editor.capas')}</Button>
      {open && (
        <div className="ed-pop" role="group" aria-label={t('editor.capas')}>
          {LAYERS.map((id) => (
            <div key={id} className="ed-layer">
              <Check label={t(`editor.capa_${id}`)} checked={layers[id].on} onChange={(e) => setLayer(id, { on: e.target.checked })} />
              <input type="range" min={0.2} max={1} step={0.1} value={layers[id].opacity} disabled={!layers[id].on} aria-label={t('editor.opacidad_de', { x: t(`editor.capa_${id}`) })} onChange={(e) => setLayer(id, { opacity: Number(e.target.value) })} />
            </div>
          ))}
          <p className="xs muted">{t('editor.capas_ayuda')}</p>
        </div>
      )}
    </div>
  )
}
