import { Link } from 'react-router'
import type { MatchDetail } from '@/api/types'
import { t } from '@/i18n'
import { Notice } from '@/ui'

/** Con los dos colores declarados, el análisis sabe qué dos grupos de gente son los equipos. Si falta alguno, se dice antes de empezar. */
export function ColorsHint({ match }: { match: MatchDetail }) {
  const known = [match.home_team_id, match.away_team_id].every((id) => match.teams.find((x) => x.id === id)?.color_primary)
  if (match.kind !== 'match' || known) return null
  return <Notice action={<Link className="btn sm" to={`/partido/${match.id}/configurar?paso=equipos`}>{t('biblioteca.colores_ir')}</Link>}>{t('biblioteca.colores_faltan')}</Notice>
}
