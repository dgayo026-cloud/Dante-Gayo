import { describe, expect, it } from 'vitest'
import type { ChangeGroup } from '@/api/types'
import { byMatchOrder, clockAt, mapTime } from '@/features/player/matchClock'
import { stepRate } from '@/features/player/Transport'
import { frameAt, seekPoint } from '@/lib/time'
import { changedFields } from './EventForm'
import { filterEvents } from './EventsPanel'
import { locateTarget } from './locate'
import { editorUrl } from './openInEditor'
import { searchItems } from './Palette'
import { asset, clock, event, match, period, segment, tax } from './pruebas'
import { eventRows, follow, hitEvent, neighbour, visibleEvents, zoomAt } from './timelineView'
import { readTarget } from './useUrlState'
import { EMPTY_WORK, perMinute, touch } from './workMeter'

describe('fotogramas en vídeo de frecuencia variable', () => {
  // Móvil que baja de 30 a 15 fps con poca luz: 0, 33, 67, 133, 200, 233 ms.
  const frames = new Float64Array([0, 0.033, 0.067, 0.133, 0.2, 0.233])
  it('el fotograma que se ve es el último que ya ha empezado', () => {
    expect(frameAt(frames, 0.1)).toBe(2)
    expect(frameAt(frames, 0.133)).toBe(3)
    expect(frameAt(frames, 0.13295)).toBe(3)               // redondeo del navegador
    expect(frameAt(frames, 99)).toBe(5)
    expect(frameAt(new Float64Array(), 1)).toBe(-1)
  })
  it('avanzar de uno en uno pasa por todos una vez, también en los tramos lentos', () => {
    const seen = [0]
    for (let i = 0; i < 5; i++) seen.push(frameAt(frames, seekPoint(frames, seen.at(-1)! + 1)))
    expect(seen).toEqual([0, 1, 2, 3, 4, 5])
  })
  it('el instante pedido cae dentro del fotograma, lejos del borde', () => {
    expect(seekPoint(frames, 1)).toBeCloseTo(0.05, 6)      // 33–67 ms: a la mitad
    expect(seekPoint(frames, 2)).toBeCloseTo(0.087, 6)     // 67–133 ms: como mucho 20 ms dentro
  })
})

describe('reloj y cámaras', () => {
  const m = match({
    assets: [asset('v1'), asset('v2', { sync_ref_asset_id: 'v1', sync_offset_s: 30 }), asset('suelto')], periods: [period('p1', 1), period('p2', 2)],
    segments: [segment('s1', { t_start: 60, t_end: 2820 }), segment('s2', { period_id: 'p2', t_start: 3600, t_end: 6300 })],
  })
  it('el reloj es el del partido, con añadido, y fuera de las partes no se inventa', () => {
    expect(clockAt(m, 'v1', 60 + 754).label).toBe('12:34')
    expect(clockAt(m, 'v1', 60 + 2700 + 50).label).toBe('45+00:50')
    expect(clockAt(m, 'v1', 3600 + 18 * 60).label).toBe('63:00')
    expect(clockAt(m, 'v1', 3000).label).toBeNull()
  })
  it('la segunda cámara da el mismo reloj; la que no está sincronizada, ninguno', () => {
    expect(mapTime(m.assets, 'v1', 'v2', 814)).toBe(784)
    expect(clockAt(m, 'v2', 784).label).toBe('12:34')
    expect(mapTime(m.assets, 'v1', 'suelto', 814)).toBeNull()
  })
  it('el añadido de la primera parte va antes que el comienzo de la segunda', () => {
    const late = { asset_id: 'v1', t: 1, clock: clock('45+2:00', { period_id: 'p1', period_s: 2820 }) }, start = { asset_id: 'v1', t: 0, clock: clock('45:10', { period_id: 'p2', period_s: 10 }) }
    const none = { asset_id: 'v1', t: 0, clock: clock('vídeo', { period_id: null, period_s: null }) }
    expect([none, start, late].sort(byMatchOrder(m, (x) => x.t))).toEqual([late, start, none])
  })
})

describe('abrir en el sitio exacto', () => {
  const m = match({ assets: [asset('v1'), asset('v2')], segments: [segment('cal', { kind: 'excluded', t_start: 0, t_end: 60 }), segment('s1', { t_start: 60 })] })
  const e = event('e1', 75.52, { asset_id: 'v2' })
  it('va y vuelve por la dirección', () => {
    const url = editorUrl('m', { asset: 'v2', t: 75.52, evento: 'e1', jugador: 'yo' })
    expect(url.startsWith('/partido/m/editor?')).toBe(true)
    expect(readTarget(new URLSearchParams(url.split('?')[1]))).toEqual({ asset: 'v2', t: 75.52, evento: 'e1', jugador: 'yo' })
  })
  it('con un evento, a su vídeo y su instante; sin nada, al comienzo de la primera parte', () => {
    expect(locateTarget(m, [e], { evento: 'e1' })).toMatchObject({ assetId: 'v2', t: 75.52, eventId: 'e1' })
    expect(locateTarget(m, [e], {})).toMatchObject({ assetId: 'v1', t: 60, eventId: null })
    expect(locateTarget(m, [e], { asset: 'v1', t: 12 })).toMatchObject({ assetId: 'v1', t: 12 })
  })
  it('un evento borrado o un instante sin sentido no rompen nada', () => {
    expect(locateTarget(m, [], { evento: 'ya-no', t: null })).toMatchObject({ assetId: 'v1', t: 60, eventId: null })
    expect(readTarget(new URLSearchParams('t=hola')).t).toBeNull()
  })
})

describe('cronología', () => {
  const rows = eventRows([event('a', 10), event('b', 40, { family: 'pressing', t_end: 55, kind: 'episode' }), event('no', 20, { review_status: 'rejected' })], tax, 'yo', (_, t) => t)
  it('una fila por familia con datos, en el orden del vocabulario y sin rechazados', () => {
    expect(rows.map((r) => [r.family, r.events.map((e) => e.id)])).toEqual([['participation', ['a']], ['pressing', ['b']]])
  })
  it('un episodio que empezó antes de lo que se ve sigue viéndose y se puede pulsar', () => {
    const view = { start: 50, span: 10 }
    expect(visibleEvents(rows[1].events, view).map((e) => e.id)).toEqual(['b'])
    expect(hitEvent(rows[1].events, view, 1000, 300)?.id).toBe('b')      // t = 53
    expect(hitEvent(rows[1].events, view, 1000, 800)).toBeNull()         // t = 58, a 300 px del final
  })
  it('acercar deja quieto el instante bajo el puntero y no se sale del vídeo', () => {
    const v = zoomAt({ start: 0, span: 6000 }, 4, 3000, 6000)
    expect(v).toEqual({ start: 2250, span: 1500 })
    expect(zoomAt({ start: 0, span: 6000 }, 0.5, 100, 6000)).toEqual({ start: 0, span: 6000 })
  })
  it('al reproducir, pasa de página cuando el cursor llega al borde', () => {
    expect(follow({ start: 0, span: 100 }, 50, 6000)).toEqual({ start: 0, span: 100 })
    expect(follow({ start: 0, span: 100 }, 96, 6000)).toEqual({ start: 86, span: 100 })
  })
  it('siguiente y anterior parten del evento elegido, aunque haya dos en el mismo instante', () => {
    const list = [{ id: 'a', t: 10 }, { id: 'b', t: 10 }, { id: 'c', t: 20 }]
    expect(neighbour(list, 10, 1, 'a')?.id).toBe('b')
    expect(neighbour(list, 10, 1, 'b')?.id).toBe('c')
    expect(neighbour(list, 15, -1, 'c')?.id).toBe('b')                   // te has movido: manda el instante
    expect(neighbour(list, 20, 1, 'c')).toBeNull()
  })
})

describe('lista, buscador, historial y medidor', () => {
  it('el filtro por defecto oculta los rechazados y busca en notas y etiquetas sin mirar tildes', () => {
    const list = [event('a', 1, { notes: 'Presión alta' }), event('b', 2, { review_status: 'rejected' }), event('c', 3, { player_id: 'otro' })]
    const ids = (f: Partial<Parameters<typeof filterEvents>[1]>) => filterEvents(list, { what: '', status: 'active', mine: false, text: '', ...f }, 'yo').map((e) => e.id)
    expect(ids({})).toEqual(['a', 'c'])
    expect(ids({ mine: true })).toEqual(['a'])
    expect(ids({ text: 'presion' })).toEqual(['a'])
    expect(ids({ status: 'rejected' })).toEqual(['b'])
  })
  it('el buscador pone delante lo que empieza por lo escrito', () => {
    const items = ['Pase', 'Contrapase', 'Recibe pase', 'Tiro'].map((label) => ({ id: label, label, group: '', run: () => undefined }))
    expect(searchItems(items, 'pas').map((i) => i.id)).toEqual(['Pase', 'Recibe pase', 'Contrapase'])
  })
  it('el historial dice qué cambió, sin los campos de mantenimiento', () => {
    const g = { changes: [{ entity: 'events', entity_id: 'e', before: { outcome: null, notes: '', updated_at: 1 }, after: { outcome: 'success', notes: '', updated_at: 2 } }] } as unknown as ChangeGroup
    expect(changedFields(g, 'e')).toEqual(['outcome'])
  })
  it('el medidor suma el trabajo y descuenta los parones', () => {
    let w = touch(EMPTY_WORK, 0)
    for (const at of [20_000, 60_000, 400_000, 430_000]) w = touch(w, at)      // el parón de 340 s no cuenta
    expect(w.activeMs).toBe(90_000)
    expect(perMinute({ ...w, events: 12 })).toBe(8)                            // 12 en minuto y medio
    expect(perMinute({ ...EMPTY_WORK, activeMs: 10_000, events: 3 })).toBeNull()
  })
  it('las velocidades suben y bajan por la lista y se paran en los extremos', () => {
    expect([stepRate(1, 1), stepRate(1, -1), stepRate(2, 1), stepRate(0.25, -1)]).toEqual([1.25, 0.75, 2, 0.25])
  })
})
