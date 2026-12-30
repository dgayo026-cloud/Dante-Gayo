import { expect, test } from 'vitest'

// El disco de un Mac no distingue mayúsculas: con `receiving.ts` y `Receiving.tsx`, `./Receiving` da el que no es y la interfaz no compila. En Linux no se nota.
test('no hay dos módulos que solo se distingan por las mayúsculas', () => {
  const seen = new Map<string, string>()
  const clashes: string[][] = []
  for (const path of Object.keys(import.meta.glob('./**/*.{ts,tsx}'))) {
    const name = path.replace(/\.tsx?$/, '').replace(/\/index$/, '').toLowerCase()
    if (seen.has(name)) clashes.push([seen.get(name)!, path])
    seen.set(name, path)
  }
  expect(seen.size).toBeGreaterThan(50)
  expect(clashes).toEqual([])
})
