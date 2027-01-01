/** Comparar a dos o más jugadores sin montar columnas: los mismos filtros para todos y una sola pregunta, qué partidos cuentan. Todo está en la dirección. */
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, Player, SeasonCompare } from '@/api/types'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { CompareTable } from '@/features/stats/CompareTable'
import { fmtSeen } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button, cx, Empty, ErrorBox, Field, Loading, Segmented, Select } from '@/ui'
import { seasonQuery, useSeasonFilters } from './filters'
import { SEASON } from './metrics'
import { SeasonFilterBar } from './SeasonFilterBar'
import './season.css'

const MAX_MATES = 8

export function CompareMates({ projectId, players }: { projectId: Id; players: Player[] }) {
  const [params, setParams] = useSearchParams(), { filters } = useSeasonFilters()
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const me = players.find((p) => p.is_me), given = [...new Set(params.getAll('jugador'))].filter((id) => players.some((p) => p.id === id)).slice(0, MAX_MATES)
  const chosen = given.length ? given : me ? [me.id] : [], mode = params.get('jornadas') === 'todas' ? 'all' : 'common'
  const put = (ids: Id[]) => setParams((old) => { const p = new URLSearchParams(old); p.delete('jugador'); ids.forEach((id) => p.append('jugador', id)); return p }, { replace: true })
  const setMode = (v: 'common' | 'all') => setParams((old) => { const p = new URLSearchParams(old); if (v === 'all') p.set('jornadas', 'todas'); else p.delete('jornadas'); return p }, { replace: true })
  // Las cifras de la temporada; para comparar cualquier otra están las columnas.
  const body = { player_ids: chosen, mode, filters, metric_ids: SEASON } as const
  const q = useQuery({ queryKey: keys.compare({ season: body }), queryFn: () => api.seasonCompare(body), enabled: chosen.length > 1, placeholderData: (old) => old })
  return (
    <>
      <div className="se-mates">
        {[...chosen, ...(chosen.length < MAX_MATES && chosen.length < players.length ? [''] : [])].map((id, i) => (
          <div key={i} className="se-mate">
            <Field label={t('temporada.jugador_n', { n: i + 1 })}>{(f) => (
              <Select {...f} value={id} onChange={(e) => put(id ? chosen.map((x) => (x === id ? e.target.value : x)) : [...chosen, e.target.value])}>
                {!id && <option value="">{t(i < 2 ? 'temporada.elige_companero' : 'temporada.anadir_otro')}</option>}
                <Mates players={players.filter((p) => p.id === id || !chosen.includes(p.id))} team={players.find((p) => p.id === chosen[0])?.team_id ?? null} />
              </Select>
            )}</Field>
            {id && chosen.length > 2 && <Button variant="ghost" icon={<X size={15} />} aria-label={t('temporada.quitar_jugador', { nombre: players.find((p) => p.id === id)!.name })} onClick={() => put(chosen.filter((x) => x !== id))} />}
          </div>
        ))}
      </div>
      <div className="col se-which">
        <Segmented label={t('temporada.que_partidos')} value={mode} onChange={setMode} options={[{ value: 'common', label: t('temporada.mismas') }, { value: 'all', label: t('temporada.todas') }]} />
        <p className="small muted">{t(mode === 'common' ? 'temporada.mismas_ayuda' : 'temporada.todas_ayuda')}</p>
        <SeasonFilterBar projectId={projectId} />
      </div>
      {chosen.length < 2 ? <Empty title={t('temporada.faltan_dos')}>{t('temporada.faltan_dos_texto')}</Empty> : q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Loading height={360} /> : (
        <div className={cx('st-page', 'st-body', q.isPlaceholderData && 'st-refetching')} aria-busy={q.isPlaceholderData}>
          <Used data={q.data} filters={seasonQuery(filters)} />
          {q.data.used.every((u) => !u.match_ids.length) ? <Empty title={t(q.data.mode === 'common' ? 'temporada.sin_comunes' : 'temporada.vacio')} action={q.data.mode === 'common' && <Button onClick={() => setMode('all')}>{t('temporada.todas')}</Button>}>{t(q.data.mode === 'common' ? 'temporada.sin_comunes_texto' : 'temporada.vacio_texto')}</Empty>
            : <CompareTable data={q.data} onEvidence={setEvidence} />}
          {q.data.excluded.length > 0 && <details className="se-out small" open={q.data.excluded.length < 6}><summary>{tn('temporada.fuera', q.data.excluded.length)}</summary><ul>{q.data.excluded.map((x, i) => <li key={`${x.match_id}-${i}`}><strong>{x.title}.</strong> {x.reason}</li>)}</ul></details>}
        </div>
      )}
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </>
  )
}

/** Primero los de su equipo. Con el equipo y el dorsal al lado, dos que se llamen igual no se confunden. */
function Mates({ players, team }: { players: Player[]; team: Id | null }) {
  const own = players.filter((p) => team && p.team_id === team), others = players.filter((p) => !own.includes(p))
  const option = (p: Player) => <option key={p.id} value={p.id}>{[p.name, p.default_number !== null && t('analisis.dorsal', { n: p.default_number }), !own.includes(p) && (p.team_name ?? t('biblioteca.sin_equipo'))].filter(Boolean).join(' · ')}</option>
  return own.length ? <><optgroup label={t('temporada.del_equipo')}>{own.map(option)}</optgroup>{others.length > 0 && <optgroup label={t('temporada.otros_equipos')}>{others.map(option)}</optgroup>}</> : <>{others.map(option)}</>
}

function Used({ data, filters }: { data: SeasonCompare; filters: string }) {
  return (
    <ul className="se-used">{data.used.map((u, i) => (
      <li key={u.player_id}><strong>{data.columns[i]?.label}</strong>
        <span>{tn('temporada.usados', u.match_ids.length)}</span><span className="muted">{u.minutes === null ? t('temporada.usados_min_no') : t('temporada.usados_min', { n: fmtSeen(u.minutes) })}</span>
        <Link className="small" to={`/jugadores/${u.player_id}${filters}`}>{t('temporada.ver_su_temporada')}</Link></li>
    ))}</ul>
  )
}
