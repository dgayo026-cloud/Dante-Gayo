import { Link } from 'react-router'
import type { MatchDetail } from '@/api/types'
import { shirtOf } from '@/features/library/ColorField'
import { t } from '@/i18n'
import { Notice } from '@/ui'

/** Con las dos camisetas de este partido dichas, el análisis sabe qué dos grupos de gente son los equipos. Si falta alguno, se dice antes de empezar. */
export function ColorsHint({ match }: { match: MatchDetail }) {
  const known = shirtOf(match, 'home') && shirtOf(match, 'away')
  if (match.kind !== 'match' || known) return null
  return <Notice action={<Link className="btn sm" to={`/partido/${match.id}/configurar?paso=equipos`}>{t('biblioteca.colores_ir')}</Link>}>{t('biblioteca.colores_faltan')}</Notice>
}
