/**
 * Textos. El español es la fuente; catalán e inglés son parciales y caen al español.
 * Cada zona de la aplicación tiene su archivo en `es/`, con claves planas: t('editor.reproducir').
 * Variables entre llaves: t('comun.minutos', { n: 3 }). Plurales: claves `x_uno` y `x_otros` con tn().
 */
import { analisis } from './es/analisis'
import { biblioteca } from './es/biblioteca'
import { calendario } from './es/calendario'
import { comun } from './es/comun'
import { editor } from './es/editor'
import { informes } from './es/informes'
import { preparar } from './es/preparar'
import { temporada } from './es/temporada'

const flatten = <P extends string, D extends Record<string, string>>(prefix: P, d: D) =>
  Object.fromEntries(Object.entries(d).map(([k, v]) => [`${prefix}.${k}`, v])) as { [K in keyof D & string as `${P}.${K}`]: string }

export const es = {
  ...flatten('comun', comun), ...flatten('biblioteca', biblioteca), ...flatten('editor', editor),
  ...flatten('analisis', analisis), ...flatten('informes', informes),
  ...flatten('calendario', calendario), ...flatten('preparar', preparar), ...flatten('temporada', temporada),
}
export type TextKey = keyof typeof es
export type Locale = 'es' | 'ca' | 'en'

const dictionaries: Record<Locale, Partial<Record<TextKey, string>>> = { es, ca: {}, en: {} }
let locale: Locale = 'es'
export const getLocale = () => locale
export function setLocale(l: Locale) { locale = l; document.documentElement.lang = l }
export function addTranslations(l: Locale, texts: Partial<Record<TextKey, string>>) { Object.assign(dictionaries[l], texts) }

export function t(key: TextKey, vars?: Record<string, string | number>): string {
  const text = dictionaries[locale][key] ?? es[key] ?? key
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text
}
type PluralKey = TextKey extends infer K ? (K extends `${infer B}_uno` ? B : never) : never
export function tn(key: PluralKey, n: number, vars: Record<string, string | number> = {}): string {
  return t(`${key}_${n === 1 ? 'uno' : 'otros'}` as TextKey, { n, ...vars })
}
export const fmtNumber = (v: number, digits = 1) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(v)
