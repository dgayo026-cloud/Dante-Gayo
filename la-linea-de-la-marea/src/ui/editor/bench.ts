import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { Id, Scenario } from '../../engine/index.ts'
import { begin, record, redo, undo, type History, type Kind } from '../../scenarios/draft.ts'
import type { RefKind, ValidationIssue } from '../../scenarios/validate.ts'
import type { StoreResult } from '../../persistence/storage.ts'
import { useApp } from '../app/context.ts'
import type { View } from '../map/draw.ts'

export interface Sel { kind: Kind; id: Id }
export type Tab = 'red' | 'agua' | 'corriente' | 'sucesos' | 'mision' | 'revision'
/** Campo al que se refiere un aviso. Sirve de clave para enseñarlo ahí y para llevar el foco. */
export interface At { kind: RefKind; id?: Id; field: string }
export const fieldKey = (a: At): string => `${a.kind}/${a.id ?? ''}/${a.field}`

export type Edit = (change: (s: Scenario) => Scenario, tag?: string) => void
/** Lo que comparten el plano y los paneles del banco de trabajo. */
export interface Bench {
  s: Scenario
  edit: Edit
  selection: Sel | null
  select: (sel: Sel | null) => void
  issueAt: (at: At) => ValidationIssue | undefined
  /** Lo peor que se dice de un elemento, en cualquiera de sus campos. */
  worst: (kind: RefKind, id: Id) => ValidationIssue['level'] | undefined
  /** Borra un elemento. Si se lleva algo más por delante, antes lo pregunta. */
  remove: (kind: Kind, id: Id) => void
  startTrack: (from: Id | null) => void
  startStation: () => void
}
export const BenchContext = createContext<Bench | null>(null)
export function useBench(): Bench {
  const b = useContext(BenchContext)
  if (!b) throw new Error('Falta BenchContext')
  return b
}

/** Lo que se recuerda de un borrador mientras se prueba: al volver, todo está como estaba. */
interface Kept { history: History; savedAt: string; tab: Tab; selection: Sel | null; view: View | null; grid: boolean }
const kept = new Map<string, Kept>()
export const forget = (id: string): void => { kept.delete(id) }

/** Historial de un borrador, guardado solo en este navegador poco después de cada cambio. */
export function useDraft(id: string, stored: { scenario: Scenario; savedAt: string }) {
  const { lib, say } = useApp()
  // Dónde se guarda y qué se dejó allí. Si otra pestaña lo cambia, lo de aquí pasa a un borrador nuevo en vez de pisarlo.
  const slot = useRef({ id, savedAt: stored.savedAt })
  // Si lo guardado ya no es lo que dejamos, lo ha cambiado otra pestaña: manda lo guardado.
  const [memory] = useState(() => { const k = kept.get(id); return k?.savedAt === stored.savedAt ? k : null })
  const [history, setHistory] = useState(() => memory?.history ?? begin(stored.scenario))
  const [saved, setSaved] = useState(history.now), [failure, setFailure] = useState<Extract<StoreResult, { ok: false }>['reason'] | null>(null)
  const live = useRef({ history, saved })
  live.current = { history, saved }

  const flush = useCallback(() => {
    const { history: { now }, saved: last } = live.current
    if (now === last) return
    const there = lib.loadDraft(slot.current.id), moved = there.status === 'ok' && there.savedAt !== slot.current.savedAt
    const r = lib.saveDraft(now, moved ? undefined : slot.current.id)
    if (r.ok) {
      const mine = lib.loadDraft(r.id)
      slot.current = { id: r.id, savedAt: mine.status === 'ok' ? mine.savedAt : '' }
      if (moved) say('Otra pestaña ha cambiado este mapa. Lo que haces aquí se guarda en un borrador aparte.')
    }
    if (r.ok) { live.current.saved = now; setSaved(now) }
    setFailure(r.ok ? null : r.reason)
  }, [lib, say])
  const keep = useCallback((rest: Omit<Kept, 'history' | 'savedAt'>) => {
    flush()
    const now = lib.loadDraft(slot.current.id)
    if (now.status === 'ok') kept.set(slot.current.id, { ...rest, history: live.current.history, savedAt: now.savedAt })
  }, [flush, lib])

  useEffect(() => { const t = setTimeout(flush, 400); return () => clearTimeout(t) }, [history.now, flush])
  useEffect(() => { addEventListener('pagehide', flush); return () => removeEventListener('pagehide', flush) }, [flush])

  const edit = useCallback<Edit>((change, tag) => { const at = performance.now(); setHistory(h => record(h, change(h.now), tag ?? null, at)) }, [])
  return {
    history, memory, edit, keep, failure, slot, saved: saved === history.now,
    undo: useCallback(() => setHistory(undo), []), redo: useCallback(() => setHistory(redo), []),
  }
}
