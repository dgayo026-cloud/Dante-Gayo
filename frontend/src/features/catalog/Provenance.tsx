/** De dónde salen los datos del calendario. Va siempre a su lado: fuente, versión y día en que se consultó. */
import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { fmtDate } from '@/features/library/format'
import { t } from '@/i18n'
import { Chip } from '@/ui'

/** Enlace a otra web, en otra pestaña. Lo que no es una dirección web no se enlaza. */
export function OutLink({ href, children, button }: { href: string; children: ReactNode; button?: boolean }) {
  if (!/^https?:\/\//i.test(href)) return null
  return <a className={button ? 'btn' : 'cal-out'} href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} aria-hidden /><span className="sr-only"> {t('calendario.se_abre_fuera')}</span></a>
}
export const Synthetic = () => <Chip outline title={t('calendario.de_prueba_ayuda')}>{t('calendario.de_prueba')}</Chip>

export function Provenance({ source, url, children }: { source: { name: string; version: string; consulted_at: string }; url?: string; children?: ReactNode }) {
  return (
    <p className="small muted cal-from">
      <span>{t('calendario.procedencia', { fuente: source.name, version: source.version || t('calendario.sin_version'), fecha: fmtDate(source.consulted_at) || t('calendario.sin_fecha') })}</span>
      {url && <OutLink href={url}>{t('calendario.ver_origen')}</OutLink>}{children}
    </p>
  )
}
