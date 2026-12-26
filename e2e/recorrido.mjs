// El flujo de una persona, de punta a punta, en un navegador real y contra la aplicación real.
//
//   node e2e/recorrido.mjs             todo
//   VER=1 node e2e/recorrido.mjs       con la ventana del navegador a la vista
//
// Todo se hace con la interfaz. La API solo se consulta para comprobar lo que ha quedado guardado.
// Los vídeos son sintéticos y llevan escrito el número de cada fotograma: así se comprueba el corte exacto de los MP4.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Aplicacion, apoyo, chromium } from './servidor.mjs'

const T0 = Date.now()
const segundos = () => ((Date.now() - T0) / 1000).toFixed(1).padStart(6)
const app = new Aplicacion(Number(process.env.PUERTO ?? 8791))
const videos = await mkdtemp(join(tmpdir(), 'entrelineas-videos-'))
let navegador, page, hechos = 0
const avisos = []

async function paso(nombre, fn) {
  try {
    await fn()
    hechos++
    console.log(`${segundos()} s  ✓ ${nombre}`)
  } catch (e) {
    console.error(`${segundos()} s  ✗ ${nombre}\n`, e)
    if (page) {
      const foto = join(tmpdir(), 'entrelineas-e2e-fallo.png')
      await page.screenshot({ path: foto }).catch(() => {})
      console.error(`Pantalla en ${foto} · ${page.url()}`)
    }
    if (avisos.length) console.error('Consola del navegador:\n' + avisos.join('\n'))
    throw e
  }
}

async function abrirNavegador() {
  navegador ??= await chromium.launch({ headless: !process.env.VER })
  page = await navegador.newPage({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' })
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => avisos.push(`error: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(m.text())) avisos.push(`consola: ${m.text()}`) })
}
const boton = (name, exact = true) => page.getByRole('button', { name, exact })
const ir = async (ruta) => { await page.goto(app.url + ruta); await page.waitForLoadState('load') }
const videoListo = () => page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.readyState >= 2 && !v.seeking })
const instante = () => page.evaluate(() => document.querySelector('video').currentTime)
const partido = () => app.api('GET', `/matches/${id}`)
const eventos = async () => (await app.api('GET', `/events?match_id=${id}`)).events.sort((a, b) => a.t - b.t)

let id, verdad, marcados, exportados
try {
  await paso('preparar vídeos de prueba y abrir la aplicación', async () => {
    await apoyo('crear', videos)
    verdad = JSON.parse(await readFile(join(videos, 'datos.json'), 'utf8'))
    await app.preparar()
    await app.arrancar()
    await abrirNavegador()
  })

  // ── Fase 0: importar y reabrir ────────────────────────────────────────────────────────────
  await paso('importar un vídeo desde la biblioteca', async () => {
    await ir('/')
    await boton('Importar vídeo').first().click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByTestId('archivo').setInputFiles(verdad.partido.ruta)
    await dialogo.getByLabel('Título').fill('Prueba de punta a punta')
    await dialogo.getByRole('button', { name: 'Importar', exact: true }).click()
    id = await app.hasta('que exista el partido con su vídeo', async () => {
      const m = (await app.api('GET', '/matches'))[0]
      return m && m.n_assets === 1 && m.id
    })
  })

  await paso('matar la aplicación a media importación y recuperarla al volver', async () => {
    await app.hasta('que empiece la importación', async () => (await partido()).jobs.some((j) => j.kind === 'ingest' && j.status !== 'queued'))
    const estado = (await partido()).assets[0].status
    await app.matar('SIGKILL')
    await app.arrancar()
    const m = await app.hasta('que el vídeo quede listo', async () => { const x = await partido(); return x.assets[0].status === 'ready' && x }, 90_000)
    assert.equal(m.title, 'Prueba de punta a punta')
    assert.ok(Math.abs(m.assets[0].duration_s - verdad.partido.duracion) < 0.1, `duración ${m.assets[0].duration_s}`)
    console.log(`           (al matarla estaba en «${estado}»; ${m.jobs.find((j) => j.kind === 'ingest').attempts} intento(s))`)
    await ir('/')
    await page.getByRole('heading', { name: 'Prueba de punta a punta' }).waitFor()
  })

  await paso('un archivo que no es un vídeo se explica y se puede quitar', async () => {
    await boton('Importar vídeo').first().click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByTestId('archivo').setInputFiles(join(videos, 'falso.mp4'))
    await dialogo.getByLabel('Título').fill('Archivo falso')
    await dialogo.getByRole('button', { name: 'Importar', exact: true }).click()
    const fila = page.locator('li,article').filter({ has: page.getByRole('heading', { name: 'Archivo falso' }) }).last()
    await fila.getByText('El archivo no es un vídeo que se pueda leer', { exact: false }).waitFor()
    await fila.getByText('No se pudo subir').waitFor()
    await fila.getByRole('button', { name: /borrar/i }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: /borrar/i }).last().click()
    await app.hasta('que desaparezca', async () => (await app.api('GET', '/matches')).length === 1)
  })

  // ── Preparar el partido ───────────────────────────────────────────────────────────────────
  await paso('marcar una parte, poner equipos y elegir al jugador', async () => {
    await ir(`/partido/${id}/configurar`)
    await videoListo()
    const tiempo = page.getByLabel('Tiempo de vídeo')
    for (const [cuando, accion] of [['00:01.00', 'Empieza aquí'], ['00:23.00', 'Termina aquí']]) {
      await tiempo.fill(cuando)
      await tiempo.press('Enter')
      await videoListo()
      await boton(accion).first().click()
      await page.waitForTimeout(400)
    }
    await page.getByRole('tab', { name: /Equipos y sentido/ }).or(boton(/Equipos y sentido/)).first().click()
    for (const [campo, nombre] of [[/local/i, 'Los míos'], [/visitante/i, 'Los otros']]) {
      const c = page.getByRole('combobox', { name: campo }).first()
      await c.fill(nombre)
      await c.press('Enter')
      await app.hasta(`el equipo ${nombre}`, async () => { const m = await partido(); return [m.home_team_name, m.away_team_name].includes(nombre) })
    }
    await boton('Los míos').click()
    await app.hasta('mi equipo', async () => (await partido()).own_side === 'home')
    await page.getByRole('tab', { name: /^Jugador/ }).or(boton(/^Jugador/)).first().click()
    await page.getByLabel('Nombre', { exact: true }).first().fill('Yo')
    await boton('Seguir a este jugador').click()
    const m = await app.hasta('el jugador seguido', async () => { const x = await partido(); return x.main_player_name === 'Yo' && x })
    assert.equal(m.periods.length >= 1, true)
    const juego = m.segments.find((s) => s.kind === 'play')
    assert.ok(Math.abs(juego.t_start - 1) < 0.05 && Math.abs(juego.t_end - 23) < 0.05, `parte ${juego.t_start}–${juego.t_end}`)
  })

  // ── Fase 1: tres jugadas, tres MP4 con el corte esperado ──────────────────────────────────
  await paso('etiquetar tres jugadas con el teclado, en su fotograma', async () => {
    marcados = []
    for (const [t, tecla, tipo] of [[6.02, 'r', 'reception'], [12.5, 'p', 'pass'], [18.26, 'x', 'loss']]) {
      await ir(`/partido/${id}/editor?t=${t}`)
      await videoListo()
      await page.waitForTimeout(500)
      const visto = await instante()
      await page.keyboard.press(tecla)
      const e = await app.hasta(`el evento ${tipo}`, async () => (await eventos()).find((x) => Math.abs(x.t - t) < 0.2))
      assert.equal(e.type, tipo)
      assert.equal(e.player_name, 'Yo')
      assert.ok(Math.abs(e.t - visto) < 0.021, `${tipo}: en pantalla ${visto}, guardado ${e.t}`)
      marcados.push(e)
    }
    assert.equal((await eventos()).length, 3)
  })

  await paso('corregir una jugada, deshacer y rehacer', async () => {
    const e = marcados[1]
    await ir(`/partido/${id}/editor?evento=${e.id}`)
    await videoListo()
    const panel = page.getByRole('complementary', { name: 'Panel' }).or(page.locator('.ed-panel')).first()
    await panel.getByRole('button', { name: 'Interceptado', exact: true }).first().click()
    const lee = async () => (await eventos()).find((x) => x.id === e.id).outcome
    const corregido = await app.hasta('que se guarde la corrección', async () => { const x = await lee(); return x !== e.outcome && x })
    await page.locator('.ed-video').click({ position: { x: 5, y: 5 }, trial: true })
    await page.keyboard.press('Control+z')
    await app.hasta('que se deshaga', async () => (await lee()) === e.outcome)
    await page.keyboard.press('Control+Shift+z')
    await app.hasta('que se rehaga', async () => (await lee()) === corregido)
  })

  await paso('crear los clips y exportar tres MP4', async () => {
    await ir(`/partido/${id}/clips`)
    await boton('Crear clips de jugadas').click()
    const d = page.getByRole('dialog')
    await d.getByLabel('Segundos antes').fill('2')
    await d.getByLabel('Segundos después').fill('1.5')
    await d.getByRole('button', { name: /^Crear 3 clips/ }).click()
    const clips = await app.hasta('los tres clips', async () => { const c = await app.api('GET', `/clips?match_id=${id}`); return c.length === 3 && c.sort((a, b) => a.t_start - b.t_start) })
    for (const c of clips) {
      await ir(`/partido/${id}/clips?clip=${c.id}`)
      await boton('Exportar este clip').click()
      await app.hasta('que se encargue la exportación', async () => (await app.api('GET', `/exports?match_id=${id}`)).some((x) => x.params.clips?.[0]?.id === c.id))
    }
    exportados = await app.hasta('los tres vídeos', async () => { const x = await app.api('GET', `/exports?match_id=${id}`); return x.length === 3 && x.every((y) => y.status !== 'pending') && x }, 120_000)
    assert.deepEqual(exportados.map((x) => x.status), ['done', 'done', 'done'])
    for (const c of clips) await comprobarCorte(exportados.find((x) => x.params.clips[0].id === c.id), c)
  })

  // ── Todo sigue ahí ────────────────────────────────────────────────────────────────────────
  await paso('cerrar, volver a abrir y encontrarlo todo igual', async () => {
    const antes = [await eventos(), await app.api('GET', `/clips?match_id=${id}`)]
    await page.close()
    await app.matar()
    await app.arrancar()
    await abrirNavegador()
    assert.deepEqual([await eventos(), await app.api('GET', `/clips?match_id=${id}`)], antes)
    await ir(`/partido/${id}/editor?evento=${marcados[0].id}`)
    await videoListo()
    assert.ok(Math.abs((await instante()) - marcados[0].t) < 0.06, 'el enlace abre el vídeo en la jugada')
    await ir(`/partido/${id}/clips`)
    await page.getByText('Exportados').waitFor()
    assert.equal((await fetch(app.url + exportados[0].url)).status, 200)
  })

  // ── Fase 3: de cada número a su vídeo ─────────────────────────────────────────────────────
  await paso('un recuento abre su jugada y el vídeo en ese momento', async () => {
    await ir(`/partido/${id}/datos`)
    await page.getByRole('button', { name: 'Recepciones: 1. Ver las jugadas (1)' }).first().click()
    const cajon = page.locator('aside.ev')
    await cajon.locator('.ev-item').first().waitFor()
    assert.equal(await cajon.locator('.ev-item').count(), 1)
    const en = await (await page.waitForFunction(() => { const v = document.querySelector('aside.ev video'); return v && v.readyState >= 2 && !v.seeking && v.currentTime > 0 && v.currentTime })).jsonValue()
    const { t_start, t_end } = marcados[0].clip
    assert.ok(en >= t_start - 0.1 && en <= t_end + 0.1, `el vídeo está en ${en}, la jugada va de ${t_start} a ${t_end}`)
  })

  // ── El caso principal: qué hizo antes de recibir ──────────────────────────────────────────
  await paso('antes de recibir: empezar unos segundos antes, contestar y ver el recuento', async () => {
    const r = marcados[0]
    await ir(`/partido/${id}/antes-de-recibir`)
    await videoListo()
    await page.waitForFunction((t) => { const v = document.querySelector('video'); return v.currentTime < t - 1 }, r.t)
    const inicio = await instante()
    assert.ok(inicio >= r.t - 15 && inicio < r.t - 1, `empieza en ${inicio}, recibe en ${r.t}`)
    const pregunta = page.getByRole('group', { name: /hombro/i })
    await pregunta.getByRole('button', { name: /Sí/ }).click()
    await app.hasta('que se guarde la respuesta', async () => (await eventos())[0].attrs.scan === 'yes')
    await page.getByRole('button', { name: 'Resumen' }).or(page.getByRole('radio', { name: 'Resumen' })).first().click()
    await page.getByText('Miró por encima del hombro en 1 de 1 recepción en que se ve la cabeza.').waitFor()
    // Contestar no mueve la jugada ni la quita de donde estaba.
    assert.equal((await eventos())[0].t, r.t)
  })

  await paso('recorrer las capas del campo y volver a los datos', async () => {
    await ir(`/partido/${id}/campo`)
    const capas = page.locator('.pp-layers button')
    await capas.first().waitFor()
    const n = await capas.count()
    assert.ok(n >= 5)
    for (let i = 0; i < n; i++) {
      await capas.nth(i).click()
      await page.waitForFunction((k) => document.querySelectorAll('.pp-layers button')[k]?.getAttribute('aria-pressed') === 'true', i)
    }
    await page.getByRole('link', { name: 'Datos', exact: true }).click()
    await page.getByRole('button', { name: 'Recepciones: 1. Ver las jugadas (1)' }).first().waitFor()
  })

  await paso('descargar las jugadas, corregirlas en una hoja de cálculo y traerlas de vuelta', async () => {
    await ir(`/partido/${id}/editor`)
    await videoListo()
    await page.getByLabel('Traer o llevar eventos').click()
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Descargar eventos (CSV)' }).click()])
    const csv = await readFile(await descarga.path(), 'utf8')
    const antes = await eventos(), perdida = antes[2]
    const filas = csv.trimEnd().split(/\r?\n/)
    assert.equal(filas.length, 4, csv)
    const sep = filas[0].includes(';') ? ';' : ',', cabecera = filas[0].replace('\ufeff', '').split(sep)
    const poner = (fila, cambios) => { const c = fila.split(sep); for (const [k, v] of Object.entries(cambios)) c[cabecera.indexOf(k)] = v; return c.join(sep) }
    const cambiadas = filas.map((f) => (f.includes(perdida.id) ? poner(f, { notes: 'Me giré tarde' }) : f))
    const mala = poner(filas[1], { id: '', t: 'casi al final' })
    const ruta = join(videos, 'jugadas.csv')
    await writeFile(ruta, [...cambiadas, mala].join('\r\n'))
    await page.getByLabel('Traer o llevar eventos').click()
    await page.getByRole('button', { name: 'Importar eventos…' }).click()
    const d = page.getByRole('dialog')
    await d.locator('input[type=file]').setInputFiles(ruta)
    await d.getByText('1 fila no se puede importar').waitFor()
    await d.getByText('Fila 5:').waitFor()
    assert.deepEqual(await eventos(), antes, 'comprobar no guarda nada')
    await d.getByRole('button', { name: /^Importar \d/ }).click()
    await app.hasta('que llegue la nota', async () => (await eventos())[2].notes === 'Me giré tarde')
    assert.deepEqual((await eventos()).map((e) => [e.id, e.t]), antes.map((e) => [e.id, e.t]))
  })

  // ── Fase 2: el análisis se cancela y se repite sin perder lo hecho a mano ─────────────────
  const seguimiento = async () => (await partido()).jobs.find((j) => j.kind === 'tracking')
  const analizado = () => app.hasta('que termine el análisis', async () => {
    const j = await seguimiento()
    assert.notEqual(j?.status, 'error', j?.error?.message)
    return j?.status === 'done'
  }, 300_000)
  const enPantalla = async (assetId, t) => (await app.api('GET', `/assets/${assetId}/track-window?t_from=${t - 0.2}&t_to=${t + 0.2}`)).tracks

  await paso('empezar el análisis, cancelarlo y volver a empezarlo', async () => {
    await ir(`/partido/${id}/configurar?paso=jugador`)
    await boton('Empezar a seguir jugadores').click()
    await app.hasta('que esté en marcha', async () => (await seguimiento())?.status === 'running')
    await boton(/^Cancelar/, false).last().click()
    await app.hasta('que se cancele', async () => (await seguimiento()).status === 'canceled')
    assert.equal((await eventos()).length, 3)
    await boton('Empezar a seguir jugadores').click()
    await app.hasta('que vuelva a la cola', async () => (await seguimiento()).status !== 'canceled')
    await analizado()
    const a = (await partido()).assets[0]
    assert.ok((await enPantalla(a.id, 6)).filter((x) => x.cls === 'player').length >= 5, 'hay jugadores seguidos')
  })

  const tramos = async () => {
    const m = await partido()
    return (await app.api('GET', `/matches/${id}/players/${m.main_player_id}/path`)).flatMap((x) => x.spans).filter((x) => x.status === 'confirmed')
  }

  /** Centro de la caja de una pista en un momento, en fracciones de la imagen. */
  const donde = async (assetId, trackId, t) => {
    const x = (await enPantalla(assetId, t)).find((y) => y.id === trackId)
    const k = x.t.reduce((m, v, i) => (Math.abs(v - t) < Math.abs(x.t[m] - t) ? i : m), 0)
    return [x.x[k] + x.w[k] / 2, x.y[k] + x.h[k] / 2]
  }
  /** Clic en un punto de la imagen. El vídeo puede llevar bandas negras: se descuentan. */
  const tocar = async ([x, y]) => {
    const caja = await page.locator('.ed-video video').boundingBox()
    const f = Math.min(caja.width / 1280, caja.height / 720), w = 1280 * f, h = 720 * f
    await page.mouse.click(caja.x + (caja.width - w) / 2 + x * w, caja.y + (caja.height - h) / 2 + y * h)
  }

  const T = 6
  await paso('señalar al jugador sobre la imagen', async () => {
    const a = (await partido()).assets[0]
    // La pista más larga de ese momento: así el corte de después cae dentro.
    const larga = (await app.api('GET', `/assets/${a.id}/tracks?t_from=${T}&t_to=${T}`)).filter((x) => x.cls === 'player').sort((x, y) => (y.t_end - y.t_start) - (x.t_end - x.t_start))[0]
    const centro = await donde(a.id, larga.id, T)
    await ir(`/partido/${id}/editor?t=${T}`)
    await videoListo()
    await page.waitForTimeout(500)
    await page.keyboard.press('k')
    await tocar(centro)
    const ficha = page.getByRole('dialog', { name: '¿Quién es?' })
    await ficha.getByLabel('Quién es', { exact: true }).selectOption({ label: 'Yo' })
    await ficha.getByRole('button', { name: 'Es Yo', exact: true }).click()
    await app.hasta('que quede confirmado', async () => (await tramos()).length > 0)
  })
  await paso('decir que solo es él hasta un punto, repetir el análisis y conservar la corrección', async () => {
    const [uno] = await tramos()
    const corte = Math.min(uno.t_end - 0.3, Math.max(uno.t_start + 0.5, (uno.t_start + uno.t_end) / 2))
    await ir(`/partido/${id}/editor?t=${corte.toFixed(2)}`)
    await videoListo()
    await page.waitForTimeout(500)
    await page.keyboard.press('k')
    await tocar(await donde((await partido()).assets[0].id, uno.track_id, corte))
    await boton('Es Yo solo hasta aquí').click()
    const corregido = await app.hasta('que se guarde el corte', async () => { const t = await tramos(); return t.at(-1).t_end < uno.t_end - 0.05 && t })
    // Otro análisis, de otro rato: las pistas son nuevas y hay que volver a reconocer lo confirmado.
    await ir(`/partido/${id}/configurar?paso=jugador`)
    await page.getByText('Volver a analizar el vídeo').click()
    await page.getByLabel('Qué parte del vídeo').selectOption('all')
    const activo = async () => (await app.api('GET', `/matches/${id}/runs`)).find((r) => r.kind === 'tracking' && r.is_active)?.id
    const antes = (await seguimiento()).id, analisis = await activo()
    await boton('Empezar a seguir jugadores').click()
    await app.hasta('que empiece el segundo análisis', async () => (await seguimiento()).id !== antes)
    await analizado()
    const despues = await tramos()
    assert.notEqual(await activo(), analisis, 'el análisis es otro')
    assert.deepEqual(despues, corregido, 'la corrección sigue exactamente igual')
    // Después del corte nadie se llama «Yo» con seguridad, y antes hay una sola caja con su nombre.
    const conNombre = async (t) => (await enPantalla((await partido()).assets[0].id, t)).filter((x) => x.player_name === 'Yo' && x.identity === 'confirmed').length
    assert.equal(await conNombre(corregido.at(-1).t_end - 0.4), 1)
    assert.equal(await conNombre(corregido.at(-1).t_end + 0.4), 0)
    assert.deepEqual((await eventos()).filter((e) => e.review_status !== 'proposed').map((e) => e.id), marcados.map((e) => e.id))
  })

  // ── Fase 5: dos partidos, el mismo jugador y un informe apoyado en clips ──────────────────
  await paso('segundo partido con el mismo jugador', async () => {
    const primero = id
    await ir('/')
    await boton('Importar vídeo').first().click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByTestId('archivo').setInputFiles(verdad.movil.ruta)
    await dialogo.getByLabel('Título').fill('Segundo partido')
    await dialogo.getByRole('button', { name: 'Importar', exact: true }).click()
    id = await app.hasta('el segundo vídeo', async () => (await app.api('GET', '/matches')).find((m) => m.title === 'Segundo partido' && m.n_assets === 1)?.id, 60_000)
    await app.hasta('que se pueda ver', async () => (await partido()).assets[0].status === 'ready', 90_000)
    await ir(`/partido/${id}/configurar?paso=jugador`)
    await page.getByRole('combobox', { name: 'Jugador', exact: true }).selectOption({ label: 'Yo · Los míos' })
    await app.hasta('el jugador', async () => (await partido()).main_player_name === 'Yo')
    await ir(`/partido/${id}/editor?t=4`)
    await videoListo()
    await page.waitForTimeout(500)
    await page.keyboard.press('r')
    await app.hasta('la recepción', async () => (await eventos()).length === 1)
    const yo = (await partido()).main_player_id
    await ir(`/jugadores/${yo}`)
    await page.getByRole('link', { name: 'Segundo partido' }).waitFor()
    await page.getByRole('link', { name: 'Prueba de punta a punta' }).waitFor()
    id = primero
  })

  await paso('crear un informe, abrir una prueba y exportarlo', async () => {
    await ir(`/partido/${id}/informes`)
    await boton('Crear informe').click()
    await page.waitForURL(/\/informes\//)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.locator('.rp-lines button:enabled, .rp-section .st-figure').first().click()
    await page.locator('aside.ev video').waitFor()
    await page.keyboard.press('Escape')
    await boton('Exportar').first().click()
    const x = await app.hasta('el informe', async () => (await app.api('GET', `/exports?project_id=${(await partido()).project_id}`)).find((e) => e.kind === 'report_html' && e.status === 'done'))
    const html = await (await fetch(app.url + x.url)).text()
    assert.match(html, /Yo/)
    assert.doesNotMatch(html, /src="https?:|href="https?:\/\/(?!127)/, 'el informe no pide nada a internet')
  })

  assert.deepEqual(avisos, [], 'la consola del navegador está limpia')
  console.log(`\n${hechos} pasos en ${segundos().trim()} s.`)
} catch {
  process.exitCode = 1
} finally {
  await navegador?.close()
  await app.limpiar()
  await rm(videos, { recursive: true, force: true })
}

/** Los fotogramas del MP4 son exactamente los que caen en [inicio, fin) del original. */
async function comprobarCorte(exportado, clip) {
  const ruta = join(videos, `${clip.id}.mp4`)
  const r = await fetch(app.url + exportado.url)
  assert.equal(r.status, 200)
  await writeFile(ruta, Buffer.from(await r.arrayBuffer()))
  const vistos = JSON.parse(await apoyo('codigos', ruta))
  const esperados = verdad.partido.tiempos.flatMap((t, i) => (t >= clip.t_start - 1e-4 && t < clip.t_end - 1e-4 ? [i] : []))
  assert.deepEqual(vistos, esperados, `clip ${clip.t_start}–${clip.t_end}`)
}
