import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { CLASSES, compile, initialPeople } from '../../engine/index.ts'
import { Session } from '../../game/session.ts'
import { sessionFromSave } from '../../persistence/format.ts'
import type { Library } from '../../persistence/library.ts'
import {
  cleanSeed, configCode, dailySeed, FREE_DIFFICULTIES, FREE_SIZES, MAX_SEED, parseConfigCode,
  type FreeConfig, type FreeDifficulty, type FreeSize, type Generated,
} from '../../scenarios/generator.ts'
import { turns } from '../../text/es.ts'
import { StillMap } from '../app/Backdrop.tsx'
import { useApp } from '../app/context.ts'
import { Signals } from '../app/Signals.tsx'
import { Button, cx } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { configOf, lastConfig, mapKey, randomSeed, signed, useFreeMap } from './maps.ts'
import './free.css'

/** Lo que se espera a que se deje de escribir antes de generar. */
const TYPING = 350
/** El reto de cada fecha es el mismo mapa para todo el mundo. */
const DAILY = { size: 'mediano', difficulty: 'dura' } as const

/** Turno libre: mapas generados a partir de una semilla. */
export function FreeScreen({ code }: { code?: string }) {
  const { lib, go, play } = useApp()
  const [active] = useState(() => { const g = lib.loadGame('libre'); return g.status === 'ok' ? g.file : null })
  const activeConfig = active && configOf(active.scenario)
  const [given] = useState(() => (code ? parseConfigCode(code) : null))
  const [{ config, delay }, setDraft] = useState<{ config: FreeConfig; delay: number }>(() => ({
    config: (given?.ok ? given.config : null) ?? lastConfig() ?? activeConfig ?? { seed: randomSeed(), size: 'mediano', difficulty: 'tranquila' }, delay: 0,
  }))
  const choose = (change: Partial<FreeConfig>, wait = 0) => setDraft(d => ({ config: { ...d.config, ...change }, delay: wait }))
  const { shown, ready } = useFreeMap(config, delay)
  const empty = !cleanSeed(config.seed), map = shown?.map ?? null, resumes = active && activeConfig && mapKey(activeConfig) === mapKey(config) ? active : null
  const another = () => choose({ seed: randomSeed() })

  return (
    <div className="campana turno-libre">
      <div className={cx('libre-plano', !ready && 'espera')}>
        {map && <StillMap scenario={map.scenario} />}
        {!ready && !empty && <p className="indicacion"><Icon name="reloj" size={14} />Generando el mapa…</p>}
      </div>
      <p className="vh" role="status">{empty ? '' : !ready ? 'Generando el mapa' : map ? `Mapa listo: ${map.scenario.name}` : 'No se ha podido generar el mapa'}</p>

      <section className="recorrido" aria-label="Elegir mapa">
        <header className="fila"><Button kind="suave" icon="atras" onClick={() => go({ at: 'portada' })}>Portada</Button></header>
        <h1>Turno libre</h1>
        <SeedField seed={config.seed} onType={seed => choose({ seed }, TYPING)} onCode={choose} onAnother={another} />
        <Segment legend="Tamaño" options={FREE_SIZES} value={config.size} onChange={(size: FreeSize) => choose({ size })} />
        <Segment legend="Dificultad" options={FREE_DIFFICULTIES} value={config.difficulty} onChange={(difficulty: FreeDifficulty) => choose({ difficulty })} />
      </section>

      <section className="encargo" aria-label={map && ready ? map.scenario.name : 'Mapa'} aria-busy={!ready && !empty}>
        {empty ? <><h2>Falta la semilla</h2><p>Escribe cualquier palabra o saca una al azar. La misma semilla da siempre el mismo mapa.</p><div className="fila libre-acciones"><Button kind="principal" icon="dado" onClick={another}>Sacar una semilla</Button></div></>
          : ready && !map ? <><h2>No se ha podido generar el mapa</h2><p>El generador ha fallado con la semilla «{config.seed}». Prueba con otra.</p><div className="fila libre-acciones"><Button kind="principal" icon="dado" onClick={another}>Probar otra semilla</Button></div></>
            : map ? <Summary map={map} config={config} lib={lib} ready={ready} turn={resumes ? resumes.state.turn + 1 : null} onAnother={another}
              onResume={() => resumes && play(sessionFromSave(resumes))} onStart={() => play(new Session({ scenario: signed(map.scenario, config), mode: 'libre', difficulty: 'guardia' }))} />
              : <><h2>Buscando un mapa</h2><p>Antes de enseñarlo se simula una partida, para comprobar que se puede ganar.</p></>}
        {active && !resumes && (
          <div className="libre-pendiente">
            <p>Tienes a medias {active.scenario.name}{activeConfig && `, semilla «${activeConfig.seed}»`}, en el turno {active.state.turn + 1} de {active.scenario.turns}. Si juegas aquí, se sustituye al avanzar el primer turno.</p>
            <Button icon="jugar" onClick={() => play(sessionFromSave(active))}>Continuar esa partida</Button>
          </div>
        )}
      </section>

      <section className="libre-mas" aria-label="Más mapas">
        <Daily seed={config.seed} onChoose={seed => choose({ seed, ...DAILY })} />
        <OpenCode first={given && !given.ok ? { text: code!, error: given.error } : null} onOpen={choose} />
        <Recent lib={lib} onChoose={choose} />
      </section>
    </div>
  )
}

function Segment<K extends string>({ legend, options, value, onChange }: { legend: string; options: Record<K, { name: string; text: string }>; value: K; onChange: (k: K) => void }) {
  return (
    <div>
      <fieldset className="segmento"><legend>{legend}</legend>
        {(Object.keys(options) as K[]).map(k => <label key={k} className={cx(k === value && 'elegida')}><input type="radio" name={legend} className="vh" checked={k === value} onChange={() => onChange(k)} />{options[k].name}</label>)}
      </fieldset>
      <p className="menor">{options[value].text}</p>
    </div>
  )
}

function SeedField({ seed, onType, onCode, onAnother }: { seed: string; onType: (seed: string) => void; onCode: (c: FreeConfig) => void; onAnother: () => void }) {
  const id = useId()
  return (
    <div className="libre-campo">
      <label htmlFor={id}>Semilla</label>
      <div>
        <input id={id} type="text" value={seed} maxLength={MAX_SEED} autoComplete="off" spellCheck={false} onChange={e => onType(e.target.value)}
          onPaste={e => { const read = parseConfigCode(e.clipboardData.getData('text')); if (read.ok) { e.preventDefault(); onCode(read.config) } }} />
        <Button icon="dado" onClick={onAnother}>Sacar otra</Button>
      </div>
    </div>
  )
}

const plural = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : [])
const join = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list.at(-1)}` : list[0] ?? 'Ninguno')

function facts({ scenario: s, rejected }: Generated) {
  const refuges = s.stations.filter(x => x.refuge), late = s.events.filter(e => e.type === 'personas')
  const sum = (list: typeof late) => list.reduce((n, e) => n + (e.type === 'personas' ? e.n : 0), 0)
  const reasons = new Map<string, number>()
  for (const why of rejected) { const cause = why.split(';')[0]!; reasons.set(cause, (reasons.get(cause) ?? 0) + 1) }
  return {
    rejected: [...reasons].sort((a, b) => b[1] - a[1]),
    people: initialPeople(compile(s)) + sum(late.filter(e => (e.chance ?? 100) >= 100)), maybe: sum(late.filter(e => (e.chance ?? 100) < 100)),
    refuges: refuges.length, room: refuges.reduce((n, x) => n + x.refuge!.capacity, 0),
    means: join([...plural(s.gates.length, 'compuerta', 'compuertas'), ...plural(s.pumps.length, 'bomba', 'bombas'), ...plural(s.feeders.length, 'cesión de corriente', 'cesiones de corriente')]),
  }
}

function Summary({ map, config, lib, ready, turn, onStart, onResume, onAnother }: {
  map: Generated; config: FreeConfig; lib: Library; ready: boolean
  /** Turno por el que va la partida guardada de este mapa, si la hay. */
  turn: number | null
  onStart: () => void; onResume: () => void; onAnother: () => void
}) {
  const s = map.scenario, f = useMemo(() => facts(map), [map]), best = lib.best(s.id, 'guardia', 'libre')
  const lead = turn === null && !map.fallback
  return (
    <>
      <div className={cx('libre-resumen', !ready && 'espera')}>
        <h2>{s.name}</h2>
        {map.fallback ? <p className="libre-respaldo"><Icon name="aviso" size={15} />Con la semilla «{config.seed}» no ha salido ningún mapa equilibrado, y se han probado {map.attempts}. Este es el de respaldo, siempre el mismo.</p> : <p>{s.tagline}</p>}
        <dl className="datos">
          <div><dt>Objetivo</dt><dd>{s.objective} de {f.people} a salvo{f.maybe > 0 && <small> (y quizá {f.maybe} más)</small>}</dd></div>
          <div><dt>Plazo</dt><dd>{turns(s.turns)}, desde las {s.clock}</dd></div>
          <div><dt>Refugios</dt><dd>{f.refuges}, con {f.room} plazas</dd></div>
          <div><dt>Contra el agua</dt><dd>{f.means}</dd></div>
          <div className="libre-flota"><dt>Trenes</dt><dd>{s.trains.map(t => <span key={t.id} title={CLASSES[t.cls].label}><Icon name={t.cls} size={18} />{t.name} <small>{CLASSES[t.cls].capacity}</small></span>)}</dd></div>
          <div className="libre-marca"><dt>Mejor marca</dt><dd>{best ? <>{best.people} a salvo · {best.score} puntos <Signals n={best.signals} /></> : 'Sin jugar'}</dd></div>
        </dl>
      </div>
      <div className="libre-pie">
        <div className="fila libre-acciones">
          {turn !== null && <Button kind="principal" icon="jugar" onClick={onResume}>Continuar en el turno {Math.min(turn, s.turns)}</Button>}
          {map.fallback && turn === null && ready && <Button kind="principal" icon="dado" onClick={onAnother}>Probar otra semilla</Button>}
          <Button kind={lead ? 'principal' : 'normal'} icon={!ready ? 'reloj' : turn === null ? 'jugar' : 'deshacer'} disabled={!ready} onClick={onStart}>{!ready ? 'Generando…' : turn !== null ? 'Empezar de nuevo' : map.fallback ? 'Jugar el de respaldo' : 'Empezar'}</Button>
        </div>
        <ShareCode code={configCode(config)} />
      </div>
      {map.rejected.length > 0 && !map.fallback && (
        <details className={cx('libre-descartes', !ready && 'espera')}><summary>Se puede ganar: está comprobado con una partida simulada. {map.rejected.length === 1 ? 'Antes se descartó un candidato.' : `Antes se descartaron ${map.rejected.length} candidatos.`}</summary>
          <ul>{f.rejected.map(([why, n]) => <li key={why}>{why[0]!.toUpperCase() + why.slice(1)}{n > 1 && ` (${n} veces)`}.</li>)}</ul>
        </details>
      )}
    </>
  )
}

function ShareCode({ code }: { code: string }) {
  const id = useId(), [copied, setCopied] = useState<{ code: string; ok: boolean } | null>(null), result = copied?.code === code ? copied : null
  const copy = async () => {
    let ok = true
    try { await navigator.clipboard.writeText(code) } catch {
      // Sin permiso o sin portapapeles: se deja seleccionado y se intenta a la antigua.
      const field = document.getElementById(id) as HTMLInputElement
      field.focus(); field.select()
      ok = document.execCommand('copy')
    }
    setCopied({ code, ok })
  }
  return (
    <div className="libre-codigo">
      <label htmlFor={id}>Código para compartir</label>
      <input id={id} type="text" readOnly value={code} onFocus={e => e.target.select()} />
      <Button icon={result?.ok ? 'hecho' : 'copiar'} onClick={copy}>{result?.ok ? 'Copiado' : 'Copiar'}</Button>
      <span role="status" className={cx(result?.ok !== false && 'vh')}>{result && (result.ok ? 'Código copiado' : 'El navegador no deja copiar. Ya está seleccionado: cópialo a mano.')}</span>
    </div>
  )
}

/** Fecha de hoy en el reloj de quien juega, como la escribe un campo de fecha. */
const today = (): string => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-') }

function Daily({ seed, onChoose }: { seed: string; onChoose: (seed: string) => void }) {
  const id = useId(), [date, setDate] = useState(today), [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const [year = 0, month = 0, day = 0] = date.split('-').map(Number)
    try { onChoose(dailySeed({ year, month, day })); setError(null) } catch { setError('Elige una fecha completa: día, mes y año.') }
  }
  return (
    <form className="libre-campo" onSubmit={submit} noValidate>
      <h2>Reto del día</h2>
      <p className="menor" id={`${id}-nota`}>Una ciudad por fecha, igual para todo el mundo: mediana y dura.</p>
      <label htmlFor={id} className="vh">Fecha del reto</label>
      <div><input id={id} type="date" value={date} aria-describedby={`${id}-nota`} onChange={e => setDate(e.target.value)} /><Button type="submit" icon="bandera" className={cx(seed === `reto ${date}` && 'activo')}>Ver el reto</Button></div>
      <Problem>{error}</Problem>
    </form>
  )
}

function OpenCode({ first, onOpen }: { first: { text: string; error: string } | null; onOpen: (c: FreeConfig) => void }) {
  const id = useId(), [text, setText] = useState(first?.text ?? ''), [error, setError] = useState(first?.error ?? null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const read = parseConfigCode(text)
    setError(read.ok ? null : text.trim() ? read.error : 'Pega aquí el código que te han pasado.')
    if (read.ok) { setText(''); onOpen(read.config) }
  }
  return (
    <form className="libre-campo" onSubmit={submit}>
      <h2><label htmlFor={id}>Abrir un código</label></h2>
      <div><input id={id} type="text" value={text} placeholder="MAREA1-M-D-faro" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-invalid={!!error} aria-describedby={`${id}-error`} onChange={e => { setText(e.target.value); setError(null) }} /><Button type="submit" icon="importar">Abrir</Button></div>
      <Problem id={`${id}-error`}>{error}</Problem>
    </form>
  )
}

const Problem = ({ id, children }: { id?: string; children: ReactNode }) => <p id={id} role="alert" className={cx(!!children && 'libre-error')}>{children && <Icon name="aviso" size={14} />}{children}</p>

/** Mapas de las repeticiones guardadas, sin repetir. La semilla se lee al elegir uno. */
function Recent({ lib, onChoose }: { lib: Library; onChoose: (c: FreeConfig) => void }) {
  const { say } = useApp()
  const [list] = useState(() => {
    const seen = new Set<string>()
    return lib.replays().flatMap(r => (r.status === 'ok' && r.mode === 'libre' && !seen.has(r.mission) && seen.add(r.mission) ? [r] : [])).slice(0, 4)
  })
  if (!list.length) return null
  const open = (id: string) => {
    const r = lib.loadReplay(id), config = r.status === 'ok' ? configOf(r.file.scenario) : null
    if (config) onChoose(config); else say('Ese mapa es de otra versión del generador y ya no se puede volver a sacar.')
  }
  return (
    <div className="libre-campo">
      <h2>Últimos mapas jugados</h2>
      <ul className="destinos">{list.map(r => <li key={r.id}><button onClick={() => open(r.id)}><span>{r.mission}</span><b><Icon name={r.result.win ? 'hecho' : 'cerrar'} size={12} /> {r.result.people} a salvo</b></button></li>)}</ul>
    </div>
  )
}
