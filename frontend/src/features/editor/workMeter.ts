/**
 * Cronómetro del trabajo a mano. Cuenta el tiempo entre acciones (teclas, clics o vídeo en marcha)
 * salvo las pausas largas, y cuántos eventos salen. Sirve para comparar el flujo con otras herramientas.
 */
import { useCallback, useEffect, useState } from 'react'
import type { Id } from '@/api/types'

export interface Work { activeMs: number; events: number; watchedS: number; lastAt: number | null }
export const IDLE_MS = 60_000
export const EMPTY_WORK: Work = { activeMs: 0, events: 0, watchedS: 0, lastAt: null }

/** Suma el tiempo desde la acción anterior. Un parón de más de un minuto no es trabajo. */
export function touch(w: Work, now: number): Work {
  const gap = w.lastAt === null ? 0 : now - w.lastAt
  return { ...w, activeMs: w.activeMs + (gap > 0 && gap <= IDLE_MS ? gap : 0), lastAt: now }
}
export const perMinute = (w: Work): number | null => (w.activeMs < 30_000 ? null : w.events / (w.activeMs / 60_000))

const storageKey = (matchId: Id) => `entrelineas.trabajo.${matchId}`
function load(matchId: Id): Work {
  try { return { ...EMPTY_WORK, ...(JSON.parse(localStorage.getItem(storageKey(matchId)) ?? '{}') as Partial<Work>), lastAt: null } } catch { return EMPTY_WORK }
}

export function useWorkMeter(matchId: Id, isPlaying: () => boolean) {
  const [work, setWork] = useState(() => load(matchId))
  useEffect(() => {
    const act = () => setWork((w) => (w.lastAt !== null && Date.now() - w.lastAt < 1000 ? w : touch(w, Date.now())))
    window.addEventListener('keydown', act); window.addEventListener('pointerdown', act)
    const tick = setInterval(() => { if (isPlaying() && !document.hidden) setWork((w) => ({ ...touch(w, Date.now()), watchedS: w.watchedS + 5 })) }, 5000)
    return () => { window.removeEventListener('keydown', act); window.removeEventListener('pointerdown', act); clearInterval(tick) }
  }, [isPlaying])
  useEffect(() => { try { localStorage.setItem(storageKey(matchId), JSON.stringify(work)) } catch { /* sin almacenamiento, el medidor solo vive en esta visita */ } }, [matchId, work])
  return { work, addEvent: useCallback(() => setWork((w) => ({ ...w, events: w.events + 1 })), []), reset: useCallback(() => setWork({ ...EMPTY_WORK, lastAt: Date.now() }), []) }
}
