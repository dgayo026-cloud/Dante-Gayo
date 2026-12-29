// Gestos que comparten los casos. Todo pasa por la interfaz, como lo haría una persona.
import assert from 'node:assert/strict'
export { assert }

/** Resuelve los turnos sin animarlos. Es un ajuste del propio juego. */
export async function instant(page) {
  await page.getByRole('button', { name: 'Ajustes' }).click()
  await page.getByLabel('Resolver los turnos al instante').check()
  await page.keyboard.press('Escape')
}
/** De la portada a la mesa de una misión de campaña. */
export async function openMission(page, name = /^Salinas/, { hard = false, puzzle = false } = {}) {
  await page.getByRole('button', { name: /^Campaña/ }).click()
  if (puzzle) await page.locator('.recorrido').getByRole('button', { name: 'Retos', exact: true }).click()
  await page.locator('.recorrido').getByRole('button', { name }).click()
  if (hard) await page.getByText('Temporal', { exact: true }).click()
  await page.getByRole('button', { name: /^(Empezar|Empezar de nuevo)$/ }).click()
  await page.locator('.mesa').waitFor()
}
export const skipTutorial = page => page.getByRole('button', { name: 'Saltar tutorial' }).click()
export const train = (page, name) => page.locator('.trenes').getByRole('button', { name: new RegExp(name) })
export const station = (page, id) => page.locator(`[data-estacion="${id}"]`)
/** Elige un tren en la consola y su destino en el plano. */
export async function send(page, name, id) {
  const t = train(page, name)
  if (await t.getAttribute('aria-pressed') !== 'true') await t.click()
  await station(page, id).click()
}
export const turn = async page => Number((await page.locator('.avanzar small').textContent()).match(/\d+/)[0])
/** Avanza y espera a que se pueda volver a planificar o a que salga el resultado. */
export async function advance(page) {
  await page.locator('.avanzar').click()
  await page.locator('.avanzar:not(.saltando), .informe').first().waitFor({ timeout: 15_000 })
}
export async function closeGate(page, id = /[Cc]ompuerta/) {
  await page.locator('.marcas').getByRole('button', { name: id }).first().click()
  await page.locator('.panel.detalle').getByRole('button', { name: 'Cerrar la compuerta' }).click()
}
/** Partida ganadora de Salinas con las órdenes más sencillas: 126 personas. */
export const SALINAS = [
  [['Gaviota', 'mercado']],
  [['Gaviota', 'salinas'], ['Sardina', 'parque']],
  [['Gaviota', 'mercado'], ['Sardina', 'inter']],
  [['Gaviota', 'refugio'], ['Sardina', 'refugio']],
  ['compuerta', ['Sardina', 'inter']],
  [['Gaviota', 'inter'], ['Sardina', 'parque']],
  [['Gaviota', 'mercado'], ['Sardina', 'astilleros']],
  [['Gaviota', 'muelle'], ['Sardina', 'parque']],
  [['Gaviota', 'mercado'], ['Sardina', 'inter']],
  [['Gaviota', 'refugio'], ['Sardina', 'hospital']],
  [], [],
]
export async function playSalinas(page, from = 0, to = SALINAS.length) {
  for (const step of SALINAS.slice(from, to)) {
    for (const o of step) { if (o === 'compuerta') await closeGate(page); else await send(page, ...o) }
    await advance(page)
  }
}
/** Nada se sale por los lados. */
export async function noOverflow(page) {
  const [content, view] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
  assert.ok(content <= view, `La página mide ${content} px en una pantalla de ${view}`)
}

/** Da por la interfaz las mismas órdenes que una partida grabada. `scenario` sirve para traducir ids a nombres. */
export async function giveOrders(page, scenario, orders) {
  const name = (list, id) => scenario[list].find(x => x.id === id).name
  const detail = page.locator('.panel.detalle')
  for (const o of orders) {
    if (o.type === 'ruta') {
      const t = train(page, name('trains', o.train))
      if (await t.getAttribute('aria-pressed') !== 'true') await t.click()
      const wanted = o.legs.map(l => name('stations', l.to)), shown = () => detail.locator('.tramos .enlace').allTextContents()
      if (!wanted.length) { const stop = detail.getByRole('button', { name: /Detener en la próxima|Quitar ruta|Quedarse aquí/ }); if (await stop.count()) await stop.click() }
      for (const [i, l] of o.legs.entries()) {
        if (i) await detail.getByRole('button', { name: 'Añadir parada' }).click()
        await station(page, l.to).click()
        await detail.locator('.tramos').waitFor()
        // Si el juego recomienda dar un rodeo, se elige la otra forma de llegar.
        for (let k = 0, n = await detail.locator('.opcion').count(); (await shown()).join() !== wanted.slice(0, i + 1).join() && k < n; k++) await detail.locator('.opcion').nth(k).click()
        assert.deepEqual(await shown(), wanted.slice(0, i + 1), `Ruta de ${o.train}`)
      }
      // Si el tren sale ya, lo que haría en el andén no se pregunta.
      const here = detail.locator('.campo select')
      if (await here.count()) await here.selectOption(o.here)
      // Donde el tren no puede abrir puertas no hay nada que elegir.
      const rows = detail.locator('.tramos > li')
      for (const [i, l] of o.legs.entries()) { const mode = rows.nth(i).locator('select'); if (await mode.count()) await mode.selectOption(l.mode) }
      continue
    }
    const tab = page.getByRole('tab', { name: 'Detalle' })
    if (await tab.isVisible()) await tab.click()
    if (o.type === 'fin') { await page.getByRole('button', { name: 'Cerrar servicio' }).click(); continue }
    if (o.type === 'compuerta') await page.locator('.marcas').getByRole('button', { name: name('gates', o.gate) }).click()
    else if (await detail.getByRole('button', { name: 'Cerrar la ficha' }).count()) await detail.getByRole('button', { name: 'Cerrar la ficha' }).click()
    if (o.type === 'compuerta') await detail.getByRole('button', { name: o.action === 'cerrar' ? 'Cerrar la compuerta' : 'Abrir la compuerta' }).click()
    else await detail.locator('.orden-campo', { hasText: o.type === 'bomba' ? name('pumps', o.pump) : name('feeders', o.feeder) }).getByRole('button').click()
  }
}
export async function playGame(page, scenario, game) {
  for (const orders of game.orders) {
    if (!await page.locator('.mesa').count()) break
    await giveOrders(page, scenario, orders)
    await advance(page)
  }
  await page.locator('.informe').waitFor()
}
