// Pruebas en navegador. Compila en una carpeta temporal, la sirve en local y reparte los casos entre varias pestañas.
//   npm run e2e            todos los casos
//   npm run e2e -- salinas solo los que contengan ese texto en el nombre o el fichero
//   npm run e2e -- --dist  usa la carpeta dist ya compilada
// Hace falta Playwright con Chromium (npm i -g playwright && npx playwright install chromium). El juego no lo necesita.
import { createRequire } from 'node:module'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url)), shots = fileURLToPath(new URL('.capturas/', import.meta.url))
let chromium
try { ({ chromium } = createRequire(import.meta.url)('playwright')) } catch { console.error('No encuentro Playwright. Instálalo con: npm i -g playwright && npx playwright install chromium'); process.exit(2) }

const args = process.argv.slice(2), filter = args.filter(a => !a.startsWith('--')).join(' ').toLowerCase()
const outDir = args.includes('--dist') ? 'dist' : `node_modules/.e2e/${process.pid}`
if (outDir !== 'dist') await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true } })
const server = await preview({ root, logLevel: 'error', build: { outDir }, preview: { port: 0, strictPort: false } })
const url = server.resolvedUrls.local[0]
await mkdir(shots, { recursive: true })

const cases = []
for (const f of (await readdir(new URL('casos/', import.meta.url))).filter(x => x.endsWith('.mjs')).sort())
  for (const c of (await import(new URL(`casos/${f}`, import.meta.url))).default) if (`${f.replace('.mjs', '')}: ${c.name}`.toLowerCase().includes(filter)) cases.push({ file: f.replace('.mjs', ''), ...c })

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
const started = Date.now(), failed = []
let next = 0
const worker = async () => {
  while (next < cases.length) {
    const c = cases[next++], t0 = Date.now()
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, ...c.options })
    const page = await context.newPage(), noise = []
    page.setDefaultTimeout(10_000)
    page.on('pageerror', e => noise.push(`excepción: ${e.message}`))
    page.on('console', m => { if (m.type() === 'error') noise.push(`consola: ${m.text()}`) })
    try {
      await page.goto(url)
      await c.run(page, { url, shots, context })
      if (noise.length) throw new Error(noise.join('\n'))
      console.log(`  bien   ${c.file}: ${c.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
    } catch (e) {
      const shot = `${shots}${c.file}-${cases.indexOf(c)}.png`
      await page.screenshot({ path: shot }).catch(() => {})
      failed.push(c)
      console.log(`  FALLA  ${c.file}: ${c.name}\n         ${String(e.message).split('\n').slice(0, 6).join('\n         ')}\n         ${shot}`)
    }
    await context.close()
  }
}
await Promise.all(Array.from({ length: Math.min(4, cases.length) }, worker))
await browser.close()
await server.close()
if (outDir !== 'dist') await rm(new URL(`../${outDir}`, import.meta.url), { recursive: true, force: true })
console.log(`${cases.length - failed.length} de ${cases.length} casos bien en ${((Date.now() - started) / 1000).toFixed(1)} s`)
process.exit(failed.length || !cases.length ? 1 : 0)
