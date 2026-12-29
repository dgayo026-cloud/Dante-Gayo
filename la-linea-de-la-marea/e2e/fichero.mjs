// Abre la versión de un solo fichero directamente del disco, sin servidor, juega un turno y comprueba que queda guardado.
//   npm run build:unico && node e2e/fichero.mjs
import { createRequire } from 'node:module'
import { assert, advance, send, skipTutorial } from './apoyo.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const url = new URL('../dist-unico/index.html', import.meta.url).href
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = [], outside = []
page.on('pageerror', e => errors.push(e.message))
page.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) outside.push(r.url()) })
await page.goto(url)
await page.getByRole('button', { name: /Empezar servicio/ }).click()
await skipTutorial(page)
await send(page, 'Gaviota', 'mercado')
await advance(page)
await page.goto(url)
await page.getByRole('button', { name: /Continuar.*turno 2/s }).waitFor()
assert.deepEqual(errors, [])
assert.deepEqual(outside, [], 'No debe pedir nada a la red')
await browser.close()
console.log('El fichero se abre sin servidor, se juega, guarda y no pide nada a la red')
