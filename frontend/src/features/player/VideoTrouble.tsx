/** Qué pasa cuando un vídeo no se puede ver, y cómo arreglarlo. El motivo lo sabe el servidor: aquí se le pregunta una vez. */
import { useQuery } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { api } from '@/api/client'
import { refresh, refreshMatch, useAction } from '@/api/queries'
import type { VideoAsset } from '@/api/types'
import { t } from '@/i18n'
import { Button, Status, toast } from '@/ui'

/** Mensaje del servidor al pedir el vídeo, o null si lo sirve bien y es el navegador el que no lo abre. */
async function reasonFor(asset: VideoAsset): Promise<{ code: string; message: string } | null> {
  const res = await fetch(`/api/assets/${asset.id}/play`, { headers: { Range: 'bytes=0-1' } })
  if (res.ok) { void res.body?.cancel(); return null }
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null
  return body?.error ?? null
}

export const isPreparing = (a: VideoAsset) => a.status === 'pending' || a.status === 'processing'

/** Rehace la copia para ver y el índice de fotogramas. Las etiquetas no se tocan. */
export function PrepareAgain({ asset, size }: { asset: VideoAsset; size?: 'sm' }) {
  const again = useAction(() => api.reprocessAsset(asset.id), { onSuccess: () => { refreshMatch(asset.match_id); refresh(['jobs']); toast(t('editor.video_rehaciendo')) } })
  return <Button size={size} icon={<RotateCcw size={15} />} busy={again.isPending} onClick={() => again.mutate()}>{t('editor.video_rehacer')}</Button>
}

export function VideoTrouble({ asset }: { asset: VideoAsset }) {
  const why = useQuery({ queryKey: ['motivo-video', asset.id, asset.play_url, asset.status], queryFn: () => reasonFor(asset), enabled: !isPreparing(asset), retry: false, gcTime: 0 })
  if (isPreparing(asset)) return <Status tone="busy">{t('biblioteca.video_preparando')}</Status>
  const text = asset.status === 'error' && asset.error ? `${asset.error.message} ${asset.error.usable}` : why.data?.message ?? t(asset.play_url ? 'editor.video_no_carga' : 'editor.video_sin_copia')
  return (
    <div className="video-trouble" role="alert">
      <Status tone="warn">{text}</Status>
      {why.isSuccess && why.data?.code !== 'original_no_encontrado' && <PrepareAgain asset={asset} />}
      {why.data?.code === 'original_no_encontrado' && <p className="small muted">{t('editor.video_original_ayuda')}</p>}
    </div>
  )
}
