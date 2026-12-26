import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ChangeGroup } from '@/api/types'
import { Toasts } from '@/ui'
import { cacheEvent, stepHistory, toastUndo } from './edits'
import { event } from './pruebas'

const changed = new ApiError(409, 'paso_cambiado', 'El último cambio ya no es ese.', { group_id: 'nota', label: 'Editar pase' })
const step = (id: string, undone = false) => ({ id, label: id, undone, changes: [] }) as unknown as ChangeGroup

describe('«Deshacer» del aviso', () => {
  beforeEach(() => vi.restoreAllMocks())
  const setup = async () => {
    vi.spyOn(api, 'history').mockResolvedValue([step('borrado')])
    const undo = vi.spyOn(api, 'undo').mockResolvedValue({ group: step('borrado', true) })
    render(<Toasts />)
    await act(async () => { await toastUndo('m', 'Pase borrado') })
    return undo
  }
  it('deshace ese paso y ningún otro, y «Rehacer» vuelve a ese mismo', async () => {
    const undo = await setup(), redo = vi.spyOn(api, 'redo').mockResolvedValue({ group: step('borrado') })
    await act(async () => { fireEvent.click(screen.getByText('Deshacer')) })
    expect(undo).toHaveBeenCalledExactlyOnceWith('m', 'borrado')
    await act(async () => { fireEvent.click(screen.getByText('Rehacer')) })
    expect(redo).toHaveBeenCalledExactlyOnceWith('m', 'borrado')
  })
  it('con otro cambio detrás el servidor no toca nada: se dice sin asustar cuál es, se ofrece ese y se vuelve a leer el partido', async () => {
    const undo = await setup(), refreshed = vi.spyOn(queryClient, 'invalidateQueries')
    undo.mockRejectedValueOnce(changed)
    await act(async () => { fireEvent.click(screen.getByText('Deshacer')) })
    expect(screen.getByText(/No se ha deshecho nada.*«Editar pase»/).closest('.toast')?.className).not.toMatch(/error|bad/)
    await waitFor(() => expect(refreshed).toHaveBeenCalled())
    await act(async () => { fireEvent.click(screen.getByText('Deshacer eso')) })
    expect(undo).toHaveBeenLastCalledWith('m', 'nota')
  })
  it('el botón se retira al guardar otra jugada', async () => {
    await setup()
    act(() => cacheEvent('m', event('e2', 3)))
    expect(screen.queryByText('Deshacer')).toBeNull()
    expect(screen.getAllByText('Pase borrado').length).toBeGreaterThan(0)
  })
})

describe('Ctrl + Z', () => {
  beforeEach(() => vi.restoreAllMocks())
  const press = async (dir: 'undo' | 'redo', history: ChangeGroup[]) => {
    vi.spyOn(api, 'history').mockResolvedValue(history)
    const call = vi.spyOn(api, dir).mockResolvedValue({ group: step('x') })
    render(<Toasts />)
    await act(async () => { await stepHistory('m', dir) })
    return call
  }
  it('pide el último sin deshacer, y se salta el que ya no se puede', async () => {
    expect(await press('undo', [step('c', true), { ...step('b'), stuck: true }, step('a')])).toHaveBeenCalledExactlyOnceWith('m', 'a')
  })
  it('rehace el primero de los deshechos', async () => {
    expect(await press('redo', [step('c', true), step('b', true), step('a')])).toHaveBeenCalledExactlyOnceWith('m', 'b')
  })
  it('sin saber seguro cuál toca, no exige ninguno', async () => {
    expect(await press('redo', Array.from({ length: 50 }, (_, i) => step(`p${i}`, true)))).toHaveBeenCalledExactlyOnceWith('m', undefined)
  })
})
