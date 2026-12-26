import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { Button, Field, Input, Modal } from '.'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false }
})

function Page({ field = true }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Abrir</Button>
      <Modal open={open} title="Nuevo jugador" onClose={() => setOpen(false)}>{field ? <Field label="Nombre">{(p) => <Input {...p} />}</Field> : <p>¿Seguro?</p>}</Modal>
    </>
  )
}
describe('foco de los diálogos', () => {
  it('empieza en el primer campo, no en «Cerrar», y vuelve a donde estaba', () => {
    render(<Page />)
    const opener = screen.getByText('Abrir')
    opener.focus(); fireEvent.click(opener)
    expect(document.activeElement).toBe(screen.getByLabelText('Nombre'))
    act(() => screen.getByLabelText('Cerrar').click())
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

describe('tocar el fondo de un diálogo', () => {
  const opened = () => { render(<Page />); fireEvent.click(screen.getByText('Abrir')); return screen.getByRole('dialog', { hidden: true }) }
  it('cierra', () => {
    const d = opened()
    fireEvent.pointerDown(d); fireEvent.click(d)
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull()
  })
  it('no cierra si el gesto empezó en otro sitio: el toque que lo abrió, o un texto que se estaba seleccionando', () => {
    const d = opened()
    fireEvent.click(d)
    fireEvent.pointerDown(screen.getByLabelText('Nombre')); fireEvent.click(d)
    expect(screen.queryByRole('dialog', { hidden: true })).toBeTruthy()
  })
})
