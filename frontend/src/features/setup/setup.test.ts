import { describe, expect, it } from 'vitest'
import type { AnalysisProfile, Calibration, TrackWindow } from '@/api/types'
import { analysisRange, costLabel } from './AnalysisLauncher'
import { explainErrors, presetRange } from './calibration'
import { clockAt, clockLabel, clockToPeriod, parseClock } from './clock'
import { boxesAt, nudgeBox } from './FindInVideo'
import { asset, F11, match, period, segment } from './fixtures'
import { addablePeriods, clockClash, continuedClock, homeAttacks, isProvisional, latestOf, moveEdge, ownAttacks, periodSlots, playOf, proposedSide, provisionalEnd, setEdge, withFollowers } from './periods'
import { readiness } from './readiness'

const H1 = period(), H2 = period({ id: 'p2', kind: 'H2', name: '2.ª parte', ord: 2, clock_start_s: 2700 })

describe('reloj mientras se configura', () => {
  const m = match({ periods: [H1, H2], segments: [segment({ t_start: 100, t_end: 2920 }), segment({ id: 's2', period_id: 'p2', t_start: 3700, t_end: 6000 })] })
  it('cuenta desde el saque marcado, no desde el inicio del vídeo', () => {
    expect(clockAt(m, 'v1', 100).text).toBe('00:00')
    expect(clockAt(m, 'v1', 160).text).toBe('01:00')
    expect(clockAt(m, 'v1', 3700 + 1092).text).toBe('63:12')       // 45:00 + 18:12
  })
  it('escribe el añadido igual que el servidor: 45+02:00', () => { expect(clockAt(m, 'v1', 100 + 2700 + 120).text).toBe('45+02:00') })
  it('fuera de las partes no inventa minuto', () => {
    expect(clockAt(m, 'v1', 3000)).toEqual({ text: null, period: null, blocked: null })
    expect(clockLabel(m, 'v1', 50)).toBe('Vídeo 00:50')
  })
  it('con la grabación empezada en el 12, el primer fotograma es el 12:00', () => {
    const late = match({ periods: [H1], segments: [segment({ t_start: 0, t_end: 1980, period_start_s: 720 })] })
    expect(clockAt(late, 'v1', 0).text).toBe('12:00')
    expect(clockAt(late, 'v1', 90).text).toBe('13:30')
  })
  it('con cada parte desde cero, la segunda empieza en 00:00', () => {
    expect(clockLabel({ ...m, clock_convention: 'per_period' }, 'v1', 3700)).toBe('2.ª parte 00:00')
  })
  it('una segunda cámara usa el reloj de la primera', () => {
    const cam = asset({ id: 'v2', sync_ref_asset_id: 'v1', sync_offset_s: 40 })
    expect(clockAt({ ...m, assets: [asset(), cam] }, 'v2', 60).text).toBe('00:00')     // 60 s de v2 son 100 s de v1
  })
  it('dice qué tramo no cuenta y no hace caso a los propuestos', () => {
    const replay = segment({ id: 'r', kind: 'replay', period_id: null, t_start: 200, t_end: 210 })
    expect(clockAt({ ...m, segments: [...m.segments, replay] }, 'v1', 205).blocked).toBe('replay')
    expect(clockAt({ ...m, segments: [...m.segments, { ...replay, review_status: 'proposed' }] }, 'v1', 205).blocked).toBeNull()
  })
  it('entiende el minuto escrito a mano', () => {
    expect(parseClock('12')).toBe(720)
    expect(parseClock('57:30')).toBe(3450)
    expect(parseClock('12:75')).toBeNull()
    expect(clockToPeriod(H2, 3450, 'continuous')).toBe(750)
    expect(clockToPeriod(H2, 600, 'continuous')).toBeNull()          // el 10 no puede ser de la segunda parte
    expect(clockToPeriod(H2, 600, 'per_period')).toBe(600)
  })
})

describe('marcar partes', () => {
  it('propone las partes del formato si no hay ninguna, y deja volver a añadir la que se quitó', () => {
    expect(periodSlots(match(), F11).map((s) => [s.kind, s.period])).toEqual([['H1', null], ['H2', null]])
    const slots = periodSlots(match({ periods: [H1] }), F11)
    expect(slots.map((s) => [s.kind, !!s.period])).toEqual([['H1', true]])
    expect(addablePeriods(slots, F11).map((s) => s.kind)).toEqual(['H2', 'ET1', 'ET2', 'BLOCK'])
  })
  it('pone un final provisional a los 45 minutos, sin salirse del vídeo ni pisar la parte siguiente', () => {
    expect(provisionalEnd(100, 2700, 0, asset(), [])).toBe(2800)
    expect(provisionalEnd(100, 2700, 720, asset(), [])).toBe(2080)                         // empezó en el 12: quedan 33 minutos
    expect(provisionalEnd(5000, 2700, 0, asset(), [])).toBe(6000)
    expect(provisionalEnd(5000, 2700, 0, asset({ usable_until_s: 5500 }), [])).toBe(5500)   // archivo cortado
    expect(provisionalEnd(100, 2700, 0, asset(), [segment({ t_start: 2000 })])).toBe(2000)
  })
  it('avisa de que el final es provisional hasta que se marca', () => {
    expect(isProvisional(segment(), 2700, asset())).toBe('nominal')
    expect(isProvisional(segment({ t_end: 2925 }), 2700, asset())).toBeNull()
    expect(isProvisional(segment({ t_end: 6000 }), null, asset())).toBe('video')
  })
  it('mueve un borde, o el tramo entero si el inicio pasa del final', () => {
    const s = { t_start: 100, t_end: 200 }
    expect(moveEdge(s, 'start', 120, 6000)).toEqual({ t_start: 120, t_end: 200 })
    expect(moveEdge(s, 'end', 180, 6000)).toEqual({ t_start: 100, t_end: 180 })
    expect(moveEdge(s, 'end', 90, 6000)).toBeNull()
    expect(moveEdge(s, 'start', 500, 6000)).toEqual({ t_start: 500, t_end: 600 })
  })
  it('corregir el inicio lleva detrás el final que puso la aplicación, pero no el que marcó la persona', () => {
    const own = segment()                                                                 // 100–2800: la duración de la parte
    expect(setEdge(own, 'start', 400, 2700, asset(), [own])).toEqual({ t_start: 400, t_end: 3100 })
    expect(setEdge(own, 'start', 40, 2700, asset(), [own])).toEqual({ t_start: 40, t_end: 2740 })
    expect(setEdge(own, 'start', 400, 2700, asset(), [own, segment({ id: 's2', t_start: 3000, t_end: 5700 })])).toEqual({ t_start: 400, t_end: 3000 })
    expect(setEdge(segment({ t_end: 2925 }), 'start', 400, 2700, asset(), [])).toEqual({ t_start: 400, t_end: 2925 })
    expect(setEdge(own, 'end', 2850, 2700, asset(), [own])).toEqual({ t_start: 100, t_end: 2850 })
  })
  it('un segundo tramo sigue el reloj del primero', () => {
    const first = segment({ t_start: 100, t_end: 1300 })                                  // veinte minutos
    expect(continuedClock(first, 'v1', 1500)).toBe(1400)                                  // mismo vídeo: el reloj no se paró
    expect(continuedClock(first, 'v2', 0)).toBe(1200)                                     // otro archivo: sigue donde se cortó
    expect(continuedClock(undefined, 'v1', 0)).toBe(0)
  })

  describe('una parte repartida en varios archivos', () => {
    const file = (n: number, t_start: number, t_end: number, period_start_s: number) => segment({ id: `s${n}`, asset_id: `v${n}`, t_start, t_end, period_start_s })
    const four = [1, 2, 3, 4].map((n) => asset({ id: `v${n}`, duration_s: 60 }))
    /** Aplica las ediciones como lo hará el servidor. */
    const after = (own: ReturnType<typeof segment>[], edits: ReturnType<typeof withFollowers>) => own.map((s) => ({ ...s, ...edits.find((e) => e.id === s.id) }).period_start_s)

    it('cada archivo sigue al que acaba más tarde en el partido, aunque su vídeo empiece en cero', () => {
      const own = [file(1, 30, 60, 0)]
      for (const [n, end] of [[2, 50], [3, 30], [4, 60]]) own.push(file(n, 0, end, continuedClock(latestOf(playOf(own, 'p1')), `v${n}`, 0)))
      expect(own.map((s) => s.period_start_s)).toEqual([0, 30, 80, 110])
      expect(playOf([own[2], own[0], own[3], own[1]], 'p1').map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4'])
    })
    it('al corregir un borde, los que seguían ese reloj se recolocan y el escrito a mano no', () => {
      const own = [file(1, 30, 60, 0), file(2, 0, 50, 30), file(3, 0, 30, 80), file(4, 0, 60, 900)]
      expect(after(own, withFollowers(own, 's1', { t_start: 10 }, 2700, four))).toEqual([0, 50, 100, 900])
      expect(after(own, withFollowers(own, 's2', { t_end: 40 }, 2700, four))).toEqual([0, 30, 70, 900])
    })
    it('en el mismo vídeo, mover el inicio mueve el reloj de lo de detrás y mover el final no', () => {
      const own = [segment({ t_start: 100, t_end: 1300 }), segment({ id: 's2', t_start: 1500, t_end: 2800, period_start_s: 1400 })]
      expect(withFollowers(own, 's1', { t_start: 40 }, 2700, [asset()]).map((e) => [e.id, e.period_start_s])).toEqual([['s1', 0], ['s2', 1460]])
      expect(withFollowers(own, 's1', { t_start: 160 }, 2700, [asset()]).map((e) => e.id)).toEqual(['s1', 's2'])
      expect(withFollowers(own, 's1', { t_end: 1200 }, 2700, [asset()]).map((e) => e.id)).toEqual(['s1'])
    })
    it('avisa si dos archivos sin sincronizar dicen contener el mismo minuto', () => {
      const own = [file(1, 10, 60, 0), file(2, 0, 50, 30)]
      expect(clockClash(own, four)?.map((s) => s.id)).toEqual(['s1', 's2'])
      expect(clockClash(own, [four[0], { ...four[1], sync_ref_asset_id: 'v1', sync_offset_s: 20 }])).toBeNull()
      expect(clockClash([file(1, 10, 60, 0), file(2, 0, 50, 50)], four)).toBeNull()
    })
  })
})

describe('sentido de ataque', () => {
  it('al marcar la primera parte propone lo contrario en la segunda, y al revés', () => {
    expect(proposedSide(H2, [{ ...H1, home_attacks: 'left' }, H2])).toBe('right')
    expect(proposedSide(H1, [H1, { ...H2, home_attacks: 'left' }])).toBe('right')
  })
  it('no toca lo que ya está marcado ni adivina la prórroga, que se sortea', () => {
    expect(proposedSide({ ...H2, home_attacks: 'left' }, [{ ...H1, home_attacks: 'left' }])).toBeNull()
    const ET1 = period({ kind: 'ET1' }), ET2 = period({ kind: 'ET2' })
    expect(proposedSide(ET1, [{ ...H1, home_attacks: 'left' }, { ...H2, home_attacks: 'right' }, ET1])).toBeNull()
    expect(proposedSide(ET2, [{ ...ET1, home_attacks: 'right' }, ET2])).toBe('left')
  })
  it('si tu equipo es el visitante, lo que marcas se guarda girado', () => {
    expect(homeAttacks('left', 'away')).toBe('right')
    expect(ownAttacks('right', 'away')).toBe('left')
    expect(homeAttacks('left', 'home')).toBe('left')
    expect(ownAttacks(null, 'away')).toBeNull()
  })
})

describe('señalar al jugador', () => {
  const w = (cls: 'player' | 'ball', t: number[]): TrackWindow => ({ t_from: 0, t_to: 2, gaps: [], tracks: [{ id: 'a', cls, team_id: null, rgb: null, player_id: null, player_name: null, number: null, identity: null,
    t, x: t.map((v) => v / 10), y: t.map(() => 0.5), w: t.map(() => 0.02), h: t.map(() => 0.1), conf: t.map(() => 1), flags: t.map(() => 0) }] })
  it('usa la muestra más cercana y no enseña a quien no se ve en ese instante', () => {
    expect(boxesAt(w('player', [0.8, 1, 1.2]), 1.05)[0].x).toBeCloseTo(0.1)
    expect(boxesAt(w('player', [0.2]), 1)).toEqual([])
    expect(boxesAt(w('ball', [1]), 1)).toEqual([])
  })
  it('las flechas mueven la caja sin sacarla de la imagen', () => {
    const b = { x: 0.97, y: 0, w: 0.03, h: 0.12 }
    expect(nudgeBox(b, 'ArrowRight', false)!.x).toBeCloseTo(0.97)
    expect(nudgeBox(b, 'ArrowUp', false)!.y).toBe(0)
    expect(nudgeBox(b, 'ArrowDown', true)!.h).toBeCloseTo(0.1225)
    expect(nudgeBox(b, 'a', false)).toBeNull()
  })
})

describe('análisis', () => {
  it('por defecto cubre de la primera a la última parte marcada', () => {
    const segs = [segment(), segment({ id: 's2', t_start: 3700, t_end: 5900 }), segment({ id: 's3', t_start: 5950, t_end: 6000, review_status: 'proposed' })]
    expect(analysisRange('play', segs, 'v1', 6000, 0)).toEqual({ t_start: 100, t_end: 5900 })
    expect(analysisRange('all', segs, 'v1', 6000, 0)).toEqual({ t_start: 0, t_end: 6000 })
    expect(analysisRange('here', segs, 'v1', 6000, 5700)).toEqual({ t_start: 5700, t_end: 6000 })
  })
  it('sin medida no promete un tiempo', () => {
    const p = (minutes_per_minute: number | null): AnalysisProfile => ({ id: 'x', label: '', description: '', available: true, recommended: false, unavailable_reason: null, config: {}, cost: { minutes_per_minute, measured_on: null } })
    expect(costLabel(p(null), 5400)).toBeNull()
    expect(costLabel(p(0.5), 5400)).toBe('unos 45 min')
    expect(costLabel(p(2), 5400)).toBe('unas 3 h')
  })
})

describe('campo', () => {
  const points = (fit: number, check: number) => [...Array(fit)].map((_, i) => ({ name: `f${i}`, img: [0, 0], field: [0, 0], use: 'fit' })).concat([...Array(check)].map((_, i) => ({ name: `c${i}`, img: [0, 0], field: [0, 0], use: 'check' }))) as Calibration['points']
  it('con cuatro puntos no presume de acierto', () => {
    const text = explainErrors({ points: points(4, 0), fit_rms_m: 0, fit_max_m: 0, check_rms_m: null, check_max_m: null, n_check: 0 })
    expect(text[0]).toContain('siempre encaja')
    expect(text[1]).toContain('Sin comprobar')
  })
  it('da los errores en centímetros o metros', () => {
    const text = explainErrors({ points: points(6, 2), fit_rms_m: 0.34, fit_max_m: 1.26, check_rms_m: 0.05, check_max_m: 0.82, n_check: 2 })
    expect(text).toEqual(['En los 6 puntos usados falla 34 cm de media y 1,3 m en el peor.', 'En los 2 puntos de comprobación falla menos de 10 cm de media y 82 cm en el peor.'])
  })
  it('el rango por defecto es la parte donde está el fotograma', () => {
    expect(presetRange('part', 500, [segment()], 'v1', 6000)).toEqual({ t_start: 100, t_end: 2800 })
    expect(presetRange('moment', 5, [segment()], 'v1', 6000)).toEqual({ t_start: 0, t_end: 15 })
    expect(presetRange('part', 3000, [segment()], 'v1', 6000)).toEqual({ t_start: 0, t_end: 6000 })
  })
})

describe('qué se puede hacer ya', () => {
  const none = { calibrations: [], reliable_s: 0, tracked: false }
  const state = (m = match(), extra = none as Parameters<typeof readiness>[1]) => Object.fromEntries(readiness(m, extra).map((x) => [x.id, x.state]))
  it('con solo el vídeo ya se puede etiquetar y nada más bloquea', () => {
    expect(state()).toEqual({ etiquetar: 'ready', reloj: 'missing', individual: 'missing', sentido: 'missing', equipo: 'missing', seguimiento: 'missing', mapa: 'missing', fisico: 'missing' })
  })
  it('sin medidas reales hay mapa pero no distancias', () => {
    const m = match({ periods: [{ ...H1, home_attacks: 'left' }], segments: [segment()], home_team_id: 'a', away_team_id: 'b', own_side: 'home', main_player_id: 'j' })
    const extra = { calibrations: [{ status: 'valid' } as Calibration], reliable_s: 60, tracked: true }
    expect(state(m, extra)).toMatchObject({ reloj: 'ready', sentido: 'ready', mapa: 'ready', fisico: 'missing' })
    expect(state({ ...m, field_source: 'declared', field_length_m: 105, field_width_m: 68 }, extra).fisico).toBe('ready')
  })
  it('si falta el sentido en una parte, lo dice', () => {
    const m = match({ periods: [{ ...H1, home_attacks: 'left' }, H2], segments: [segment(), segment({ id: 's2', period_id: 'p2', t_start: 3000, t_end: 5700 })], home_team_id: 'a', own_side: 'home' })
    expect(readiness(m, none).find((x) => x.id === 'sentido')).toMatchObject({ state: 'partial', step: 'equipos', reason: 'Partes sin sentido de ataque: 1. Esas quedarán fuera.' })
  })
})
