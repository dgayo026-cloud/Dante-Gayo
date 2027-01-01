/**
 * Atajos: definición única. La interfaz, la guía (?) y Ajustes leen de aquí.
 * Cada proyecto puede cambiar teclas en `project.settings.shortcuts` = { id: tecla }. Tecla vacía = sin atajo.
 * Los tipos de evento y los preajustes traen su tecla de la taxonomía, con ids `tipo.<id>` y `preset.<id>`.
 */
import type { TaxonomyDef } from '@/api/types'
import { t, type TextKey } from '@/i18n'

export type Scope = 'editor' | 'revision' | 'recibir'
export type ShortcutGroup = 'video' | 'etiquetar' | 'matizar' | 'rangos' | 'cronologia' | 'jugador' | 'general' | 'revision' | 'recibir'
export interface ShortcutDef {
  id: string
  label: string
  /** Tecla por defecto, en el formato de comboOf(): "r", "Shift+1", "Ctrl+Z", "ArrowLeft", "[". */
  key: string
  group: ShortcutGroup
  scopes: Scope[]
  /** Se repite al mantener pulsada (moverse por el vídeo). El resto actúa una vez por pulsación. */
  repeat?: boolean
}

const ALL: Scope[] = ['editor', 'revision', 'recibir']
const def = (id: string, label: TextKey, key: string, group: ShortcutGroup, scopes: Scope[], repeat?: boolean): ShortcutDef =>
  ({ id, get label() { return t(label) }, key, group, scopes, repeat })

export const SHORTCUTS: ShortcutDef[] = [
  def('video.reproducir', 'editor.at_reproducir', 'Space', 'video', ALL),
  def('video.fotograma_menos', 'editor.at_fotograma_menos', ',', 'video', ALL, true),
  def('video.fotograma_mas', 'editor.at_fotograma_mas', '.', 'video', ALL, true),
  def('video.menos_1', 'editor.at_menos_1', 'ArrowLeft', 'video', ALL, true),
  def('video.mas_1', 'editor.at_mas_1', 'ArrowRight', 'video', ALL, true),
  def('video.menos_5', 'editor.at_menos_5', 'Shift+ArrowLeft', 'video', ALL, true),
  def('video.mas_5', 'editor.at_mas_5', 'Shift+ArrowRight', 'video', ALL, true),
  def('video.mas_lento', 'editor.at_mas_lento', '<', 'video', ALL),
  def('video.mas_rapido', 'editor.at_mas_rapido', '>', 'video', ALL),
  def('video.bucle', 'editor.at_bucle', 'b', 'video', ['editor', 'recibir']),
  def('video.silencio', 'editor.at_silencio', 'm', 'video', ALL),
  def('video.pantalla', 'editor.at_pantalla', 'Shift+F', 'video', ALL),

  def('evento.anterior', 'editor.at_evento_anterior', 'ArrowUp', 'etiquetar', ['editor'], true),
  def('evento.siguiente', 'editor.at_evento_siguiente', 'ArrowDown', 'etiquetar', ['editor'], true),
  def('evento.buscar_tipo', 'editor.at_buscar_tipo', 'o', 'etiquetar', ['editor']),
  def('evento.ficha', 'editor.at_ficha', 'Enter', 'etiquetar', ['editor']),
  def('evento.borrar', 'editor.at_borrar', 'Delete', 'etiquetar', ['editor']),

  ...Array.from({ length: 9 }, (_, i): ShortcutDef => ({
    id: `matiz.${i + 1}`, get label() { return t('editor.at_matiz', { n: i + 1 }) }, key: `Shift+${i + 1}`, group: 'matizar', scopes: ['editor'],
  })),
  def('matiz.saltar', 'editor.at_matiz_saltar', 'Shift+0', 'matizar', ['editor']),

  def('rango.inicio', 'editor.at_rango_inicio', '[', 'rangos', ['editor', 'revision']),
  def('rango.fin', 'editor.at_rango_fin', ']', 'rangos', ['editor', 'revision']),
  def('rango.quitar', 'editor.at_rango_quitar', 'Escape', 'rangos', ['editor', 'revision']),
  def('rango.clip', 'editor.at_rango_clip', 'Shift+C', 'rangos', ['editor']),
  def('rango.revisado', 'editor.at_rango_revisado', 'Shift+R', 'rangos', ['editor']),

  def('zoom.mas', 'editor.at_zoom_mas', '+', 'cronologia', ['editor'], true),
  def('zoom.menos', 'editor.at_zoom_menos', '-', 'cronologia', ['editor'], true),
  def('zoom.todo', 'editor.at_zoom_todo', '0', 'cronologia', ['editor']),

  def('jugador.elegir', 'editor.at_jugador_elegir', 'j', 'jugador', ['editor']),
  def('jugador.anterior', 'editor.at_jugador_anterior', 'Shift+J', 'jugador', ['editor']),
  def('jugador.senalar', 'editor.at_jugador_senalar', 'k', 'jugador', ['editor']),

  def('general.deshacer', 'editor.at_deshacer', 'Ctrl+Z', 'general', ALL),
  def('general.rehacer', 'editor.at_rehacer', 'Ctrl+Shift+Z', 'general', ALL),
  def('general.ordenes', 'editor.at_ordenes', 'Ctrl+K', 'general', ['editor']),
  def('general.guia', 'editor.at_guia', '?', 'general', ALL),

  def('revision.aceptar', 'editor.at_aceptar', 'a', 'revision', ['revision']),
  def('revision.corregir', 'editor.at_corregir', 'c', 'revision', ['revision']),
  def('revision.tramo', 'editor.at_tramo', 't', 'revision', ['revision']),
  def('revision.fusionar', 'editor.at_fusionar', 'f', 'revision', ['revision']),
  def('revision.rechazar', 'editor.at_rechazar', 'r', 'revision', ['revision']),
  def('revision.aplazar', 'editor.at_aplazar', 'd', 'revision', ['revision']),
  def('revision.abrir', 'editor.at_abrir_momento', 'e', 'revision', ['revision']),
  // Sin repetición: cada pendiente hay que mirarlo, y con la tecla un poco pulsada se pasarían dos.
  def('revision.anterior', 'editor.at_elemento_anterior', 'ArrowUp', 'revision', ['revision']),
  def('revision.siguiente', 'editor.at_elemento_siguiente', 'ArrowDown', 'revision', ['revision']),
  ...Array.from({ length: 9 }, (_, i): ShortcutDef => ({
    id: `candidato.${i + 1}`, get label() { return t('editor.at_candidato', { n: i + 1 }) }, key: String(i + 1), group: 'revision', scopes: ['revision'],
  })),

  def('recibir.siguiente', 'editor.at_recepcion_siguiente', 'ArrowDown', 'recibir', ['recibir'], true),
  def('recibir.anterior', 'editor.at_recepcion_anterior', 'ArrowUp', 'recibir', ['recibir'], true),
  def('recibir.instante', 'editor.at_instante', 'i', 'recibir', ['recibir']),
  def('recibir.elegir', 'editor.at_marcar_seleccion', 'x', 'recibir', ['recibir']),
  def('recibir.pregunta_siguiente', 'editor.at_pregunta_siguiente', 'Enter', 'recibir', ['recibir']),
  def('recibir.pregunta_anterior', 'editor.at_pregunta_anterior', 'Shift+Enter', 'recibir', ['recibir']),
  ...Array.from({ length: 9 }, (_, i): ShortcutDef => ({
    id: `respuesta.${i + 1}`, get label() { return t('editor.at_respuesta', { n: i + 1 }) }, key: String(i + 1), group: 'recibir', scopes: ['recibir'],
  })),
]

/** Atajos de los tipos y preajustes de una taxonomía. */
export function taxonomyShortcuts(tax: Pick<TaxonomyDef, 'types' | 'presets'>): ShortcutDef[] {
  return [
    ...tax.types.map((x): ShortcutDef => ({ id: `tipo.${x.id}`, label: x.label, key: x.key ?? '', group: 'etiquetar', scopes: ['editor'] })),
    ...tax.presets.map((x): ShortcutDef => ({ id: `preset.${x.id}`, label: x.label, key: x.key ?? '', group: 'etiquetar', scopes: ['editor'] })),
  ]
}

export interface Bindings {
  /** Tecla → id. Solo una acción por tecla. */
  byKey: Map<string, string>
  /** Tecla vigente de cada id. Falta si no tiene o si la perdió en un conflicto. */
  keyOf: Map<string, string>
  repeat: Set<string>
  /** Teclas pedidas por más de una acción. `winner` es la que funciona. */
  conflicts: { key: string; winner: string; losers: string[] }[]
}

/** Lo que la persona ha elegido gana a los valores por defecto; a igualdad, gana lo primero de la lista. */
export function resolveBindings(defs: ShortcutDef[], overrides: Record<string, string> = {}, scope?: Scope): Bindings {
  const inScope = defs.filter((d) => !scope || d.scopes.includes(scope))
  const chosen = inScope.filter((d) => d.id in overrides), rest = inScope.filter((d) => !(d.id in overrides))
  const byKey = new Map<string, string>(), keyOf = new Map<string, string>()
  const clashes = new Map<string, string[]>()
  for (const d of [...chosen, ...rest]) {
    const key = overrides[d.id] ?? d.key
    if (!key) continue
    if (byKey.has(key)) { clashes.set(key, [...(clashes.get(key) ?? []), d.id]); continue }
    byKey.set(key, d.id); keyOf.set(d.id, key)
  }
  return {
    byKey, keyOf, repeat: new Set(inScope.filter((d) => d.repeat).map((d) => d.id)),
    conflicts: [...clashes].map(([key, losers]) => ({ key, winner: byKey.get(key)!, losers })),
  }
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>
/** Tecla normalizada. null si es solo un modificador. */
export function comboOf(e: KeyLike): string | null {
  if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'Dead', 'CapsLock'].includes(e.key)) return null
  const letter = /^\p{L}$/u.test(e.key)
  // En teclado español [ y ] salen con AltGr, que Windows manda como Ctrl+Alt: es un símbolo, no un atajo con Ctrl.
  const symbol = e.key.length === 1 && e.key !== ' ' && !letter && !/^\d$/.test(e.key)
  const command = (e.ctrlKey || e.metaKey) && !(symbol && e.altKey)
  // Los números van por posición: con mayúsculas dan símbolos distintos en cada teclado.
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1]
  const parts: string[] = []
  if (command) parts.push('Ctrl')
  if (digit !== undefined && !(symbol && e.altKey)) return [...parts, ...(e.shiftKey ? ['Shift'] : []), digit].join('+')
  if (symbol) return [...parts, e.key].join('+')
  if (e.altKey) return null
  if (e.shiftKey) parts.push('Shift')
  parts.push(e.key === ' ' ? 'Space' : letter ? (command || e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase()) : e.key === 'Backspace' ? 'Delete' : e.key)
  return parts.join('+')
}

const NATIVE_KEYS = new Set(['Space', 'Enter'])
/** ¿Esta pulsación es del campo o botón que tiene el foco, y no un atajo? */
export function belongsToFocus(target: EventTarget | null, combo: string): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.closest('textarea, select, [contenteditable="true"], [data-teclas-propias]')) return true
  const input = target.closest('input')
  if (input && !['checkbox', 'radio', 'button'].includes(input.type)) return true
  if (input?.type === 'radio' && combo.startsWith('Arrow')) return true
  return NATIVE_KEYS.has(combo) && !!target.closest('button, a[href], summary, input, [role="button"]')
}

const NAMES: Record<string, TextKey> = { Space: 'editor.tecla_espacio', Escape: 'editor.tecla_escape', Enter: 'editor.tecla_intro', Delete: 'editor.tecla_supr', Tab: 'editor.tecla_tab' }
const ARROWS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Shift: '⇧' }
const MAC: Record<string, string> = { Ctrl: '⌘', Delete: '⌫' }
/** Tecla para leer en pantalla: "⇧ 1", "Espacio", "R". */
export function keyLabel(combo: string | undefined): string {
  if (!combo) return ''
  // "Ctrl++" y "+" llevan el propio símbolo de unión.
  const parts = combo === '+' ? ['+'] : combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+')
  const mac = navigator.platform.startsWith('Mac')
  return parts.map((p) => mac && MAC[p] ? MAC[p] : (NAMES[p] ? t(NAMES[p]) : ARROWS[p] ?? (p.length === 1 ? p.toUpperCase() : p))).join(' ')
}
