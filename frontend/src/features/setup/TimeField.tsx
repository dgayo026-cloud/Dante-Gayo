import { useEffect, useState } from 'react'
import { t } from '@/i18n'
import { fmtTime, parseTime } from '@/lib/time'
import { Input } from '@/ui'
import { mmss, parseClock } from './clock'

/**
 * Tiempo que se puede leer y escribir. Se guarda al salir del campo o con Intro; Escape lo deja como estaba.
 * `onClear`: qué hacer al dejarlo vacío; sin él, vacío no vale.
 * `clock`: minuto de partido ("12" son doce minutos). Sin él, tiempo de vídeo ("12" son doce segundos).
 */
export function TimeField({ value, onCommit, onClear, label, clock, id, decimals = 2, placeholder }: {
  value: number | null; onCommit: (s: number) => void; onClear?: () => void; label?: string; clock?: boolean; id?: string; decimals?: number; placeholder?: string
}) {
  const shown = value === null ? '' : clock ? mmss(value) : fmtTime(value, decimals)
  const [text, setText] = useState(shown)
  const [bad, setBad] = useState(false)
  useEffect(() => { setText(shown); setBad(false) }, [shown])
  const commit = () => {
    if (text === shown) return setBad(false)
    if (onClear && !text.trim()) return onClear()
    const s = clock ? parseClock(text) : parseTime(text)
    if (s === null || s < 0) return setBad(true)
    setBad(false)
    onCommit(s)
  }
  return (
    <Input id={id} className="num cfg-time" value={text} aria-label={label} aria-invalid={bad || undefined} title={bad ? t('biblioteca.tiempo_mal') : undefined} placeholder={placeholder} inputMode="text"
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } if (e.key === 'Escape') { setText(shown); setBad(false) } }} />
  )
}
