/** Lista que se ordena arrastrando el asa o con el teclado (flechas sobre el asa). Funciona igual con ratón y con el dedo. */
import { GripVertical } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { t } from '@/i18n'
import { cx } from '@/ui'
import './clips.css'

export function SortableList<X extends { id: string }>({ items, label, nameOf, onMove, children }: {
  items: X[]; label: string; nameOf: (x: X) => string
  onMove: (from: number, to: number) => void
  children: (x: X, i: number) => ReactNode
}) {
  const list = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const [said, setSaid] = useState('')

  const target = (y: number) => {
    const rows = [...list.current!.children] as HTMLElement[]
    const i = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2 })
    return i < 0 ? rows.length : i
  }
  const start = (e: PointerEvent, from: number) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from, to: from }) }
  const over = (e: PointerEvent) => { if (drag) { const gap = target(e.clientY); setDrag({ ...drag, to: gap > drag.from ? gap - 1 : gap }) } }
  const drop = () => { if (drag && drag.to !== drag.from) { onMove(drag.from, drag.to); setSaid(t('informes.movido', { n: drag.to + 1, total: items.length })) } setDrag(null) }
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: items.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    if (to < 0 || to >= items.length) return
    onMove(i, to)
    setSaid(t('informes.movido', { n: to + 1, total: items.length }))
  }
  return (
    <>
      <ol ref={list} className="so" aria-label={label}>
        {items.map((x, i) => (
          <li key={x.id} className={cx('so-row', drag?.from === i && 'moving', drag && drag.to !== drag.from && drag.to === i && (drag.to > drag.from ? 'after' : 'before'))}>
            <button type="button" tabIndex={0 /* Safari: que el clic lo enfoque */} className="so-grip" aria-label={t('informes.mover', { nombre: nameOf(x), n: i + 1, total: items.length })} title={t('informes.mover_ayuda')}
              onPointerDown={(e) => start(e, i)} onPointerMove={over} onPointerUp={drop} onPointerCancel={() => setDrag(null)} onKeyDown={(e) => onKeyDown(e, i)}><GripVertical size={16} aria-hidden /></button>
            <span className="num so-n">{i + 1}</span>
            {children(x, i)}
          </li>
        ))}
      </ol>
      <span className="sr-only" role="status">{said}</span>
    </>
  )
}
