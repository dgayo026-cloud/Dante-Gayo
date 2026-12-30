import { fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { TaxonomyDef } from '@/api/types'
import { comboOf, keyLabel, resolveBindings, SHORTCUTS, taxonomyShortcuts, type Scope } from './shortcuts'
import { useShortcuts } from './useShortcuts'

// La taxonomía real: si alguien añade una tecla que pisa un atajo, tiene que saltar aquí.
const taxonomy = JSON.parse(readFileSync('../backend/entrelineas/domain/taxonomy_base.json', 'utf8')) as TaxonomyDef
const defs = [...SHORTCUTS, ...taxonomyShortcuts(taxonomy)]
const key = (k: Partial<KeyboardEvent>) => comboOf({ key: '', code: '', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...k })

describe('definición de atajos', () => {
  it.each<Scope>(['editor', 'revision', 'recibir'])('de fábrica no hay dos acciones con la misma tecla en %s', (scope) => {
    const b = resolveBindings(scope === 'editor' ? defs : SHORTCUTS, {}, scope)
    expect(b.conflicts).toEqual([])
  })
  it('todos los identificadores son únicos', () => expect(new Set(defs.map((d) => d.id)).size).toBe(defs.length))

  it('lo que elige la persona gana, y se dice quién se queda sin tecla', () => {
    const b = resolveBindings(defs, { 'video.silencio': 'r' }, 'editor')
    expect(b.byKey.get('r')).toBe('video.silencio')
    expect(b.keyOf.has('tipo.reception')).toBe(false)
    expect(b.byKey.has('m')).toBe(false)
    expect(b.conflicts).toEqual([{ key: 'r', winner: 'video.silencio', losers: ['tipo.reception'] }])
  })
  it('una tecla vacía deja la acción sin atajo y libera la suya', () => {
    const b = resolveBindings(defs, { 'tipo.reception': '', 'tipo.pass': 'r' }, 'editor')
    expect(b.byKey.get('r')).toBe('tipo.pass')
    expect(b.conflicts).toEqual([])
  })
})

describe('lectura del teclado', () => {
  it('los números van por posición: con mayúsculas, ! en un teclado y " en otro son lo mismo', () => {
    expect(key({ key: '!', code: 'Digit1', shiftKey: true })).toBe('Shift+1')
    expect(key({ key: '"', code: 'Digit2', shiftKey: true })).toBe('Shift+2')
    expect(key({ key: '4', code: 'Numpad4' })).toBe('4')
  })
  it('en teclado español el corchete sale con AltGr y sigue siendo un corchete', () => {
    expect(key({ key: '[', code: 'BracketLeft', ctrlKey: true, altKey: true })).toBe('[')
    expect(key({ key: ']', code: 'BracketRight', ctrlKey: true, altKey: true })).toBe(']')
  })
  it('Ctrl y Cmd valen igual, y un modificador solo no es nada', () => {
    expect(key({ key: 'z', code: 'KeyZ', ctrlKey: true })).toBe('Ctrl+Z')
    expect(key({ key: 'Z', code: 'KeyZ', metaKey: true, shiftKey: true })).toBe('Ctrl+Shift+Z')
    expect(key({ key: 'Shift', code: 'ShiftLeft', shiftKey: true })).toBeNull()
  })
  it('se muestra como se lee', () => {
    expect(keyLabel('Space')).toBe('Espacio')
    expect(keyLabel('Shift+ArrowLeft')).toBe('⇧ ←')
    expect(keyLabel('+')).toBe('+')
  })
  it('en un Mac se enseñan sus teclas: no tiene Supr, y deshacer es con Comando', () => {
    expect(['Ctrl+Shift+Z', 'Delete'].map(keyLabel)).toEqual(['Ctrl ⇧ Z', 'Supr'])
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    expect(['Ctrl+Shift+Z', 'Ctrl++', 'Delete', 'Space'].map(keyLabel)).toEqual(['⌘ ⇧ Z', '⌘ +', '⌫', 'Espacio'])
    platform.mockRestore()
  })
})

describe('dónde actúan', () => {
  const run = vi.fn()
  const bindings = resolveBindings(defs, {}, 'editor')
  function Page({ dialog = false }) {
    useShortcuts(bindings, run)
    return <><input aria-label="nota" /><textarea aria-label="texto" /><select aria-label="lista"><option>a</option></select><input type="checkbox" aria-label="casilla" /><button>Botón</button><div contentEditable suppressContentEditableWarning data-testid="editable">x</div>{dialog && <dialog open>…</dialog>}</>
  }
  it('no se come lo que escribes en un campo', () => {
    render(<Page />); run.mockClear()
    for (const name of ['nota', 'texto', 'lista']) fireEvent.keyDown(screen.getByLabelText(name), { key: 'r', code: 'KeyR' })
    fireEvent.keyDown(screen.getByTestId('editable'), { key: 'r', code: 'KeyR' })
    expect(run).not.toHaveBeenCalled()
  })
  it('fuera de los campos sí, y evita la acción del navegador', () => {
    render(<Page />); run.mockClear()
    expect(fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR' })).toBe(false)
    expect(run).toHaveBeenCalledExactlyOnceWith('tipo.reception')
    fireEvent.keyDown(screen.getByLabelText('casilla'), { key: 'p', code: 'KeyP' })
    expect(run).toHaveBeenLastCalledWith('tipo.pass')
  })
  it('espacio e Intro son del botón con el foco; el resto de teclas sigue valiendo', () => {
    render(<Page />); run.mockClear()
    const button = screen.getByText('Botón')
    fireEvent.keyDown(button, { key: ' ', code: 'Space' }); fireEvent.keyDown(button, { key: 'Enter', code: 'Enter' })
    expect(run).not.toHaveBeenCalled()
    fireEvent.keyDown(button, { key: 'r', code: 'KeyR' })
    expect(run).toHaveBeenCalledExactlyOnceWith('tipo.reception')
  })
  it('un desplegable o una casilla usados con el ratón no se quedan las teclas; si se llegó con el tabulador, sí', () => {
    render(<Page />); run.mockClear()
    const list = screen.getByLabelText('lista'), box = screen.getByLabelText('casilla')
    list.focus(); fireEvent.pointerDown(list)
    expect(fireEvent.keyDown(list, { key: 'r', code: 'KeyR' })).toBe(false)
    expect(run).toHaveBeenCalledExactlyOnceWith('tipo.reception')
    expect(document.activeElement).not.toBe(list)
    box.focus(); fireEvent.pointerDown(box)
    fireEvent.keyDown(box, { key: ' ', code: 'Space' })
    expect(run).toHaveBeenLastCalledWith('video.reproducir')
    run.mockClear(); fireEvent.pointerDown(list); fireEvent.keyDown(document.body, { key: 'Tab', code: 'Tab' }); list.focus()
    fireEvent.keyDown(list, { key: 'r', code: 'KeyR' })
    expect(run).not.toHaveBeenCalled()
  })
  it('con un diálogo abierto no se etiqueta', () => {
    render(<Page dialog />); run.mockClear()
    fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR' })
    expect(run).not.toHaveBeenCalled()
  })
  it('mantener pulsada una tecla repite el movimiento, pero no crea veinte eventos', () => {
    render(<Page />); run.mockClear()
    fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR', repeat: true })
    expect(run).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'ArrowRight', code: 'ArrowRight', repeat: true })
    expect(run).toHaveBeenCalledExactlyOnceWith('video.mas_1')
  })
})
