import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import type { ChangeGroup } from '@/api/types'
import { Toasts } from '@/ui'
import { cacheEvent, toastUndo } from './edits'
import { event } from './pruebas'

const step = (id: string, undone = false) => ({ id, label: id, undone, changes: [] }) as unknown as ChangeGroup

describe('«Deshacer» del aviso', () => {
  beforeEach(() => vi.restoreAllMocks())
  const setup = async (now: ChangeGroup[]) => {
    const history = vi.spyOn(api, 'history').mockResolvedValueOnce([step('borrado')]).mockResolvedValue(now)
    const undo = vi.spyOn(api, 'undo').mockResolvedValue({ group: step('borrado') })
    render(<Toasts />)
    await act(async () => { await toastUndo('m', 'Pase borrado') })
    return { history, undo }
  }
  it('deshace ese paso si sigue siendo el último', async () => {
    const { undo } = await setup([step('borrado')])
    await act(async () => { fireEvent.click(screen.getByText('Deshacer')) })
    expect(undo).toHaveBeenCalledExactlyOnceWith('m')
  })
  it('con otro cambio detrás no toca nada: lo dice', async () => {
    const { undo } = await setup([step('otro'), step('borrado')])
    await act(async () => { fireEvent.click(screen.getByText('Deshacer')) })
    expect(undo).not.toHaveBeenCalled()
    expect(screen.getByText(/Después has hecho otros cambios/)).toBeTruthy()
  })
  it('el botón se retira al guardar otra jugada', async () => {
    await setup([])
    act(() => cacheEvent('m', event('e2', 3)))
    expect(screen.queryByText('Deshacer')).toBeNull()
    expect(screen.getAllByText('Pase borrado').length).toBeGreaterThan(0)
  })
})
