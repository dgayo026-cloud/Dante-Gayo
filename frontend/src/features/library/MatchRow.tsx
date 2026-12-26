import { Clapperboard, FilePlus2, Pencil, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Link } from 'react-router'
import type { Job, Match } from '@/api/types'
import { JobRow } from '@/features/jobs/JobRow'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Chip, cx, Status, type Tone } from '@/ui'
import { fmtDate } from './format'
import { UploadRow } from './UploadRow'
import type { Upload } from './uploads'

const TONES: Record<Match['status'], Tone> = { pending: 'idle', processing: 'busy', to_review: 'warn', ready: 'good', error: 'bad' }

/** Lo siguiente que toca hacer con un partido, según lo que ya tiene. */
export function nextStep(m: Match): { to: string; label: string } | null {
  if (m.n_assets === 0) return null
  if (m.n_open_reviews > 0) return { to: 'revision', label: tn('biblioteca.seguir_revisar', m.n_open_reviews) }
  if (m.n_events === 0) return m.main_player_id ? { to: 'editor', label: t('biblioteca.seguir_etiquetar') } : { to: 'configurar', label: t('biblioteca.seguir_configurar') }
  return { to: 'editor', label: t(m.status === 'ready' ? 'biblioteca.seguir_abrir' : 'biblioteca.seguir_analizar') }
}

/** "Local 2 – 1 Visitante", con lo que se sepa. Sin marcador no se inventa un 0-0. */
export function scoreLine(m: Match): string {
  const { home_team_name: h, away_team_name: a, score_home: sh, score_away: sa } = m
  if (!h && !a && sh === null && sa === null) return ''
  const names = [h ?? t('biblioteca.campo_home'), a ?? t('biblioteca.campo_away')]
  return sh !== null && sa !== null ? `${names[0]} ${sh} – ${sa} ${names[1]}` : `${names[0]} – ${names[1]}`
}

export interface RowActions { onEdit: (m: Match) => void; onAddVideo: (m: Match) => void; onDelete: (m: Match) => void }

export function MatchRow({ match: m, jobs, uploads, featured, onEdit, onAddVideo, onDelete }: { match: Match; jobs: Job[]; uploads: Upload[]; featured?: boolean } & RowActions) {
  const next = nextStep(m)
  const base = `/partido/${m.id}`
  const facts = [fmtDate(m.date), scoreLine(m), m.competition, m.season && t('biblioteca.temporada_corta', { t: m.season })].filter(Boolean)
  const working = jobs.length > 0 || uploads.length > 0
  return (
    <li className={cx('lib-row', featured && 'featured')}>
      <Link to={`${base}/${next?.to ?? 'configurar'}`} className="lib-poster" tabIndex={-1} aria-hidden>
        {m.poster_url ? <img src={m.poster_url} alt="" loading="lazy" /> : <Clapperboard size={26} />}
        {m.duration_s !== null && <span className="num lib-duration">{fmtTime(m.duration_s)}</span>}
      </Link>
      <div className="lib-main">
        <div className="lib-title">
          <h3><Link to={`${base}/${next?.to ?? 'configurar'}`}>{m.title}</Link></h3>
          {m.origin === 'synthetic' && <Chip outline title={t('biblioteca.sintetico_ayuda')}>{t('biblioteca.sintetico')}</Chip>}
          {m.kind !== 'match' && <Chip>{t(`biblioteca.tipo_${m.kind}`)}</Chip>}
        </div>
        {facts.length > 0 && <p className="small lib-facts">{facts.map((f, i) => <span key={i}>{f}</span>)}</p>}
        <p className="small muted">
          {m.main_player_name ? t('biblioteca.siguiendo_a', { nombre: m.main_player_name }) : t('biblioteca.sin_jugador')}
          {m.n_events > 0 && ` · ${tn('biblioteca.jugadas', m.n_events)}`}
        </p>
        <div className="row wrap">
          <Status tone={TONES[m.status]}>{t(`biblioteca.estado_${m.status}`)}</Status>
          {m.status_detail && !working && <span className="small muted">{m.status_detail}</span>}
          {m.tags.map((x) => <Chip key={x} outline>{x}</Chip>)}
        </div>
        {working && <div className="lib-work">{uploads.map((u) => <UploadRow key={u.id} upload={u} />)}{jobs.map((j) => <JobRow key={j.id} job={j} />)}</div>}
      </div>
      <div className="lib-actions">
        {next ? <Link className={cx('btn', featured && 'primary')} to={`${base}/${next.to}`}>{next.label}</Link>
          : uploads.length === 0 && <Button variant={featured ? 'primary' : undefined} onClick={() => onAddVideo(m)}>{t('biblioteca.anadir_video')}</Button>}
        <div className="row lib-icons">
          <Link className="btn ghost icon" to={`${base}/configurar`} aria-label={t('biblioteca.configurar_partido', { titulo: m.title })} title={t('comun.tab_configurar')}><SlidersHorizontal size={16} aria-hidden /></Link>
          {m.n_assets > 0 && <Button variant="ghost" icon={<FilePlus2 size={16} />} aria-label={t('biblioteca.anadir_otro_video', { titulo: m.title })} onClick={() => onAddVideo(m)} />}
          <Button variant="ghost" icon={<Pencil size={16} />} aria-label={t('biblioteca.editar_partido', { titulo: m.title })} onClick={() => onEdit(m)} />
          <Button variant="ghost" icon={<Trash2 size={16} />} aria-label={t('biblioteca.borrar_partido', { titulo: m.title })} onClick={() => onDelete(m)} />
        </div>
      </div>
    </li>
  )
}
