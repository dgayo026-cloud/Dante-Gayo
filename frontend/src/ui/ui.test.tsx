import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { Button, Field, Input, Modal } from '.'
import { useKeepFocus, useScrollMemory } from './focus'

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

describe('foco al desaparecer lo que se ha pulsado', () => {
  it('si quien abrió el diálogo ya no está, va a la fila en la que estaba', () => {
    function Row() {
      const [open, setOpen] = useState(false), [done, setDone] = useState(false)
      return <ul><li data-testid="fila">{done ? <span>Subiendo</span> : <Button onClick={() => setOpen(true)}>Añadir vídeo</Button>}<Modal open={open} title="Importar" onClose={() => { setDone(true); setOpen(false) }}><p>Nada que escribir</p></Modal></li></ul>
    }
    render(<Row />)
    const opener = screen.getByText('Añadir vídeo')
    opener.focus(); fireEvent.click(opener)
    act(() => screen.getByLabelText('Cerrar').click())
    expect(document.activeElement).toBe(screen.getByTestId('fila'))
  })
  it('un botón que se cambia por su resultado deja el foco en su bloque; el de otro sitio no se toca', async () => {
    function Block() {
      const box = useKeepFocus<HTMLElement>(), [step, setStep] = useState(0)
      return <><section ref={box} aria-label="Camisetas">{step === 0 ? <Button onClick={() => setStep(1)}>Mirar</Button> : <p>Mirando</p>}</section><Button onClick={() => setStep(0)}>Fuera</Button></>
    }
    render(<Block />)
    const look = screen.getByText('Mirar')
    look.focus(); fireEvent.click(look)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Camisetas' })))
    const out = screen.getByText('Fuera')
    out.focus(); fireEvent.click(out)
    await screen.findByText('Mirar')
    expect(document.activeElement).toBe(out)
  })
})

describe('altura de la página', () => {
  function Screen() {
    const box = useScrollMemory<HTMLDivElement>(), nav = useNavigate(), at = useLocation().pathname
    return <div ref={box} data-testid="caja"><p>{at}</p><button onClick={() => void nav('/clip')}>clip</button><button onClick={() => void nav('?rol=winger', { replace: true })}>filtrar</button><button onClick={() => void nav(-1)}>atrás</button></div>
  }
  it('al volver está donde se dejó, una pantalla nueva empieza arriba y filtrar no mueve nada', async () => {
    render(<MemoryRouter initialEntries={['/jugador']}><Screen /></MemoryRouter>)
    const box = screen.getByTestId('caja'), down = (y: number) => { box.scrollTop = y; fireEvent.scroll(box) }
    down(2454)
    fireEvent.click(screen.getByText('filtrar'))
    expect(box.scrollTop).toBe(2454)
    down(1800)
    fireEvent.click(screen.getByText('clip'))
    await screen.findByText('/clip')
    expect(box.scrollTop).toBe(0)
    fireEvent.click(screen.getByText('atrás'))
    await screen.findByText('/jugador')
    expect(box.scrollTop).toBe(1800)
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
