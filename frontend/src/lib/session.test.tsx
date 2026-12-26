import { act, renderHook } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it } from 'vitest'
import { usePlace } from './session'

beforeEach(() => sessionStorage.clear())

const open = (url: string) => {
  const place: { now: ReturnType<typeof usePlace<'asunto'>> | null } = { now: null }
  const Page = () => { place.now = usePlace('revision.m', ['asunto']); return null }
  const router = createMemoryRouter([{ path: '/r', element: <Page /> }, { path: '/otra', element: null }], { initialEntries: [url] })
  const view = renderHook(() => null, { wrapper: () => <RouterProvider router={router} /> })
  return { place, router, close: view.unmount }
}

it('lo elegido va a la dirección y al volver por la pestaña sigue ahí', () => {
  const a = open('/r')
  act(() => a.place.now![1]({ asunto: 'x' }))
  expect(a.router.state.location.search).toBe('?asunto=x')
  a.close()
  expect(open('/r').place.now![0].asunto).toBe('x')
})
it('un enlace manda sobre lo recordado', () => {
  const a = open('/r')
  act(() => a.place.now![1]({ asunto: 'x' }))
  a.close()
  expect(open('/r?asunto=y').place.now![0].asunto).toBe('y')
})
it('quitarlo limpia los dos sitios', () => {
  const a = open('/r?asunto=y')
  act(() => a.place.now![1]({ asunto: null }))
  expect(a.router.state.location.search).toBe('')
  a.close()
  expect(open('/r').place.now![0].asunto).toBeNull()
})
it('lo que acaba cuando ya se está en otra pantalla se recuerda sin traer de vuelta', async () => {
  const a = open('/r')
  const late = a.place.now![1]
  await act(() => a.router.navigate('/otra'))
  act(() => late({ asunto: 'x' }))
  expect(a.router.state.location.pathname + a.router.state.location.search).toBe('/otra')
  a.close()
  expect(open('/r').place.now![0].asunto).toBe('x')
})
