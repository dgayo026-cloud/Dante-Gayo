import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Session } from '../../game/session.ts'
import { sessionFromSave, type ReplayFile, type SaveFile } from '../../persistence/format.ts'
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
import { Elsewhere, Help, PauseMenu, Settings, type Kept } from './dialogs.tsx'
import { Portada } from './Portada.tsx'
import { Result, type Finished } from './Result.tsx'

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
const watchMotion = (fn: () => void) => { query?.addEventListener('change', fn); return () => query?.removeEventListener('change', fn) }

export function App() {
  const lib = useMemo(() => { const l = new Library(localStorageStore(), { missions: BUILT_IN }); l.settlePending(); return l }, [])
  const [prefs, setLocalPrefs] = useState(() => lib.preferences())
  const systemStill = useSyncExternalStore(watchMotion, () => query?.matches ?? false)
  const still = prefs.reducedMotion === 'si' || (prefs.reducedMotion === 'auto' && systemStill)
  const [place, setPlace] = useState<Place>({ at: 'portada' })
  const [session, setSession] = useState<Session | null>(null)
  /** Informes ya vistos, por partida: volver de una práctica tiene que enseñar el de la partida original. */
  const results = useRef(new Map<number, Finished>())
  /** Hasta qué turno está guardada la partida abierta y, si el último guardado falló, por qué. */
  const [kept, setKept] = useState<Kept>({ turn: 0, error: null })
  const [elsewhere, setElsewhere] = useState<SaveFile | null>(null)
  const [replay, setReplay] = useState<ReplayFile | null>(null)
  /** Turno por el que va la repetición, para volver a él desde una rama. */
  const replayTurn = useRef(0)
  const [dialog, setDialog] = useState<'menu' | 'ajustes' | 'ayuda' | null>(null)
  const [tutorial, setTutorial] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const draft = useRef<string>(undefined)
  /** Cada partida abierta estrena mesa: así no hereda la selección ni los avisos de la anterior. */
  const serial = useRef(0)

  useEffect(() => { setSound(prefs.sound) }, [prefs.sound])
  useEffect(() => {
    document.documentElement.classList.toggle('letra-grande', prefs.largeText)
    document.documentElement.classList.toggle('quieto', still)
  }, [prefs.largeText, still])

  // El botón de atrás del navegador recorre las pantallas.
  const alive = useRef({ session, replay })
  alive.current = { session, replay }
  useEffect(() => {
    history.replaceState({ at: 'portada' }, '')
    const back = (e: PopStateEvent) => {
      const p = (e.state ?? { at: 'portada' }) as Place, live = alive.current
      const over = p.at === 'mesa' && live.session?.state.phase === 'terminada' && results.current.has(serial.current)
      const lost = (p.at === 'mesa' && !live.session) || (p.at === 'resultado' && !results.current.has(p.n)) || (p.at === 'repeticion' && !live.replay)
      setDialog(null)
      setPlace(over ? { at: 'resultado', n: serial.current } : lost ? { at: 'portada' } : p)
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

  /** Guarda el turno recién resuelto. Al terminar, cierra la partida: marca, progreso y repetición. */
  const keep = useCallback((s: Session, n: number) => {
    if (s.state.phase === 'terminada') {
      const { record, replay: saved } = lib.settle(s)
      results.current.set(n, { session: s, record, draft: draft.current })
      if (saved?.ok === false) setNotice(saved.message)
      else if (saved?.dropped.length) setNotice('El archivo de repeticiones estaba lleno y se ha borrado la más antigua.')
      return
    }
    if (s.mode === 'editor') return
    const r = lib.saveGame(s)
    setKept(k => ({ turn: r.ok ? s.state.turn : k.turn, error: r.ok ? null : r.message }))
    setNotice(r.ok ? null : r.message)
    if (!r.ok && r.reason === 'otra-pestana') { const there = lib.loadGame(s.mode); if (there.status === 'ok') setElsewhere(there.file) }
  }, [lib])

  const open = useCallback((s: Session, replace: boolean) => {
    // Se guarda al resolver cada turno, antes de animarlo: cerrar la pestaña a mitad no pierde nada.
    let turns = s.history.length
    const n = ++serial.current
    s.subscribe(() => { if (s.history.length !== turns) { turns = s.history.length; keep(s, n) } })
    setKept({ turn: s.mode !== 'editor' && lib.claim(s) ? s.state.turn : 0, error: null })
    setSession(s)
    setNotice(null)
    setTutorial(!lib.preferences().tutorialDone && !!s.source.tutorial && s.state.turn === 0)
    go({ at: 'mesa' }, replace)
  }, [lib, go, keep])
  const play = useCallback((s: Session) => { draft.current = undefined; open(s, false) }, [open])

  const finish = useCallback(() => {
    if (!session) return
    // Una partida que ya venía terminada no ha pasado por ningún guardado.
    if (!results.current.has(serial.current)) keep(session, serial.current)
    go({ at: 'resultado', n: serial.current }, true)
  }, [session, go, keep])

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
      case 'resultado': { const finished = results.current.get(place.n); return finished && <Result key={place.n} finished={finished} /> }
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
      {dialog === 'menu' && session && <PauseMenu session={session} kept={kept} draft={draft.current} onClose={() => setDialog(null)} onTutorial={session.source.tutorial ? () => setTutorial(true) : null} />}
      {elsewhere && session && <Elsewhere session={session} there={elsewhere} onClose={() => setElsewhere(null)}
        onMine={() => { lib.claim(session); setElsewhere(null); keep(session, serial.current) }} onTheirs={() => { setElsewhere(null); open(sessionFromSave(elsewhere), true) }} />}
      {dialog === 'ajustes' && <Settings onClose={() => setDialog(null)} />}
      {dialog === 'ayuda' && <Help onClose={() => setDialog(null)} />}
      {place.at !== 'mesa' && <div className="tostada" role="status" aria-live="polite">{notice && <p>{notice}</p>}</div>}
    </AppContext>
  )
}
