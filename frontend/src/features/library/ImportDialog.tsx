import { FileVideo, FolderInput, Upload as UploadIcon, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import { keys, refresh, refreshMatch } from '@/api/queries'
import type { Id, Match } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, ErrorBox, Field, Input, Modal, Notice, Segmented, toast } from '@/ui'
import { fmtBytes, seasonOf } from './format'
import { defaultFormat, draftPayload, emptyDraft, MatchFields, type MatchDraft } from './MatchFields'
import { changeDirs } from './importDirs'
import { suggestTitle } from './title'
import { enqueueUploads, strange, type Missing } from './uploads'
import { ACCEPT, isVideoFile, useFileDrop } from './useFileDrop'
import './library.css'

interface Picked { file: File; label: string }
interface Props {
  projectId: Id
  /** Archivos soltados o elegidos antes de abrir. */
  initial: File[]
  /** Con partido, solo añade vídeo a ese partido. */
  match?: Pick<Match, 'id' | 'title'> | null
  /** Vídeo que se trae de vuelta: si llega otro archivo, se avisa. */
  missing?: Missing
  onClose: () => void
  onImported: (matchId: Id) => void
}
const byName = (a: Picked, b: Picked) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true })

export function ImportDialog({ projectId, initial, match, missing, onClose, onImported }: Props) {
  const [picked, setPicked] = useState<Picked[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const [mode, setMode] = useState<'files' | 'path'>('files')
  const [path, setPath] = useState('')
  const [storage, setStorage] = useState<'copied' | 'linked'>('copied')
  const [draft, setDraft] = useState<MatchDraft>(emptyDraft)
  const [titleTouched, setTitleTouched] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const suggestedDate = useRef('')
  const formId = useId()
  const teams = useQuery({ queryKey: keys.teams(projectId), queryFn: () => api.teams(projectId), enabled: !match }).data

  const change = (p: Partial<MatchDraft>) => setDraft((d) => ({ ...d, ...p }))
  const add = (files: File[]) => {
    const good = files.filter(isVideoFile)
    setSkipped(files.filter((f) => !isVideoFile(f)).map((f) => f.name))
    setPicked((old) => [...old, ...good.filter((f) => !old.some((o) => o.file.name === f.name && o.file.size === f.size)).map((file) => ({ file, label: '' }))].sort(byName))
  }
  useEffect(() => { if (initial.length) add(initial) }, [initial])
  useFileDrop((files) => { setMode('files'); add(files) })

  // Mientras no se hayan escrito a mano, el título y la fecha sugeridos siguen al primer archivo.
  const source = mode === 'files' ? picked[0]?.file.name : path.trim()
  useEffect(() => {
    if (match || titleTouched) return
    const s = source ? suggestTitle(source, draft.kind) : { title: '', date: null }
    const before = suggestedDate.current, date = s.date ?? ''
    suggestedDate.current = date
    setDraft((d) => ({ ...d, title: s.title, ...(d.date === before && { date, season: d.season === seasonOf(before) ? seasonOf(date) : d.season }) }))
  }, [source, draft.kind, titleTouched, match])

  const noTitle = !match && !draft.title.trim()
  const noVideo = mode === 'files' ? picked.length === 0 : !path.trim()

  async function submit() {
    setShowErrors(true)
    if (noTitle || noVideo) return
    setBusy(true)
    setError(null)
    let created: Id | null = null
    try {
      const names = draft.kind === 'match' ? { home_team_name: draft.home.trim() || undefined, away_team_name: draft.away.trim() || undefined } : {}
      if (!match) created = (await api.createMatch({ project_id: projectId, ...draftPayload(draft), ...names })).id
      const matchId = match?.id ?? created!
      if (mode === 'files') enqueueUploads(matchId, picked, missing)
      else {
        const why = strange(await api.importFromPath(matchId, { path: path.trim(), storage }), missing)
        if (why) toast(why, { tone: 'warn', ms: 12_000 })
      }
      refreshMatch(matchId)
      refresh(['jobs'], ['teams'], ['tags'])
      onImported(matchId)
    } catch (e) {
      // Si la ruta no sirve, no dejamos un partido vacío detrás: se corrige y se vuelve a intentar.
      if (created) await api.deleteMatch(created).catch(() => undefined)
      setError(e)
      setBusy(false)
    }
  }

  /** Carpeta que falta por permitir, si el servidor sabe cuál es. */
  const blocked = error instanceof ApiError && error.code === 'ruta_no_permitida' ? (error.detail as { suggested?: string | null } | null)?.suggested : null
  async function allow(dir: string) {
    setBusy(true)
    try { await changeDirs((own) => [...own, dir]) } catch (e) { setError(e); setBusy(false); return }
    await submit()
  }

  return (
    <Modal open wide title={match ? t('biblioteca.importar_a', { titulo: match.title }) : t('biblioteca.importar_titulo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={formId} busy={busy}>{t(match ? 'biblioteca.importar_anadir' : 'biblioteca.importar_crear')}</Button></>}>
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
                    {(picked.length > 1 || match) && (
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
            <fieldset className="lib-radio">
              <legend className="sr-only">{t('biblioteca.ruta_que_hacer')}</legend>
              {(['copied', 'linked'] as const).map((v) => (
                <label key={v}><input type="radio" name="storage" checked={storage === v} onChange={() => setStorage(v)} />
                  <span><strong>{t(`biblioteca.ruta_${v}`)}</strong><span className="small muted">{t(`biblioteca.ruta_${v}_ayuda`)}</span></span></label>
              ))}
            </fieldset>
          </div>
        )}

        {!match && (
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
        {error !== null && !blocked && <ErrorBox error={error} />}
        {mode === 'path' && storage === 'linked' && <Notice><FolderInput size={14} aria-hidden /> {t('biblioteca.ruta_linked_aviso')}</Notice>}
      </form>
    </Modal>
  )
}
