import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import type { CompareResult, Exposure, MetricValue, PlayerProfile } from '@/api/types'
import { columnParam, columnQuery, isFlat, parseColumn, proposal } from './columns'
import { CompareTable } from './CompareTable'
import { evolutionOf, segmentsOf } from './evolution'
import { EvolutionChart } from './EvolutionChart'
import { ExposureBars, niceMax } from './ExposureBars'
import { readFilters, scopeOf, toQuery } from './filters'
import { Highlights, MetricTable } from './MetricTable'
import { commonText, fmtCoverage, fmtPart, fmtRate, fmtRatio, positionText, withUnit } from './value'

const metric = (over: Partial<MetricValue> = {}): MetricValue => ({
  id: 'passes', name: 'Pases', area: 'passing', unit: 'pases', value: 15, status: 'ok', reason: null, numerator: null, denominator: null, unknown: null, n: 15,
  coverage: { observed_min: 90, scope_min: 90, ratio: 1, basis: 'reviewed' }, rate: null, sources: { manual: 15, auto: 0, import: 0 }, proposed: null, event_ids: [], sequences: [], breakdown: [], version: '1', criteria_version: 1, ...over,
})
const table = (metrics: MetricValue[], onEvidence = vi.fn()) => {
  render(<MemoryRouter><MetricTable metrics={metrics} cards={new Map()} criteria={[]} onEvidence={onEvidence} reviewTo="/revision" /></MemoryRouter>)
  return onEvidence
}

it('una secuencia sin ninguna jugada dentro también se abre en vídeo', async () => {
  const seen = table([metric({ id: 'sequences', name: 'Secuencias', unit: 'secuencias', value: 2, event_ids: ['e1'], sequences: [{ id: 's1', match_id: 'm' }],
    breakdown: [{ key: 'attack', label: 'Ataque', value: 1, n: 1, event_ids: [], sequences: [{ id: 's1', match_id: 'm' }] }] })])
  await userEvent.click(screen.getByRole('button', { name: /ver.*2/i }))
  expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ event_ids: ['e1'], refs: [expect.objectContaining({ kind: 'sequence', id: 's1', match_id: 'm' })] }))
})

describe('cómo se escribe un dato', () => {
  it('lo desconocido no es cero', () => {
    expect(withUnit(null, '%')).toBe('–')
    expect(withUnit(0, '%')).toBe('0 %')
    expect(fmtRatio({ numerator: null, denominator: 4 })).toBeNull()
    expect(fmtCoverage({ observed_min: null, scope_min: 90, ratio: null, basis: '' })).toBeNull()
  })
  it('los recuentos llevan su denominador y los tiempos, sus minutos', () => {
    expect(fmtRatio({ numerator: 13, denominator: 15 })).toBe('13 de 15')
    expect(fmtRatio({ numerator: 1.24, denominator: 1.96 })).toBe('1,2 de 2 min')
    expect(fmtCoverage({ observed_min: 31.44, scope_min: 80, ratio: 0.393, basis: '' })).toBe('31,4 de 80 min')
  })
  it('lo poco no se redondea a cero, ni en el desglose de un porcentaje', async () => {
    expect([0.0433, 1.2403, 0, 12, null].map(fmtPart)).toEqual(['0,04', '1,2', '0', '12', '–'])
    expect(withUnit(0.3, '%')).toBe('0,3 %')
    expect(fmtRatio({ numerator: 0.02, denominator: 1.96 })).toBe('0,02 de 2 min')
    table([metric({ id: 'occupancy_thirds', name: 'Ocupación', unit: '%', value: 3, breakdown: [{ key: 'final', label: 'Último tercio (min)', value: 0.0433, n: 0 }] })])
    await userEvent.click(screen.getByRole('button', { name: /Ocupación/ }))
    expect(screen.getByText('Último tercio (min)').closest('li, tr, div')!.textContent).toContain('0,04')
  })
  it('la tasa se lee con lo que la explica, salvo que ya esté dicho al lado', () => {
    const rate = { value: 561.6, per_min: 90, label: 'por 90 min revisados (2,1 min), muestra pequeña' }
    expect(fmtRate(rate)).toBe('561,6 por 90 min revisados (2,1 min), muestra pequeña')
    expect(fmtRate(rate, rate.label)).toBe('561,6 por 90 min')
    expect(fmtRate({ ...rate, value: null, label: 'Sin tasa: no constan los minutos.' })).toBe('Sin tasa: no constan los minutos.')
    expect(fmtRate(null)).toBeNull()
  })
  it('una nota solo sube a la cabecera si la repite la mayoría', () => {
    expect(commonText(['a', 'a', null])).toBe('a')
    // Dos de cuatro no son casi todas: cada una lleva la suya.
    expect(commonText(['a', 'a', 'b', null])).toBeNull()
    expect(commonText([null, null])).toBeNull()
  })
  it('la posición se lee con mayúscula inicial', () => {
    expect(positionText({ position_label: 'mediocentro', role: 'midfielder' })).toBe('Mediocentro')
    expect(positionText({ position_label: '', role: null })).toBeNull()
  })
})

describe('estados de una métrica', () => {
  it('un cero observado se enseña como 0 y dice que se ha mirado', () => {
    table([metric({ id: 'recoveries', name: 'Recuperaciones', value: 0, status: 'zero', n: 0 })])
    const row = screen.getByRole('row', { name: /Recuperaciones/ })
    expect(within(row).getAllByText('0')).toHaveLength(2)
    expect(within(row).getByText('Cero observado')).toBeTruthy()
  })
  it('un dato parcial enseña cifra, denominador y minutos, y abre exactamente sus jugadas con el motivo', async () => {
    const open = table([metric({ id: 'pass_pct', name: 'Pases completados %', unit: '%', value: 86.7, status: 'partial', reason: 'Observado: 40 de 90 min.', numerator: 13, denominator: 15, unknown: 2, event_ids: ['a', 'b'], coverage: { observed_min: 40, scope_min: 90, ratio: 0.44, basis: 'reviewed' } })])
    const row = screen.getByRole('row', { name: /Pases completados %/ })
    for (const text of ['Parcial', '13 de 15', '2 sin resultado', '40 de 90 min']) expect(within(row).getByText(text, { exact: false })).toBeTruthy()
    await userEvent.click(within(row).getByRole('button', { name: 'Pases completados %: 87 %. Ver las jugadas (2)' }))
    expect(open).toHaveBeenCalledWith({ title: 'Pases completados %', event_ids: ['a', 'b'], note: 'Observado: 40 de 90 min.' })
  })
  it('un porcentaje con pocas acciones lo lleva escrito junto a la cifra, en la tabla y entre las principales', () => {
    const few = metric({ id: 'duels', name: 'Duelos ganados %', unit: '%', value: 100, status: 'partial', small_sample: true, numerator: 2, denominator: 2, n: 2 })
    table([metric(), few])
    const cell = (name: RegExp) => within(screen.getByRole('row', { name })).getAllByRole('cell')[0]
    expect(within(cell(/Duelos ganados %/)).getByText('Muestra pequeña')).toBeTruthy()
    expect(within(cell(/Pases/)).queryByText('Muestra pequeña')).toBeNull()
    render(<Highlights metrics={[few]} onEvidence={vi.fn()} />)
    expect(within(screen.getByRole('listitem')).getByText('Muestra pequeña')).toBeTruthy()
  })
  it('lo pendiente y lo no disponible van aparte, con lo que les falta y sin ningún cero', () => {
    table([
      metric({ id: 'a', name: 'Duelos ganados', value: null, status: 'pending', n: 0, reason: 'Hay 3 propuestas sin confirmar.' }),
      metric({ id: 'b', name: 'Velocidad máxima', value: null, status: 'unavailable', n: 0, reason: 'Falta medir el campo.' }),
      metric({ id: 'c', name: 'Distancia', value: null, status: 'unavailable', n: 0, reason: 'Falta medir el campo.' }),
    ])
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('Pendiente de revisar.').parentElement!.textContent).toContain('Hay 3 propuestas sin confirmar.')
    // Dos métricas con la misma falta se explican una sola vez.
    expect(screen.getAllByText('Falta medir el campo.', { exact: false })).toHaveLength(1)
    expect(document.body.textContent).not.toMatch(/(^|\D)0(\D|$)/)
  })
  it('una cifra parcial enseña su motivo a la vista; si es el mismo para casi todas, una sola vez', () => {
    const partial = (id: string, reason: string) => metric({ id, name: id, status: 'partial', reason })
    render(<Highlights metrics={[partial('a', 'Falta la segunda parte.'), partial('b', 'Falta la segunda parte.'), partial('c', 'Sin contrastar.')]} onEvidence={vi.fn()} />)
    expect(screen.getAllByText('Falta la segunda parte.', { exact: false })).toHaveLength(1)
    expect(within(screen.getAllByRole('listitem')[2]).getByText('Sin contrastar.')).toBeTruthy()
  })
  it('entre las cifras principales, sin dato es una raya y su motivo', () => {
    render(<Highlights metrics={[metric({ name: 'Paradas %', unit: '%', value: null, status: 'unavailable', reason: 'No hay tiros a puerta.' })]} onEvidence={vi.fn()} />)
    const item = screen.getByRole('listitem')
    expect(within(item).getByText('–')).toBeTruthy()
    expect(within(item).getByText('No hay tiros a puerta.')).toBeTruthy()
    expect(within(item).queryByRole('button')).toBeNull()
    expect(item.textContent).not.toContain('0')
  })
})

describe('minutos', () => {
  const x: Exposure = { played_min: null, played_source: 'none', recorded_min: 40, visible_min: 25, reliable_min: null, calibrated_min: null, reviewed_min: 0, by_period: [] }
  it('null es «No disponible» y no dibuja barra; un cero sí se dice', () => {
    const { container } = render(<ExposureBars exposure={x} player />)
    const row = (name: string) => within(screen.getByText(name).closest('li')!)
    expect(row('Jugados').getByText('No disponible')).toBeTruthy()
    expect(row('Bien identificado').getByText('No disponible')).toBeTruthy()
    expect(row('Revisados').getByText('0 min')).toBeTruthy()
    // Eje hasta 40: grabados llena la barra y en imagen, 25/40.
    expect([...container.querySelectorAll<HTMLElement>('.exp-track i')].map((i) => i.style.width)).toEqual(['100%', '62.5%', '0%'])
  })
  it('en varios partidos dice en cuántos falta y cuánto suma el resto; no el motivo de uno solo', () => {
    const y = { ...x, visible_min: null }
    render(<ExposureBars exposure={y} each={[x, y, { ...x, visible_min: 10 }]} player />)
    const row = (name: string) => within(screen.getByText(name).closest('li')!)
    expect(row('En imagen').getByText('Falta en 1 de 3 partidos. En el resto suma 35 min')).toBeTruthy()
    expect(row('En imagen').getByText('No disponible')).toBeTruthy()
    expect(row('Bien identificado').getByText('Falta confirmar en el editor quién es')).toBeTruthy()
  })
  it('el eje acaba en un número redondo que lo cubre todo', () => expect([0, 2.7, 40, 41, 93].map(niceMax)).toEqual([1, 3, 40, 50, 100]))
})

it('sin tasa no se lee ningún cero junto a las acciones, y la fila con tasa en una sola columna dice que no se compara', async () => {
  const out = metric({ id: 'recoveries', name: 'Recuperaciones', value: 3, status: 'partial', rate: { value: null, per_min: 90, label: 'Sin tasa: ninguna de sus 3 acciones cae en los 45 min revisados' } })
  const rated = metric({ id: 'recoveries', name: 'Recuperaciones', value: 1, rate: { value: 2, per_min: 90, label: 'por 90 min del tramo observado (45 de 90 min)' } })
  table([out])
  expect(screen.getByRole('row', { name: /Recuperaciones/ }).textContent).toMatch(/3.*Sin tasa: ninguna de sus 3 acciones/)
  expect(screen.getByRole('row', { name: /Recuperaciones/ }).textContent).not.toMatch(/(^|\D)0 por/)
  cleanup()
  vi.spyOn(api, 'metricCards').mockResolvedValue({ metrics: [{ id: 'recoveries', area: 'd' }], areas: [{ id: 'd', label: 'Defensa' }], criteria: [], zones: [] } as unknown as Awaited<ReturnType<typeof api.metricCards>>)
  const exposure = { played_min: 90, reviewed_min: 45 } as Exposure
  const data = { warnings: [], columns: ['Uno', 'Dos'].map((label) => ({ key: label, label, exposure, role: null, format: 'F11', warnings: [] })),
    rows: [{ metric_id: 'recoveries', name: 'Recuperaciones', unit: '', cells: [out, rated], comparable: false, note: 'No hay tasa de Uno, y los totales solos no se pueden comparar.', small_sample: false }] } as unknown as CompareResult
  render(<QueryClientProvider client={new QueryClient()}><CompareTable data={data} onEvidence={vi.fn()} /></QueryClientProvider>)
  const row = await screen.findByRole('row', { name: /Recuperaciones/ })
  for (const text of ['No comparable', 'No hay tasa de Uno', 'Sin tasa: ninguna de sus 3 acciones']) expect(within(row).getByText(text, { exact: false })).toBeTruthy()
})

describe('evolución entre partidos', () => {
  const game = (id: string, date: string, m: MetricValue, format: 'F11' | 'F7' = 'F11') => ({ match: { id, title: id, date, format, created_at: date }, exposure: null, participation: null, metrics: [m] }) as unknown as PlayerProfile['matches'][number]
  const rated = (value: number, min: number) => metric({ value, rate: { value: (value * 90) / min, per_min: 90, label: '' }, coverage: { observed_min: min, scope_min: 90, ratio: min / 90, basis: '' } })
  it('compara recuentos por minutos, en orden de fecha y con la base a la vista', () => {
    const e = evolutionOf([game('B', '2026-02-01', rated(20, 45)), game('A', '2026-01-01', rated(30, 90))], 'passes')!
    expect(e.points.map((p) => [p.title, p.value, p.base])).toEqual([['A', 30, '30 en 90 min'], ['B', 40, '20 en 45 min']])
    expect(e.unit).toBe('por 90 min revisados')
    expect(segmentsOf(e)).toEqual([[0, 1]])
  })
  it('no une por encima de un hueco ni entre formatos distintos', () => {
    const none = metric({ value: null, status: 'unavailable', reason: 'Sin revisar.' })
    const e = evolutionOf([game('A', '2026-01-01', rated(1, 90)), game('B', '2026-01-02', rated(2, 90)), game('C', '2026-01-03', none), game('D', '2026-01-04', rated(3, 90)), game('E', '2026-01-05', rated(4, 90), 'F7')], 'passes')!
    expect(segmentsOf(e)).toEqual([[0, 1]])
    expect(e.points[2]).toMatchObject({ value: null, base: '', reason: 'Sin revisar.' })
  })
  it('sin minutos en alguno enseña totales sueltos, no una tendencia', () => {
    const e = evolutionOf([game('A', '2026-01-01', rated(10, 90)), game('B', '2026-01-02', metric({ value: 12, rate: { value: null, per_min: 90, label: '' } }))], 'passes')!
    expect(e.points.map((p) => p.value)).toEqual([10, 12])
    expect(segmentsOf(e)).toEqual([])
  })
  it('debajo de cada punto, solo las acciones que caen en los minutos revisados', () => {
    const some = metric({ value: 5, rate: { value: 4, per_min: 90, label: 'por 90 min del tramo observado (45 de 90 min; 2 de sus 5 acciones)' }, coverage: { observed_min: 45, scope_min: 90, ratio: 0.5, basis: '' } })
    const none = metric({ value: 3, rate: { value: null, per_min: 90, label: 'Sin tasa: ninguna de sus 3 acciones cae en los 45 min revisados' }, coverage: some.coverage })
    const bases = (...m: MetricValue[]) => evolutionOf(m.map((x, i) => game(`P${i}`, `2026-01-0${i + 1}`, x)), 'passes')!.points.map((p) => [p.value, p.base])
    expect(bases(some, rated(30, 90))).toEqual([[4, '2 en 45 min'], [30, '30 en 90 min']])
    expect(bases(none, rated(30, 90))).toEqual([[3, none.rate!.label], [30, '30 en 90 min']])
  })
  it('el partido sin dato aparece como «sin dato»', () => {
    const e = evolutionOf([game('A', '2026-01-01', rated(30, 90)), game('B', '2026-01-02', metric({ value: null, status: 'pending' }))], 'passes')!
    render(<MemoryRouter><EvolutionChart evolution={e} onEvidence={vi.fn()} /></MemoryRouter>)
    expect(screen.getByText('sin dato')).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})

describe('filtros y columnas en la dirección', () => {
  const match = { main_player_id: 'yo', own_side: 'home' as const, home_team_id: 'mio', away_team_id: 'otro', periods: [{ id: 'p1' }] } as Parameters<typeof readFilters>[1]
  it('sin elegir nada, la persona seguida; con filtros, solo los válidos llegan al servidor', () => {
    expect(toQuery('m', readFilters(new URLSearchParams(), match))).toEqual({ match_ids: ['m'], player_id: 'yo' })
    expect(toQuery('m', readFilters(new URLSearchParams('quien=e:otro&parte=p1&presion=tight&fase=inventada&marcador=losing'), match))).toEqual({ match_ids: ['m'], team_id: 'otro', period_ids: ['p1'], pressure: 'tight', score_state: 'losing' })
    expect(readFilters(new URLSearchParams('parte=de-otro-partido'), match).period).toBeNull()
  })
  it('la descarga lleva los mismos filtros que la pantalla', () => {
    const url = api.statsCsvUrl('m', scopeOf(readFilters(new URLSearchParams('quien=e:otro&parte=p1&zona=final&fase=attack&marcador=losing&presion=tight'), match)))
    expect(Object.fromEntries(new URL(url, 'http://x').searchParams)).toEqual({ team_id: 'otro', period_ids: 'p1', zone: 'final', phase: 'attack', score_state: 'losing', pressure: 'tight' })
  })
  it('una columna se guarda y se recupera igual', () => {
    const c = { subject: { kind: 'player' as const, id: 'j1' }, matches: ['m1'], period: 'p2', filters: {} }
    expect(parseColumn(columnParam(c))).toEqual(c)
    expect(columnQuery(c, ['x'])).toEqual({ match_ids: ['m1'], player_id: 'j1', period_ids: ['p2'] })
    expect(columnQuery({ ...c, matches: [], period: null }, ['x', 'y'])).toEqual({ match_ids: ['x', 'y'], player_id: 'j1' })
    expect(parseColumn('todos~m1~')).toBeNull()
  })
  it('una columna puede juntar partidos y filtrar por rol, rival, sede, zona, presión y fase', () => {
    const c = { subject: { kind: 'player' as const, id: 'j1' }, matches: ['m1', 'm2'], period: null, filters: { rol: 'winger', sede: 'home', rival: 'e2', zona: 'final', presion: 'tight', fase: 'attack' } }
    expect(parseColumn(columnParam(c))).toEqual(c)
    expect(columnQuery(c, ['x'])).toEqual({ match_ids: ['m1', 'm2'], player_id: 'j1', role: 'winger', venue: 'home', rival_id: 'e2', zone: 'final', pressure: 'tight', phase: 'attack' })
    // Una parte es de un solo partido: con dos, no se pide.
    expect(parseColumn('j:j1~m1,m2~p1')!.period).toBeNull()
  })
  it('de entrada propone las dos partes del último partido o, si no tiene, los dos últimos', () => {
    const who = { kind: 'player' as const, id: 'yo' }, match = { id: 'm2', periods: [{ id: 'p1' }, { id: 'p2' }], segments: ['p1', 'p2'].map((period_id) => ({ kind: 'play', period_id })) } as Parameters<typeof proposal>[1]
    expect(proposal(who, match, ['m2', 'm1'])!.map((c) => [c.matches[0], c.period])).toEqual([['m2', 'p1'], ['m2', 'p2']])
    expect(proposal(who, { ...match, segments: match.segments.slice(1) }, ['m2', 'm1'])!.map((c) => [c.matches[0], c.period])).toEqual([['m2', null], ['m1', null]])
    expect(proposal(who, { ...match, segments: [] }, ['m2'])).toBeNull()
  })
  it('solo se aparta la fila que no dice nada en ninguna columna', () => {
    expect(isFlat({ cells: [metric({ value: 0 }), metric({ value: null })] })).toBe(true)
    expect(isFlat({ cells: [metric({ value: 0 }), metric({ value: 1 })] })).toBe(false)
  })
})
