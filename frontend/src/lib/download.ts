/** Descargas que el servidor tarda en preparar: con un enlace no se sabe si está en ello ni por qué ha fallado. */
import { ApiError } from '@/api/client'

export async function saveFrom(url: string, name: string): Promise<void> {
  const res = await fetch(url).catch(() => { throw new ApiError(0, 'sin_conexion', 'No hay conexión con la aplicación. Comprueba que sigue abierta.', null) })
  if (!res.ok) {
    const err = (await res.json().catch(() => null))?.error ?? {}
    throw new ApiError(res.status, err.code ?? 'desconocido', err.message ?? `Error ${res.status}`, err.detail ?? null)
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await res.blob()); link.download = name; link.click()
  // El navegador lee el archivo después de volver de aquí: soltarlo ya lo dejaría a medias.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
