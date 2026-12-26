import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ImportDirs } from '@/api/types'

export const DIRS_KEY = ['import-dirs']
/** Cambia las carpetas añadidas. El servidor guarda la lista entera: se parte de la que haya ahora. Las fijas no son de la persona y no se mandan. */
export async function changeDirs(edit: (own: string[]) => string[]): Promise<ImportDirs> {
  const saved = await api.setImportDirs(edit((await api.importDirs()).dirs.filter((d) => !d.fixed).map((d) => d.path)))
  queryClient.setQueryData(DIRS_KEY, saved)
  return saved
}
