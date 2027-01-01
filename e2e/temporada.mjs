// Un fin de semana con el equipo, en un navegador real y contra la aplicación real:
// Equipos → competición y grupo → jornada → vídeo → camisetas y alineación → jugadas → temporada → comparar → vídeo.
//
//   node e2e/temporada.mjs             todo
//   VER=1 node e2e/temporada.mjs       con la ventana del navegador a la vista
//
// Todo es inventado: el calendario es el de docs/ejemplos y los vídeos son sintéticos. No acredita nada sobre vídeo real.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Aplicacion, apoyo, BACKEND, chromium } from './servidor.mjs'

const T0 = Date.now()
const segundos = () => ((Date.now() - T0) / 1000).toFixed(1).padStart(6)
const app = new Aplicacion(Number(process.env.PUERTO ?? 8792))
const carpeta = await mkdtemp(join(tmpdir(), 'entrelineas-temporada-'))
const MUESTRA = resolve(BACKEND, '../docs/ejemplos/calendario-sintetico.csv')
const MIO = 'C.E. Cabrils Juvenil A'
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
      const foto = join(tmpdir(), 'entrelineas-temporada-fallo.png')
      await page.screenshot({ path: foto, fullPage: true }).catch(() => {})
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
const boton = (name, en = page) => en.getByRole('button', { name, exact: typeof name === 'string' })
const ir = async (ruta) => { await page.goto(app.url + ruta); await page.waitForLoadState('load') }
const videoListo = () => page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.readyState >= 2 && !v.seeking })
const partido = (id) => app.api('GET', `/matches/${id}`)
const partidos = () => app.api('GET', '/matches')
const eventos = async (id) => (await app.api('GET', `/events?match_id=${id}`)).events.sort((a, b) => a.t - b.t)
const encuentro = async (jornada) => (await app.api('GET', `/catalog/fixtures?project_id=${proyecto}&team_id=${equipo}&limit=100`)).fixtures.find((f) => f.matchday === jornada)

let proyecto, equipo, primero, segundo, verdad, yo, otro
try {
  await paso('preparar vídeos de prueba y abrir la aplicación', async () => {
    await apoyo('crear', carpeta)
    verdad = JSON.parse(await readFile(join(carpeta, 'datos.json'), 'utf8'))
    await app.preparar()
    await app.arrancar()
    await abrirNavegador()
  })

  // ── Competición, grupo y equipo ───────────────────────────────────────────────────────────
  await paso('traer el calendario desde Equipos → Competiciones', async () => {
    await ir('/equipos')
    await page.getByRole('link', { name: 'Competiciones' }).click()
    await boton('Importar calendario').first().click()
    await page.getByTestId('calendario').setInputFiles(MUESTRA)
    const importar = boton(/^Importar \d+/)
    await importar.waitFor()
    assert.equal((await app.api('GET', '/catalog/sources')).length, 0, 'la vista previa no guarda nada')
    await importar.click()
    await page.getByText('Calendario importado').waitFor()
    await boton('Ver lo importado').click()
  })

  await paso('buscar el equipo, distinguir los del mismo club y vincularlo', async () => {
    await page.getByLabel('Buscar club o equipo').fill('cabrils')
    for (const letra of ['A', 'B']) await boton(new RegExp(`^Vincular a mi equipo: C.E. Cabrils Juvenil ${letra}`)).first().waitFor()
    await boton(/^Vincular a mi equipo: C.E. Cabrils Juvenil A/).first().click()
    await page.getByLabel(/Crear un equipo nuevo/).check()
    await boton('Vincular').click()
    await page.getByText('Vinculado con').waitFor()
    await page.locator('li', { hasText: 'Vinculado con' }).getByRole('link', { name: 'Ver grupo' }).click()
    await page.getByText('Clasificación', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Clasificación', { exact: true }).waitFor()
    proyecto = (await app.api('GET', '/projects'))[0].id
    const equipos = await app.api('GET', `/teams?project_id=${proyecto}`)
    assert.deepEqual(equipos.map((t) => t.name), [MIO], 'solo existe el equipo vinculado, no los de todo el grupo')
    equipo = equipos[0].id
  })

  // ── De la jornada al vídeo ────────────────────────────────────────────────────────────────
  const importarJornada = async (n, ruta, origen, material) => {
    await ir(`/equipos/${equipo}`)
    await boton(new RegExp(`^Añadir vídeo a J${n} `)).click()
    const d = page.getByRole('dialog')
    await d.getByTestId('archivo').setInputFiles(ruta)
    await d.getByLabel('Grabado con').selectOption(origen)
    await d.getByLabel('Qué contiene').selectOption(material)
    await boton('Importar', d).click()
    return app.hasta(`el partido de la jornada ${n} con su vídeo`, async () => {
      const id = (await encuentro(n))?.match_id
      return id && (await partido(id)).assets[0]?.status === 'ready' && id
    }, 90_000)
  }

  await paso('añadir el vídeo de Veo a la jornada 1', async () => {
    primero = await importarJornada(1, verdad.partido.ruta, 'veo', 'part')
    const m = await partido(primero)
    assert.deepEqual([m.season, m.matchday, m.home_team_name, m.own_side, m.assets[0].recorded_with, m.assets[0].material], ['2026-27', 1, MIO, 'home', 'veo', 'part'])
    assert.equal((await partidos()).length, 1)
  })

  await paso('matar la aplicación y encontrar el partido, su jornada y el vídeo', async () => {
    const antes = await partido(primero)
    await page.close()
    await app.matar('SIGKILL')
    await app.arrancar()
    await abrirNavegador()
    const m = await partido(primero)
    assert.deepEqual([m.fixture.fixture.id, m.home_team_id, m.assets.map((a) => [a.id, a.duration_s])], [antes.fixture.fixture.id, antes.home_team_id, antes.assets.map((a) => [a.id, a.duration_s])])
  })

  // ── Preparar: parte, camisetas, alineación ────────────────────────────────────────────────
  const marcarParte = async (id, fin) => {
    await ir(`/partido/${id}/configurar?paso=partes`)
    await videoListo()
    for (const [cuando, accion] of [['00:01.00', 'Empieza aquí'], [fin, 'Termina aquí']]) {
      const tiempo = page.getByLabel('Tiempo de vídeo')
      await tiempo.fill(cuando)
      await tiempo.press('Enter')
      await videoListo()
      await boton(accion).first().click()
      await page.waitForTimeout(400)
    }
    await app.hasta('la parte', async () => (await partido(id)).segments.some((s) => s.kind === 'play' && s.t_end > 5))
  }

  await paso('marcar la parte y confirmar las camisetas, también al revés', async () => {
    await marcarParte(primero, '00:23.00')
    await ir(`/partido/${primero}/configurar?paso=equipos`)
    await boton('Mirar los colores').click()
    const camisetas = () => app.api('GET', `/matches/${primero}/shirts`)
    const vistas = await app.hasta('los colores', async () => { const s = await camisetas(); return s.status === 'ready' && s }, 120_000)
    assert.ok(vistas.groups.filter((g) => g.kind === 'team').length >= 2, JSON.stringify(vistas.groups.map((g) => [g.hex, g.kind])))
    const local = page.getByRole('button', { name: /^Es el local, la de color/ }), visitante = page.getByRole('button', { name: /^Es el visitante, la de color/ })
    await local.first().waitFor()
    await local.nth(0).click()
    await visitante.nth(1).click()
    await boton('Confirmar camisetas').click()
    const puestas = await app.hasta('las camisetas', async () => { const s = await camisetas(); return s.confirmed && s.kits })
    await boton('Están al revés').click()
    const giradas = await app.hasta('las camisetas cambiadas', async () => { const s = await camisetas(); return s.kits.home.shirt !== puestas.home.shirt && s.kits })
    assert.deepEqual([giradas.home.shirt, giradas.away.shirt], [puestas.away.shirt, puestas.home.shirt])
    await boton('Están al revés').click()
    await app.hasta('las camisetas de antes', async () => (await camisetas()).kits.home.shirt === puestas.home.shirt)
  })

  const poner = async (id, dorsal, nombre) => {
    await page.getByLabel('Dorsal', { exact: true }).fill(String(dorsal))
    const quien = page.getByRole('combobox', { name: 'Nombre del jugador' })
    await quien.fill(nombre)
    await quien.press('Enter')
    return app.hasta(nombre, async () => (await partido(id)).participations.find((p) => p.player_name === nombre))
  }

  await paso('poner a dos jugadores con su dorsal, un cambio y decir quién soy', async () => {
    await ir(`/partido/${primero}/configurar?paso=jugador`)
    yo = (await poner(primero, 8, 'Persona Uno')).player_id
    otro = (await poner(primero, 14, 'Persona Dos')).player_id
    await page.getByLabel('Cómo participó Persona Uno').selectOption('starter')
    await page.getByLabel('Cómo participó Persona Dos').selectOption('bench')
    await app.hasta('titular y suplente', async () => { const p = (await partido(primero)).participations; return p.find((x) => x.player_id === yo).starter === true && p.find((x) => x.player_id === otro).starter === false })
    await boton('Más de Persona Uno').click()
    await boton('Soy yo').first().click()
    await app.hasta('quién soy', async () => (await partido(primero)).main_player_id === yo)
  })

  // ── Dos jornadas etiquetadas, con otro dorsal en la segunda ───────────────────────────────
  const etiquetar = async (id, jugadas) => {
    for (const [t, tecla, tipo] of jugadas) {
      const antes = (await eventos(id)).length
      await ir(`/partido/${id}/editor?t=${t}`)
      await videoListo()
      await page.waitForTimeout(500)
      await page.keyboard.press(tecla)
      const e = await app.hasta(`${tipo} en ${t}`, async () => { const x = await eventos(id); return x.length > antes && x.find((y) => Math.abs(y.t - t) < 0.2) })
      assert.deepEqual([e.type, e.player_id], [tipo, yo])
    }
  }

  await paso('etiquetar mis jugadas de la jornada 1', async () => {
    await etiquetar(primero, [[6, 'r', 'reception'], [9, 'p', 'pass'], [12, 'p', 'pass']])
  })

  await paso('jornada 2: otro vídeo, mismo jugador y otro dorsal', async () => {
    segundo = await importarJornada(2, verdad.movil.ruta, 'phone', 'part')
    assert.equal((await partido(segundo)).own_side, 'away')
    await marcarParte(segundo, '00:11.00')
    await ir(`/partido/${segundo}/configurar?paso=jugador`)
    await boton(/^(Usar la última alineación|Usar la plantilla|Añadir a los que faltan)/).first().click()
    await app.hasta('la alineación', async () => (await partido(segundo)).participations.filter((p) => [yo, otro].includes(p.player_id)).length === 2)
    assert.equal((await partido(segundo)).main_player_id, yo, '«Soy yo» se dice una sola vez')
    const dorsal = page.getByLabel('Dorsal de Persona Uno')
    await dorsal.fill('10')
    await dorsal.press('Enter')
    await app.hasta('el dorsal nuevo', async () => (await partido(segundo)).participations.find((p) => p.player_id === yo).number === 10)
    assert.equal((await partido(primero)).participations.find((p) => p.player_id === yo).number, 8, 'la jornada 1 no cambia')
    await etiquetar(segundo, [[4, 'p', 'pass']])
  })

  // ── El calendario cambia y nada se pierde ─────────────────────────────────────────────────
  await paso('volver a importar el calendario con la jornada 1 aplazada', async () => {
    const antes = [await partido(primero), await eventos(primero), (await partidos()).length, (await app.api('GET', '/catalog/sources')).length]
    const texto = await readFile(MUESTRA, 'utf8')
    const cambiado = texto.replaceAll('2026-12-20', '2026-12-27').split(/\r?\n/).map((l) => (l.includes(';S26-JG1-01-1;') ? l.replace('2026-10-03;16:30;jugado', '2026-11-18;20:00;aplazado').replace(/;0;1$/, ';;') : l))
    const ruta = join(carpeta, 'calendario-nuevo.csv')
    await writeFile(ruta, cambiado.join('\r\n'))
    await ir('/equipos/competiciones')
    await boton('Importar calendario').first().click()
    await page.getByTestId('calendario').setInputFiles(ruta)
    await boton(/^Importar \d+/).click()
    await page.getByText('Calendario importado').waitFor()
    const f = await encuentro(1), m = await partido(primero)
    assert.deepEqual([f.status, f.date, f.match_id], ['postponed', '2026-11-18', primero])
    assert.deepEqual([m.assets.map((a) => a.id), m.date, await eventos(primero), (await partidos()).length, (await app.api('GET', '/catalog/sources')).length], [antes[0].assets.map((a) => a.id), antes[0].date, antes[1], antes[2], antes[3]])
  })

  // ── Mi temporada ──────────────────────────────────────────────────────────────────────────
  await paso('mi temporada: tres pases en dos jornadas, con el dorsal de cada una', async () => {
    await ir(`/jugadores/${yo}?temporada=2026-27`)
    await page.getByRole('heading', { level: 1, name: 'Persona Uno' }).waitFor()
    await page.getByText('Dorsal 8', { exact: false }).first().waitFor()
    await page.getByText('Dorsal 10', { exact: false }).first().waitFor()
    await boton(/^Pases intentados: 3/).first().waitFor()
  })

  await paso('de la cifra a la jornada, a sus jugadas, al vídeo y vuelta', async () => {
    await boton(/^Pases intentados: 3/).first().click()
    const d = page.getByRole('dialog', { name: 'Pases intentados' })
    await d.getByText('Sale de 2 jornadas de 2').waitFor()
    await boton(/^J1 · .*: 2/, d).click()
    await page.waitForFunction(() => document.querySelectorAll('.ev .ev-item').length === 2)
    const en = await (await page.waitForFunction(() => { const v = document.querySelector('.ev video'); return v && v.readyState >= 2 && !v.seeking && v.currentTime > 0 && v.currentTime })).jsonValue()
    const { t_start, t_end } = (await eventos(primero))[1].clip
    assert.ok(en >= t_start - 0.1 && en <= t_end + 0.1, `el vídeo está en ${en}, la jugada va de ${t_start} a ${t_end}`)
    await boton('Volver a las jornadas').click()
    await d.waitFor()
    await page.keyboard.press('Escape')
  })

  await paso('corregir de quién es una jugada cambia los dos totales y no el del equipo', async () => {
    const e = (await eventos(primero))[2]
    const pases = async (q) => (await app.api('GET', `${q}/season?season=2026-27`)).totals.metrics.find((x) => x.id === 'passes').value
    const delEquipo = await pases(`/teams/${equipo}`)
    assert.equal(await pases(`/players/${yo}`), 3)
    await ir(`/partido/${primero}/editor?evento=${e.id}`)
    await videoListo()
    await page.getByLabel(/^(Jugador|Quién)/).first().selectOption({ label: '14 · Persona Dos' }).catch(async () => { await page.getByLabel(/^(Jugador|Quién)/).first().selectOption(otro) })
    await app.hasta('el cambio de jugador', async () => (await eventos(primero)).find((x) => x.id === e.id).player_id === otro)
    assert.deepEqual([await pases(`/players/${yo}`), await pases(`/players/${otro}`), await pases(`/teams/${equipo}`)], [2, 1, delEquipo])
    await ir(`/jugadores/${yo}?temporada=2026-27`)
    await boton(/^Pases intentados: 2/).first().waitFor()
  })

  await paso('comparar a los dos en las mismas jornadas y en todas las suyas', async () => {
    await ir(`/comparar?jugador=${yo}&jugador=${otro}&temporada=2026-27`)
    await page.getByRole('table').waitFor()
    await page.getByText(/^En \d partidos?/).first().waitFor()
    await boton('Todos sus partidos de la selección').click()
    await page.waitForURL(/jornadas=todas/)
    await page.reload()
    await page.getByRole('table').waitFor()
    assert.equal(await page.getByLabel('Jugador 2').inputValue(), otro)
  })

  await paso('el calendario del equipo dice qué falta, y la temporada se descarga con sus filtros', async () => {
    await ir(`/equipos/${equipo}`)
    await page.getByText('Aplazado').first().waitFor()
    await page.getByText('Sin grabación').filter({ visible: true }).first().waitFor()
    const estados = Object.fromEntries((await app.api('GET', `/teams/${equipo}/calendar`)).rows.map((r) => [r.matchday, r.state]))
    assert.equal(estados[3], 'none')
    assert.notEqual(estados[1], 'none')
    await ir(`/jugadores/${yo}?temporada=2026-27`)
    const [descarga] = await Promise.all([page.waitForEvent('download'), boton('Descargar temporada (CSV)').click()])
    const csv = await readFile(await descarga.path(), 'utf8')
    assert.match(csv, /2026-27/)
    assert.doesNotMatch(descarga.suggestedFilename(), /Persona/, 'el nombre del archivo no lleva el de nadie')
  })

  await paso('en un móvil de 390 px nada se sale', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    for (const ruta of ['/equipos/competiciones', `/equipos/${equipo}`, `/jugadores/${yo}`, `/comparar?jugador=${yo}&jugador=${otro}`, ...['video', 'partes', 'equipos', 'jugador', 'resumen'].map((x) => `/partido/${primero}/configurar?paso=${x}`)]) {
      await ir(ruta)
      await page.waitForTimeout(800)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), ruta)
    }
  })

  assert.deepEqual(avisos, [], 'la consola del navegador está limpia')
  console.log(`\n${hechos} pasos en ${segundos().trim()} s.`)
} catch {
  process.exitCode = 1
} finally {
  await navegador?.close()
  await app.limpiar()
  await rm(carpeta, { recursive: true, force: true })
}
