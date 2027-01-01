import { CalendarDays, FileVideo, FolderInput, Upload as UploadIcon, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import { keys, refresh, refreshCatalog, refreshMatch } from '@/api/queries'
import type { Fixture, Id, Match } from '@/api/types'
import { FixtureCard } from '@/features/catalog/FixtureFacts'
import { FixturePicker, Suggestions } from '@/features/catalog/FixturePicker'
import { badLink } from '@/features/catalog/labels'
import { emptyRecording, InspectionView, RecordingFields } from '@/features/catalog/Recording'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Field, Input, Loading, Modal, Notice, Segmented, Select, toast } from '@/ui'
import { fmtBytes, seasonOf } from './format'
import { defaultFormat, draftPayload, emptyDraft, MatchFields, type MatchDraft } from './MatchFields'
import { changeDirs } from './importDirs'
import { suggestTitle } from './title'
import { enqueueUploads, strange, type Missing, type Picked } from './uploads'
import { ACCEPT, isVideoFile, useFileDrop } from './useFileDrop'
import './library.css'

interface Props {
  projectId: Id
  /** Archivos soltados o elegidos antes de abrir. */
  initial: File[]
  /** Con partido, solo añade vídeo a ese partido. */
  match?: Pick<Match, 'id' | 'title'> | null
  /** Encuentro del calendario ya elegido. Si tiene partido, el vídeo va a ese. */
  fixture?: Fixture | null
  /** Vídeo que se trae de vuelta: si llega otro archivo, se avisa. */
  missing?: Missing
  onClose: () => void
  onImported: (matchId: Id) => void
}
const byName = (a: Picked, b: Picked) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true })

export function ImportDialog({ projectId, initial, match, fixture: given, missing, onClose, onImported }: Props) {
  const [picked, setPicked] = useState<Picked[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const [mode, setMode] = useState<'files' | 'path'>('files')
  const [path, setPath] = useState('')
  const [storage, setStorage] = useState<'copied' | 'linked'>('copied')
  const [draft, setDraft] = useState<MatchDraft>(emptyDraft)
  const [recording, setRecording] = useState(emptyRecording)
  const [fixture, setFixture] = useState<Fixture | null>(given ?? null)
  const [picking, setPicking] = useState(false)
  const [ownSide, setOwnSide] = useState<MatchDraft['own_side']>('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const suggestedDate = useRef('')
  const formId = useId()
  const teams = useQuery({ queryKey: keys.teams(projectId), queryFn: () => api.teams(projectId), enabled: !match }).data
  /** Partido que ya existe y al que va el vídeo: el que se abrió o el que tiene ese encuentro. */
  const target = match?.id ?? fixture?.match_id ?? null
  const existing = useQuery({ queryKey: keys.match(target ?? ''), queryFn: () => api.match(target!), enabled: !!target }).data

  const change = (p: Partial<MatchDraft>) => setDraft((d) => ({ ...d, ...p }))
  const add = (files: File[]) => {
    const good = files.filter(isVideoFile)
    setSkipped(files.filter((f) => !isVideoFile(f)).map((f) => f.name))
    setPicked((old) => [...old, ...good.filter((f) => !old.some((o) => o.file.name === f.name && o.file.size === f.size)).map((file) => ({ file, label: '' }))].sort(byName))
  }
  useEffect(() => { if (initial.length) add(initial) }, [initial])
  useFileDrop((files) => { setMode('files'); setPicking(false); add(files) })

  // Mientras no se hayan escrito a mano, el título y la fecha sugeridos siguen al primer archivo.
  const source = mode === 'files' ? picked[0]?.file.name : path.trim()
  useEffect(() => {
    if (match || titleTouched) return
    const s = source ? suggestTitle(source, draft.kind) : { title: '', date: null }
    const before = suggestedDate.current, date = s.date ?? ''
    suggestedDate.current = date
    setDraft((d) => ({ ...d, title: s.title, ...(d.date === before && { date, season: d.season === seasonOf(before) ? seasonOf(date) : d.season }) }))
  }, [source, draft.kind, titleTouched, match])

  // El archivo se mira cuando se deja de escribir su ruta, sin importar nada todavía.
  const [settled, setSettled] = useState('')
  useEffect(() => { const id = setTimeout(() => setSettled(path.trim()), 500); return () => clearTimeout(id) }, [path])
  const looks = mode === 'path' && settled === path.trim() && isVideoFile({ name: settled, type: '' })
  const inspection = useQuery({ queryKey: ['inspect', settled], queryFn: () => api.inspectPath(settled), enabled: looks, retry: false })

  const byHand = !match && !fixture
  const noTitle = byHand && !draft.title.trim()
  const noVideo = mode === 'files' ? picked.length === 0 : !path.trim()
  const link = recording.recorded_with === 'veo' ? recording.link.trim() : ''

  /** El partido al que va el vídeo. `created`: lo acaba de crear esta importación. */
  async function destination(): Promise<{ id: Id; created: boolean }> {
    if (target) {
      if (link) await api.updateMatch(target, { reference_url: link })
      return { id: target, created: false }
    }
    if (fixture) {
      const m = await api.matchFromFixture(fixture.id, { project_id: projectId, own_side: ownSide || null, reference_url: link || undefined })
      // Otra ventana pudo crearlo entretanto: si ya tiene algo dentro, no es de esta importación.
      return { id: m.id, created: m.n_assets === 0 && m.n_events === 0 && m.participations.length === 0 }
    }
    const names = draft.kind === 'match' ? { home_team_name: draft.home.trim() || undefined, away_team_name: draft.away.trim() || undefined } : {}
    return { id: (await api.createMatch({ project_id: projectId, ...draftPayload(draft), reference_url: link, ...names })).id, created: true }
  }

  async function submit() {
    setShowErrors(true)
    if (noTitle || noVideo || badLink(link)) return
    setBusy(true)
    setError(null)
    let created: Id | null = null
    try {
      const to = await destination()
      if (to.created) created = to.id
      const about = { recorded_with: recording.recorded_with || undefined, material: recording.material || undefined }
      if (mode === 'files') enqueueUploads(to.id, picked.map((p) => ({ ...p, ...about })), missing)
      else {
        const why = strange(await api.importFromPath(to.id, { path: path.trim(), storage, ...about }), missing)
        if (why) toast(why, { tone: 'warn', ms: 12_000 })
      }
      refreshMatch(to.id)
      refresh(['jobs'], ['teams'], ['tags'])
      if (fixture) refreshCatalog()
      onImported(to.id)
    } catch (e) {
      // Si la ruta no sirve, no dejamos un partido vacío detrás: se corrige y se vuelve a intentar. Uno que ya existía no se toca.
      if (created) await api.deleteMatch(created).catch(() => undefined)
      setError(e)
      setBusy(false)
    }
  }

  /** Carpeta que falta por permitir, si el servidor sabe cuál es. */
  const refused = error ?? (looks ? inspection.error : null)
  const blocked = refused instanceof ApiError && refused.code === 'ruta_no_permitida' ? (refused.detail as { suggested?: string | null } | null)?.suggested : null
  async function allow(dir: string) {
    setBusy(true)
    try { await changeDirs((own) => [...own, dir]) } catch (e) { setError(e); setBusy(false); return }
    if (error !== null) return submit()
    setBusy(false)
    void inspection.refetch()
  }
  // Al volver de elegir el partido, el foco va a su botón: los dos diálogos son distintos y el de este se perdió al abrir el otro.
  const [returned, setReturned] = useState(false), back = () => { setPicking(false); setReturned(true) }
  const choose = (f: Fixture | null) => { setFixture(f); back(); setError(null) }
  const nobodyOwn = !!fixture && !target && !!teams && ![fixture.home, fixture.away].some((s) => teams.some((x) => x.id === s.team_id && x.is_own))
  const adding = !!target

  const title = match ? t('biblioteca.importar_a', { titulo: match.title }) : t('biblioteca.importar_titulo')
  if (picking) {
    return (
      <Modal key="elegir" open wide title={t('calendario.elegir_partido')} onClose={back} footer={<Button onClick={back}>{t('comun.volver')}</Button>}>
        <FixturePicker projectId={projectId} onPick={choose} />
      </Modal>
    )
  }
  return (
    <Modal key="importar" open wide title={title} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={formId} busy={busy}>{t(adding ? 'biblioteca.importar_anadir' : 'biblioteca.importar_crear')}</Button></>}>
      <form id={formId} className="col" noValidate onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <Segmented label={t('biblioteca.importar_origen')} value={mode} onChange={setMode} options={[
          { value: 'files', label: t('biblioteca.importar_elegir') }, { value: 'path', label: t('biblioteca.importar_ruta') }]} />

        {mode === 'files' ? (
          <div className="col">
            {picked.length > 0 && (
              <ul className="lib-files">
                {picked.map((p, i) => (
                  <li key={p.file.name + p.file.size}>
                    <FileVideo size={18} aria-hidden />
                    <span className="grow truncate" title={p.file.name}>{p.file.name}</span>
                    <span className="num small muted">{fmtBytes(p.file.size)}</span>
                    {(picked.length > 1 || adding) && (
                      <Input className="lib-file-label" value={p.label} placeholder={t('biblioteca.video_etiqueta_ejemplo')} aria-label={t('biblioteca.video_etiqueta', { nombre: p.file.name })}
                        onChange={(e) => setPicked((l) => l.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />
                    )}
                    <Button size="sm" variant="ghost" icon={<X size={15} />} aria-label={t('biblioteca.video_quitar', { nombre: p.file.name })} onClick={() => setPicked((l) => l.filter((_, k) => k !== i))} />
                  </li>
                ))}
              </ul>
            )}
            {picked.length > 1 && <p className="small muted">{tn('biblioteca.importar_varios', picked.length)}</p>}
            <input ref={input} type="file" accept={ACCEPT} multiple hidden data-testid="archivo" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
            <div className="row wrap">
              <Button icon={<UploadIcon size={16} />} onClick={() => input.current?.click()}>{t(picked.length ? 'biblioteca.importar_otro' : 'biblioteca.importar_boton')}</Button>
              {!picked.length && <span className="small muted">{t('biblioteca.importar_soltar')}</span>}
            </div>
            {skipped.length > 0 && <Notice tone="warn">{t('biblioteca.importar_no_video', { nombres: skipped.join(', ') })}</Notice>}
            {showErrors && noVideo && <span className="small lib-error" role="alert">{t('biblioteca.importar_falta_video')}</span>}
          </div>
        ) : (
          <div className="col">
            <Field label={t('biblioteca.ruta')} hint={t('biblioteca.ruta_ayuda')} error={showErrors && noVideo ? t('biblioteca.ruta_falta') : null}>
              {(p) => <Input {...p} value={path} spellCheck={false} placeholder={t('biblioteca.ruta_ejemplo')} onChange={(e) => { setPath(e.target.value); setError(null) }} />}
            </Field>
            {blocked && <div role="alert"><Notice tone="warn"><p className="lib-dir">{t('biblioteca.ruta_permitir', { carpeta: blocked })}</p><Button size="sm" busy={busy} onClick={() => void allow(blocked)}>{t('biblioteca.ruta_permitir_boton')}</Button></Notice></div>}
            {looks && (inspection.data ? <InspectionView data={inspection.data} /> : inspection.isFetching && <Loading height={60} label={t('calendario.inspeccionando')} />)}
            <fieldset className="lib-radio">
              <legend className="sr-only">{t('biblioteca.ruta_que_hacer')}</legend>
              {(['copied', 'linked'] as const).map((v) => (
                <label key={v}><input type="radio" name="storage" checked={storage === v} onChange={() => setStorage(v)} />
                  <span><strong>{t(`biblioteca.ruta_${v}`)}</strong><span className="small muted">{t(`biblioteca.ruta_${v}_ayuda`)}</span></span></label>
              ))}
            </fieldset>
          </div>
        )}

        {fixture ? <FixtureCard fixture={fixture} actions={<><Button size="sm" data-focus={returned || undefined} onClick={() => setPicking(true)}>{t('calendario.cambiar')}</Button><Button size="sm" variant="ghost" onClick={() => choose(null)}>{t('calendario.sin_calendario')}</Button></>} />
          : byHand && draft.kind === 'match' && (
            <div className="col">
              <div className="row wrap"><Button icon={<CalendarDays size={16} />} data-focus={returned || undefined} onClick={() => setPicking(true)}>{t('calendario.elegir_partido')}</Button><span className="small muted">{t('calendario.elegir_partido_ayuda')}</span></div>
              {source && <Suggestions projectId={projectId} filename={source.split(/[\\/]/).pop()!} onPick={choose} />}
            </div>
          )}
        {fixture?.match_id && <Notice>{existing ? tn('calendario.se_anade_a', existing.assets.length, { titulo: existing.title }) : t('calendario.se_anade')}</Notice>}
        {nobodyOwn && (
          <Field label={t('biblioteca.campo_own_side')} hint={t('calendario.ninguno_tuyo')}>
            {(p) => (
              <Select {...p} value={ownSide} onChange={(e) => setOwnSide(e.target.value as MatchDraft['own_side'])}>
                <option value="">{t('biblioteca.sin_indicar')}</option><option value="home">{t('biblioteca.campo_home')}: {fixture.home.name}</option><option value="away">{t('biblioteca.campo_away')}: {fixture.away.name}</option>
              </Select>
            )}
          </Field>
        )}
        {!missing && <RecordingFields value={recording} onChange={(p) => setRecording((r) => ({ ...r, ...p }))} linkHint={existing?.reference_url ? t('calendario.enlace_cambia') : undefined} />}

        {byHand && (
          <>
            <Field label={t('biblioteca.campo_title')} error={showErrors && noTitle ? t('biblioteca.titulo_falta') : null}>
              {(p) => <Input {...p} value={draft.title} required maxLength={200} onChange={(e) => { setTitleTouched(true); change({ title: e.target.value }) }} />}
            </Field>
            <Segmented label={t('biblioteca.campo_kind')} value={draft.kind} onChange={(kind) => change({ kind, format: defaultFormat(kind) })}
              options={(['match', 'training', 'free'] as const).map((k) => ({ value: k, label: t(`biblioteca.tipo_${k}`), title: t(`biblioteca.tipo_${k}_ayuda`) }))} />
            <details className="lib-more">
              <summary>{t('biblioteca.importar_mas')}</summary>
              <MatchFields draft={draft} onChange={change} teams={teams ?? []} />
            </details>
          </>
        )}
        {refused !== null && !blocked && <ErrorBox error={refused} />}
        {mode === 'path' && storage === 'linked' && <Notice><FolderInput size={14} aria-hidden /> {t('biblioteca.ruta_linked_aviso')}</Notice>}
      </form>
    </Modal>
  )
}
