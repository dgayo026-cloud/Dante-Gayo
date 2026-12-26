/** Trozos de vídeo que se ven seguidos: eventos, clips y secuencias con la misma forma. */
import { api } from '@/api/client'
import type { Clip, Id, MatchEvent, Ref, Sequence } from '@/api/types'
import { t } from '@/i18n'

export interface ChainItem {
  key: string
  match_id: Id
  /** null: el evento no tiene vídeo. Se lista, pero no se puede reproducir. */
  asset_id: Id | null
  start: number; end: number
  /** Instante al que se refiere, para abrir el editor ahí y no en el margen del clip. */
  at: number
  clock: string
  title: string
  detail: string
  event: MatchEvent | null
  clip: Clip | null
  sequence: Sequence | null
}

export const itemOfEvent = (e: MatchEvent, outcome?: string | null): ChainItem => ({
  key: e.id, match_id: e.match_id, asset_id: e.asset_id, start: e.clip.t_start, end: e.clip.t_end, at: e.t, clock: e.clock.label,
  title: outcome ? `${e.type_label} · ${outcome}` : e.type_label, detail: e.player_name ?? e.team_name ?? '', event: e, clip: null, sequence: null,
})
export const itemOfClip = (c: Clip, comment = ''): ChainItem => ({
  key: c.id, match_id: c.match_id, asset_id: c.asset_id, start: c.t_start, end: c.t_end, at: c.event && c.event.asset_id === c.asset_id ? c.event.t : c.t_start, clock: c.clock.label,
  title: c.title, detail: comment || c.comment || c.match_title, event: null, clip: c, sequence: null,
})
export const itemOfSequence = (s: Sequence): ChainItem => ({
  key: s.id, match_id: s.match_id, asset_id: s.asset_id, start: s.t_start, end: s.t_end, at: s.t_start, clock: s.clock.label,
  title: s.title || t('analisis.secuencia'), detail: t(`analisis.fase_${s.phase}`), event: null, clip: null, sequence: s,
})

/** Siguiente trozo con vídeo en ese sentido. null si no queda ninguno. */
export function neighbour(items: ChainItem[], from: number, dir: 1 | -1): number | null {
  for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (items[i].asset_id) return i
  return null
}

/** Las peticiones van por tandas: cientos de identificadores no caben en una dirección. */
const BATCH = 80
async function inBatches<X>(ids: Id[], load: (ids: Id[]) => Promise<X[]>): Promise<X[]> {
  const groups = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH))
  return (await Promise.all(groups.map(load))).flat()
}
const inOrder = <X extends { id: Id }>(ids: Id[], found: X[]) => {
  const byId = new Map(found.map((x) => [x.id, x]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}
export const eventsByIds = async (ids: Id[]) => inOrder(ids, await inBatches(ids, async (part) => (await api.events({ ids: part, limit: BATCH })).events))
export const clipsByIds = async (ids: Id[]) => inOrder(ids, await inBatches(ids, (part) => api.clips({ ids: part })))

export interface Wanted { event_ids: Id[]; clip_ids: Id[]; sequences: { id: Id; match_id: Id }[] }

/** De las referencias de una frase a lo que se puede ver en vídeo. Partidos y métricas no son un trozo de vídeo. */
export function wantedOf(refs: Ref[]): Wanted {
  const ids = (kind: Ref['kind']) => [...new Set(refs.filter((r) => r.kind === kind).map((r) => r.id))]
  return { event_ids: ids('event'), clip_ids: ids('clip'), sequences: refs.flatMap((r) => (r.kind === 'sequence' && r.match_id ? [{ id: r.id, match_id: r.match_id }] : [])) }
}

export async function loadChain(w: Wanted, outcome: (id: string | null) => string | null): Promise<{ items: ChainItem[]; lost: number }> {
  const matchIds = [...new Set(w.sequences.map((s) => s.match_id))]
  const [events, clips, sequences] = await Promise.all([eventsByIds(w.event_ids), clipsByIds(w.clip_ids), Promise.all(matchIds.map(api.sequences)).then((x) => x.flat())])
  const wanted = new Set(w.sequences.map((s) => s.id)), found = sequences.filter((s) => wanted.has(s.id))
  return {
    items: [...found.map(itemOfSequence), ...events.map((e) => itemOfEvent(e, outcome(e.outcome))), ...clips.map((c) => itemOfClip(c))],
    lost: w.event_ids.length + w.clip_ids.length + wanted.size - events.length - clips.length - found.length,
  }
}

/** Guarda lo que se está viendo: los eventos y secuencias pasan a clips; los clips que ya existen se reutilizan. */
export async function saveChain(items: ChainItem[], o: { project_id: Id; name: string; merge: boolean }): Promise<{ n: number; collection_id: Id | null }> {
  const made = []
  for (const { sequence: s } of items) {
    if (s) made.push(await api.createClip({ match_id: s.match_id, asset_id: s.asset_id, t_start: s.t_start, t_end: s.t_end, title: s.title, sequence_id: s.id }))
  }
  const ready = [...items.flatMap((i) => (i.clip ? [i.clip.id] : [])), ...made.map((c) => c.id)]
  const event_ids = items.flatMap((i) => (i.event && i.asset_id ? [i.event.id] : []))
  const collection = o.name && ready.length ? await api.createCollection({ project_id: o.project_id, name: o.name, clip_ids: ready }) : null
  if (!event_ids.length) return { n: ready.length, collection_id: collection?.id ?? null }
  const out = await api.clipsFromEvents({ event_ids, merge_overlaps: o.merge, ...(collection ? { collection_id: collection.id } : o.name ? { collection_name: o.name } : {}) })
  return { n: ready.length + out.clips.length, collection_id: out.collection_id }
}
