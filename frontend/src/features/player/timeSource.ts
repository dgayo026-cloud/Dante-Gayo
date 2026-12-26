/**
 * Instante que se está viendo, fuera de React. El vídeo presenta 25-60 fotogramas por segundo:
 * las capas y el cursor se suscriben aquí y pintan solos; React solo se entera cuando el valor
 * que enseña cambia de verdad.
 */
import { useSyncExternalStore } from 'react'

export class TimeSource {
  t = 0
  playing = false
  private readonly listeners = new Set<(t: number) => void>()

  set(t: number) { this.t = t; this.emit() }
  setPlaying(playing: boolean) { this.playing = playing; this.emit() }
  readonly subscribe = (fn: (t: number) => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private emit() { for (const fn of this.listeners) fn(this.t) }
}

/** En marcha se redondea a décimas para no repintar de más; en pausa es el fotograma exacto. */
export const useShownTime = (source: TimeSource): number =>
  useSyncExternalStore(source.subscribe, () => (source.playing ? Math.floor(source.t * 10) / 10 : source.t))

export const usePlaying = (source: TimeSource): boolean => useSyncExternalStore(source.subscribe, () => source.playing)

/** Cualquier valor deducido del instante. `select` debe devolver un primitivo o una referencia estable. */
export const useAtTime = <V>(source: TimeSource, select: (t: number) => V): V =>
  useSyncExternalStore(source.subscribe, () => select(source.t))
