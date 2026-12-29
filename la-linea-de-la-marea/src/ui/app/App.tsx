import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Session } from '../../game/session.ts'
import { makeReplay, type ReplayFile } from '../../persistence/format.ts'
import { Library } from '../../persistence/library.ts'
import { localStorageStore } from '../../persistence/storage.ts'
import { BUILT_IN } from '../../scenarios/campaign.ts'
import { Desk } from '../desk/Desk.tsx'
import { EditorScreen } from '../editor/EditorScreen.tsx'
import { FreeScreen } from '../free/FreeScreen.tsx'
import { ArchiveScreen } from '../replay/ArchiveScreen.tsx'
import { ReplayScreen } from '../replay/ReplayScreen.tsx'
import { setSound } from '../sound.ts'
import { Campaign } from './Campaign.tsx'
import { AppContext, type App as Api, type Place } from './context.ts'
import { Help, PauseMenu, Settings } from './dialogs.tsx'
import { Portada } from './Portada.tsx'
import { Result, type Finished } from './Result.tsx'

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
const watchMotion = (fn: () => void) => { query?.addEventListener('change', fn); return () => query?.removeEventListener('change', fn) }

export function App() {
  const lib = useMemo(() => new Library(localStorageStore(), { missions: BUILT_IN }), [])
  const [prefs, setLocalPrefs] = useState(() => lib.preferences())
  const systemStill = useSyncExternalStore(watchMotion, () => query?.matches ?? false)
  const still = prefs.reducedMotion === 'si' || (prefs.reducedMotion === 'auto' && systemStill)
  const [place, setPlace] = useState<Place>({ at: 'portada' })
  const [session, setSession] = useState<Session | null>(null)
  const [finished, setFinished] = useState<Finished | null>(null)
  const [replay, setReplay] = useState<ReplayFile | null>(null)
  /** Turno por el que va la repetición, para volver a él desde una rama. */
  const replayTurn = useRef(0)
  const [dialog, setDialog] = useState<'menu' | 'ajustes' | 'ayuda' | null>(null)
  const [tutorial, setTutorial] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const draft = useRef<string>(undefined)
  const closed = useRef<Session | null>(null)
  /** Cada partida abierta estrena mesa: así no hereda la selección ni los avisos de la anterior. */
  const serial = useRef(0)

  useEffect(() => { setSound(prefs.sound) }, [prefs.sound])
  useEffect(() => {
    document.documentElement.classList.toggle('letra-grande', prefs.largeText)
    document.documentElement.classList.toggle('quieto', still)
  }, [prefs.largeText, still])

  // El botón de atrás del navegador recorre las pantallas.
  const alive = useRef({ session, finished, replay })
  alive.current = { session, finished, replay }
  useEffect(() => {
    history.replaceState({ at: 'portada' }, '')
    const back = (e: PopStateEvent) => {
      const p = (e.state ?? { at: 'portada' }) as Place, live = alive.current
      const lost = (p.at === 'mesa' && (!live.session || live.session.state.phase === 'terminada')) || (p.at === 'resultado' && !live.finished) || (p.at === 'repeticion' && !live.replay)
      setDialog(null)
      setPlace(lost ? { at: 'portada' } : p)
    }
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  const go = useCallback((p: Place, replace = false) => {
    history[replace ? 'replaceState' : 'pushState'](p, '')
    setDialog(null)
    setPlace(p)
    scrollTo(0, 0)
  }, [])

  const setPrefs = useCallback<Api['setPrefs']>(change => {
    setLocalPrefs(p => ({ ...p, ...change }))
    const r = lib.setPreferences(change)
    if (!r.ok) setNotice(r.message)
  }, [lib])

  const open = useCallback((s: Session, replace: boolean) => {
    // Se guarda al resolver cada turno, antes de animarlo: cerrar la pestaña a mitad no pierde nada.
    let saved = s.history.length
    if (s.mode !== 'editor') s.subscribe(() => {
      if (s.history.length === saved) return
      saved = s.history.length
      const r = lib.saveGame(s)
      setNotice(r.ok ? null : r.message)
    })
    closed.current = null
    serial.current++
    setSession(s)
    setFinished(null)
    setTutorial(!lib.preferences().tutorialDone && !!s.source.tutorial && s.state.turn === 0)
    go({ at: 'mesa' }, replace)
  }, [lib, go])
  const play = useCallback((s: Session) => { draft.current = undefined; open(s, false) }, [open])

  const finish = useCallback(() => {
    if (!session || closed.current === session) return
    closed.current = session
    const record = lib.recordResult(session)
    if (session.mode !== 'editor') {
      const kept = lib.saveReplay(makeReplay(session, session.scenario.name))
      if (!kept.ok) setNotice(kept.message)
      else if (kept.dropped.length) setNotice('El archivo de repeticiones estaba lleno y se ha borrado la más antigua.')
      lib.clearGame(session.mode)
    }
    setFinished({ session, record, draft: draft.current })
    go({ at: 'resultado' }, true)
  }, [session, lib, go])

  const api = useMemo<Api>(() => ({
    lib, prefs, setPrefs, still, go, play,
    watch: (file, turn = 0) => { replayTurn.current = turn; setReplay(file); go({ at: 'repeticion' }) },
    test: (scenario, id) => { draft.current = id; open(new Session({ scenario, mode: 'editor', difficulty: 'guardia' }), false) },
    say: setNotice, openSettings: () => setDialog('ajustes'), openHelp: () => setDialog('ayuda'),
  }), [lib, prefs, setPrefs, still, go, play, open])

  useEffect(() => { if (!notice || place.at === 'mesa') return; const t = setTimeout(() => setNotice(null), 6000); return () => clearTimeout(t) }, [notice, place])

  const screen = () => {
    switch (place.at) {
      case 'mesa': return session && (
        <Desk key={serial.current} session={session} tutorial={tutorial} onTutorialEnd={() => { setTutorial(false); setPrefs({ tutorialDone: true }) }}
          prefs={{ still, rain: !prefs.reducedEffects && !still, instant: prefs.autoAdvanceSkip || still, sound: prefs.sound }} notice={notice}
          onMenu={() => setDialog('menu')} onFinished={finish} onToggleSound={() => setPrefs({ sound: !prefs.sound })} />
      )
      case 'resultado': return finished && <Result finished={finished} />
      case 'campana': return <Campaign key={String(place.puzzles)} mission={place.mission} puzzles={place.puzzles} />
      case 'libre': return <FreeScreen key={place.code} code={place.code} />
      case 'archivo': return <ArchiveScreen />
      case 'repeticion': return replay && <ReplayScreen key={replay.savedAt} file={replay} turn={replayTurn.current} onTurn={n => { replayTurn.current = n }} />
      case 'editor': return <EditorScreen key={place.draft} draft={place.draft} />
      default: return <Portada />
    }
  }
  return (
    <AppContext value={api}>
      {screen()}
      {dialog === 'menu' && session && <PauseMenu session={session} draft={draft.current} onClose={() => setDialog(null)} onTutorial={session.source.tutorial ? () => setTutorial(true) : null} />}
      {dialog === 'ajustes' && <Settings onClose={() => setDialog(null)} />}
      {dialog === 'ayuda' && <Help onClose={() => setDialog(null)} />}
      {place.at !== 'mesa' && <div className="tostada" role="status" aria-live="polite">{notice && <p>{notice}</p>}</div>}
    </AppContext>
  )
}
