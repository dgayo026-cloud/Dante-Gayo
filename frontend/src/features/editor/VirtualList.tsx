import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Lista con filas de alto fijo que solo monta lo que se ve. `current` se mantiene a la vista. */
export function VirtualList<I>({ items, rowHeight, render, keyOf, current, label }: { items: I[]; rowHeight: number; render: (item: I, index: number) => ReactNode; keyOf: (item: I) => string; current?: string | null; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 600 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setScroll({ top: el.scrollTop, height: el.clientHeight || 600 })
    const ro = new ResizeObserver(measure)
    ro.observe(el); measure()
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const el = ref.current, i = current ? items.findIndex((x) => keyOf(x) === current) : -1
    if (!el || i < 0) return
    const y = i * rowHeight
    if (y < el.scrollTop || y + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, y - el.clientHeight / 2)
  }, [current]) // eslint-disable-line react-hooks/exhaustive-deps
  const first = Math.max(0, Math.floor(scroll.top / rowHeight) - 6), last = Math.min(items.length, Math.ceil((scroll.top + scroll.height) / rowHeight) + 6)
  return (
    <div ref={ref} className="ed-scroll" role="list" aria-label={label} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight || 600 })}>
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        {items.slice(first, last).map((item, k) => <div key={keyOf(item)} role="listitem" aria-setsize={items.length} aria-posinset={first + k + 1} style={{ position: 'absolute', top: (first + k) * rowHeight, left: 0, right: 0, height: rowHeight }}>{render(item, first + k)}</div>)}
      </div>
    </div>
  )
}
