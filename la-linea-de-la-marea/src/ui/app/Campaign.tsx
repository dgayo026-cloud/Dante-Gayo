import { useState } from 'react'
import { Session } from '../../game/session.ts'
import { sessionFromSave } from '../../persistence/format.ts'
import { MISSION_IDS, MISSIONS } from '../../scenarios/campaign.ts'
import { DIFFICULTIES, withDifficulty, type Difficulty } from '../../scenarios/difficulty.ts'
import { Button, cx } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { StillMap } from './Backdrop.tsx'
import { useApp } from './context.ts'
import { Signals } from './Signals.tsx'

export function Campaign({ mission }: { mission?: string }) {
  const { lib, go, play } = useApp()
  const progress = lib.progress(MISSION_IDS), [saved] = useState(() => lib.loadGame('campana'))
  const active = saved.status === 'ok' ? saved.file : null
  const [chosen, setChosen] = useState(() => (mission && progress.unlocked.includes(mission) ? mission : null) ?? progress.next ?? active?.scenario.id ?? MISSION_IDS[0]!)
  const [difficulty, setDifficulty] = useState<Difficulty>('guardia')
  const m = MISSIONS.find(x => x.id === chosen) ?? MISSIONS[0]!, sc = withDifficulty(m, difficulty), best = lib.best(m.id, difficulty)
  const resumes = active?.scenario.id === m.id && active.difficulty === difficulty ? active : null
  const people = m.stations.reduce((n, s) => n + (s.refuge ? 0 : s.waiting.reduce((k, g) => k + g.n, 0)), 0) + m.trains.reduce((n, t) => n + (t.onboard ?? []).reduce((k, g) => k + g.n, 0), 0)
    + m.events.reduce((n, e) => n + (e.type === 'personas' && !e.chance ? e.n : 0), 0)
  return (
    <div className="campana">
      <StillMap scenario={m} />
      <section className="recorrido" aria-label="Misiones">
        <header className="fila"><Button kind="suave" icon="atras" onClick={() => go({ at: 'portada' })}>Portada</Button></header>
        <h1>Campaña</h1>
        <ol className="linea-menu">
          {MISSIONS.map((x, i) => {
            const open = progress.unlocked.includes(x.id), done = progress.completed.includes(x.id), top = lib.best(x.id, 'guardia'), hard = lib.best(x.id, 'temporal')
            const signals = Math.max(top?.signals ?? 0, hard?.signals ?? 0) as 0 | 1 | 2 | 3
            return (
              <li key={x.id}>
                <button className={cx('parada', x.id === chosen && 'elegida', done && 'hecha', !open && 'cerrada')} aria-pressed={x.id === chosen} disabled={!open} onClick={() => setChosen(x.id)}>
                  <b>{x.name}</b>
                  <small>{open ? x.tagline : <><Icon name="candado" size={11} /> Se abre al superar {MISSIONS[i - 1]?.name}</>}</small>
                  {done && <Signals n={signals} />}
                </button>
              </li>
            )
          })}
        </ol>
      </section>
      <section className="encargo" aria-label={m.name} aria-live="polite">
        <h2>{m.name}</h2>
        <p>{m.briefing}</p>
        <dl className="datos">
          <div><dt>Objetivo</dt><dd>{sc.objective} de {people} a salvo</dd></div>
          <div><dt>Plazo</dt><dd>{sc.turns} turnos, desde las {sc.clock}</dd></div>
          <div><dt>Previsión</dt><dd>{sc.horizon} turnos</dd></div>
          <div><dt>Mejor marca</dt><dd>{best ? <>{best.people} a salvo · {best.score} puntos <Signals n={best.signals} /></> : 'Sin jugar'}</dd></div>
        </dl>
        <fieldset className="segmento"><legend className="vh">Dificultad</legend>
          {(Object.keys(DIFFICULTIES) as Difficulty[]).map(d => <label key={d} className={cx(d === difficulty && 'elegida')}><input type="radio" name="dificultad" className="vh" checked={d === difficulty} onChange={() => setDifficulty(d)} />{DIFFICULTIES[d].name}</label>)}
        </fieldset>
        <p className="menor">{DIFFICULTIES[difficulty].text}</p>
        <div className="fila">
          {resumes && <Button kind="principal" icon="jugar" onClick={() => play(sessionFromSave(resumes))}>Continuar en el turno {Math.min(resumes.state.turn + 1, sc.turns)}</Button>}
          <Button kind={resumes ? 'normal' : 'principal'} icon={resumes ? 'deshacer' : 'jugar'} onClick={() => play(new Session({ scenario: m, mode: 'campana', difficulty }))}>{resumes ? 'Empezar de nuevo' : 'Empezar'}</Button>
        </div>
        {active && !resumes && <p className="menor">Tienes a medias {active.scenario.name}, turno {active.state.turn + 1}. Al avanzar aquí el primer turno se sustituye.</p>}
      </section>
    </div>
  )
}
