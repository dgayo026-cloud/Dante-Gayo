/** Al repetir el seguimiento, lo que la persona confirmó no se toca salvo que lo pida aquí, sabiendo a cuánto afecta. */
import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { Id } from '@/api/types'
import { t, tn } from '@/i18n'
import { Check } from '@/ui'

export function ReplaceConfirmed({ assetId, checked, onChange }: { assetId: Id; checked: boolean; onChange: (v: boolean) => void }) {
  const n = useQuery({
    queryKey: ['confirmados', assetId], queryFn: () => api.tracks(assetId), enabled: checked, staleTime: 0,
    select: (tracks) => tracks.flatMap((x) => x.links).filter((l) => l.status === 'confirmed').length,
  }).data
  return (
    <div className="col" style={{ gap: 4 }}>
      <Check label={t('biblioteca.sustituir')} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <p className="xs muted" role="status">{!checked ? t('biblioteca.sustituir_no') : n === undefined ? t('comun.cargando') : n ? tn('biblioteca.sustituir_n', n) : t('biblioteca.sustituir_nada')}</p>
    </div>
  )
}
