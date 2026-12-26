import { api, ApiError } from '@/api/client'
import { queryClient, useAction, useProject } from '@/api/queries'
import type { Project } from '@/api/types'
import { toastError } from '@/ui'

/** El servidor dice qué campo falla y por qué; quien pinta el campo pone el aviso junto a él. */
export const fieldErrors = (e: unknown) => (e instanceof ApiError && Array.isArray(e.detail) ? (e.detail as { campo: string; motivo: string }[]) : [])

/** Guarda una parte de los ajustes del proyecto. Los criterios afectan a todo lo calculado, así que se vuelve a pedir todo. */
export function useSaveSettings(onSaved?: () => void) {
  const { project } = useProject()
  return useAction((patch: Partial<Project['settings']>) => api.updateProject(project!.id, { settings: { ...project!.settings, ...patch } }), {
    onSuccess: (p) => {
      queryClient.setQueryData<Project[]>(['projects'], (old) => old?.map((x) => (x.id === (p as Project).id ? (p as Project) : x)))
      void queryClient.invalidateQueries()
      onSaved?.()
    },
    onError: (e) => { if (!fieldErrors(e).length) toastError(e) },
  })
}
