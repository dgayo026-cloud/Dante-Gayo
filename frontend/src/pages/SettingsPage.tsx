import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'
import { useProject } from '@/api/queries'
import '@/features/library/library.css'
import { CriteriaSection } from '@/features/settings/CriteriaSection'
import '@/features/settings/settings.css'
import { FoldersSection } from '@/features/settings/FoldersSection'
import { ShortcutsSection } from '@/features/settings/ShortcutsSection'
import { BackupsSection, LanguageSection, ModelsSection, StorageSection } from '@/features/settings/SystemSections'
import { TaxonomySection } from '@/features/settings/TaxonomySection'
import { t } from '@/i18n'
import { ErrorBox } from '@/ui'

const SECTIONS = { criterios: CriteriaSection, atajos: ShortcutsSection, plantillas: TaxonomySection, carpetas: FoldersSection, modelos: ModelsSection, espacio: StorageSection, copias: BackupsSection, idioma: LanguageSection }
type Section = keyof typeof SECTIONS

export function Component() {
  const [params, setParams] = useSearchParams()
  const project = useProject()
  const wanted = params.get('seccion') as Section
  const current: Section = wanted in SECTIONS ? wanted : 'criterios'
  const Current = SECTIONS[current]
  const nav = useRef<HTMLElement>(null)
  useEffect(() => { void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [current])
  return (
    <div className="page aj">
      <h1>{t('comun.nav_ajustes')}</h1>
      <div className="aj-body">
        <nav ref={nav} aria-label={t('comun.nav_ajustes')}>
          {(Object.keys(SECTIONS) as Section[]).map((s) => <button key={s} type="button" aria-current={s === current ? 'page' : undefined} onClick={() => setParams({ seccion: s }, { replace: true })}>{t(`biblioteca.ajustes_${s}`)}</button>)}
        </nav>
        <section className="aj-content" aria-label={t(`biblioteca.ajustes_${current}`)}>
          <h2>{t(`biblioteca.ajustes_${current}`)}</h2>
          {project.isError ? <ErrorBox error={project.error} onRetry={() => void project.refetch()} /> : <Current />}
        </section>
      </div>
    </div>
  )
}
