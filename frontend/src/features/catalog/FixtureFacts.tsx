/** Un encuentro del calendario: en una lista, y con todos sus datos una vez elegido. */
import type { ReactNode } from 'react'
import type { Fixture } from '@/api/types'
import { t } from '@/i18n'
import { Chip, Status } from '@/ui'
import { FIXTURE_TONE, matchdayText, scoreText, whenText } from './labels'
import { Provenance, Synthetic } from './Provenance'

export const fixtureName = (f: Fixture) => `${f.home.name} – ${f.away.name}`
export const officialScore = (f: Fixture) => scoreText({ home: f.score_home, away: f.score_away })

export function FixtureFacts({ fixture: f, children }: { fixture: Fixture; children?: ReactNode }) {
  const facts = [whenText(f), f.venue, f.competition, f.group_name, f.season].filter(Boolean)
  return (
    <div className="grow cal-facts">
      <p className="row wrap">{f.matchday !== null && <span className="num muted">{matchdayText(f.matchday)}</span>}<strong>{fixtureName(f)}</strong>{f.is_synthetic && <Synthetic />}
        {f.status !== 'scheduled' && <Status tone={FIXTURE_TONE[f.status]}>{t(`calendario.oficial_${f.status}`)}{officialScore(f) && <span className="num"> {officialScore(f)}</span>}</Status>}</p>
      <p className="small muted cal-dots">{facts.map((x, i) => <span key={i}>{x}</span>)}</p>
      {children}
    </div>
  )
}

export function FixtureCard({ fixture: f, actions }: { fixture: Fixture; actions?: ReactNode }) {
  const own = (side: Fixture['home']) => <>{side.name}{side.team_id && <> <Chip outline>{t('calendario.vinculado')}</Chip></>}</>
  const rows: [string, ReactNode][] = [
    [t('biblioteca.campo_season'), f.season], [t('biblioteca.campo_competition'), f.competition], [t('calendario.grupo'), f.group_name], [t('calendario.jornada'), f.matchday],
    [t('biblioteca.campo_home'), own(f.home)], [t('biblioteca.campo_away'), own(f.away)], [t('biblioteca.campo_date'), whenText(f)], [t('biblioteca.campo_venue'), f.venue],
  ]
  return (
    <div className="panel pad cal-card">
      <div className="row wrap"><strong className="grow">{fixtureName(f)}</strong>{f.is_synthetic && <Synthetic />}{f.status !== 'scheduled' && <Status tone={FIXTURE_TONE[f.status]}>{t(`calendario.oficial_${f.status}`)}</Status>}{actions}</div>
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v === '' || v === null ? <span className="muted">{t('calendario.no_consta')}</span> : v}</dd></div>)}</dl>
      {f.missing && <p className="small"><Status tone="warn">{t('calendario.ya_no_sale')}</Status></p>}
      <Provenance source={f.source} url={f.reference_url} />
    </div>
  )
}
