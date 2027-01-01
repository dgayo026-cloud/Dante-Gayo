import { useState } from 'react'
import { Session } from '../../game/session.ts'
import { makeSave, type SaveFile } from '../../persistence/format.ts'
import { CAMERA_SENSE, type Preferences } from '../../persistence/library.ts'
import { Button, Dialog } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { canDo3d } from '../map/view3d/support.ts'
import { useApp } from './context.ts'
import { downloadFile } from './files.ts'

function Check({ label, note, on, disabled, onChange }: { label: string; note?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return <label className="casilla"><input type="checkbox" checked={on} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span>{label}{note && <small>{note}</small>}</span></label>
}

export function Settings({ onClose }: { onClose: () => void }) {
  const { prefs, setPrefs } = useApp(), supports = canDo3d()
  const motion: [Preferences['reducedMotion'], string][] = [['auto', 'Como el sistema'], ['no', 'Con animación'], ['si', 'Sin animación']]
  return (
    <Dialog title="Ajustes" onClose={onClose}>
      <Check label="Sonido" note="Efectos breves. No hay música." on={prefs.sound} onChange={sound => setPrefs({ sound })} />
      <fieldset className="segmento"><legend>Movimiento</legend>
        {motion.map(([v, name]) => <label key={v} className={prefs.reducedMotion === v ? 'elegida' : ''}><input type="radio" className="vh" name="movimiento" checked={prefs.reducedMotion === v} onChange={() => setPrefs({ reducedMotion: v })} />{name}</label>)}
      </fieldset>
      <Check label="Plano en 3D" note={supports ? 'Si el equipo va justo, el plano en 2D pesa menos.' : 'Este navegador no puede dibujarlo: se usa el plano en 2D.'} disabled={!supports} on={supports && !prefs.flatMap} onChange={on => setPrefs({ flatMap: !on })} />
      <label className="regla"><span>Sensibilidad de la cámara <b>{Math.round(prefs.cameraSense * 100)} %</b></span>
        <input type="range" min={CAMERA_SENSE.min} max={CAMERA_SENSE.max} step={0.1} value={prefs.cameraSense} aria-valuetext={`${Math.round(prefs.cameraSense * 100)} por ciento`} onChange={e => setPrefs({ cameraSense: Number(e.target.value) })} />
        <small>Cambia el giro, la inclinación, la rueda y las teclas. Al arrastrar, el suelo va siempre con el cursor.</small></label>
      <Check label="Resolver los turnos al instante" note="El resultado se lee en el parte, sin ver moverse los trenes." on={prefs.autoAdvanceSkip} onChange={autoAdvanceSkip => setPrefs({ autoAdvanceSkip })} />
      <Check label="Sin lluvia" note="Dibuja menos y gasta menos batería." on={prefs.reducedEffects} onChange={reducedEffects => setPrefs({ reducedEffects })} />
      <Check label="Letra más grande" on={prefs.largeText} onChange={largeText => setPrefs({ largeText })} />
      <Check label="Mostrar el tutorial en la primera misión" on={!prefs.tutorialDone} onChange={on => setPrefs({ tutorialDone: !on })} />
    </Dialog>
  )
}

export function Help({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Cómo se juega" onClose={onClose} wide>
      <div className="ayuda">
        <section><h3>La meta</h3><p>Pon a salvo al número de personas que pide la misión antes de que se acaben los turnos. Solo cuenta quien baja del tren en un refugio, y los refugios se llenan.</p></section>
        <section><h3>El turno</h3><p>Planifica sin prisa: el tiempo solo corre al avanzar. Elige un tren y luego su destino. Puedes cambiar o deshacer cualquier orden antes de avanzar. Al hacerlo se mueven los trenes, sube y baja gente, y después sube el agua.</p></section>
        <section><h3>Los trenes</h3>
          <ul className="clases">
            <li><Icon name="ligero" size={26} /><span><b>Ligero.</b> 24 plazas. Tarda un turno menos en los tramos de dos o más.</span></li>
            <li><Icon name="metropolitano" size={26} /><span><b>Metropolitano.</b> 60 plazas.</span></li>
            <li><Icon name="evacuacion" size={26} /><span><b>Evacuación.</b> 96 plazas. Más lento en puentes y rampas, y solo abre puertas en andenes largos.</span></li>
          </ul>
          <p>Un tren abre puertas al llegar a cada parada y en los turnos que pasa quieto en ella. Si sale este turno, ya no recoge a quien espera en su andén.</p>
          <p>Por una vía sencilla pasa un tren cada vez. Por una doble, uno en cada sentido.</p></section>
        <section><h3>El agua</h3><p>Cada barrio tiene un nivel de agua, y cada vía y estación una cota. Cuando el nivel llega a la cota, se corta. La línea ámbar del plano señala hasta dónde llegará al acabar el turno. Lo que está en ámbar es previsión y puede cambiar con tus órdenes; el parte recoge lo que ya ha pasado.</p></section>
        <section><h3>Intervenciones</h3><p>Compuertas, bombas y cesiones de corriente gastan una intervención cada una, y hay pocas por turno. Una compuerta cerrada frena el agua, pero también corta la vía. Mover trenes no gasta.</p></section>
        <section><h3>La cámara</h3>
          <dl className="teclas gestos"><div><dt>Mover</dt><dd>Arrastra el plano. Con teclado, <kbd>Mayús</kbd> y las flechas</dd></div><div><dt>Girar e inclinar</dt><dd>Arrastra con el botón derecho o con <kbd>Mayús</kbd>. Con teclado, <kbd>Q</kbd> <kbd>E</kbd> giran y <kbd>R</kbd> <kbd>F</kbd> inclinan</dd></div><div><dt>Acercar</dt><dd>Rueda del ratón o doble clic: se acerca lo que está bajo el cursor</dd></div><div><dt>Con los dedos</dt><dd>Uno mueve; dos acercan y giran. Si suben o bajan a la par, inclinan</dd></div></dl>
          <p>La sensibilidad se cambia en Ajustes, y ahí también puedes volver al plano en 2D.</p></section>
        <section><h3>Teclado</h3>
          <dl className="teclas"><div><dt><kbd>A</kbd></dt><dd>Avanzar el turno o saltar la animación</dd></div><div><dt><kbd>1</kbd>–<kbd>4</kbd></dt><dd>Elegir un tren</dd></div><div><dt><kbd>Ctrl</kbd> <kbd>Z</kbd></dt><dd>Deshacer la última orden</dd></div><div><dt><kbd>←</kbd> <kbd>↑</kbd> <kbd>→</kbd> <kbd>↓</kbd></dt><dd>Moverse por el plano. <kbd>Intro</kbd> elige</dd></div><div><dt><kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd></dt><dd>Acercar, alejar y encuadrar el plano</dd></div><div><dt><kbd>Mayús</kbd> + clic</dt><dd>Añadir una parada a la ruta</dd></div><div><dt><kbd>Esc</kbd></dt><dd>Cerrar la ficha o abrir el menú</dd></div></dl></section>
      </div>
    </Dialog>
  )
}

/** Hasta qué turno está guardada la partida y, si el último guardado falló, el motivo. */
export interface Kept { turn: number; error: string | null }

export function PauseMenu({ session, kept, draft, onClose, onTutorial }: { session: Session; kept: Kept; draft?: string; onClose: () => void; onTutorial: (() => void) | null }) {
  const app = useApp(), [sure, setSure] = useState<'empezar' | 'salir' | null>(null), unsaved = session.mode !== 'editor' && !!kept.error
  const leave = () => { onClose(); app.go({ at: 'portada' }) }
  const restart = () => { onClose(); if (draft !== undefined) app.test(session.source, draft); else app.play(new Session({ scenario: session.source, mode: session.mode, difficulty: session.difficulty })) }
  return (
    <Dialog title={session.scenario.name} onClose={onClose}>
      <p>{session.scenario.briefing}</p>
      <div className="pila">
        <Button kind="principal" icon="jugar" onClick={onClose}>Seguir jugando</Button>
        {unsaved && <p className="alerta" role="alert"><Icon name="aviso" /><span>{kept.turn ? `Sin guardar desde el turno ${kept.turn}.` : 'Esta partida no está guardada.'} {kept.error}</span></p>}
        {sure === 'empezar' ? <div className="fila"><Button kind="peligro" onClick={restart}>Sí, volver al turno 1</Button><Button kind="suave" onClick={() => setSure(null)}>No</Button></div>
          : <Button icon="deshacer" onClick={() => (session.history.length ? setSure('empezar') : restart())}>Empezar de nuevo</Button>}
        <Button icon="ayuda" onClick={() => { onClose(); app.openHelp() }}>Cómo se juega</Button>
        {onTutorial && <Button icon="radio" onClick={() => { onClose(); onTutorial() }}>Ver el tutorial</Button>}
        <Button icon="ajustes" onClick={() => { onClose(); app.openSettings() }}>Ajustes</Button>
        <Button icon="exportar" onClick={() => downloadFile(`${session.scenario.name}-turno-${session.state.turn}`, makeSave(session))}>Exportar esta partida</Button>
        {draft !== undefined && <Button icon="atras" onClick={() => { onClose(); app.go({ at: 'editor', draft }) }}>Volver al editor</Button>}
        {sure === 'salir' ? <div className="fila"><Button kind="peligro" onClick={leave}>Salir y perder lo que no está guardado</Button><Button kind="suave" onClick={() => setSure(null)}>No</Button></div>
          : <Button icon="atras" onClick={() => (unsaved ? setSure('salir') : leave())}>Salir a la portada</Button>}
      </div>
      <p className="menor">{session.mode === 'editor' ? 'Las pruebas del editor no se guardan.' : unsaved ? 'Exporta la partida para seguirla otro día.' : session.history.length && kept.turn === session.state.turn ? `Guardada hasta el turno ${kept.turn}. Las órdenes sin avanzar no se guardan.` : 'Se guarda sola al avanzar cada turno.'}</p>
    </Dialog>
  )
}

/** Dos pestañas con la misma partida: no se pisa ninguna sin preguntar. */
export function Elsewhere({ session, there, onMine, onTheirs, onClose }: { session: Session; there: SaveFile; onMine: () => void; onTheirs: () => void; onClose: () => void }) {
  return (
    <Dialog title="Hay otra partida guardada" onClose={onClose}>
      <p>Otra pestaña ha guardado {there.scenario.name} en el turno {there.state.turn}. Esta va por el turno {session.state.turn}. Solo se puede guardar una de las dos.</p>
      <div className="fila">
        <Button kind="principal" onClick={onMine}>Guardar esta</Button>
        <Button onClick={onTheirs}>Abrir la otra</Button>
        <Button kind="suave" icon="exportar" onClick={() => downloadFile(`${session.scenario.name}-turno-${session.state.turn}`, makeSave(session))}>Exportar esta</Button>
      </div>
    </Dialog>
  )
}
