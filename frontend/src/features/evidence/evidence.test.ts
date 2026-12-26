import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import type { Clip, MatchEvent, Sequence } from '@/api/types'
import { eventsByIds, loadChain, neighbour, wantedOf, type ChainItem } from './chain'

const event = (id: string) => ({ id, match_id: 'm', asset_id: 'v', t: 10, clip: { t_start: 5, t_end: 15 }, clock: { label: '00:10' }, type_label: 'Pase', player_name: 'Alba', team_name: null, outcome: 'success' }) as unknown as MatchEvent
afterEach(() => vi.restoreAllMocks())

describe('vídeo de una cifra', () => {
  it('salta las jugadas sin vídeo y se para en los extremos', () => {
    const items = ['v', null, null, 'v'].map((asset_id) => ({ asset_id })) as ChainItem[]
    expect(neighbour(items, 0, 1)).toBe(3)
    expect(neighbour(items, 3, -1)).toBe(0)
    expect(neighbour(items, 3, 1)).toBeNull()
  })
  it('pide cientos de jugadas por tandas y las devuelve en el orden pedido', async () => {
    const ids = Array.from({ length: 170 }, (_, i) => `e${i}`)
    const spy = vi.spyOn(api, 'events').mockImplementation(async (f) => ({ events: [...f.ids!].reverse().map(event), total: 0 }) as unknown as Awaited<ReturnType<typeof api.events>>)
    const found = await eventsByIds(ids)
    expect(spy.mock.calls.map(([f]) => f.ids!.length)).toEqual([80, 80, 10])
    expect(found.map((e) => e.id)).toEqual(ids)
  })
  it('junta jugadas, clips y secuencias, y dice cuántas ya no existen', async () => {
    vi.spyOn(api, 'events').mockResolvedValue({ events: [event('e1')] } as unknown as Awaited<ReturnType<typeof api.events>>)
    vi.spyOn(api, 'clips').mockResolvedValue([{ id: 'c1', match_id: 'm', asset_id: 'v', t_start: 1, t_end: 4, title: 'Clip', comment: '', match_title: 'Partido', clock: { label: '00:01' } }] as unknown as Clip[])
    vi.spyOn(api, 'sequences').mockResolvedValue([{ id: 's1', match_id: 'm', asset_id: 'v', t_start: 2, t_end: 9, title: '', phase: 'attack', clock: { label: '00:02' } }, { id: 'otra' }] as unknown as Sequence[])
    const refs = [{ kind: 'event', id: 'e1' }, { kind: 'event', id: 'e1' }, { kind: 'event', id: 'borrada' }, { kind: 'clip', id: 'c1' }, { kind: 'sequence', id: 's1', match_id: 'm' }, { kind: 'metric', id: 'passes' }] as Parameters<typeof wantedOf>[0]
    const { items, lost } = await loadChain(wantedOf(refs), () => 'Logrado')
    expect(items.map((i) => [i.title, i.start, i.end])).toEqual([['Secuencia', 2, 9], ['Pase · Logrado', 5, 15], ['Clip', 1, 4]])
    expect(lost).toBe(1)
  })
})
