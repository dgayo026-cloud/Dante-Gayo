/** Título sugerido a partir del nombre del archivo. Se puede cambiar antes de importar. */
import { t } from '@/i18n'
import type { Match } from '@/api/types'
import { fmtDate } from './format'

const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|avi|webm|mts|m2ts|ts|mpg|mpeg)$/i
/** Nombres que pone la cámara o el móvil: no dicen nada del partido. */
const CAMERA_WORDS = /^(img|vid|video|vídeo|mvi|dsc|dscf|pxl|dji|gopr|gh|gx|gp|rec|clip|movie|trim|whatsapp|screenrecording|c)$/i

const valid = (y: number, m: number, d: number) => y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate()
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

/** Hora pegada a la fecha por el móvil: 113000, 113000123, «at 11.30.00». */
const CLOCK = /(?:\bat\s+|\ba las\s+)?(?<!\d)(?:[01]?\d|2[0-3])[.:_]?[0-5]\d(?:[.:_]?[0-5]\d(?:\d{3})?)?(?!\d)/i

/** Busca una fecha: 2025-03-02, 20250302 (también pegada a la hora), 02-03-2025. Devuelve también el texto sin ella. */
function takeDate(text: string): { date: string | null; rest: string } {
  for (const [re, order] of [[/(?<!\d)(\d{4})[-_. ]?(\d{2})[-_. ]?(\d{2})(?!\d)/, 'ymd'], [/(?<!\d)(\d{1,2})[-_. ](\d{1,2})[-_. ](\d{4})(?!\d)/, 'dmy']] as const) {
    const m = re.exec(text)
    if (!m) continue
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])]
    const [y, mo, d] = order === 'ymd' ? [a, b, c] : [c, b, a]
    if (valid(y, mo, d)) return { date: iso(y, mo, d), rest: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}` }
  }
  return { date: null, rest: text }
}

export function suggestTitle(filename: string, kind: Match['kind'] = 'match'): { title: string; date: string | null } {
  const base = filename.split(/[\\/]/).pop()!.replace(VIDEO_EXT, '')
  const { date, rest } = takeDate(base)
  // "Norte-Sur jornada 3" ya está escrito para leerlo; en "norte-sur-jornada-3" los guiones hacen de espacio.
  const said = date ? rest.replace(CLOCK, ' ') : rest
  const words = (/\S\s\S/.test(said.trim()) ? said : said.replace(/(?<=\S)-(?=\S)/g, ' ')).replace(/_+|\.(?=\S)/g, ' ').split(/\s+/).filter(Boolean)
  const byCamera = (w: string) => CAMERA_WORDS.test(w.replace(/\d+$/, ''))
  if (words.some((w) => /\p{L}{2,}/u.test(w) && !byCamera(w))) {
    const text = words.slice(words.findIndex((w) => !byCamera(w))).join(' ').replace(/^[-–\s]+|[-–\s]+$/g, '')
    return { title: text.charAt(0).toLocaleUpperCase() + text.slice(1), date }
  }
  if (date) return { title: t(`biblioteca.titulo_con_fecha_${kind}`, { fecha: fmtDate(date, 'long') }), date }
  return { title: base.trim() || t(`biblioteca.titulo_generico_${kind}`), date }
}
