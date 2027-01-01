import { Download } from 'lucide-react'
import { api } from '@/api/client'
import { useAction } from '@/api/queries'
import type { Id, SeasonFilters } from '@/api/types'
import { t } from '@/i18n'
import { saveFrom } from '@/lib/download'
import { Button } from '@/ui'
import './season.css'

/** La descarga lleva los mismos filtros que la pantalla. El nombre del archivo no dice de quién es. */
export function ExportSeason({ filters, who }: { filters: SeasonFilters; who: { player_id: Id[] } | { team: Id } }) {
  const save = useAction(() => saveFrom(api.seasonCsvUrl({ ...filters, ...who }), `${[t('temporada.exportar_archivo'), filters.season?.replace(/[^\w-]+/g, '-')].filter(Boolean).join('-')}.csv`))
  return <div className="se-export"><Button icon={<Download size={16} />} busy={save.isPending} onClick={() => save.mutate()}>{t('temporada.exportar')}</Button><span className="xs muted">{t('temporada.exportar_aviso')}</span></div>
}
