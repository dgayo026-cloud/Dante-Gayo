import type { Id, MatchDetail, ReviewAction, ReviewItem, ReviewItemKind } from '@/api/types'
import { byMatchOrder } from '@/features/player/matchClock'
import type { TextKey } from '@/i18n'

type Weight = Pick<ReviewItem, 'impact' | 'uncertainty'>
export const level = (v: number): 'alto' | 'medio' | 'bajo' => (v >= 0.66 ? 'alto' : v >= 0.33 ? 'medio' : 'bajo')
/** Lo que más cambia tus datos y más dudas tiene, primero. Un asunto casi seguro baja, pero no desaparece del orden. */
export const priority = (i: Weight) => i.impact * (0.5 + i.uncertainty / 2)
const RANK = { alto: 2, medio: 1, bajo: 0 }
/** Manda el peso que se enseña en la fila: un «alto» no puede ir detrás de un «medio». El mismo orden que da la API. */
const byWeight = (a: Weight, b: Weight) => RANK[level(b.impact)] - RANK[level(a.impact)] || priority(b) - priority(a)
export type Order = 'priority' | 'time'

export function queueOf(match: Pick<MatchDetail, 'periods' | 'assets'>, items: ReviewItem[], order: Order, kind: ReviewItemKind | ''): ReviewItem[] {
  const byTime = byMatchOrder<ReviewItem>(match, (i) => i.t_start)
  return items.filter((i) => !kind || i.kind === kind).sort((a, b) => (order === 'priority' ? byWeight(a, b) : 0) || byTime(a, b))
}
export const countByKind = (items: ReviewItem[]) => {
  const n = new Map<ReviewItemKind, number>()
  for (const i of items) n.set(i.kind, (n.get(i.kind) ?? 0) + 1)
  return n
}

/** Elemento al que se pasa al resolver uno: el siguiente de la lista, o el anterior si era el último. */
export function nextAfter(queue: ReviewItem[], id: Id): Id | null {
  const i = queue.findIndex((x) => x.id === id)
  return i < 0 ? queue[0]?.id ?? null : queue[i + 1]?.id ?? queue[i - 1]?.id ?? null
}

/** Qué se puede hacer con cada asunto y con qué palabras. Lo que falta no se ofrece. */
export const ACTIONS: Record<ReviewItemKind, Partial<Record<Exclude<ReviewAction, 'reopen' | 'defer'>, TextKey>>> = {
  event_proposal: { accept: 'editor.rv_si_correcto', correct: 'editor.at_corregir', reject: 'editor.rv_no_ocurre' },
  duplicate: { merge: 'editor.rv_es_la_misma', reject: 'editor.rv_son_distintas' },
  identity_proposal: { accept: 'editor.rv_es_el', correct: 'editor.rv_es_otro', reject: 'editor.rv_no_es_el' },
  identity_ambiguous: { correct: 'editor.rv_es_otro', reject: 'editor.rv_ninguno' },
  identity_lost: { correct: 'editor.rv_senalar', reject: 'editor.rv_no_se_le_ve' },
  out_of_frame: { accept: 'editor.rv_esta_fuera', correct: 'editor.rv_senalar', reject: 'editor.rv_no_es_asi' },
  cut: { accept: 'editor.rv_si_correcto', reject: 'editor.rv_no_es_asi' },
  low_calibration: { accept: 'editor.rv_dejar_asi', reject: 'editor.rv_no_usar' },
}
/** Lo que se acaba de responder, con las mismas palabras del botón cuando ya lo dicen todo. */
export function doneText(kind: ReviewItemKind, action: ReviewAction): TextKey {
  if (action === 'defer') return 'editor.rv_hecho_defer'
  if (action === 'correct') return 'editor.rv_hecho_correct'
  if (action === 'merge') return 'editor.rv_hecho_merge'
  return (action === 'accept' || action === 'reject' ? ACTIONS[kind][action] : undefined) ?? 'editor.rv_hecho_accept'
}
export const isIdentity = (k: ReviewItemKind) => k.startsWith('identity') || k === 'out_of_frame'
/** Trozo que se repite: el asunto con un segundo de margen por lado, dentro del vídeo. */
export function loopOf(i: Pick<ReviewItem, 't_start' | 't_end'>, duration: number, margin = 1) {
  const start = Math.max(0, i.t_start - margin)
  return { start, end: Math.min(duration, Math.max(i.t_end + margin, start + 2)) }
}

/** Qué se corrige al marcar un tramo: quién es alguien, o dónde empieza y acaba un corte. Sin seguimiento detrás no hay nada que repartir. */
export function spanKind(i: Pick<ReviewItem, 'kind' | 'event'>): 'identity' | 'segment' | null {
  if (i.kind === 'cut') return 'segment'
  return isIdentity(i.kind) || (i.kind === 'event_proposal' && typeof i.event?.evidence?.track_id === 'string') ? 'identity' : null
}
export interface Span { kind: 'identity' | 'segment'; start: number | null; end: number | null; trackId: Id | null; who: Id | null }
/** Marca un extremo. Si deja el otro del revés, ese se vuelve a pedir. */
export function markSpan(s: Span, side: 'start' | 'end', at: number): Span {
  return side === 'start' ? { ...s, start: at, end: s.end !== null && s.end <= at ? null : s.end } : { ...s, end: at, start: s.start !== null && s.start >= at ? null : s.start }
}
/** Qué falta para poder guardar el tramo. Con un solo extremo vale: el otro es donde acaba el seguimiento de esa persona. */
export function spanLacks(s: Span): TextKey | null {
  if (s.kind === 'segment') return s.start === null || s.end === null ? 'editor.marca_un_rango' : null
  return !s.trackId ? 'editor.rv_tramo_senala' : !s.who ? 'editor.rv_tramo_sin_quien' : s.start === null && s.end === null ? 'editor.rv_tramo_falta' : null
}

const BOUNCE_MS = 300
export interface Answered { target: Id; action: string; at: number }
/** Un doble clic, o una tecla que rebota, caería en el asunto siguiente, que nadie ha mirado todavía. */
export const isBounce = (last: Answered | null, target: Id, action: string, now: number) => last !== null && last.target !== target && last.action === action && now - last.at < BOUNCE_MS
