import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { type Id, type Scenario } from '../../engine/index.ts'
import { makeScenarioFile } from '../../persistence/format.ts'
import { addStation, bendTrack, connect, find, freeSpot, moveStation, nudgeStation, phraseOf, removal, untouchedWater, type Kind, type Removal } from '../../scenarios/draft.ts'
import { checkScenario, hasErrors, type ValidationIssue } from '../../scenarios/validate.ts'
import { useApp } from '../app/context.ts'
import { downloadFile } from '../app/files.ts'
import { Button, cx, Dialog } from '../common.tsx'
import { Icon } from '../icons.tsx'
import type { View } from '../map/draw.ts'
import { BenchContext, fieldKey, useDraft, type Bench, type Sel, type Tab } from './bench.ts'
import { EventsPanel } from './EventsPanel.tsx'
import { ImportButton } from './ImportButton.tsx'
import { MissionPanel } from './MissionPanel.tsx'
import { NetPanel } from './NetPanel.tsx'
import { PlanEditor, type Tool } from './PlanEditor.tsx'
import { PowerPanel } from './PowerPanel.tsx'
import { bands, type Water } from './water.ts'
import { WaterPanel } from './WaterPanel.tsx'

const TABS: readonly (readonly [Tab, string])[] = [['red', 'Red'], ['agua', 'Agua'], ['corriente', 'Corriente'], ['sucesos', 'Sucesos'], ['mision', 'Misión']]
const HOME: Record<Kind, Tab> = {
  estacion: 'red', tramo: 'red', tren: 'red', zona: 'agua', paso: 'agua', fuente: 'agua', compuerta: 'agua', bomba: 'agua',
  sector: 'corriente', cesion: 'corriente', suceso: 'sucesos', objetivo: 'mision', radio: 'mision',
}
const sum = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Banco de trabajo de un borrador: plano, fichas y revisión. */
export function Workbench({ id, stored }: { id: string; stored: { scenario: Scenario; savedAt: string } }) {
  const app = useApp(), draft = useDraft(id, stored), { edit, memory, history } = draft, s = history.now
  const [tab, setTab] = useState<Tab>(memory?.tab ?? 'red'), [selection, setSelection] = useState<Sel | null>(memory?.selection ?? null)
  const [tool, setTool] = useState<Tool>({ kind: 'mover' }), [grid, setGrid] = useState(memory?.grid ?? true), [showWater, setShowWater] = useState(false)
  const [doomed, setDoomed] = useState<{ title: string; plan: Removal } | null>(null)
  const view = useRef<View | null>(memory?.view ?? null), panel = useRef<HTMLDivElement>(null)

  // La revisión recorre toda la misión: espera a que se deje de teclear.
  const [checked, setChecked] = useState(() => ({ s, issues: checkScenario(s) })), { issues } = checked
  useEffect(() => {
    if (checked.s === s) return
    const t = setTimeout(() => setChecked({ s, issues: checkScenario(s) }), 220)
    return () => clearTimeout(t)
  }, [s, checked.s])
  const errors = issues.filter(i => i.level === 'error'), warnings = issues.filter(i => i.level === 'aviso'), bad = errors.length > 0
  const index = useMemo(() => {
    const fields = new Map<string, ValidationIssue>(), owners = new Map<string, ValidationIssue['level']>()
    for (const i of issues) if (i.ref) {
      const { kind, id: owner, field } = i.ref, key = fieldKey({ kind, id: owner, field: field ?? '' }), who = `${kind}/${owner ?? ''}`
      if (!fields.has(key)) fields.set(key, i)
      if (owners.get(who) !== 'error') owners.set(who, i.level)
    }
    return { fields, owners }
  }, [issues])
  const water = useMemo<Water | null>(() => (showWater && checked.s === s && !hasErrors(checked.issues) ? { levels: untouchedWater(s) } : null), [showWater, checked, s])

  const select = useCallback((sel: Sel | null) => { setSelection(sel); if (sel) { setTab(HOME[sel.kind]); panel.current?.scrollTo(0, 0) } }, [])
  const erase = (title: string, plan: Removal) => {
    edit(() => plan.scenario)
    setSelection(null)
    setDoomed(null)
    app.say(`Has borrado ${title}. Puedes deshacerlo.`)
    requestAnimationFrame(() => panel.current?.focus())
  }
  const remove = (kind: Kind, target: Id) => {
    const x = find(s, kind, target)
    if (!x) return
    const title = phraseOf(s, kind, x), plan = removal(s, kind, target)
    if (plan.lost.length + plan.changed.length) setDoomed({ title, plan }); else erase(title, plan)
  }
  const bench: Bench = {
    s, edit, selection, select, remove,
    issueAt: at => index.fields.get(fieldKey(at)), worst: (kind, owner) => index.owners.get(`${kind}/${owner}`),
    startTrack: from => { setTab('red'); setTool({ kind: 'via', from }) }, startStation: () => setTool({ kind: 'estacion' }),
  }

  // ── Plano ──
  const place = (p: { x: number; y: number }) => { const r = addStation(s, p, grid); edit(() => r.scenario); setTool({ kind: 'mover' }); select({ kind: 'estacion', id: r.id }); setFocus(`estacion/${r.id}/name`) }
  const pick = (station: Id) => {
    if (tool.kind !== 'via') return
    if (!tool.from || tool.from === station) { setTool({ kind: 'via', from: tool.from === station ? null : station }); return }
    const r = connect(s, tool.from, station)
    setTool({ kind: 'mover' })
    if (r) { edit(() => r.scenario); select({ kind: 'tramo', id: r.id }) }
  }

  // ── Ir de un aviso a su campo ──
  const [focus, setFocus] = useState<string | null>(null)
  const reveal = ({ ref }: ValidationIssue) => {
    if (!ref) return
    const { kind, id: owner, field = '' } = ref
    if (kind === 'general') { setTab(field === 'trains' || field === 'stations' ? 'red' : 'mision'); setSelection(field === 'radio' && owner ? { kind: 'radio', id: owner } : null) }
    else if (kind === 'objetivo' && !owner) { setTab('mision'); setSelection(null) }
    else if (owner) {
      const track = kind === 'compuerta' ? find(s, 'compuerta', owner)?.track : undefined
      select(track !== undefined && find(s, 'tramo', track) ? { kind: 'tramo', id: track } : { kind, id: owner })
    }
    setFocus(fieldKey({ kind, id: owner, field }))
  }
  useEffect(() => {
    if (!focus || !panel.current) return
    const own = [...panel.current.querySelectorAll<HTMLElement>('[data-campo]')], who = focus.slice(0, focus.lastIndexOf('/') + 1)
    const el = own.find(x => x.dataset.campo === focus) ?? own.find(x => x.dataset.campo!.startsWith(who)) ?? panel.current
    setFocus(null)
    el.scrollIntoView({ block: 'center' })
    el.focus({ preventScroll: true })
    if (el instanceof HTMLInputElement && el.type === 'text') el.select()
  }, [focus, tab, selection])

  // Lo elegido puede dejar de existir al deshacer.
  useEffect(() => { if (selection && !find(s, selection.kind, selection.id)) setSelection(null) }, [s, selection])

  // ── Teclado de todo el banco ──
  const onKey = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  onKey.current = e => {
    if (document.querySelector('dialog[open]')) return
    const key = e.key.toLowerCase(), typing = !!(e.target as HTMLElement).closest?.('input, select, textarea')
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 'z' || key === 'y')) { e.preventDefault(); if (key === 'y' || e.shiftKey) draft.redo(); else draft.undo(); return }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return
    if (key === 'escape') { if (tool.kind !== 'mover') setTool({ kind: 'mover' }); else setSelection(null) }
    else if ((key === 'delete' || key === 'backspace') && selection) { e.preventDefault(); remove(selection.kind, selection.id) }
    else if (key.startsWith('arrow') && selection?.kind === 'estacion' && (e.target === document.body || panel.current === e.target)) { e.preventDefault(); nudge(selection.id, key === 'arrowleft' ? -1 : key === 'arrowright' ? 1 : 0, key === 'arrowup' ? -1 : key === 'arrowdown' ? 1 : 0) }
  }
  useEffect(() => { const f = (e: globalThis.KeyboardEvent) => onKey.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [])
  const nudge = (station: Id, dx: number, dy: number) => { edit(x => nudgeStation(x, station, dx, dy, grid), `flechas/${station}`); setSelection({ kind: 'estacion', id: station }) }

  // Al salir, por donde sea, se guarda y se recuerda cómo estaba todo.
  const leave = useRef(() => {})
  leave.current = () => draft.keep({ tab, selection, view: view.current, grid })
  useEffect(() => () => leave.current(), [])

  const test = () => {
    const now = checkScenario(s)
    setChecked({ s, issues: now })
    if (!hasErrors(now)) app.test(s, draft.slot.current.id)
  }
  const save = () => downloadFile(s.name || 'escenario', makeScenarioFile(s))

  const status = bad ? sum(errors.length, 'error', 'errores') + (warnings.length ? ` y ${sum(warnings.length, 'aviso', 'avisos')}` : '') : warnings.length ? `Sin errores, con ${sum(warnings.length, 'aviso', 'avisos')}` : 'Sin errores'
  const review = (
    <section className="revision" aria-label="Revisión">
      <h3 role="status"><Icon name={bad ? 'aviso' : 'hecho'} />{status}</h3>
      {issues.length > 0 && <ul>{[...errors, ...warnings].map((i, n) => <li key={n}><button className={i.level === 'error' ? 'grave' : 'ambar'} onClick={() => reveal(i)}><Icon name="aviso" size={13} /><span><span className="vh">{i.level === 'error' ? 'Error: ' : 'Aviso: '}</span>{i.message}</span></button></li>)}</ul>}
      {!issues.length && <p className="menor">Ya se puede probar. Aquí sale lo que falte o no cuadre mientras editas.</p>}
    </section>
  )

  return (
    <BenchContext value={bench}>
      <main className="banco">
        <header className="banda">
          <Button kind="suave" icon="atras" onClick={() => app.go({ at: 'editor' })}>Borradores</Button>
          <div className="banco-nombre"><h1>{s.name || 'Escenario sin nombre'}</h1><small>{draft.failure ? 'Sin guardar' : draft.saved ? 'Guardado en este navegador' : 'Guardando'}</small></div>
          <ImportButton /><Button icon="exportar" onClick={save}>Exportar</Button>
        </header>
        <div className="plano">
          <PlanEditor tool={tool} grid={grid} water={water} view={view} onPlace={place} onPick={pick} onCancel={() => setTool({ kind: 'mover' })}
            onMove={(station, p) => { edit(x => moveStation(x, station, p, grid)); setSelection({ kind: 'estacion', id: station }); setTab('red') }} onNudge={nudge} onBend={(track, p) => edit(x => bendTrack(x, track, p))} />
          <div className="avisos">
            {draft.failure && <p className="alerta" role="alert"><Icon name="aviso" /><span>{draft.failure === 'lleno' ? 'El borrador no se ha guardado: no queda sitio en este navegador. Borra borradores o repeticiones, o ' : 'El borrador no se ha guardado: este navegador no deja guardar datos. Para no perderlo, '}<button className="enlace" onClick={save}>expórtalo a un fichero</button>.</span></p>}
            {tool.kind === 'estacion' && <Hint text="Pulsa en el plano donde vaya la estación." onCancel={() => setTool({ kind: 'mover' })}><Button onClick={() => place(freeSpot(s))}>Ponerla en un hueco</Button></Hint>}
            {tool.kind === 'via' && <Hint text={tool.from ? `Desde ${find(s, 'estacion', tool.from)?.name}. Pulsa la otra estación.` : 'Pulsa la primera estación que quieras unir.'} onCancel={() => setTool({ kind: 'mover' })} />}
          </div>
          {water && <Legend water={water} />}
        </div>
        <div className="lado">
          <Tabs tab={tab} count={issues.length} bad={bad} onChange={t => { setTab(t); panel.current?.scrollTo(0, 0) }} />
          <div className={cx('panel', tab === 'revision' && 'solo-revision')} ref={panel} role="tabpanel" id="banco-panel" aria-label={TABS.find(([t]) => t === tab)?.[1] ?? 'Revisión'} tabIndex={-1}>
            {tab === 'red' ? <NetPanel /> : tab === 'agua' ? <WaterPanel /> : tab === 'corriente' ? <PowerPanel /> : tab === 'sucesos' ? <EventsPanel /> : tab === 'mision' ? <MissionPanel /> : review}
          </div>
          {tab !== 'revision' && <div className="solo-ancho-editor">{review}</div>}
        </div>
        <footer className="consola">
          <div className="utiles" role="toolbar" aria-label="Herramientas del plano">
            <ToolButton icon="mover" on={tool.kind === 'mover'} label="Elegir y mover" onClick={() => setTool({ kind: 'mover' })} />
            <ToolButton icon="estacion" on={tool.kind === 'estacion'} label="Añadir estación" onClick={() => setTool({ kind: 'estacion' })} />
            <ToolButton icon="via" on={tool.kind === 'via'} label="Unir estaciones" onClick={() => setTool({ kind: 'via', from: selection?.kind === 'estacion' ? selection.id : null })} />
            <ToolButton icon="rejilla" on={grid} label="Rejilla" onClick={() => setGrid(!grid)} />
            <ToolButton icon="ola" on={showWater} label="Ver el agua" disabled={bad} title={bad ? 'Corrige antes los errores: con ellos no se puede calcular el agua' : 'En qué turno se inunda cada sitio si nadie hace nada'} onClick={() => setShowWater(!showWater)} />
          </div>
          <div className="utiles"><Button icon="deshacer" aria-label="Deshacer" title="Deshacer (Ctrl+Z)" disabled={!history.past.length} onClick={draft.undo} /><Button icon="rehacer" aria-label="Rehacer" title="Rehacer (Ctrl+Mayús+Z)" disabled={!history.future.length} onClick={draft.redo} /></div>
          <div className="prueba">
            {bad && <button id="banco-motivo" className="enlace" onClick={() => reveal(errors[0]!)}>Corrige {sum(errors.length, 'error', 'errores')} para probarlo</button>}
            <button className="avanzar" disabled={bad} aria-describedby={bad ? 'banco-motivo' : undefined} onClick={test}><Icon name="jugar" size={20} />Probar escenario</button>
          </div>
        </footer>
        {doomed && (
          <Dialog title={`¿Borrar ${doomed.title}?`} onClose={() => setDoomed(null)}>
            {doomed.plan.lost.length > 0 && <div><p>También se borra:</p><ul className="importar-lista">{doomed.plan.lost.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            {doomed.plan.changed.length > 0 && <div><p>Además:</p><ul className="importar-lista">{doomed.plan.changed.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            <p className="menor">Se puede deshacer.</p>
            <div className="fila"><Button kind="peligro" icon="papelera" onClick={() => erase(doomed.title, doomed.plan)}>Borrar</Button><Button kind="suave" onClick={() => setDoomed(null)}>Cancelar</Button></div>
          </Dialog>
        )}
      </main>
    </BenchContext>
  )
}

const Hint = ({ text, onCancel, children }: { text: string; onCancel: () => void; children?: ReactNode }) => <div className="indicacion"><span role="status">{text}</span>{children}<Button kind="suave" onClick={onCancel}>Cancelar</Button></div>

function ToolButton({ icon, label, on, ...rest }: { icon: string; label: string; on: boolean; onClick: () => void; disabled?: boolean; title?: string }) {
  return <Button icon={icon} className={cx(on && 'activo')} aria-pressed={on} aria-label={label} title={label} {...rest}><span className="util-nombre">{label}</span></Button>
}

function Tabs({ tab, count, bad, onChange }: { tab: Tab; count: number; bad: boolean; onChange: (t: Tab) => void }) {
  const all = [...TABS, ['revision', count ? `Revisión (${count})` : 'Revisión'] as const]
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    // La pestaña de revisión solo existe en pantallas estrechas.
    const shown = [...e.currentTarget.querySelectorAll('button')].filter(b => b.offsetParent)
    const next = shown[(shown.indexOf(document.activeElement as HTMLButtonElement) + step + shown.length) % shown.length]!
    next.focus()
    next.click()
  }
  return (
    <div className="fichas-tab" role="tablist" aria-label="Partes del escenario" onKeyDown={keys}>
      {all.map(([t, name]) => <button key={t} role="tab" className={cx(t === 'revision' && 'solo-estrecho', t === 'revision' && bad && 'grave')} aria-selected={t === tab} aria-controls="banco-panel" tabIndex={t === tab ? 0 : -1} onClick={() => onChange(t)}>{name}</button>)}
    </div>
  )
}

function Legend({ water }: { water: Water }) {
  return (
    <div className="leyenda-agua"><p>Si nadie hace nada, se inunda:</p>
      <ul>{bands(water).map(b => <li key={b.from}><i style={{ background: b.color }} />{b.to === 0 ? 'ya al empezar' : b.from === b.to ? `turno ${b.from}` : `turnos ${b.from} a ${b.to}`}</li>)}<li><i className="seco" />nunca</li></ul>
    </div>
  )
}
