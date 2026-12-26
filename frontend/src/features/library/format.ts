import { fmtNumber, getLocale } from '@/i18n'

/** 'YYYY-MM-DD' es una fecha sin hora: se construye en local para que no se mueva un día por la zona horaria. */
export function fmtDate(date: string | null, style: 'short' | 'long' = 'short'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '')
  if (!m) return ''
  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: style === 'long' ? 'long' : 'short', year: 'numeric' })
    .format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
}

/** Temporada de agosto a julio: 2025-03-02 -> "2024-25". */
export function seasonOf(date: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(date)
  if (!m) return ''
  const first = Number(m[2]) >= 8 ? Number(m[1]) : Number(m[1]) - 1
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`
}

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '–'
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++ }
  return `${fmtNumber(v, i < 2 || v >= 100 ? 0 : 1)} ${units[i]}`
}
