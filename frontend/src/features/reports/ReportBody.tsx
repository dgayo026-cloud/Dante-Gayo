/** El informe en pantalla. Cada frase enlaza a su vídeo; en modo edición se puede redactar de otra forma u ocultar. */
import { useQuery } from '@tanstack/react-query'
import { Eye, EyeOff, Pencil, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useFormats } from '@/api/queries'
import type { Id, MetricValue, Report, ReportSection } from '@/api/types'
import { clipsByIds } from '@/features/evidence/chain'
import type { EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { shown } from '@/features/pitch/coords'
import { PointLegend, Points } from '@/features/pitch/layers'
import { Pitch } from '@/features/pitch/Pitch'
import { Figure } from '@/features/stats/MetricTable'
import { MetricStatusTag } from '@/features/stats/MetricStatusTag'
import { capital, commonText, fmtCoverage, fmtRate, fmtRatio } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button, cx, Loading, Notice, Textarea } from '@/ui'
import { hiddenOf, isEdited, sectionKey, setText, statementKey, textOf, toggleHidden, type Edits } from './edits'
import { StatementLine } from './StatementLine'
import './reports.css'

export interface ReportBodyProps { report: Report; editing: boolean; onEdits: (e: Edits) => void; onEvidence: (r: EvidenceRequest) => void }

export function ReportBody(p: ReportBodyProps) {
  const { report } = p
  return (
    <div className="rp-body">
      {report.content.sections.map((s) => <Section key={s.id} {...p} section={s} />)}
      {report.content.pitch && report.content.pitch.points.length > 0 && <Passes {...p} />}
    </div>
  )
}

function Section({ report, editing, onEdits, onEvidence, section: s }: ReportBodyProps & { section: ReportSection }) {
  const { edits } = report, hidden = hiddenOf(edits), key = sectionKey(s.id)
  const one = report.match_ids.length === 1 ? report.match_ids[0] : undefined
  const statements = (s.statements ?? []).filter((x) => editing || !hidden.has(statementKey(x.id)))
  if (hidden.has(key) && !editing) return null
  const computed = s.text ?? '', note = textOf(edits, key, computed)
  return (
    <SectionShell title={s.title} hidden={hidden.has(key)} editing={editing} onToggle={() => onEdits(toggleHidden(edits, key))}>
      {(note || editing) && <Editable text={note} computed={computed} edited={isEdited(edits, key)} editing={editing} label={t(computed ? 'informes.texto_de' : 'informes.nota_de', { x: s.title })} onSave={(text) => onEdits(setText(edits, key, text, computed))}>{note ? <p className="rp-note">{note}</p> : <p className="small muted">{t('informes.anadir_nota')}</p>}</Editable>}
      {s.rows && <dl className="rp-rows">{s.rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.label === t('analisis.posicion') ? capital(r.value) : r.value}</dd></div>)}</dl>}
      {s.metrics && <MetricLines metrics={s.metrics} matchId={one} onEvidence={onEvidence} />}
      {statements.length > 0 && <div className="rp-lines">{statements.map((x) => {
        const k = statementKey(x.id), text = textOf(edits, k, x.text), off = hidden.has(k), changed = (report.params.review_edits as string[] | undefined)?.includes(k)
        return (
          <div key={x.id} className={cx('rp-line', off && 'off')}>
            <Editable text={text} computed={x.text} edited={isEdited(edits, k)} editing={editing && !off} label={text} onSave={(v) => onEdits(setText(edits, k, v, x.text))}
              extra={editing && <Button size="sm" variant="ghost" icon={off ? <EyeOff size={15} /> : <Eye size={15} />} aria-label={`${t(off ? 'informes.mostrar_frase' : 'informes.ocultar_frase')}: ${text}`} title={t(off ? 'informes.mostrar_frase' : 'informes.ocultar_frase')} aria-pressed={off} onClick={() => onEdits(toggleHidden(edits, k))} />}>
              <StatementLine statement={x} text={text} onEvidence={onEvidence} matchId={one} />
            </Editable>
            {changed && isEdited(edits, k) && <Notice tone="warn">{t('informes.texto_viejo', { texto: x.text })}</Notice>}
          </div>
        )
      })}</div>}
      {s.kind === 'clips' && s.clip_ids && <Clips ids={s.clip_ids} onEvidence={onEvidence} title={s.title} />}
    </SectionShell>
  )
}

function SectionShell({ title, hidden, editing, onToggle, children }: { title: string; hidden: boolean; editing: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={cx('rp-section', hidden && 'off')}>
      <header className="row"><h2>{title}</h2><span className="grow" />{editing && <Button size="sm" variant="ghost" icon={hidden ? <EyeOff size={15} /> : <Eye size={15} />} onClick={onToggle}>{t(hidden ? 'informes.mostrar_apartado' : 'informes.ocultar_apartado')}</Button>}</header>
      {!hidden && children}
    </section>
  )
}

function Editable({ text, computed, edited, editing, label, onSave, extra, children }: { text: string; computed: string; edited: boolean; editing: boolean; label: string; onSave: (t: string) => void; extra?: ReactNode; children: ReactNode }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft !== null && editing) return (
    <form className="rp-edit" onSubmit={(e) => { e.preventDefault(); onSave(draft); setDraft(null) }}>
      <Textarea autoFocus rows={Math.max(2, Math.ceil(draft.length / 80))} aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null) }} />
      <div className="row wrap"><Button size="sm" type="submit" variant="primary">{t('comun.guardar')}</Button><Button size="sm" onClick={() => setDraft(null)}>{t('comun.cancelar')}</Button>{computed && <span className="xs muted">{t('informes.volver_original_ayuda')}</span>}</div>
    </form>
  )
  return (
    <div className="rp-editable">
      <div className="grow">{children}{edited && <span className="xs muted no-print">{t('informes.texto_editado')}</span>}</div>
      {editing && <span className="rp-tools">
        {edited && <Button size="sm" variant="ghost" icon={<Undo2 size={15} />} aria-label={t('informes.volver_original')} title={t('informes.volver_original')} onClick={() => onSave('')} />}
        <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={t('informes.editar_x', { x: label })} title={t('comun.editar')} onClick={() => setDraft(text)} />
      </span>}
      {extra}
    </div>
  )
}

function MetricLines({ metrics, matchId, onEvidence }: { metrics: MetricValue[]; matchId?: Id; onEvidence: (r: EvidenceRequest) => void }) {
  // Con qué minutos se hacen las tasas es lo mismo para casi todas: se dice una vez, debajo.
  const rate = commonText(metrics.flatMap((m) => (m.rate?.value != null && m.rate.label) || []))
  return (<>
    <table className="table rp-metrics">
      <thead className="sr-only"><tr><th>{t('analisis.col_metrica')}</th><th>{t('analisis.col_valor')}</th><th>{t('analisis.col_de')}</th><th>{t('analisis.col_estado')}</th></tr></thead>
      <tbody>{metrics.map((m) => (
        <tr key={m.id}>
          <th scope="row">{matchId ? <Link to={`/partido/${matchId}/datos?metrica=${m.id}`}>{m.name}</Link> : m.name}</th>
          <td className="right"><Figure metric={m} onEvidence={onEvidence} /></td>
          <td className="num small">{[fmtRatio(m), fmtRate(m.rate, rate)].filter(Boolean).join(' · ')}</td>
          <td className="small"><MetricStatusTag status={m.status} /><span className="xs muted rp-why">{m.reason ?? fmtCoverage(m.coverage)}</span></td>
        </tr>
      ))}</tbody>
    </table>
    {rate && <p className="xs muted">{t('analisis.comparar_tasas', { texto: rate })}</p>}
  </>)
}

function Clips({ ids, title, onEvidence }: { ids: Id[]; title: string; onEvidence: (r: EvidenceRequest) => void }) {
  const q = useQuery({ queryKey: ['evidence', 'clips', ids], queryFn: () => clipsByIds(ids) })
  if (!q.data) return <Loading height={60} />
  const lost = ids.length - q.data.length
  return (
    <>
      <ul className="rp-clips">{q.data.map((c) => <li key={c.id}><button type="button" className="ref-btn" onClick={() => onEvidence({ title: c.title, clip_ids: [c.id] })}><span className="num">{c.clock.label}</span> {c.title}</button>{c.comment && <span className="small muted"> {c.comment}</span>}</li>)}</ul>
      {q.data.length > 1 && <Button size="sm" className="no-print" onClick={() => onEvidence({ title, clip_ids: ids })}>{t('informes.ver_seguidos')}</Button>}
      {lost > 0 && <p className="xs muted">{tn('informes.clips_borrados', lost)}</p>}
    </>
  )
}

function Passes({ report, editing, onEdits, onEvidence }: ReportBodyProps) {
  const data = report.content.pitch!, format = useFormats().data?.find((f) => f.id === data.format)
  const dims = { length: data.field_length_m, width: data.field_width_m }, points = data.points.map((p) => shown(p, dims, false))
  const hidden = hiddenOf(report.edits).has(sectionKey('pitch'))
  if (hidden && !editing) return null
  return (
    <SectionShell title={t('informes.mapa_pases')} hidden={hidden} editing={editing} onToggle={() => onEdits(toggleHidden(report.edits, sectionKey('pitch')))}>
      <div className="rp-pitch"><Pitch dims={dims} format={format} attack={data.normalized ? 'right' : null} label={t('informes.mapa_pases')}><Points points={points} dims={dims} active={null} /></Pitch></div>
      <PointLegend points={points} />
      <p className="xs muted">{t('informes.mapa_pases_nota', { n: points.length, total: data.n_total })}</p>
      <Button size="sm" className="no-print" onClick={() => onEvidence({ title: t('informes.mapa_pases'), event_ids: points.map((p) => p.event_id) })}>{tn('informes.ver_jugadas', points.length)}</Button>
    </SectionShell>
  )
}
