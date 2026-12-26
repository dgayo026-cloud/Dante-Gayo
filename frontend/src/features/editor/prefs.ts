/** Preferencias de este navegador: capas, volumen y disposición. Los datos del partido nunca van aquí. */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const LAYERS = ['marker', 'number', 'ball', 'trail', 'vectors', 'boxes', 'annotations'] as const
export type LayerId = (typeof LAYERS)[number]
export interface LayerPref { on: boolean; opacity: number }

interface Prefs {
  layers: Record<LayerId, LayerPref>
  muted: boolean
  showTypes: boolean
  showPanel: boolean
  /** «Antes de recibir»: segundos antes y después, y si el vídeo se para al recibir. */
  before: number; after: number; stopAtReception: boolean
  setLayer: (id: LayerId, p: Partial<LayerPref>) => void
  set: (p: Partial<Pick<Prefs, 'muted' | 'showTypes' | 'showPanel' | 'before' | 'after' | 'stopAtReception'>>) => void
}

export const usePrefs = create<Prefs>()(persist((set) => ({
  layers: {
    marker: { on: true, opacity: 1 }, number: { on: true, opacity: 1 }, ball: { on: true, opacity: 0.9 }, trail: { on: false, opacity: 0.7 },
    vectors: { on: false, opacity: 0.8 }, boxes: { on: false, opacity: 0.6 }, annotations: { on: true, opacity: 1 },
  },
  muted: false, showTypes: true, showPanel: true, before: 5, after: 5, stopAtReception: false,
  setLayer: (id, p) => set((s) => ({ layers: { ...s.layers, [id]: { ...s.layers[id], ...p } } })),
  set: (p) => set(p),
}), { name: 'entrelineas.editor', version: 1 }))
