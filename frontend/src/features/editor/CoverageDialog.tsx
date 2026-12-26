/** «He revisado este tramo entero»: lo que convierte la falta de eventos en un cero de verdad. */
import { Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { api } from '@/api/client'
import { refreshMatch, useAction } from '@/api/queries'
import type { Id, ReviewCoverage } from '@/api/types'
import { labelAt } from '@/features/player/matchClock'
import { t } from '@/i18n'
import { Button, Check, Field, Modal, Select, toast } from '@/ui'
import { useEditor } from './context'
import { personLabel } from './people'
import type { TimeRange } from './tagging'

export function useCoverageText() {
  const { match, tax, people } = useEditor()
  return useCallback((c: ReviewCoverage) => {
    const who = c.scope === 'player' ? people.find((p) => p.id === c.player_id)?.name ?? t('editor.jugador') : c.scope === 'team' ? match.teams.find((x) => x.id === c.team_id)?.name ?? t('editor.equipo') : t('editor.todo_el_partido')
    const what = c.families.includes('*') ? t('editor.todas_las_acciones') : c.families.map((f) => tax.families.find((x) => x.id === f)?.label ?? f).join(', ')
    return `${who} · ${what}`
  }, [match.teams, tax.families, people])
}

export function CoverageDialog({ onClose }: { onClose: () => void }) {
  const { match, asset, tax, people, playerId, range } = useEditor()
  const describe = useCoverageText()
  const ranges = useMemo(() => {
    const out: { id: string; label: string; range: TimeRange }[] = []
    if (range) out.push({ id: 'rango', label: t('editor.rango_marcado', { a: labelAt(match, asset.id, range.start), b: labelAt(match, asset.id, range.end) }), range })
    for (const s of match.segments) if (s.kind === 'play' && s.asset_id === asset.id && s.review_status !== 'rejected') out.push({ id: s.id, label: match.periods.find((p) => p.id === s.period_id)?.name ?? t('editor.fila_partes'), range: { start: s.t_start, end: s.t_end } })
    if (asset.duration_s) out.push({ id: 'todo', label: t('editor.todo_el_video'), range: { start: 0, end: asset.duration_s } })
    return out
  }, [asset, match, range])
  const teamOf = (id: Id | null) => people.find((p) => p.id === id)?.teamId ?? null
  const own = match.own_side === 'away' ? match.away_team_id : match.home_team_id
  const [where, setWhere] = useState(ranges[0]?.id ?? '')
  const [who, setWho] = useState(playerId ? `player:${playerId}` : 'all')
  const [families, setFamilies] = useState<string[]>([])
  const save = useAction(() => {
    const r = ranges.find((x) => x.id === where)!.range, [scope, id] = who.split(':') as [ReviewCoverage['scope'], Id | undefined]
    return api.addCoverage(match.id, { asset_id: asset.id, scope, player_id: scope === 'player' ? id! : null, team_id: scope === 'team' ? id! : scope === 'player' ? teamOf(id!) : null, families: families.length ? families : ['*'], t_start: r.start, t_end: r.end })
  }, { onSuccess: () => { refreshMatch(match.id); toast(t('editor.cobertura_guardada')); onClose() } })
  const remove = useAction((id: Id) => api.deleteCoverage(id), { onSuccess: () => refreshMatch(match.id) })
  const done = match.coverage.filter((c) => c.asset_id === asset.id).sort((a, b) => a.t_start - b.t_start)
  const player = people.find((p) => p.id === playerId)
  return (
    <Modal open title={t('editor.cobertura_titulo')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" busy={save.isPending} disabled={!where} onClick={() => save.mutate()}>{t('editor.cobertura_guardar')}</Button></>}>
      <p className="small">{t('editor.cobertura_explicacion')}</p>
      <Field label={t('editor.cobertura_que_tramo')}>{(p) => <Select {...p} value={where} onChange={(e) => setWhere(e.target.value)}>{ranges.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select>}</Field>
      <Field label={t('editor.cobertura_a_quien')} hint={t('editor.cobertura_a_quien_ayuda')}>{(p) => (
        <Select {...p} value={who} onChange={(e) => setWho(e.target.value)}>
          {player && <option value={`player:${player.id}`}>{personLabel(player)}</option>}
          {[own, own === match.home_team_id ? match.away_team_id : match.home_team_id].map((id) => id && <option key={id} value={`team:${id}`}>{match.teams.find((x) => x.id === id)?.name}</option>)}
          <option value="all">{t('editor.todo_el_partido')}</option>
        </Select>
      )}</Field>
      <fieldset className="ed-radios"><legend className="small">{t('editor.cobertura_que_acciones')}</legend>
        <Check label={t('editor.todas_las_acciones')} checked={!families.length} onChange={() => setFamilies([])} />
        {tax.families.map((f) => <Check key={f.id} label={f.label} checked={families.includes(f.id)} onChange={(e) => setFamilies(e.target.checked ? [...families, f.id] : families.filter((x) => x !== f.id))} />)}
      </fieldset>
      {done.length > 0 && (
        <section className="col" style={{ gap: 4 }}><h4>{t('editor.cobertura_ya')}</h4>
          {done.map((c) => <div key={c.id} className="row between small"><span className="truncate"><span className="num">{labelAt(match, asset.id, c.t_start)} – {labelAt(match, asset.id, c.t_end)}</span> · {describe(c)}</span><Button size="sm" variant="ghost" aria-label={t('editor.cobertura_quitar')} icon={<Trash2 size={14} />} onClick={() => remove.mutate(c.id)} /></div>)}
        </section>
      )}
    </Modal>
  )
}
