/** Una frase con su prueba: las jugadas, clips o métricas de los que sale. La usan los informes y las respuestas. */
import { CirclePlay, CircleDashed, Eye, ThumbsUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Id, Ref, Statement } from '@/api/types'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { wantedOf } from '@/features/evidence/chain'
import { t, tn } from '@/i18n'
import { cx } from '@/ui'
import './reports.css'

/** Una frase neutra no lleva marca: el icono señala lo que hay que mirar de otra manera. */
const TONES = {
  neutral: null, positive: { icon: ThumbsUp, key: 'informes.tono_positive' }, review: { icon: Eye, key: 'informes.tono_review' }, missing: { icon: CircleDashed, key: 'informes.tono_missing' },
} as const

export const evidenceCount = (refs: Ref[]) => { const w = wantedOf(refs); return w.event_ids.length + w.clip_ids.length + w.sequences.length }

export function RefLinks({ refs, title, onEvidence, matchId, hideMatches }: { refs: Ref[]; title: string; onEvidence: (r: EvidenceRequest) => void; matchId?: Id; hideMatches?: boolean }) {
  const n = evidenceCount(refs)
  const only = n === 1 ? refs.find((r) => r.kind === 'event' || r.kind === 'clip' || r.kind === 'sequence') : null
  const metrics = refs.filter((r) => r.kind === 'metric')
  const matches = hideMatches || n > 0 ? [] : refs.filter((r) => r.kind === 'match')
  return (
    <span className="ref-links">
      {n > 0 && <button type="button" className="ref-btn" onClick={() => onEvidence({ title, refs })}><CirclePlay size={14} aria-hidden />{only ? only.label : tn('informes.ver_jugadas', n)}</button>}
      {metrics.map((r) => { const id = r.match_id ?? matchId; return id && <Link key={r.id + id} className="ref-btn" to={`/partido/${id}/datos?metrica=${r.id}`}>{r.label}</Link> })}
      {matches.map((r) => <Link key={r.id} className="ref-btn" to={`/partido/${r.id}/editor`}>{t('informes.abrir_partido', { titulo: r.label })}</Link>)}
    </span>
  )
}

export function StatementLine({ statement: s, text = s.text, onEvidence, matchId, hideMatches, hideRefs, className, children }: {
  statement: Statement
  /** Texto cambiado por la persona. */
  text?: string
  onEvidence: (r: EvidenceRequest) => void; matchId?: Id; hideMatches?: boolean; className?: string; children?: ReactNode
  /** La frase siguiente sale de lo mismo y ya lo enlaza. */
  hideRefs?: boolean
}) {
  const tone = TONES[s.tone]
  return (
    <div className={cx('stm', s.tone, className)}>
      {tone && <span className="stm-tone" title={t(tone.key)}><tone.icon size={16} aria-hidden /><span className="sr-only">{t(tone.key)}: </span></span>}
      <div className="grow"><p>{text}</p>{!hideRefs && <RefLinks refs={s.refs} title={text} onEvidence={onEvidence} matchId={matchId} hideMatches={hideMatches} />}</div>
      {children}
    </div>
  )
}
