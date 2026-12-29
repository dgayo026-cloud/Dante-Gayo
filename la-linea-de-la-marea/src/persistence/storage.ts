// Almacén de textos por clave. El juego no toca localStorage directamente: así las pruebas usan uno en memoria.

export type StoreResult = { ok: true } | { ok: false; reason: 'lleno' | 'no-disponible' | 'otra-pestana'; message: string }

export interface KeyValueStore {
  get(key: string): string | null
  /** Si falla, lo que hubiera antes en esa clave sigue intacto. */
  set(key: string, value: string): StoreResult
  remove(key: string): void
  keys(): string[]
}

export const FULL: StoreResult = { ok: false, reason: 'lleno', message: 'No queda sitio en el almacenamiento del navegador. Exporta la partida a un fichero para no perderla.' }
export const UNAVAILABLE: StoreResult = { ok: false, reason: 'no-disponible', message: 'Este navegador no deja guardar datos en la página. Exporta la partida a un fichero para no perderla.' }

export const ELSEWHERE: StoreResult = { ok: false, reason: 'otra-pestana', message: 'Esta partida ha seguido en otra pestaña.' }

const isQuota = (e: unknown): boolean => {
  const x = e as { name?: unknown; code?: unknown } | null
  return x?.name === 'QuotaExceededError' || x?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || x?.code === 22 || x?.code === 1014
}

/** localStorage sin sobresaltos. Con las cookies bloqueadas hasta leer la propiedad lanza, por eso se pide cada vez. */
export function localStorageStore(area: () => Storage = () => globalThis.localStorage): KeyValueStore {
  const attempt = <T>(fallback: T, fn: (s: Storage) => T): T => { try { return fn(area()) } catch { return fallback } }
  return {
    get: key => attempt<string | null>(null, s => s.getItem(key)),
    set(key, value) {
      try { area().setItem(key, value); return { ok: true } } catch (e) { return isQuota(e) ? FULL : UNAVAILABLE }
    },
    remove: key => attempt(undefined, s => s.removeItem(key)),
    keys: () => attempt<string[]>([], s => Array.from({ length: s.length }, (_, i) => s.key(i)).filter(k => k !== null)),
  }
}

/** Almacén en memoria. `capacity` limita el total de caracteres, claves incluidas, para probar qué pasa cuando se llena. */
export function memoryStore(capacity = Infinity, entries: Record<string, string> = {}): KeyValueStore {
  const map = new Map(Object.entries(entries))
  return {
    get: key => map.get(key) ?? null,
    set(key, value) {
      let used = key.length + value.length
      for (const [k, v] of map) if (k !== key) used += k.length + v.length
      if (used > capacity) return FULL
      map.set(key, value)
      return { ok: true }
    },
    remove: key => { map.delete(key) },
    keys: () => [...map.keys()],
  }
}
