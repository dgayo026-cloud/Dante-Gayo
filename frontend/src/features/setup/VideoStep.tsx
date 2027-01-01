import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Upload as UploadIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { VideoAsset } from '@/api/types'
import { badLink } from '@/features/catalog/labels'
import { InspectionView, RecordingFields, type Recording } from '@/features/catalog/Recording'
import { ImportDialog } from '@/features/library/ImportDialog'
import { UploadRow } from '@/features/library/UploadRow'
import { useUploads } from '@/features/library/uploads'
import { isMontage } from '@/features/player/matchClock'
import { t } from '@/i18n'
import { Button, ErrorBox, Loading, Notice, toast } from '@/ui'
import { useMatchAction, useSetup } from './context'

const NO_FILES: File[] = []

/** Qué vídeo es, qué se sabe de él y si hace falta otro. Nada de aquí es obligatorio para seguir. */
export function VideoStep() {
  const { match, asset, goTo } = useSetup()
  const uploads = useUploads().filter((u) => u.matchId === match.id)
  const [adding, setAdding] = useState(false)
  const montage = isMontage(asset)
  const onlyPart = match.assets.length > 0 && !match.assets.some((a) => a.material === 'full' || a.material === '')
  return (
    <div className="col">
      <p className="muted small">{t(asset ? 'preparar.video_intro' : 'preparar.video_sin_ninguno')}</p>
      {asset && <About key={asset.id} asset={asset} />}
      {montage && (
        <div className="row wrap"><p className="small grow">{t('preparar.montaje_anclar')}</p><Button size="sm" onClick={() => goTo('partes')}>{t('preparar.ancla_ir')}</Button></div>
      )}
      {asset && (
        <section className="cfg-section">
          <h4>{t('preparar.otro_titulo')}</h4>
          <p className="small muted">{t('preparar.otro_texto')}</p>
          {uploads.map((u) => <UploadRow key={u.id} upload={u} />)}
          <div className="row"><Button variant={onlyPart ? 'primary' : undefined} icon={<UploadIcon size={15} />} onClick={() => setAdding(true)}>{t(onlyPart ? 'preparar.otro_completo' : 'preparar.otro_boton')}</Button></div>
        </section>
      )}
      {adding && <ImportDialog projectId={match.project_id} initial={NO_FILES} match={match} onClose={() => setAdding(false)} onImported={() => { setAdding(false); toast(t('biblioteca.importado')) }} />}
    </div>
  )
}

function About({ asset }: { asset: VideoAsset }) {
  const { match } = useSetup()
  const inspection = useQuery({ queryKey: keys.derived(match.id, 'inspection', asset.id), queryFn: () => api.inspectAsset(asset.id), retry: false, staleTime: 60_000 })
  const save = useMatchAction((b: Partial<Pick<Recording, 'recorded_with' | 'material'>>) => api.updateAsset(asset.id, b))
  const saveLink = useMatchAction((reference_url: string) => api.updateMatch(match.id, { reference_url }))
  const [link, setLink] = useState(match.reference_url)
  useEffect(() => setLink(match.reference_url), [match.reference_url])
  const commitLink = () => { if (link.trim() !== match.reference_url && !badLink(link)) saveLink.mutate(link.trim()) }
  return (
    <>
      {!asset.play_url && <Still asset={asset} />}
      {inspection.data ? <InspectionView data={inspection.data} /> : inspection.isError ? <ErrorBox error={inspection.error} onRetry={() => void inspection.refetch()} /> : <Loading height={150} label={t('preparar.video_mirando')} />}
      {inspection.data && upright(inspection.data) && <Notice tone="warn">{t('preparar.video_vertical')}</Notice>}
      {/* El enlace se guarda al salir del campo; el origen y el material, al elegirlos. */}
      <div onBlur={commitLink} onKeyDown={(e) => { if (e.key === 'Enter') commitLink() }}>
        <RecordingFields value={{ recorded_with: asset.recorded_with, material: asset.material, link }}
          onChange={({ link: typed, ...b }) => { if (typed !== undefined) setLink(typed); if (Object.keys(b).length) save.mutate(b) }} />
      </div>
      {match.reference_url && !badLink(match.reference_url) && (
        <div className="row"><a className="btn sm" href={match.reference_url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden />{t('preparar.enlace_abrir')}</a></div>
      )}
    </>
  )
}
/** Ya con el giro aplicado: es como se ve. */
export const upright = (d: { width: number | null; height: number | null }) => d.width !== null && d.height !== null && d.height > d.width

/** Un fotograma del original mientras se prepara la copia para verlo. Mientras no se pueda sacar, no se enseña nada. */
function Still({ asset }: { asset: VideoAsset }) {
  const [ok, setOk] = useState(true)
  useEffect(() => {
    if (ok) return
    const again = setTimeout(() => setOk(true), 5000)      // aún no se ha terminado de leer el archivo: enseguida se podrá
    return () => clearTimeout(again)
  }, [ok])
  if (!ok || asset.status === 'error' || asset.duration_s === null) return null
  return <img className="cfg-still" src={api.frameUrl(asset.id, Math.round(asset.duration_s / 2), 640)} alt={t('preparar.video_fotograma')} onError={() => setOk(false)} />
}
