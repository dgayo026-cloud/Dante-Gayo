import { describe, expect, it } from 'vitest'
import type { Inspection, Participation, Shirts } from '@/api/types'
import { clockAt as editorClock } from '@/features/player/matchClock'
import { stepState } from '@/pages/SetupPage'
import { analysisRange } from './AnalysisLauncher'
import { clockAt, clockLabel } from './clock'
import { initialStep } from './context'
import { asset, match, period, segment } from './fixtures'
import { countText, mergeLineup, playedRange, presenceOf, presencePatch, stintText, teamRows } from './lineup'
import { matching, namesakes } from './names'
import { clockClash, playOf, withFollowers } from './periods'
import { readiness } from './readiness'
import { sheet, spaceText } from './sheet'
import { assign, confirmation, cropStyle, enoughExamples, reversed, startRoles, type Example } from './shirts'

const H1 = period(), H2 = period({ id: 'p2', kind: 'H2', name: '2.ª parte', ord: 2, clock_start_s: 2700 })
export const part = (p: Partial<Participation> = {}): Participation => ({ id: `pa-${p.player_id ?? 'x'}`, match_id: 'm', player_id: 'x', team_id: 'a', number: null, role: null, position_label: '', starter: null, played: null, minutes_declared: null, stints: [], notes: '', player_name: 'X', ...p })
const group = (p: Partial<Shirts['groups'][number]>): Shirts['groups'][number] => ({ key: 'g1', hex: '#1f4fb2', people: 9, kind: 'team', side: null, samples: [], ...p })

describe('por dónde se empieza', () => {
  it('recién importado, por el vídeo; cuando ya se puede ver, por las partes', () => {
    expect(initialStep(match({ assets: [] }))).toBe('video')
    expect(initialStep(match({ assets: [asset({ play_url: null, status: 'processing' })] }))).toBe('video')
    expect(initialStep(match())).toBe('partes')
  })
})

describe('un vídeo con cortes', () => {
  const cut = asset({ material: 'speedrun', duration_s: 900 })
  const at = (period_start_s: number | null, material: 'speedrun' | '' = 'speedrun') => match({ assets: [{ ...cut, material }], periods: [H1, H2], segments: [segment({ t_start: 10, t_end: 40, period_id: 'p2', period_start_s })] })
  it('sin anclar no da minuto, ni aquí ni en el editor; anclado, sí', () => {
    expect(clockAt(at(null), 'v1', 20)).toMatchObject({ text: null, period: { id: 'p2' } })
    expect(clockLabel(at(null), 'v1', 20)).toBe('Vídeo 00:20')
    expect(editorClock(at(null), 'v1', 20)).toMatchObject({ label: null, period_s: null, period: { id: 'p2' } })
    expect(clockAt(at(600), 'v1', 20).text).toBe('55:10')
    expect(editorClock(at(600), 'v1', 20).label).toBe('55:10')
  })
  it('en un vídeo seguido, no decirlo sigue siendo el principio de la parte', () => { expect(clockAt(at(null, ''), 'v1', 20).text).toBe('45:10') })
  it('anclar un tramo no mueve el minuto de los demás', () => {
    const own = [segment({ id: 'a', t_start: 0, t_end: 30, period_start_s: null }), segment({ id: 'b', t_start: 30, t_end: 60, period_start_s: null })]
    expect(withFollowers(own, 'a', { period_start_s: 600 }, 2700, [cut]).map((x) => x.id)).toEqual(['a'])
  })
  it('repetir minutos del partido entero es lo normal y no se avisa', () => {
    const full = asset({ id: 'v2', material: 'full' }), own = [segment({ id: 'a', t_start: 0, t_end: 30, period_start_s: 600 }), segment({ id: 'b', asset_id: 'v2', t_start: 0, t_end: 2700 })]
    expect(clockClash(own, [cut, full])).toBeNull()
    expect(clockClash(own, [{ ...cut, material: 'part' }, full])).not.toBeNull()
  })
  it('el resumen dice que falta el minuto', () => {
    const clock = (m: ReturnType<typeof match>) => readiness(m, { calibrations: [], reliable_s: 0, tracked: false }).find((x) => x.id === 'reloj')!
    expect(clock(at(null))).toMatchObject({ state: 'missing', reason: 'Este vídeo tiene cortes. Falta decir en qué minuto empieza algún tramo.', step: 'partes' })
    expect(clock(at(600)).state).toBe('ready')
    expect(stepState(at(null), 'partes', false)).toEqual({ tone: 'warn', text: 'Falta el minuto' })
    expect(stepState(at(600), 'partes', false)?.tone).toBe('good')
    expect(sheet(at(null)).find((x) => x.id === 'partes')!.text).toEqual(['1.ª parte: sin marcar', '2.ª parte: 00:10–00:40 (sin minuto)'])
  })
})
it('una parte propuesta no está marcada hasta que se confirma', () => {
  expect(playOf([segment({ review_status: 'proposed' })], 'p1')).toEqual([])
})

describe('camisetas', () => {
  const groups = [group({ key: 'azul', side: 'home' }), group({ key: 'blanco', hex: '#f2f2f0', side: 'away' }), group({ key: 'verde', hex: '#1c8a43', kind: 'goalkeeper' }), group({ key: 'negro', hex: '#1b1c1e', kind: 'referee' })]
  it('al revés: cambian de lado los equipos y sus porteros, y el árbitro sigue siendo el árbitro', () => {
    const roles = { ...startRoles(groups), verde: 'home_keeper' as const }
    expect(reversed(roles)).toEqual({ azul: 'away', blanco: 'home', verde: 'away_keeper', negro: 'other' })
    expect(reversed(reversed(roles))).toEqual(roles)
  })
  it('decir cuál es uno deja dicho el otro solo si no hay duda', () => {
    const two = [group({ key: 'a' }), group({ key: 'b' })]
    expect(assign(startRoles(two), two, 'a', 'away')).toEqual({ a: 'away', b: 'home' })
    const three = [...two, group({ key: 'c' })]
    expect(assign(startRoles(three), three, 'a', 'home')).toEqual({ a: 'home', b: null, c: null })
    expect(assign({ a: 'home', b: 'away' }, two, 'b', 'home')).toEqual({ a: 'away', b: 'home' })
  })
  it('se manda el grupo de cada equipo y el color de su portero; lo que no se ha dicho, no va', () => {
    expect(confirmation({ azul: 'home', blanco: 'away', verde: 'away_keeper', negro: 'other' }, groups)).toEqual({ home: { group: 'azul' }, away: { group: 'blanco', keeper: '#1c8a43' } })
    expect(confirmation({ a: 'home' }, [group({ key: 'a' }), group({ key: 'b' })])).toEqual({ home: { group: 'a' } })
  })
  it('quitar lo que estaba dicho se manda en blanco: si no, el servidor lo dejaría como estaba', () => {
    const said = [groups[0], groups[1], group({ key: 'verde', kind: 'goalkeeper', side: 'home' })]
    expect(confirmation({ azul: 'home', blanco: 'away', verde: null }, said)).toEqual({ home: { group: 'azul', keeper: null }, away: { group: 'blanco' } })
    expect(confirmation({ azul: 'home', blanco: null, verde: 'home_keeper' }, said)).toEqual({ home: { group: 'azul', keeper: '#1f4fb2' }, away: { shirt: null } })
  })
  it('si visten parecido hacen falta varios de cada uno, no varios en total', () => {
    const e = (side: 'home' | 'away'): Example => ({ asset_id: 'v1', t: 1, x: 0.5, y: 0.5, side })
    expect(enoughExamples([e('home'), e('home'), e('home'), e('away')])).toBe(false)
    expect(enoughExamples([e('home'), e('home'), e('away'), e('away')])).toBe(true)
  })
  it('el recorte enseña a la persona sin deformarla y sin salirse del fotograma', () => {
    const video = 16 / 9, { backgroundSize, backgroundPosition } = cropStyle({ x: 0.5, y: 0.4, w: 0.02, h: 0.1 }, video)
    const [w, h] = backgroundSize.split(' ').map((v) => 100 / Number.parseFloat(v)), [x, y] = backgroundPosition.split(' ').map((v) => Number.parseFloat(v) / 100)
    expect((w * video) / h).toBeCloseTo(0.6, 2)
    expect(x * (1 - w) + w / 2).toBeCloseTo(0.51, 3); expect(y * (1 - h) + h / 2).toBeCloseTo(0.45, 3)
    expect(cropStyle({ x: 0.99, y: 0, w: 0.01, h: 0.05 }, video).backgroundPosition).toBe('100% 0%')
  })
})

describe('nombres', () => {
  const known = [{ id: '1', name: 'Álex  Rivas', detail: '' }, { id: '2', name: 'alex rivas', detail: '' }, { id: '3', name: 'Rivas', detail: '' }]
  it('encuentra a todos los que se llaman igual, con o sin tilde, y ninguno más', () => { expect(namesakes(' ALEX RIVAS ', known).map((k) => k.id)).toEqual(['1', '2']) })
  it('al buscar, primero los que empiezan así', () => { expect(matching('rivas', known).map((k) => k.id)[0]).toBe('3') })
})

describe('alineación', () => {
  it('no constar no es lo mismo que no jugar', () => {
    expect([part(), part({ starter: true }), part({ starter: false }), part({ starter: false, played: false })].map(presenceOf)).toEqual(['', 'starter', 'bench', 'unused'])
    expect(presencePatch('')).toEqual({ starter: null, played: null })
    expect(presencePatch('bench')).toEqual({ starter: false, played: null })
    expect(presencePatch('bench', true).played).toBe(true)
  })
  it('un equipo cada vez, titulares primero y por dorsal', () => {
    const m = { participations: [part({ player_id: '1', number: 9, starter: false }), part({ player_id: '2', number: 10, starter: true }), part({ player_id: '3', number: 2, starter: true }), part({ player_id: '4', team_id: 'b', number: 1, starter: true })] }
    expect(teamRows(m, 'a').map((p) => p.number)).toEqual([2, 10, 9])
  })
  it('de quien no se ha dicho nada no se cuentan cero titulares', () => {
    expect(countText([part()])).toBe('1 jugador, sin indicar 1')
    expect(countText([part({ starter: true }), part({ starter: false }), part({ starter: false, played: false }), part()])).toBe('4 jugadores, titulares 1, suplentes 1, no jugaron 1, sin indicar 1')
  })
  it('completar respeta a los que ya están: no los repite, no toca sus datos y un dorsal cogido queda en blanco', () => {
    const rows = [part({ player_id: '1', number: 7, starter: true })]
    const out = mergeLineup(rows, [{ player_id: '1', number: 99 }, { player_id: '2', number: 7, starter: true }, { player_id: '3', number: 8 }, { player_id: 'rival', number: 4 }], new Set(['1', 'rival']))
    expect(out.map((e) => [e.player_id, e.number, e.starter])).toEqual([['1', 7, true], ['2', null, true], ['3', 8, null]])
  })
  it('cuenta en minutos de partido quién entró, quién salió y con qué dorsal', () => {
    const p = part({ number: 14, stints: [{ period_id: 'p2', start_s: 900, end_s: 1830, number: 20 }] })
    expect(stintText(p, [H1, H2], 'continuous')).toBe('entra 60:00 · sale 75:30 · lleva el 20')
    expect(stintText(p, [H1, H2], 'per_period')).toBe('entra 15:00 (2.ª parte) · sale 30:30 (2.ª parte) · lleva el 20')
    expect(stintText(part({ stints: [{ period_id: 'p1', start_s: 0, end_s: null }] }), [H1, H2], 'continuous')).toBe('')
  })
  it('«mi tramo» es lo que jugó en este vídeo', () => {
    const m = match({ periods: [H1, H2], segments: [segment({ t_start: 100, t_end: 2800 }), segment({ id: 's2', period_id: 'p2', t_start: 3700, t_end: 6400 })] })
    expect(playedRange(m, asset(), part({ stints: [{ period_id: 'p1', start_s: 1500, end_s: null }, { period_id: 'p2', start_s: 0, end_s: 600 }] }))).toEqual({ t_start: 1600, t_end: 4300 })
    expect(playedRange(m, asset(), part({ starter: true }))).toEqual({ t_start: 100, t_end: 6400 })
    expect(playedRange(m, asset(), part({ starter: false }))).toBeNull()            // suplente sin saber cuándo entró: no se inventa
    expect(playedRange(m, asset({ id: 'v2' }), part({ starter: true }))).toBeNull()
  })
})

describe('qué se analiza', () => {
  const segments = [segment({ t_start: 100, t_end: 2800 }), segment({ id: 's2', period_id: 'p2', t_start: 3700, t_end: 5900 })]
  it('una parte, diez minutos o entre dos momentos', () => {
    expect(analysisRange('part:p2', segments, 'v1', 6000, 0)).toEqual({ t_start: 3700, t_end: 5900 })
    expect(analysisRange('here', segments, 'v1', 6000, 5700)).toEqual({ t_start: 5700, t_end: 6000 })
    expect(analysisRange('marks', segments, 'v1', 6000, 0, { t_start: 30, t_end: 90 })).toEqual({ t_start: 30, t_end: 90 })
  })
  it('sin los dos momentos no se analiza el vídeo entero por defecto', () => { expect(analysisRange('marks', segments, 'v1', 6000, 0)).toEqual({ t_start: 0, t_end: 0 }) })
})

describe('resumen antes de analizar', () => {
  it('con todo por hacer lo dice línea a línea, y cada una lleva a su paso', () => {
    const lines = sheet(match({ assets: [], periods: [H1, H2] }))
    expect(lines.map((x) => [x.id, x.step, x.done])).toEqual([['encuentro', 'equipos', 'no'], ['archivos', 'video', 'no'], ['partes', 'partes', 'no'], ['camisetas', 'equipos', 'no'], ['jugadores', 'jugador', 'no']])
    expect(lines.find((x) => x.id === 'camisetas')!.text).toEqual(['Local: sin decir', 'Visitante: sin decir'])
  })
  it('partes marcadas sin minuto no están hechas del todo', () => {
    const m = (period_start_s: number | null) => match({ assets: [asset({ material: 'clips' })], periods: [H1], segments: [segment({ period_start_s })] })
    expect([m(null), m(0)].map((x) => sheet(x).find((l) => l.id === 'partes')!.done)).toEqual(['part', 'yes'])
  })
  it('con el partido a medias, dice qué hay y qué falta', () => {
    const m = match({
      home_team_id: 'a', away_team_id: 'b', home_team_name: 'Norte', away_team_name: 'Sur', competition: 'Liga', group_name: 'Grupo 3', matchday: 5, kits: { home: { shirt: '#1f4fb2' } },
      teams: [{ id: 'a', color_primary: '#c9202b' }, { id: 'b', color_primary: '#f2f2f0' }] as never, periods: [H1, H2], segments: [segment()], main_player_id: '1', main_player_name: 'Medio', participations: [part({ player_id: '1', starter: true })],
    })
    const [game, files, parts, shirts, people] = sheet(m)
    expect(game.text).toEqual(['Norte – Sur', 'Liga · Grupo 3 · Jornada 5'])
    expect(files.text).toEqual(['partido.mp4 · 1:40:00'])
    expect(parts).toMatchObject({ done: 'part', text: ['1.ª parte: 01:40–46:40', '2.ª parte: sin marcar'] })
    expect(shirts).toMatchObject({ done: 'yes', text: ['Norte: azul', 'Sur: blanco (la habitual)'] })
    expect(people).toMatchObject({ done: 'yes', text: ['Sigues a Medio', 'Norte: 1 jugador, titulares 1', 'Sur: sin alineación'] })
  })
  it('sin saber lo que ocupa una copia no da un total', () => {
    const look = (derived_estimate_bytes: number | null) => ({ derived_estimate_bytes, free_bytes: 5e9 }) as Inspection
    expect(spaceText([look(2e9), look(1e9)])).toEqual({ text: 'La copia para ver el vídeo ocupará unos 3 GB. Quedan 5 GB libres.', short: false })
    expect(spaceText([look(9e9)]).short).toBe(true)
    expect(spaceText([look(2e9), look(null)]).text).toBe('No se sabe cuánto ocupará la copia. Quedan 5 GB libres.')
    expect(spaceText([null]).text).toBe('No se sabe cuánto ocupará la copia para ver el vídeo.')
  })
})
