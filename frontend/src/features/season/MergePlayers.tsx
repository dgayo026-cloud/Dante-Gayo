/** Juntar dos fichas de la misma persona, y volver a separarlas. Decide siempre quien usa la aplicación: aquí no se propone a nadie por el nombre. */
import { useQuery } from '@tanstack/react-query'
import { Split } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, queryClient, useAction } from '@/api/queries'
import type { MergePreview, Player, Team } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { positionText } from '@/features/stats/value'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, ErrorBox, Field, Loading, Modal, Notice, Select, Status, toast } from '@/ui'
import './season.css'

/** Cambia de dueño en partidos, jugadas, clips, informes y objetivos: se vuelve a pedir todo menos la vista previa, que preguntaría por una ficha que ya no existe. */
const refreshAll = () => void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[2] !== 'merge' })
const COUNTS = ['participations', 'events', 'coverage', 'identity_links', 'clips', 'objectives', 'reports'] as const
/** Lo que distingue a dos fichas con el mismo nombre. De una ya unida solo se guarda el equipo, sin su nombre. */
const about = (p: Player, teams: Team[] = []) => [p.team_id ? p.team_name ?? teams.find((x) => x.id === p.team_id)?.name : t('biblioteca.sin_equipo'), p.default_number !== null && t('analisis.dorsal', { n: p.default_number }), positionText(p), p.n_matches !== undefined && tn('analisis.partidos_elegidos', p.n_matches)].filter(Boolean).join(' · ')

export function MergeDialog({ player, onClose }: { player: Player; onClose: () => void }) {
  const [other, setOther] = useState('')
  const players = useQuery({ queryKey: keys.players(player.project_id), queryFn: () => api.players({ project_id: player.project_id }) })
  const merge = useAction(() => api.mergePlayer(player.id, other), { onSuccess: () => { refreshAll(); toast(t('temporada.unir_hecho')); onClose() } })
  const preview = useQuery({ queryKey: ['player', player.id, 'merge', other], queryFn: () => api.mergePreview(player.id, other), enabled: !!other, staleTime: 0 })
  const others = (players.data ?? []).filter((p) => p.id !== player.id).sort((a, b) => a.name.localeCompare(b.name)), p = preview.data
  return (
    <Modal open wide title={t('temporada.unir_titulo', { nombre: player.name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!other || !p?.can_merge || preview.isFetching} busy={merge.isPending} onClick={() => merge.mutate()}>{t('temporada.unir_confirmo')}</Button></>}>
      <p>{t('temporada.unir_ayuda')}</p>
      {players.isError ? <ErrorBox error={players.error} onRetry={() => void players.refetch()} /> : !players.data ? <Loading height={60} /> : !others.length ? <p className="muted">{t('temporada.unir_nadie')}</p> : (
        <Field label={t('temporada.unir_cual')}>{(f) => <Select {...f} value={other} onChange={(e) => setOther(e.target.value)}><option value="">{t('temporada.unir_elegir')}</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name} · {about(x)}</option>)}</Select>}</Field>
      )}
      {other && (preview.isError ? <ErrorBox error={preview.error} onRetry={() => void preview.refetch()} /> : !p ? <Loading height={160} /> : <Preview data={p} />)}
    </Modal>
  )
}

function Preview({ data: p }: { data: MergePreview }) {
  const counts = COUNTS.filter((k) => p.counts[k] > 0)
  return (
    <div className="col">
      {!p.can_merge && <Notice tone="warn"><strong>{t('temporada.unir_no_se_puede')}.</strong> {p.blocked_reason}</Notice>}
      <dl className="se-pair">{([['unir_se_queda', p.kept], ['unir_se_une', p.merged]] as const).map(([k, x]) => <div key={k}><dt className="small muted">{t(`temporada.${k}`)}</dt><dd><strong>{x.name}</strong><span className="small muted st-block">{about(x)}</span></dd></div>)}</dl>
      <h4>{t('temporada.unir_afecta')}</h4>
      {!counts.length && !p.matches.length ? <p className="small muted">{t('temporada.unir_nada')}</p> : <>
        <ul className="se-moved small">{counts.map((k) => <li key={k}>{t(`temporada.n_${k}`)} <strong className="num">{fmtNumber(p.counts[k])}</strong></li>)}</ul>
        {p.matches.length > 0 && <div className="st-scroll"><table className="table">
          <thead><tr><th>{t('temporada.partido')}</th><th>{t('analisis.fecha')}</th><th className="right">{t('temporada.unir_col_jugadas')}</th></tr></thead>
          <tbody>{p.matches.map((m) => <tr key={m.match_id}><td>{m.title}{m.in_both && <span className="se-both"><Status tone="warn">{t('temporada.unir_en_los_dos')}</Status></span>}</td><td className="num small">{m.date ? fmtDate(m.date) : t('analisis.sin_fecha')}</td><td className="right num">{fmtNumber(m.events)}</td></tr>)}</tbody>
        </table></div>}
      </>}
    </div>
  )
}

/** Fichas que ya se juntaron en esta. No ocupa sitio si no hay ninguna. */
export function MergedPlayers({ player, teams }: { player: Player; teams: Team[] }) {
  const merges = useQuery({ queryKey: ['player', player.id, 'merges'], queryFn: () => api.playerMerges(player.id) })
  const split = useAction((id: string) => api.undoMerge(id), { onSuccess: () => { refreshAll(); toast(t('temporada.union_separada')) } })
  const active = merges.data?.filter((m) => !m.undone_at) ?? []
  if (!active.length) return null
  return (
    <section><h2>{t('temporada.uniones')}</h2>
      <ul className="se-merges">{active.map((m) => (
        <li key={m.id}><span className="grow"><strong>{m.merged_player.name}</strong><span className="small muted st-block">{[about(m.merged_player, teams), t('temporada.union_el', { fecha: fmtDate(m.created_at) })].join(' · ')}</span></span>
          <Button size="sm" icon={<Split size={15} />} aria-label={t('temporada.union_separar_a', { nombre: m.merged_player.name })} busy={split.isPending && split.variables === m.id} onClick={() => split.mutate(m.id)}>{t('temporada.union_separar')}</Button></li>
      ))}</ul>
    </section>
  )
}
