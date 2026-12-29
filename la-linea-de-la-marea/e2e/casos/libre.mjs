import { advance, assert, instant, noOverflow, turn } from '../apoyo.mjs'

const seed = page => page.getByLabel('Semilla', { exact: true })
const button = (page, name) => page.locator('.turno-libre').getByRole('button', { name, exact: true })
const title = page => page.locator('.encargo h2').textContent()
/** El mapa puede tardar un par de segundos en una máquina cargada. */
const ready = page => page.locator('.encargo[aria-busy="false"]').waitFor({ timeout: 25_000 })
async function openFree(page) {
  await page.getByRole('button', { name: /^Turno libre/ }).click()
  await ready(page)
}
async function openCode(page, code) {
  await page.getByLabel('Abrir un código').fill(code)
  await button(page, 'Abrir').click()
  await ready(page)
}
/** Apunta cada mapa que se pide al Worker. */
const countRequests = page => page.addInitScript(() => {
  window.pedidos = []
  const post = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (config) { window.pedidos.push(config.seed); return post.call(this, config) }
})
const requests = page => page.evaluate(() => window.pedidos)

export default [
  {
    name: 'elegir un mapa, jugar un turno, continuarlo y avisar antes de sustituirlo',
    async run(page) {
      await instant(page)
      await openFree(page)
      await openCode(page, 'MAREA1-P-T-faro')
      const first = await title(page)
      await button(page, 'Empezar').click()
      await page.locator('.mesa').waitFor()
      await advance(page)
      await page.reload()
      await openFree(page)
      assert.equal(await seed(page).inputValue(), 'faro', 'Se vuelve a la semilla de la partida a medias')
      assert.equal(await title(page), first)
      await seed(page).fill('ancla 12')
      await page.getByText(`Tienes a medias ${first}, semilla «faro», en el turno 2`).waitFor()
      await button(page, 'Continuar esa partida').click()
      assert.equal(await turn(page), 2)
      await page.reload()
      await openFree(page)
      await button(page, 'Continuar en el turno 2').click()
      assert.equal(await turn(page), 2)
    },
  },
  {
    name: 'mandar un tren adonde ya no podrá volver se avisa al elegir el destino',
    async run(page) {
      await instant(page)
      await openFree(page)
      await openCode(page, 'MAREA1-M-X-lote.7')
      await button(page, 'Empezar').click()
      await page.locator('.mesa').waitFor()
      const mero = page.locator('.trenes').getByRole('button', { name: /Mero/ }), detail = page.locator('.panel.detalle')
      await mero.click()
      const row = detail.locator('.destinos button', { hasText: 'Almadraba' })
      await row.getByText('sin tiempo para volver a un refugio').waitFor()
      await row.click()
      await detail.getByText('desde Almadraba ya no dará tiempo a volver a un refugio').waitFor()
    },
  },
  {
    name: 'no genera un mapa por tecla, y avisa si falta la semilla',
    async run(page, { url }) {
      await countRequests(page)
      await page.goto(url)
      await openFree(page)
      const before = (await requests(page)).length
      await seed(page).fill('')
      await page.getByRole('heading', { name: 'Falta la semilla' }).waitFor()
      await seed(page).pressSequentially('noray', { delay: 30 })
      await ready(page)
      assert.deepEqual((await requests(page)).slice(before), ['noray'])
      await seed(page).fill('NORAY')
      await page.waitForTimeout(600)
      assert.equal((await requests(page)).length, before + 1, 'Las mayúsculas no cambian el mapa')
      await button(page, 'Sacar otra').click()
      await ready(page)
      assert.match(await seed(page).inputValue(), /^\S+ \d{3}$/)
      await page.getByText('Grande', { exact: true }).click()
      await page.getByText('Dura', { exact: true }).click()
      await ready(page)
      assert.match(await page.getByLabel('Código para compartir').inputValue(), /^MAREA\d+-G-D-/)
    },
  },
  {
    name: 'compartir un código: copiar, pegar y entender por qué no vale',
    options: { permissions: ['clipboard-read', 'clipboard-write'] },
    async run(page) {
      await openFree(page)
      await openCode(page, 'MAREA1-P-D-faro')
      const name = await title(page)
      await button(page, 'Copiar').click()
      await button(page, 'Copiado').waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'MAREA1-P-D-faro')
      const failure = async text => { await page.getByLabel('Abrir un código').fill(text); await button(page, 'Abrir').click(); return page.locator('.libre-error').textContent() }
      const old = await failure('MAREA9-P-D-faro'), wrong = await failure('hola')
      assert.match(old, /versión/)
      assert.notEqual(old, wrong)
      assert.match(await failure(''), /Pega aquí el código/)
      assert.equal(await title(page), name, 'Un código que no vale no toca el mapa')
      // Pegado en el campo de la semilla también se entiende.
      await button(page, 'Sacar otra').click()
      await ready(page)
      await seed(page).focus()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('ControlOrMeta+v')
      await ready(page)
      assert.equal(await seed(page).inputValue(), 'faro')
      assert.equal(await title(page), name)
      // Sin portapapeles se deja seleccionado y se dice.
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }); document.execCommand = () => false })
      await button(page, 'Copiado').click()
      await page.getByText('Ya está seleccionado').waitFor()
      assert.equal(await page.evaluate(() => String(document.getSelection())), 'MAREA1-P-D-faro')
    },
  },
  {
    name: 'el reto del día depende solo de la fecha',
    async run(page) {
      await openFree(page)
      const daily = async date => { await page.getByLabel('Fecha del reto').fill(date); await button(page, 'Ver el reto').click(); await ready(page); return title(page) }
      const one = await daily('2027-01-06')
      assert.equal(await page.getByLabel('Código para compartir').inputValue(), 'MAREA1-M-D-reto.2027-01-06')
      await daily('2027-01-07')
      assert.equal(await daily('2027-01-06'), one)
      await page.getByLabel('Fecha del reto').fill('')
      await button(page, 'Ver el reto').click()
      await page.getByText('Elige una fecha completa').waitFor()
    },
  },
  {
    name: 'al terminar quedan la marca y el mapa entre los últimos jugados',
    async run(page) {
      await instant(page)
      await openFree(page)
      await openCode(page, 'MAREA1-P-T-faro')
      const name = await title(page)
      await page.locator('.libre-marca', { hasText: 'Sin jugar' }).waitFor()
      await button(page, 'Empezar').click()
      await page.locator('.mesa').waitFor()
      for (let i = 0; i < 30 && !await page.locator('.informe').count(); i++) await advance(page)
      await page.reload()
      await openFree(page)
      await page.locator('.libre-mas').getByRole('button', { name }).click()
      await ready(page)
      assert.equal(await seed(page).inputValue(), 'faro')
      await page.locator('.libre-marca', { hasText: 'a salvo' }).waitFor()
      await button(page, 'Empezar').waitFor()
    },
  },
  {
    name: 'sin Worker también se genera',
    async run(page, { url }) {
      await page.addInitScript(() => { window.Worker = function () { throw new Error('Sin Worker') } })
      await page.goto(url)
      await openFree(page)
      await openCode(page, 'MAREA1-P-T-faro')
      await button(page, 'Empezar').waitFor()
    },
  },
  {
    name: 'en un móvil de 360 con letra grande no desborda y se empieza sin desplazarse',
    options: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
    async run(page) {
      await page.getByRole('button', { name: 'Ajustes' }).click()
      await page.getByLabel('Letra más grande').check()
      await page.keyboard.press('Escape')
      await openFree(page)
      await openCode(page, 'MAREA1-G-D-reto.2027-01-06')
      await noOverflow(page)
      const small = await page.locator('.turno-libre > section').locator('button, .segmento label, input:not([type="radio"])').evaluateAll(all => all.filter(e => e.getBoundingClientRect().height < 40).map(e => e.textContent || e.id))
      assert.deepEqual(small, [], 'Objetivos de menos de 40 px')
      await page.evaluate(() => scrollTo(0, 0))
      const box = await button(page, 'Empezar').boundingBox()
      assert.ok(box.y + box.height <= 740, `«Empezar» queda en ${box.y}`)
      await button(page, 'Empezar').tap()
      await page.locator('.mesa').waitFor()
      await noOverflow(page)
    },
  },
]
