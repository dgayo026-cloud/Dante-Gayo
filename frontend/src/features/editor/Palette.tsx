/** Buscador con teclado: tipos de evento, preajustes, jugadores y órdenes. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/i18n'
import { cx, Kbd, Modal } from '@/ui'
import { focusFirst } from './focusFirst'

export interface PaletteItem { id: string; label: string; group: string; key?: string; hint?: string; run: () => void }
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Primero lo que empieza por lo escrito, luego las palabras que empiezan así y por último lo que lo contiene. */
export function searchItems(items: PaletteItem[], text: string): PaletteItem[] {
  const q = plain(text.trim())
  if (!q) return items
  const score = (i: PaletteItem) => {
    const l = plain(i.label)
    if (l.startsWith(q)) return 0
    if (l.split(/[^\p{L}\d]+/u).some((w) => w.startsWith(q))) return 1
    return l.includes(q) || plain(i.hint ?? '').includes(q) ? 2 : 9
  }
  return items.map((i, n) => ({ i, n, s: score(i) })).filter((x) => x.s < 9).sort((a, b) => a.s - b.s || a.n - b.n).map((x) => x.i)
}

export function Palette({ title, items, onClose }: { title: string; items: PaletteItem[]; onClose: () => void }) {
  const [text, setText] = useState(''), [index, setIndex] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const found = useMemo(() => searchItems(items, text), [items, text])
  useEffect(() => setIndex(0), [text])
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [index])
  const choose = (i: PaletteItem | undefined) => { if (i) { onClose(); i.run() } }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(found.length - 1, i + 1))
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(0, i - 1))
    else if (e.key === 'Enter') choose(found[index])
    else return
    e.preventDefault()
  }
  return (
    <Modal open title={title} onClose={onClose}>
      <input ref={focusFirst} className="input" type="text" role="combobox" aria-expanded aria-controls="ed-palette" aria-activedescendant={found[index] && `ed-pal-${index}`} aria-label={title} placeholder={t('editor.paleta_escribe')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
      <ul id="ed-palette" ref={list} className="ed-palette" role="listbox" aria-label={title}>
        {found.map((i, n) => (
          <li key={i.id} id={`ed-pal-${n}`} role="option" aria-selected={n === index} className={cx(n === index && 'on')} onPointerMove={() => setIndex(n)} onClick={() => choose(i)}>
            <span className="grow truncate">{i.label}</span><span className="xs muted">{i.group}</span>{i.key && <Kbd>{i.key}</Kbd>}
          </li>
        ))}
        {!found.length && <li className="muted small">{t('editor.paleta_nada')}</li>}
      </ul>
    </Modal>
  )
}
