// Arranca y para la aplicación real en una carpeta de datos desechable.
import { spawn, execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const HERE = dirname(fileURLToPath(import.meta.url))
export const BACKEND = resolve(HERE, '../backend')
const run = promisify(execFile)
// Playwright puede estar instalado aquí o en el sistema.
export const { chromium } = createRequire(import.meta.url)('playwright')

export const apoyo = async (...args) =>
  (await run('uv', ['run', 'python', join(HERE, 'apoyo.py'), ...args], { cwd: BACKEND, maxBuffer: 1 << 26 })).stdout

export class Aplicacion {
  constructor(port = 8790) {
    this.port = port
    this.url = `http://127.0.0.1:${port}`
  }

  async preparar() {
    this.datos = await mkdtemp(join(tmpdir(), 'entrelineas-e2e-'))
  }

  async arrancar() {
    this.salida = ''
    this.proc = spawn('uv', ['run', 'entrelineas', 'serve', '--port', String(this.port)], {
      cwd: BACKEND, env: { ...process.env, ENTRELINEAS_DATOS: this.datos }, detached: true })
    for (const s of [this.proc.stdout, this.proc.stderr]) s.on('data', (d) => { this.salida += d })
    for (let i = 0; i < 150; i++) {
      try {
        if ((await fetch(`${this.url}/api/health`)).ok) return
      } catch { /* aún arrancando */ }
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error(`La aplicación no arranca:\n${this.salida.slice(-3000)}`)
  }

  // SIGKILL al grupo entero: equivale a un corte de luz.
  async matar(signal = 'SIGTERM') {
    if (!this.proc) return
    const fin = new Promise((r) => this.proc.once('exit', r))
    process.kill(-this.proc.pid, signal)
    await fin
    this.proc = null
    await new Promise((r) => setTimeout(r, 400))
  }

  async limpiar() {
    await this.matar().catch(() => {})
    if (this.datos) await rm(this.datos, { recursive: true, force: true })
  }

  async api(method, path, body) {
    const r = await fetch(`${this.url}/api${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json()
  }

  async hasta(what, check, timeout = 60_000) {
    const end = Date.now() + timeout
    for (;;) {
      const v = await check()
      if (v) return v
      if (Date.now() > end) throw new Error(`Tiempo agotado esperando: ${what}`)
      await new Promise((r) => setTimeout(r, 300))
    }
  }
}
