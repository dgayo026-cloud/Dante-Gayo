/** Qué pasa cuando un vídeo no se puede ver, y cómo arreglarlo. El motivo lo sabe el servidor: aquí se le pregunta una vez. */
import { useQuery } from '@tanstack/react-query'
import { RotateCcw, Upload as UploadIcon } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError } from '@/api/client'
import { queryClient, refresh, refreshMatch, useAction, useMatch } from '@/api/queries'
import type { Id, VideoAsset } from '@/api/types'
import { ImportDialog } from '@/features/library/ImportDialog'
import { UploadRow } from '@/features/library/UploadRow'
import { useUploads } from '@/features/library/uploads'
import { t } from '@/i18n'
import { Button, Status, toast, toastError } from '@/ui'

interface Reason { code: string; message: string }
const GONE = 'original_no_encontrado'
const reasonKey = (a: VideoAsset) => ['motivo-video', a.id, a.play_url, a.status]
/** Mensaje del servidor al pedir el vídeo, o null si lo sirve bien y es el navegador el que no lo abre. */
async function reasonFor(asset: VideoAsset): Promise<Reason | null> {
  const res = await fetch(`/api/assets/${asset.id}/play`, { headers: { Range: 'bytes=0-1' } })
  if (res.ok) { void res.body?.cancel(); return null }
  const body = (await res.json().catch(() => null)) as { error?: Reason } | null
  return body?.error ?? null
}

export const isPreparing = (a: VideoAsset) => a.status === 'pending' || a.status === 'processing'

/** Rehace la copia para ver y el índice de fotogramas. Las etiquetas no se tocan. `onGone`: no se puede, porque tampoco está el original. */
export function PrepareAgain({ asset, size, onGone }: { asset: VideoAsset; size?: 'sm'; onGone?: (why: Reason) => void }) {
  const again = useAction(() => api.reprocessAsset(asset.id), {
    onSuccess: () => { refreshMatch(asset.match_id); refresh(['jobs']); toast(t('editor.video_rehaciendo')) },
    onError: (e) => { if (onGone && e instanceof ApiError && e.code === GONE) onGone(e); else toastError(e) },
  })
  return <Button size={size} icon={<RotateCcw size={15} />} busy={again.isPending} onClick={() => again.mutate()}>{t('editor.video_rehacer')}</Button>
}

const NO_FILES: File[] = []
/** El original ya no está. Al traer el mismo archivo a su partido, el servidor lo reconoce y lo engancha a lo que ya había. */
function BringBack({ matchId, assetId }: { matchId: Id; assetId: Id }) {
  const match = useMatch(matchId).data
  const uploads = useUploads().filter((u) => u.matchId === matchId)
  const [open, setOpen] = useState(false)
  if (uploads.some((u) => u.status !== 'strange')) return uploads.map((u) => <UploadRow key={u.id} upload={u} />)
  return (
    <>
      {uploads.map((u) => <UploadRow key={u.id} upload={u} />)}
      <p className="small muted">{t('editor.video_original_ayuda')}</p>
      {match && <Button icon={<UploadIcon size={15} />} onClick={() => setOpen(true)}>{t('editor.video_traer')}</Button>}
      {match && open && <ImportDialog projectId={match.project_id} initial={NO_FILES} match={match} missing={{ id: assetId, videos: match.assets }} onClose={() => setOpen(false)} onImported={() => setOpen(false)} />}
    </>
  )
}

export function VideoTrouble({ asset }: { asset: VideoAsset }) {
  const why = useQuery({ queryKey: reasonKey(asset), queryFn: () => reasonFor(asset), enabled: !isPreparing(asset), retry: false, gcTime: 0 })
  if (isPreparing(asset)) return <Status tone="busy">{t('biblioteca.video_preparando')}</Status>
  const gone = why.data?.code === GONE
  const text = !gone && asset.status === 'error' && asset.error ? `${asset.error.message} ${asset.error.usable}` : why.data?.message ?? t(asset.play_url ? 'editor.video_no_carga' : 'editor.video_sin_copia')
  return (
    <div className="video-trouble" role="alert">
      <Status tone="warn">{text}</Status>
      {/* Al pedir el vídeo solo se sabe que falta la copia; que tampoco está el original se descubre al ir a prepararlo. */}
      {why.isSuccess && !gone && <PrepareAgain asset={asset} onGone={({ code, message }) => queryClient.setQueryData<Reason>(reasonKey(asset), { code, message })} />}
      {gone && <BringBack matchId={asset.match_id} assetId={asset.id} />}
    </div>
  )
}
