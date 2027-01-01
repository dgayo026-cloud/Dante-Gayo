/** Traer un calendario de un archivo. Primero se mira sin guardar nada: qué entra, qué cambia, qué falta por decir y qué fila no vale. */
import { useMutation, useQuery } from '@tanstack/react-query'
import { Download, FileUp, FlaskConical } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { api } from '@/api/client'
import { refreshCatalog } from '@/api/queries'
import type { CatalogDefaults, CatalogPreview, CatalogRow, CatalogStats } from '@/api/types'
import { decode } from '@/features/editor/ImportEvents'
import { fmtDate } from '@/features/library/format'
import { es, t, tn, type TextKey } from '@/i18n'
import { Button, ErrorBox, Field, Input, Loading, Modal, Notice, Select, Status, toastError, type Tone } from '@/ui'
import './catalog.css'
import { badLink, KINDS, matchdayText, whenText } from './labels'
import { OutLink, Synthetic } from './Provenance'
import { useSources } from './Sources'

type Key = keyof CatalogDefaults
interface Picked { filename: string; content: string }
const CHOICES = { branch: { options: ['mixt', 'femeni'], prefix: 'rama' }, discipline: { options: ['F11', 'F7', 'F5', 'sala', 'platja'], prefix: 'disciplina' }, competition_kind: { options: KINDS, prefix: 'tipo' } } as const
/** Lo que casi ningún archivo trae, pero ayuda a filtrar. Nunca se exige. */
const OPTIONAL: Key[] = ['competition_kind', 'branch', 'discipline', 'category', 'division', 'reference_url', 'permission_note']
const ROW_TONE: Record<CatalogRow['status'], Tone> = { new: 'info', updated: 'warn', unchanged: 'idle', error: 'bad' }
const FIRST: CatalogRow['status'][] = ['error', 'updated', 'new', 'unchanged']
const SHOWN = 100
/** Clave de una fuente nueva, a partir de su nombre. */
const keyOf = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const tidy = (d: CatalogDefaults): CatalogDefaults => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v?.trim()]).filter(([, v]) => v))

export function ImportCatalogDialog({ onClose, onDone }: { onClose: () => void; /** Cierra y enseña lo que ha entrado. */ onDone: (groups: CatalogPreview['groups']) => void }) {
  const [file, setFile] = useState<Picked | null>(null)
  const [draft, setDraft] = useState<CatalogDefaults>({})
  const [defaults, setDefaults] = useState<CatalogDefaults>({})
  /** Lo que se ha pedido se sigue viendo una vez contestado, para poder corregirlo. */
  const [asked, setAsked] = useState<Key[]>([])
  const formId = useId()
  const start = (f: Picked) => { setFile(f); setDraft({}); setDefaults({}); setAsked([]); save.reset() }
  const check = useQuery({
    queryKey: ['catalog-preview', file, defaults], queryFn: () => api.previewCatalog({ ...file!, defaults }), enabled: !!file, gcTime: 0, staleTime: Infinity, retry: false,
    placeholderData: (old, before) => (before?.queryKey[1] === file ? old : undefined),
  })
  const save = useMutation({ mutationFn: (skip_invalid: boolean) => api.importCatalog({ ...file!, defaults, skip_invalid }), onSuccess: refreshCatalog })
  const sample = useMutation({ mutationFn: api.catalogSample, onSuccess: start, onError: toastError })
  const p = check.data, needs = p?.needs
  useEffect(() => { if (needs) setAsked((old) => [...new Set([...old, ...needs])]) }, [needs])

  const pick = async (f: File | undefined) => { if (f) start({ filename: f.name, content: decode(await f.arrayBuffer()) }) }
  const dirty = JSON.stringify(tidy(draft)) !== JSON.stringify(defaults)
  const incomplete = !!needs?.length || dirty, valid = p ? p.stats.new + p.stats.updated + p.stats.unchanged : 0
  /** Con errores solo se ofrece lo que sí vale, y el botón lo dice. */
  const broken = !!p?.errors.length
  const ready = !!p && !check.isError && !check.isFetching && !incomplete

  if (save.data) {
    return (
      <Modal open title={t('calendario.importar_hecho')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cerrar')}</Button><Button variant="primary" onClick={() => onDone(p?.groups ?? [])}>{t('calendario.ver_importado')}</Button></>}>
        <p><Status tone="good">{save.data.already_imported ? t('calendario.ya_importado') : <strong>{save.data.source.name}</strong>}</Status></p>
        <Counts stats={save.data.stats} />
        {save.data.stats.skipped > 0 && <Notice tone="warn">{tn('calendario.filas_fuera', save.data.stats.skipped)}</Notice>}
        <p className="small muted">{t('calendario.importar_siguiente')}</p>
      </Modal>
    )
  }
  return (
    <Modal open wide title={t('calendario.importar')} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('comun.cancelar')}</Button>
      {file && (incomplete && p ? <Button variant="primary" type="submit" form={formId} busy={check.isFetching}>{t('calendario.comprobar')}</Button>
        : <Button variant="primary" busy={save.isPending} disabled={!ready || p.already_imported || !valid} onClick={() => save.mutate(broken)}>{p?.already_imported ? t('calendario.nada_que_importar') : !valid ? t('biblioteca.importar_crear') : tn(broken ? 'calendario.importar_validas' : 'calendario.importar_n', valid)}</Button>)}
    </>}>
      <p className="small muted">{t('calendario.importar_ayuda')}</p>
      <div className="row wrap">
        <label className="btn cal-file"><FileUp size={16} aria-hidden /><span className="truncate">{file?.filename ?? t('calendario.elegir_archivo')}</span>
          <input type="file" className="sr-only" data-testid="calendario" accept=".csv,.json,.ics,text/csv,application/json,text/calendar" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} /></label>
        {!file && <Button icon={<FlaskConical size={16} />} busy={sample.isPending} onClick={() => sample.mutate()}>{t('calendario.probar_ejemplo')}</Button>}
      </div>
      {!file && <>
        <p className="small">{t('calendario.ics_ayuda')} <OutLink href="https://www.fcf.cat/ca/competicio">fcf.cat</OutLink></p>
        <p className="small cal-from"><span>{t('calendario.plantilla')}</span><a className="cal-out" href={api.catalogSampleUrl('blank')} download>{t('calendario.plantilla_descargar')}<Download size={13} aria-hidden /></a></p>
        <p className="small muted cal-from"><span>{t('calendario.ejemplo_columnas')}</span><a className="cal-out" href={api.catalogSampleUrl('csv')} download>CSV<Download size={13} aria-hidden /></a><a className="cal-out" href={api.catalogSampleUrl('json')} download>JSON<Download size={13} aria-hidden /></a></p>
      </>}
      {file && check.isError && <><ErrorBox error={check.error} onRetry={() => void check.refetch()} /><p className="small muted">{t('calendario.nada_guardado')}</p></>}
      {file && check.isPending && <Loading height={120} label={t('calendario.comprobando')} />}
      {p && (
        <form id={formId} className="col" noValidate onSubmit={(e) => { e.preventDefault(); if (!badLink(draft.reference_url ?? '')) setDefaults(tidy(draft)) }}>
          {asked.length > 0 && <fieldset className="cal-needs"><legend>{t('calendario.faltan_datos')}</legend><p className="small muted">{t('calendario.faltan_datos_ayuda')}</p><Fields keys={asked} missing={Object.keys(defaults).length ? needs ?? [] : []} draft={draft} onChange={(x) => setDraft((d) => ({ ...d, ...x }))} /></fieldset>}
          <details className="lib-more"><summary>{t('calendario.mas_datos')}</summary><p className="small muted cal-under">{t('calendario.mas_datos_ayuda')}</p><Fields keys={OPTIONAL.filter((k) => !asked.includes(k))} missing={[]} draft={draft} onChange={(x) => setDraft((d) => ({ ...d, ...x }))} /></details>
        </form>
      )}
      {p && !check.isError && <Preview p={p} />}
      {save.isError && <><ErrorBox error={save.error} /><p className="small muted">{t('calendario.nada_guardado')}</p></>}
    </Modal>
  )
}

function Fields({ keys, missing, draft, onChange }: { keys: Key[]; missing: Key[]; draft: CatalogDefaults; onChange: (x: CatalogDefaults) => void }) {
  const known = useSources().data?.filter((s) => !s.is_synthetic) ?? []
  // La clave de la fuente no se escribe: se elige una que ya está o sale del nombre de la nueva.
  const names = keys.includes('provider') || keys.includes('provider_name')
  const existing = known.find((s) => s.provider === draft.provider)
  /** Se ha comprobado y sigue sin estar. */
  const lacks = (k: Key) => (missing.includes(k) && !draft[k]?.trim() ? t('calendario.falta') : null)
  return (
    <div className="lib-fields">
      {names && known.length > 0 && (
        <Field label={t('calendario.d_provider')} hint={t('calendario.d_provider_ayuda')}>{(p) => (
          <Select {...p} value={existing?.provider ?? ''} onChange={(e) => { const s = known.find((x) => x.provider === e.target.value); onChange(s ? { provider: s.provider, provider_name: s.name } : { provider: '', provider_name: '' }) }}>
            <option value="">{t('calendario.fuente_nueva')}</option>{known.map((s) => <option key={s.id} value={s.provider}>{s.name}</option>)}
          </Select>
        )}</Field>
      )}
      {names && !existing && <Field label={t('calendario.d_provider_name')} hint={t('calendario.d_provider_name_ayuda')} error={lacks('provider_name') ?? lacks('provider')}>{(p) => <Input {...p} maxLength={80} value={draft.provider_name ?? ''} onChange={(e) => onChange({ provider_name: e.target.value, provider: keyOf(e.target.value) })} />}</Field>}
      {keys.filter((k) => k !== 'provider' && k !== 'provider_name').map((k) => {
        const choice = k in CHOICES ? CHOICES[k as keyof typeof CHOICES] : null, hint = `calendario.d_${k}_ayuda` as TextKey
        return (
          <Field key={k} label={t(`calendario.d_${k as Exclude<Key, 'provider'>}`)} hint={hint in es ? t(hint) : undefined} error={k === 'reference_url' && badLink(draft[k] ?? '') ? t('calendario.enlace_mal') : lacks(k)}>
            {(p) => choice ? (
              <Select {...p} value={draft[k] ?? ''} onChange={(e) => onChange({ [k]: e.target.value })}><option value="">{t('biblioteca.sin_indicar')}</option>{choice.options.map((o) => <option key={o} value={o}>{t(`calendario.${choice.prefix}_${o}` as TextKey)}</option>)}</Select>
            ) : <Input {...p} type={k === 'consulted_at' ? 'date' : 'text'} maxLength={k === 'permission_note' ? 500 : 200} value={draft[k] ?? ''} onChange={(e) => onChange({ [k]: e.target.value })} />}
          </Field>
        )
      })}
    </div>
  )
}

function Counts({ stats: s }: { stats: CatalogStats }) {
  const parts = [s.new && tn('calendario.st_nuevos', s.new), s.updated && tn('calendario.st_cambian', s.updated), s.unchanged && tn('calendario.st_iguales', s.unchanged), s.missing && tn('calendario.st_faltan', s.missing)].filter(Boolean)
  return <p role="status"><strong>{parts.join(' · ') || t('calendario.st_nada')}</strong></p>
}

function Preview({ p }: { p: CatalogPreview }) {
  const rows = p.rows.toSorted((a, b) => FIRST.indexOf(a.status) - FIRST.indexOf(b.status) || a.row - b.row).slice(0, SHOWN)
  return (
    <div className="col">
      <div className="col cal-tight">
        <p className="row wrap"><strong>{p.source.name || p.source.provider}</strong>{p.is_synthetic && <Synthetic />}<span className="small muted">{t(p.source.known ? 'calendario.fuente_conocida' : 'calendario.fuente_primera')}</span></p>
        {p.consulted_at && <p className="small muted">{t('calendario.foto', { version: p.version || t('calendario.sin_version'), fecha: fmtDate(p.consulted_at) })}</p>}
        <Counts stats={p.stats} />
        {p.groups.length > 0 && <ul className="small muted cal-errors">{p.groups.map((g, i) => <li key={i}>{[g.competition, g.group, g.season].filter(Boolean).join(' · ')}: {tn('calendario.n_equipos', g.n_entries)}, {tn('calendario.n_encuentros', g.n_fixtures)}</li>)}</ul>}
      </div>
      {p.already_imported && <Notice>{t('calendario.ya_importado')}</Notice>}
      {p.stats.missing > 0 && <Notice tone="warn">{tn('calendario.st_faltan_ayuda', p.stats.missing)}</Notice>}
      {p.dropped_columns.length > 0 && <Notice>{t('calendario.columnas_fuera', { columnas: p.dropped_columns.join(', ') })}</Notice>}
      {p.errors.length > 0 && <Notice tone="bad"><strong>{tn('calendario.errores', p.errors.length)}</strong> {t('calendario.errores_ayuda')}<Rows rows={p.errors} /></Notice>}
      {p.warnings.length > 0 && <Notice tone="warn"><strong>{tn('calendario.avisos', p.warnings.length)}</strong><Rows rows={p.warnings} /></Notice>}
      {rows.length > 0 && (
        <div className="cal-scroll" tabIndex={0} role="region" aria-label={t('calendario.vista_previa')}>
          <table className="table cal-table">
            <thead><tr><th className="right">{t('calendario.c_fila')}</th><th>{t('calendario.c_que_pasa')}</th><th>{t('calendario.c_encuentro')}</th><th>{t('calendario.jornada')}</th><th>{t('calendario.c_cuando')}</th><th>{t('calendario.c_oficial')}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.row}>
                <td className="right num">{r.row}</td><td><Status tone={ROW_TONE[r.status]}>{t(`calendario.fila_${r.status}`)}</Status></td>
                <td className="cal-main">{r.home || '–'} – {r.away || '–'}{r.changes.map((c) => <span key={c.field} className="xs muted cal-block">{t('calendario.cambio', { campo: fieldName(c.field), antes: changed(c.field, c.before), ahora: changed(c.field, c.after) })}</span>)}</td>
                <td className="num">{matchdayText(r.matchday) || '–'}</td><td className="num">{whenText(r)}</td><td>{t(`calendario.oficial_${r.fixture_status}`)}{r.score && <strong className="num cal-score"> {r.score}</strong>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {p.rows.length > SHOWN && <p className="small muted">{t('calendario.primeras_filas', { n: SHOWN, total: p.rows.length })}</p>}
    </div>
  )
}
const fieldName = (field: string) => { const key = `calendario.campo_${field}`; return key in es ? t(key as TextKey) : field }
function changed(field: string, value: string | null): string {
  if (value === null) return t('calendario.nada')
  const status = `calendario.oficial_${value}`
  return field === 'status' && status in es ? t(status as TextKey) : field === 'date' ? fmtDate(value) : value
}
const Rows = ({ rows }: { rows: CatalogPreview['errors'] }) => <ul className="cal-errors">{rows.map((x, i) => <li key={i}>{x.row !== null && <span className="num">{t('editor.importar_fila', { n: x.row })} </span>}{x.message}</li>)}</ul>
