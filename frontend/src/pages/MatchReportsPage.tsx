import { FilePlus2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '@/api/client'
import { refresh, useAction } from '@/api/queries'
import type { Report } from '@/api/types'
import { AssistantBox } from '@/features/assistant/AssistantBox'
import { personLabel, usePeople } from '@/features/editor/people'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { ReportList } from '@/features/reports/ReportList'
import { ownTeamId } from '@/features/stats/filters'
import { t } from '@/i18n'
import { Button, Field, Segmented, Select } from '@/ui'
import { useMatchContext } from './AppShell'

export function Component() {
  const match = useMatchContext(), go = useNavigate()
  const people = usePeople(match).filter((p) => p.inMatch)
  const own = ownTeamId(match), rival = match.own_side === 'home' ? match.away_team_id : match.own_side === 'away' ? match.home_team_id : null
  const teams = [match.home_team_id, match.away_team_id].flatMap((id) => match.teams.find((x) => x.id === id) ?? [])
  const [kind, setKind] = useState<Report['kind']>('individual')
  const [player, setPlayer] = useState(match.main_player_id ?? '')
  const [team, setTeam] = useState<Partial<Record<Report['kind'], string>>>({})
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const teamId = team[kind] ?? (kind === 'rival' ? rival : own) ?? ''
  const subject = kind === 'individual' ? player : teamId
  const create = useAction(() => api.createReport({ project_id: match.project_id, kind, match_ids: [match.id], ...(kind === 'individual' ? { player_id: player } : { team_id: teamId }) }), {
    onSuccess: (r) => { refresh(['reports']); void go(`/informes/${r.id}`) },
  })
  return (
    <div className="page rm">
      <section className="col">
        <h2>{t('informes.nuevo')}</h2>
        <form className="rm-new" onSubmit={(e) => { e.preventDefault(); if (subject) create.mutate() }}>
          <Segmented label={t('informes.tipo')} value={kind} onChange={setKind} options={[{ value: 'individual', label: t('informes.tipo_individual') }, { value: 'team', label: t('informes.tipo_team') }, { value: 'rival', label: t('informes.tipo_rival') }]} />
          <div className="row wrap rm-row">
            {kind === 'individual'
              ? <Field label={t('informes.jugador')} hint={people.length ? undefined : t('informes.falta_participantes')}>{(p) => <Select {...p} value={player} onChange={(e) => setPlayer(e.target.value)}><option value="">{t('informes.elige')}</option>{people.map((x) => <option key={x.id} value={x.id}>{personLabel(x)}</option>)}</Select>}</Field>
              : <Field label={t('informes.equipo')}>{(p) => <Select {...p} value={teamId} onChange={(e) => setTeam({ ...team, [kind]: e.target.value })}><option value="">{t('informes.elige')}</option>{teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>}
            <Button type="submit" variant="primary" icon={<FilePlus2 size={16} />} disabled={!subject} busy={create.isPending}>{t('informes.crear')}</Button>
          </div>
          <p className="small muted">{t(`informes.tipo_${kind}_texto`)}</p>
        </form>
      </section>
      <section className="col"><h2>{t('informes.de_este_partido')}</h2><ReportList filters={{ project_id: match.project_id, match_id: match.id }} empty={t('informes.sin_informes_texto')} /></section>
      {match.n_events > 0 && <AssistantBox matchIds={[match.id]} playerId={match.main_player_id} onEvidence={setEvidence} />}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}
