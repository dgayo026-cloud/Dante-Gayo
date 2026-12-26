/** Formato de tiempos de vídeo. Los relojes de partido llegan calculados en `event.clock.label`. */
export function fmtTime(s: number | null | undefined, decimals = 0): string {
  if (s === null || s === undefined || Number.isNaN(s)) return '–'
  const sign = s < 0 ? '-' : ''
  const a = Math.abs(s)
  const whole = decimals ? a : Math.floor(a + 1e-6)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const sec = whole % 60
  const ss = decimals ? sec.toFixed(decimals).padStart(3 + decimals, '0') : String(sec).padStart(2, '0')
  return h ? `${sign}${h}:${String(m).padStart(2, '0')}:${ss}` : `${sign}${String(m).padStart(2, '0')}:${ss}`
}
/** "12:03", "1:02:03" o "75" a segundos. null si no se entiende. */
export function parseTime(text: string): number | null {
  const parts = text.trim().replace(',', '.').split(':')
  if (!parts.length || parts.length > 3 || parts.some((p) => p === '' || Number.isNaN(Number(p)))) return null
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0)
}
/** Índice del último fotograma con pts <= t. */
export function frameAt(frames: Float64Array, t: number): number {
  let lo = 0, hi = frames.length - 1
  if (hi < 0) return -1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (frames[mid] <= t + 1e-4) lo = mid
    else hi = mid - 1
  }
  return lo
}
/** Instante seguro para pedir un fotograma: dentro de su intervalo, nunca en el borde. */
export function seekPoint(frames: Float64Array, i: number): number {
  const a = frames[i]
  const next = i + 1 < frames.length ? frames[i + 1] : a + 0.04
  return a + Math.min((next - a) / 2, 0.02)
}
