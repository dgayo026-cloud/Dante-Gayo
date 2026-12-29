import { fileText, MAX_FILE_BYTES, type GameFile } from '../../persistence/format.ts'

const slug = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'marea'

export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${slug(name)}.json`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
export const downloadFile = (name: string, file: GameFile): void => download(name, fileText(file))

/** Contenido de un fichero elegido por el jugador. Los que pasan del tope ni se leen. */
export async function readText(file: File): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  if (file.size > MAX_FILE_BYTES) return { ok: false, message: 'Ocupa demasiado: el máximo son 2 MB.' }
  try { return { ok: true, text: await file.text() } } catch { return { ok: false, message: 'El navegador no ha podido leer el fichero.' } }
}
