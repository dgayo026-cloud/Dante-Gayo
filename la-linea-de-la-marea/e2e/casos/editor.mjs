import { readFile } from 'node:fs/promises'
import { advance, assert, closeGate, instant, noOverflow, send } from '../apoyo.mjs'

const MOBILE = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
/** Partida ganadora de la variante con El Faro: 148 personas. La estación nueva se llama `estacion-1` por dentro. */
const FARO = [
  [['Gaviota', 'mercado']],
  [['Gaviota', 'salinas'], ['Sardina', 'parque']],
  [['Gaviota', 'mercado'], ['Sardina', 'estacion-1']],
  [['Gaviota', 'refugio'], ['Sardina', 'parque']],
  [['Sardina', 'estacion-1']],
  [['Gaviota', 'inter'], ['Sardina', 'parque']],
  [['Gaviota', 'mercado'], ['Sardina', 'astilleros']],
  ['compuerta', ['Gaviota', 'muelle'], ['Sardina', 'parque']],
  [['Gaviota', 'mercado'], ['Sardina', 'inter']],
  [['Gaviota', 'refugio'], ['Sardina', 'hospital']],
  [], [],
]

const openEditor = page => page.getByRole('button', { name: /^Editor/ }).click()
async function duplicate(page, name = 'Salinas, 00:17') {
  await openEditor(page)
  await page.getByRole('button', { name: `Duplicar ${name}` }).click()
  await page.locator('.banco').waitFor()
}
const side = page => page.locator('.lado')
const field = (page, label) => side(page).getByLabel(label, { exact: true })
const tab = (page, name) => page.getByRole('tab', { name }).click()
const row = (page, name) => side(page).locator('.fila-titulo, .enlace').filter({ hasText: name }).first()
const saved = page => page.getByText('Guardado en este navegador').waitFor()
/** Punto de la pantalla que corresponde a unas coordenadas del plano. */
const onPlan = (page, x, y) => page.evaluate(([px, py]) => {
  const m = document.querySelector('.marcas'), r = m.getBoundingClientRect(), v = k => Number(m.style.getPropertyValue(k))
  return [r.left + px * v('--s') + v('--tx'), r.top + py * v('--s') + v('--ty')]
}, [x, y])
const placeOf = async (page, id) => page.locator(`[data-estacion="${id}"]`).evaluate(e => [Number(e.style.getPropertyValue('--x')), Number(e.style.getPropertyValue('--y'))])
async function drag(page, id, x, y) {
  const [ax, ay] = await onPlan(page, ...await placeOf(page, id)), [bx, by] = await onPlan(page, x, y)
  await page.mouse.move(ax, ay)
  await page.mouse.down()
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 4 })
  await page.mouse.move(bx, by, { steps: 4 })
  await page.mouse.up()
}
const exported = async page => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar', exact: true }).click()])
  return { name: file.suggestedFilename(), file, data: JSON.parse(await readFile(await file.path(), 'utf8')) }
}
const errorsSay = (page, text) => page.locator('.solo-ancho-editor .revision h3').filter({ hasText: text }).waitFor()

export default [
  {
    name: 'ciclo completo: duplicar, editar, validar, probar, exportar y reimportar',
    async run(page, { shots }) {
      await instant(page)
      await duplicate(page)

      // Un refugio nuevo al este, unido a Parque de Bombas.
      await page.getByRole('button', { name: 'Añadir estación' }).first().click()
      await page.mouse.click(...await onPlan(page, 903, 236))
      await field(page, 'Nombre').fill('El Faro')
      assert.deepEqual(await placeOf(page, 'estacion-1'), [900, 240], 'la rejilla ajusta el sitio')
      await side(page).getByLabel('Es un refugio').check()
      await field(page, 'Aforo del refugio').fill('50')
      await field(page, 'Zona').selectOption({ label: 'Ciudad Alta' })
      await field(page, 'Cota').fill('12')
      await errorsSay(page, 'Sin errores, con')
      await page.locator('.revision').getByRole('button', { name: /Ningún tren puede llegar a El Faro/ }).waitFor()
      await page.getByRole('button', { name: 'Unir con otra' }).click()
      await page.locator('[data-estacion="parque"]').click()
      await side(page).getByRole('heading', { name: 'El Faro–Parque de Bombas' }).waitFor()
      await side(page).getByText('Rampa', { exact: true }).click()
      await field(page, 'Zona').selectOption({ label: 'Ciudad Alta' })
      await field(page, 'Cota').fill('12')
      await field(page, 'Sector que le da corriente').selectOption({ label: 'Sector Norte' })

      // Más gente en Astilleros, y todo lo que lo cuenta, al día.
      await drag(page, 'astilleros', 560, 560)
      assert.deepEqual(await placeOf(page, 'astilleros'), [560, 560])
      await field(page, 'Personas').fill('100')
      await tab(page, 'Misión')
      await field(page, 'Personas que hay que salvar').fill('210')
      await errorsSay(page, '1 error')
      assert.ok(await page.getByRole('button', { name: 'Probar escenario' }).isDisabled())
      await tab(page, 'Agua')
      await page.locator('.solo-ancho-editor').getByRole('button', { name: /el objetivo pide salvar a 210/i }).click()
      assert.equal(await field(page, 'Personas que hay que salvar').evaluate(e => e === document.activeElement), true, 'el aviso lleva a su campo')
      await page.keyboard.press('Control+a')
      await page.keyboard.type('135')
      await errorsSay(page, 'Sin errores')
      await field(page, 'Nombre').fill('Salinas, el Faro abierto')
      await field(page, 'La misión en una frase').fill('El Faro acoge a cincuenta personas al este. Sardina ya no tiene que cruzar toda la ciudad.')
      await field(page, 'Encargo').fill('La marea entra por la Dársena y en Astilleros esperan 100 personas. El Faro ha abierto sus puertas al otro lado del puente, pero solo caben 50 y el puente aguanta cinco cruces. La compuerta de Salinas protege el centro, y al cerrarla el ramal se queda sin salida.')
      await row(page, 'En Astilleros hay ochenta y dos').click()
      await field(page, 'Mensaje').fill('En Astilleros hay cien personas. El puente aguanta cinco cruces y en El Faro caben cincuenta, así que cuéntalos.')
      await side(page).locator('[data-campo="general//hard-objective"]').fill('146')
      await errorsSay(page, 'Sin errores')
      await saved(page)
      await page.screenshot({ path: `${shots}editor-faro.png` })

      // Se prueba, se gana y se vuelve al borrador tal como estaba.
      await tab(page, 'Red')
      await page.locator('[data-estacion="estacion-1"]').click()
      await page.getByRole('button', { name: 'Probar escenario' }).click()
      await page.locator('.mesa').waitFor()
      for (const step of FARO) {
        for (const o of step) { if (o === 'compuerta') await closeGate(page); else await send(page, ...o) }
        await advance(page)
      }
      await page.locator('.informe').getByText(/objetivo cumplido/i).first().waitFor()
      assert.match(await page.locator('.informe h1').textContent(), /148/)
      await page.getByRole('button', { name: 'Volver al editor' }).click()
      await side(page).getByRole('heading', { name: 'El Faro', exact: true }).waitFor()
      assert.ok(await page.getByRole('button', { name: 'Deshacer' }).isEnabled(), 'la prueba no borra lo que se podía deshacer')

      const first = await exported(page)
      assert.equal(first.name, 'salinas-el-faro-abierto.json')
      assert.equal(first.data.kind, 'marea-escenario')
      await first.file.saveAs(`${shots}${first.name}`)

      // Reimportado es otro borrador, igual que el primero.
      await page.locator('.banda input[type=file]').setInputFiles(`${shots}${first.name}`)
      await page.getByRole('button', { name: 'Abrir en el editor' }).click()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await page.getByRole('heading', { name: 'Salinas, el Faro abierto' }).waitFor()
      assert.ok(await page.getByRole('button', { name: 'Deshacer' }).isDisabled(), 'es un borrador recién abierto')
      assert.deepEqual((await exported(page)).data.scenario, first.data.scenario)
      await page.getByRole('button', { name: 'Borradores' }).click()
      assert.equal(await page.locator('.borrador').count(), 2)
    },
  },
  {
    name: 'con ocho trenes las fichas no se pisan y la elegida queda a la vista',
    async run(page) {
      await duplicate(page)
      const { data } = await exported(page), s = data.scenario
      for (const st of s.stations) st.berths = 5
      s.trains = Array.from({ length: 8 }, (_, i) => ({ ...s.trains[0], id: `t${i + 1}`, name: `Tren ${i + 1}`, cls: 'ligero', at: i < 4 ? 'mercado' : 'inter', priority: i + 1 }))
      s.secondary = []; s.radio = []; s.tutorial = []
      await page.locator('.banda input[type=file]').setInputFiles({ name: 'ocho.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
      await page.getByRole('button', { name: 'Abrir en el editor' }).click()
      await page.getByRole('button', { name: 'Probar escenario' }).click()
      await page.locator('.mesa').waitFor()
      const cards = await page.locator('.tren').evaluateAll(list => list.map(x => { const r = x.getBoundingClientRect(); return { left: r.left, right: r.right, spill: x.scrollWidth - x.clientWidth } }))
      assert.equal(cards.length, 8)
      for (const [i, c] of cards.entries()) { assert.ok(c.spill <= 1, `la ficha ${i + 1} no desborda`); if (i) assert.ok(c.left >= cards[i - 1].right, `la ficha ${i + 1} no pisa a la anterior`) }
      await page.keyboard.press('8')
      const [strip, last] = await Promise.all([page.locator('.trenes').boundingBox(), page.locator('.tren.elegido').boundingBox()])
      assert.ok(last.x >= strip.x - 1 && last.x + last.width <= strip.x + strip.width + 1, 'la ficha elegida queda a la vista')
    },
  },
  {
    name: 'deshacer, rehacer y borrar con lo que cuelga',
    async run(page) {
      await duplicate(page)
      await drag(page, 'muelle', 200, 140)
      await page.keyboard.press('Control+z')
      assert.deepEqual(await placeOf(page, 'muelle'), [190, 240])
      await page.keyboard.press('Control+Shift+z')
      assert.deepEqual(await placeOf(page, 'muelle'), [200, 140])

      // Teclear un nombre cuenta como un cambio, y el identificador no se mueve.
      await field(page, 'Nombre').pressSequentially(' alto')
      await page.keyboard.press('Control+z')
      assert.equal(await field(page, 'Nombre').inputValue(), 'Muelle Viejo')
      assert.ok(await side(page).getByText('Identificador: muelle').isVisible())

      await page.locator('[data-estacion="salinas"]').click()
      await page.keyboard.press('Delete')
      const ask = page.getByRole('dialog', { name: '¿Borrar la estación Salinas?' })
      for (const x of ['Vía Mercado–Salinas', 'Vía Salinas–Astilleros', 'Compuerta de Salinas']) await ask.getByText(x, { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('[data-estacion="salinas"]').count(), 1, 'Escape no borra')
      await side(page).getByRole('button', { name: 'Borrar', exact: true }).click()
      await ask.getByRole('button', { name: 'Borrar' }).click()
      assert.equal(await page.locator('[data-estacion="salinas"], .puerta').count(), 0)
      await page.getByRole('button', { name: 'Deshacer' }).click()
      assert.equal(await page.locator('[data-estacion="salinas"], .puerta').count(), 2)
      await errorsSay(page, 'Sin errores')

      // Una vía se elige en el plano y se curva arrastrando su centro.
      await page.mouse.click(...await onPlan(page, 290, 270 - 80 + 7))
      await side(page).getByRole('heading', { name: 'Muelle Viejo–Mercado' }).waitFor()
      const grip = await page.locator('.curva').boundingBox()
      await page.mouse.move(grip.x + 22, grip.y + 22)
      await page.mouse.down()
      await page.mouse.move(grip.x + 22, grip.y + 62, { steps: 5 })
      await page.mouse.up()
      assert.ok(Number(await field(page, 'Desvío vertical').inputValue()) > 20)
    },
  },
  {
    name: 'se maneja con el teclado',
    async run(page) {
      await duplicate(page)
      await page.locator('[data-estacion="mercado"]').focus()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowDown')
      assert.deepEqual(await placeOf(page, 'mercado'), [420, 320])
      await page.getByRole('button', { name: 'Rejilla' }).click()
      await page.locator('[data-estacion="mercado"]').focus()
      await page.keyboard.press('ArrowLeft')
      assert.deepEqual(await placeOf(page, 'mercado'), [415, 320])
      await page.keyboard.press('Enter')
      await side(page).getByRole('heading', { name: 'Mercado' }).waitFor()

      // Añadir y unir sin ratón.
      await page.getByRole('button', { name: 'Añadir estación' }).first().press('Enter')
      await page.getByRole('button', { name: 'Ponerla en un hueco' }).press('Enter')
      await field(page, 'Nombre').waitFor()
      assert.equal(await field(page, 'Nombre').evaluate(e => e === document.activeElement), true)
      await page.keyboard.type('Lonja')
      await page.getByRole('button', { name: 'Unir con otra' }).press('Enter')
      await page.locator('[data-estacion="mercado"]').press('Enter')
      await side(page).getByRole('heading', { name: 'Lonja–Mercado' }).waitFor()
      await page.getByRole('button', { name: 'Unir estaciones' }).press('Enter')
      await page.getByText('Pulsa la primera estación que quieras unir.').waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await page.getByText('Pulsa la primera estación que quieras unir.').count(), 0)
      await page.getByRole('tab', { name: 'Red' }).press('ArrowRight')
      assert.equal(await page.getByRole('tab', { name: 'Agua' }).getAttribute('aria-selected'), 'true')
    },
  },
  {
    name: 'agua, corriente, sucesos y objetivos por formularios',
    async run(page, { shots }) {
      await duplicate(page)
      await tab(page, 'Agua')
      await page.getByRole('button', { name: 'Añadir zona' }).click()
      await field(page, 'Nombre').fill('El Foso')
      await page.getByRole('button', { name: 'Añadir bomba' }).click()
      await field(page, 'Zona que achica').selectOption({ label: 'Centro' })
      await page.getByRole('button', { name: 'Añadir paso' }).click()
      await field(page, 'Y').selectOption({ label: 'El Foso' })
      await page.getByRole('button', { name: 'Añadir compuerta' }).click()
      await row(page, 'Mar abierto').click()
      await field(page, 'Cada cuántos turnos').fill('0')
      await errorsSay(page, '1 error')
      await field(page, 'Cada cuántos turnos').fill('1')
      await field(page, 'Niveles que suma').fill('2')
      await tab(page, 'Corriente')
      await page.getByRole('button', { name: 'Añadir cesión' }).click()
      await row(page, 'Sector Sur').click()
      await side(page).getByLabel('Depende de una subestación').check()
      await tab(page, 'Sucesos')
      await page.getByRole('button', { name: 'Añadir suceso' }).click()
      await field(page, 'Al acabar el turno').fill('99')
      await page.locator('.solo-ancho-editor .revision h3').filter({ hasText: /error/ }).first().waitFor()
      await field(page, 'Al acabar el turno').fill('3')
      await field(page, 'Qué pasa').selectOption({ label: 'Obstáculo en una vía' })
      await field(page, 'Vía').selectOption({ label: 'Intercambiador–Refugio Alto' })
      await row(page, 'Obstáculo en Intercambiador–Refugio Alto').waitFor()
      await tab(page, 'Misión')
      await page.getByRole('button', { name: 'Añadir objetivo' }).click()
      await field(page, 'Qué hay que conseguir').selectOption({ label: 'Gastar pocas intervenciones' })
      await errorsSay(page, 'Sin errores')
      const { data: { scenario: s } } = await exported(page)
      assert.equal(s.zones.at(-1).name, 'El Foso')
      assert.deepEqual([s.sources[0].every, s.sources[0].flow], [1, 2])
      assert.deepEqual([s.pumps.length, s.feeders.length, s.gates.length, s.links.length], [1, 1, 2, 3])
      assert.deepEqual([s.events.at(-1).type, s.events.at(-1).track, s.events.at(-1).turn], ['obstaculo', 'alto', 3])
      assert.equal(s.secondary.at(-1).type, 'pocas-intervenciones')

      await page.getByRole('button', { name: 'Ver el agua' }).click()
      await page.getByText('Si nadie hace nada, se inunda:').waitFor()
      assert.ok(await page.locator('.turno-agua').count() > 3, 'las estaciones y vías que se inundan llevan su turno')
      await page.screenshot({ path: `${shots}editor-agua.png` })
    },
  },
  {
    name: 'importar un fichero malo lo explica y no toca el borrador abierto',
    async run(page) {
      await duplicate(page)
      await tab(page, 'Misión')
      await field(page, 'Nombre').fill('Mi noche')
      await saved(page)
      const { data } = await exported(page), pick = body => page.locator('.banda input[type=file]').setInputFiles({ name: 'raro.json', mimeType: 'application/json', buffer: Buffer.from(body) })
      await pick('{"esto": ')
      await page.getByRole('dialog', { name: 'No se puede importar' }).getByRole('button', { name: 'Cerrar', exact: true }).last().click()
      assert.equal(await field(page, 'Nombre').inputValue(), 'Mi noche')

      // Uno que se entiende pero tiene fallos se puede abrir para corregirlo, en otro borrador.
      data.scenario.name = 'Con fallos'
      data.scenario.trains[0].at = 'ningun-sitio'
      data.scenario.stations.push({ ...data.scenario.stations[0], x: 80, y: 600 })
      await pick(JSON.stringify(data))
      await page.getByRole('button', { name: 'Abrir en el editor' }).click()
      await page.getByRole('heading', { name: 'Con fallos' }).waitFor()
      assert.ok(await page.getByRole('button', { name: 'Probar escenario' }).isDisabled())
      const review = page.locator('.solo-ancho-editor .revision')
      await review.getByRole('button', { name: /ningun-sitio/ }).click()
      await field(page, 'Empieza en').selectOption({ label: 'Mercado' })
      await review.getByRole('button', { name: /mismo|Hay dos/ }).first().click()
      await page.getByRole('button', { name: 'Dar otro al repetido' }).click()
      await page.getByRole('button', { name: 'Probar escenario' }).and(page.locator(':enabled')).waitFor()
      await page.getByRole('button', { name: 'Borradores' }).click()
      await page.getByRole('button', { name: /^Mi noche/ }).waitFor()
    },
  },
  {
    name: 'salir de la prueba a medias deja el borrador como estaba',
    async run(page) {
      await duplicate(page)
      await page.locator('[data-estacion="mercado"]').click()
      await field(page, 'Personas').fill('31')
      // Sin esperar al guardado: probar lo guarda antes.
      await page.getByRole('button', { name: 'Probar escenario' }).and(page.locator(':enabled')).click()
      await page.locator('.mesa').waitFor()
      await page.goBack()
      await side(page).getByRole('heading', { name: 'Mercado' }).waitFor()
      assert.equal(await field(page, 'Personas').inputValue(), '31')
      await page.getByRole('button', { name: 'Probar escenario' }).click()
      await page.locator('.mesa').waitFor()
      await page.getByRole('button', { name: /Menú/ }).click()
      await page.getByRole('button', { name: 'Salir a la portada' }).click()
      await openEditor(page)
      await page.locator('.borrador').click()
      await page.getByRole('button', { name: 'Deshacer' }).click()
      await page.locator('[data-estacion="mercado"]').click()
      assert.equal(await field(page, 'Personas').inputValue(), '26')
    },
  },
  {
    name: 'borradores ilegibles, borrar y un navegador sin sitio',
    async run(page, { shots }) {
      await duplicate(page)
      await page.getByRole('button', { name: 'Borradores' }).click()
      await page.evaluate(() => localStorage.setItem('marea/v1/borrador/7', '{"a medias'))
      await page.getByRole('button', { name: 'Portada' }).click()
      await openEditor(page)
      await page.getByText('Borrador que no se puede abrir').waitFor()
      const [raw] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar' }).click()])
      assert.equal(await readFile(await raw.path(), 'utf8'), '{"a medias')
      await page.getByRole('button', { name: 'Borrar el borrador que no se puede abrir' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click()
      assert.equal(await page.getByText('Borrador que no se puede abrir').count(), 0)

      await page.locator('.borrador').click()
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('lleno', 'QuotaExceededError') } })
      await page.locator('[data-estacion="mercado"]').click()
      await field(page, 'Personas').fill('31')
      await page.getByRole('alert').getByText(/no se ha guardado: no queda sitio/).waitFor()
      const [copy] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'expórtalo a un fichero' }).click()])
      assert.equal(JSON.parse(await readFile(await copy.path(), 'utf8')).scenario.stations.find(x => x.id === 'mercado').waiting[0].n, 31)

      // Volver con el navegador a un borrador que ya se ha borrado.
      await page.getByRole('button', { name: 'Borradores' }).click()
      await page.getByRole('button', { name: /^Borrar/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click()
      await page.getByText('Todavía no tienes ninguno').waitFor()
      await page.goBack()
      await page.getByRole('heading', { name: 'Este borrador ya no está' }).waitFor()
      await page.screenshot({ path: `${shots}editor-borrado.png` })
      await page.getByRole('button', { name: 'Ver los borradores' }).click()
      await page.getByRole('heading', { name: 'Editor de escenarios' }).waitFor()
    },
  },
  {
    name: 'móvil de 360: consultar, mover y editar sin desbordar',
    options: MOBILE,
    async run(page) {
      await openEditor(page)
      await noOverflow(page)
      await page.getByRole('button', { name: 'Duplicar Salinas, 00:17' }).click()
      await page.locator('[data-estacion="muelle"]').tap()
      await field(page, 'Personas').fill('20')
      await field(page, 'Horizontal').fill('200')
      assert.deepEqual(await placeOf(page, 'muelle'), [200, 240])
      await page.getByRole('button', { name: 'Añadir estación' }).first().tap()
      await page.getByRole('button', { name: 'Ponerla en un hueco' }).tap()
      await field(page, 'Cota').fill('')
      await page.getByRole('tab', { name: 'Revisión (1)' }).tap()
      await page.locator('.panel .revision').getByRole('button', { name: /cota/ }).tap()
      assert.equal(await field(page, 'Cota').evaluate(e => e === document.activeElement), true)
      await field(page, 'Cota').fill('9')
      await page.getByRole('button', { name: 'Unir con otra' }).tap()
      await page.getByText(/^Desde .*Pulsa la otra estación/).waitFor()
      await page.getByRole('button', { name: 'Cancelar' }).tap()
      for (const name of ['Acercar', 'Alejar', 'Encuadrar']) await page.getByRole('button', { name: new RegExp(`^${name}`) }).tap()
      await page.locator('.banda input[type=file]').setInputFiles({ name: 'raro.json', mimeType: 'application/json', buffer: Buffer.from('{') })
      const close = page.getByRole('dialog').locator('.boton', { hasText: 'Cerrar' })
      assert.ok((await close.boundingBox()).width > 60, 'los botones del diálogo se leen')
      await close.tap()
      for (const name of ['Agua', 'Corriente', 'Sucesos', 'Misión', /Revisión/, 'Red']) { await tab(page, name); await noOverflow(page) }
      const small = await page.locator('.banco button:visible').evaluateAll(l => l.filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height < 36 && !b.matches('.zona, .ficha, .estacion, .puerta') }).map(b => b.textContent))
      assert.deepEqual(small, [], 'botones demasiado bajos para el dedo')
    },
  },
]
