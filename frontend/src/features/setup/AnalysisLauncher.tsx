import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '@/api/client'
import type { AnalysisProfile, Segment } from '@/api/types'
import { ColorsHint } from '@/features/jobs/ColorsHint'
import { JobRow } from '@/features/jobs/JobRow'
import { defaultProfile, ModelsDownload } from '@/features/jobs/ModelsDownload'
import { ReplaceConfirmed } from '@/features/jobs/ReplaceConfirmed'
import { relevantJobs } from '@/features/jobs/useJobs'
import { fmtNumber, t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Chip, ErrorBox, Field, Loading, Select, toast } from '@/ui'
import { isLive } from './clock'
import { useFrame, useMatchAction, useSetup } from './context'

export type Scope = 'play' | 'all' | 'here'

/** Rango que se analizaría. Con «lo marcado», del primer al último tramo de juego del vídeo. */
export function analysisRange(scope: Scope, segments: Segment[], assetId: string, duration: number, now: number): { t_start: number; t_end: number } {
  if (scope === 'here') return { t_start: now, t_end: Math.min(duration, now + 600) }
  const play = segments.filter((s) => s.kind === 'play' && s.asset_id === assetId && isLive(s))
  if (scope === 'all' || !play.length) return { t_start: 0, t_end: duration }
  return { t_start: Math.min(...play.map((s) => s.t_start)), t_end: Math.min(duration, Math.max(...play.map((s) => s.t_end))) }
}

/** "unos 12 min", "unas 2,5 h". null si nadie lo ha medido: no se promete un tiempo inventado. */
export function costLabel(profile: AnalysisProfile, seconds: number): string | null {
  const rate = profile.cost.minutes_per_minute
  if (rate === null) return null
  const minutes = (rate * seconds) / 60
  return minutes < 1 ? t('biblioteca.coste_menos') : minutes < 90 ? t('biblioteca.coste_min', { n: Math.round(minutes) }) : t('biblioteca.coste_h', { n: fmtNumber(minutes / 60) })
}

export function AnalysisLauncher({ tracked }: { tracked: boolean }) {
  const { match, asset } = useSetup()
  const hardware = useQuery({ queryKey: ['hardware'], queryFn: api.hardware, staleTime: 60_000 })
  const [chosen, setChosen] = useState<string>()
  const [replace, setReplace] = useState(false)
  const hasPlay = match.segments.some((s) => s.kind === 'play' && s.asset_id === asset?.id && isLive(s))
  const [scope, setScope] = useState<Scope>(hasPlay ? 'play' : 'all')
  const now = useFrame((s) => (scope === 'here' ? s.t : 0))
  const start = useMatchAction((b: Parameters<typeof api.startAnalysis>[1]) => api.startAnalysis(asset!.id, b), () => toast(t('biblioteca.analisis_en_marcha')))
  const job = relevantJobs(match.jobs).find((j) => j.kind === 'tracking' && j.asset_id === asset?.id)
  if (!asset) return null
  if (job) return <JobRow job={job} />

  const profiles = hardware.data?.profiles ?? []
  const profile = profiles.find((p) => p.id === chosen) ?? defaultProfile(profiles)
  const range = analysisRange(scope, match.segments, asset.id, asset.duration_s ?? 0, now)
  const cost = profile && costLabel(profile, range.t_end - range.t_start)
  return (
    <details className="cfg-details" open={!tracked || undefined}>
      <summary>{t(tracked ? 'biblioteca.analisis_repetir' : 'biblioteca.analisis_titulo')}</summary>
      <p className="small muted">{t('biblioteca.analisis_texto')}</p>
      {hardware.isPending ? <Loading height={60} /> : hardware.isError ? <ErrorBox error={hardware.error} onRetry={() => void hardware.refetch()} /> : !profile ? <p className="small">{t('biblioteca.analisis_sin_perfiles')}</p> : (
        <>
          <fieldset className="lib-radio">
            <legend className="sr-only">{t('biblioteca.analisis_perfil')}</legend>
            {profiles.map((p) => (
              <label key={p.id} className={p.available ? undefined : 'off'}>
                <input type="radio" name="profile" disabled={!p.available} checked={p.id === profile.id} onChange={() => setChosen(p.id)} />
                <span><strong>{p.label}{p.recommended && <> <Chip outline>{t('biblioteca.perfil_recomendado')}</Chip></>}</strong><span className="small muted">{p.available ? p.description : p.unavailable_reason ?? t('comun.no_disponible')}</span></span>
              </label>
            ))}
          </fieldset>
          <ModelsDownload hardware={hardware.data} />
          <ColorsHint match={match} />
          <Field label={t('biblioteca.analisis_que')}>
            {(f) => (
              <Select {...f} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
                {hasPlay && <option value="play">{t('biblioteca.analisis_play')}</option>}
                <option value="all">{t('biblioteca.analisis_all')}</option>
                <option value="here">{t('biblioteca.analisis_here')}</option>
              </Select>
            )}
          </Field>
          <p className="small">
            {t('biblioteca.analisis_rango', { desde: fmtTime(range.t_start), hasta: fmtTime(range.t_end) })}{' '}
            {cost ? t('biblioteca.analisis_coste', { tiempo: cost, donde: profile.cost.measured_on ?? t('biblioteca.este_equipo') }) : t('biblioteca.analisis_sin_medir')}
          </p>
          {tracked && <ReplaceConfirmed assetId={asset.id} checked={replace} onChange={setReplace} />}
          <Button disabled={!profile.available} busy={start.isPending} onClick={() => start.mutate({ kind: 'tracking', profile: profile.id, ...range, ...(tracked && replace && { replace_confirmed: true }) })}>{t('biblioteca.analisis_empezar')}</Button>
          <p className="xs muted">{t('biblioteca.analisis_mientras')}</p>
        </>
      )}
    </details>
  )
}
