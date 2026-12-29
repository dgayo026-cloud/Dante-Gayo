import { advance, assert, instant, noOverflow, openMission, playSalinas, send, skipTutorial, station, train, turn } from '../apoyo.mjs'

const detail = page => page.locator('.panel.detalle')
const ready = async page => { await instant(page); await openMission(page); await skipTutorial(page) }

export default [
  {
    name: 'en ordenador, el parte se abre y lleva al sitio de cada suceso',
    async run(page) {
      await ready(page)
      await send(page, 'Gaviota', 'mercado')
      await advance(page)
      await page.getByRole('tab', { name: 'Parte' }).click()
      const log = page.locator('.panel.parte')
      await log.getByText('Al empezar').waitFor()
      await log.getByRole('button', { name: /Suben 26 personas a Gaviota en Mercado/ }).click()
      await page.locator('[data-estacion="mercado"].elegida, .marca.elegida').first().waitFor()
      assert.ok(await log.isVisible(), 'Elegir un suceso no cierra el parte')
      assert.ok(await detail(page).locator('.ficha').isVisible())
    },
  },
  {
    name: 'mantener pulsada Intro sobre Avanzar gasta un solo turno',
    async run(page) {
      await ready(page)
      await page.locator('.avanzar').focus()
      for (let i = 0; i < 12; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(90) }
      await page.keyboard.up('Enter')
      assert.equal(await turn(page), 2)
    },
  },
  {
    name: 'pantallas bajas y apaisadas: Avanzar turno entero y el plano a la vista',
    async run(page) {
      await openMission(page)
      for (const [width, height] of [[740, 360], [844, 390], [640, 400], [375, 553], [360, 600], [1280, 500]]) {
        await page.setViewportSize({ width, height })
        for (const tab of ['Previsión', 'Órdenes', 'Detalle']) await page.getByRole('tab', { name: tab }).click()
        const box = await page.locator('.avanzar').boundingBox(), map = await page.locator('.plano').boundingBox(), at = `${width}x${height}`
        assert.ok(box.y + box.height <= height && box.x + box.width <= width && box.height >= 40, `Avanzar turno se sale en ${at}`)
        assert.ok(map.height >= 150 && map.width >= 300, `El plano mide ${map.width}x${map.height} en ${at}`)
        assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), height, `La página se desplaza en ${at}`)
        await noOverflow(page)
      }
    },
  },
  {
    name: 'cerrar una compuerta con un tren cargado al otro lado se avisa antes y después',
    async run(page) {
      await ready(page)
      await send(page, 'Gaviota', 'mercado')
      await advance(page)
      await send(page, 'Gaviota', 'salinas')
      await advance(page)
      await page.locator('.marcas').getByRole('button', { name: /[Cc]ompuerta/ }).first().click()
      await detail(page).getByText(/Si cierras ahora, .*Gaviota.* sin salida/).waitFor()
      await detail(page).getByRole('button', { name: 'Cerrar la compuerta' }).click()
      await page.locator('.puerta.pendiente').getByText('se cierra').waitFor()
      await page.locator('.riesgo-principal', { hasText: /Gaviota/ }).waitFor()
      await page.locator('.panel.prevision').getByText(/Gaviota .*sin salida/).first().waitFor()
      await advance(page)
      await page.getByRole('tab', { name: 'Parte' }).click()
      await page.locator('.panel.parte').getByText(/Gaviota .*sin salida/).first().waitFor()
    },
  },
  {
    name: 'añadir una parada respeta las anteriores, también al elegir otra forma de llegar',
    async run(page) {
      await ready(page)
      await send(page, 'Gaviota', 'mercado')
      await advance(page)
      await send(page, 'Gaviota', 'refugio')
      await detail(page).getByRole('button', { name: 'Añadir parada' }).click()
      await station(page, 'parque').click()
      const stops = () => detail(page).locator('.tramos .enlace').allTextContents(), n = await detail(page).locator('.opcion').count()
      assert.equal((await stops())[0], 'Refugio Alto')
      for (let i = 0; i < n; i++) {
        await detail(page).locator('.opcion').nth(i).click()
        const now = await stops()
        assert.ok(now.includes('Refugio Alto') && now.at(-1) === 'Parque de Bombas', `La opción ${i + 1} deja la ruta en ${now.join(', ')}`)
      }
    },
  },
  {
    name: 'los atajos siguen valiendo después de tocar una opción o una lista',
    async run(page) {
      await ready(page)
      await send(page, 'Gaviota', 'mercado')
      await detail(page).locator('.opcion input').first().focus()
      await page.keyboard.press('2')
      await page.locator('.tren.elegido', { hasText: 'Sardina' }).waitFor()
      await page.keyboard.press('1')
      await detail(page).locator('.tramos select').first().focus()
      await page.keyboard.press('Control+z')
      await page.locator('.consola').getByText('Sin órdenes nuevas este turno').waitFor()
      await page.keyboard.press('Escape')
      await detail(page).locator('.ficha h2', { hasText: 'Salinas, 00:17' }).waitFor()
    },
  },
  {
    name: 'un tren que sale ya no recoge: se avisa y se puede quedar',
    async run(page) {
      await ready(page)
      await send(page, 'Gaviota', 'mercado')
      await detail(page).getByText(/Sale ya y deja a 12 personas en Intercambiador/).waitFor()
      await detail(page).getByRole('button', { name: 'Quedarse este turno y recoger' }).click()
      await page.locator('.panel.prevision').getByText(/12 personas a Gaviota en Intercambiador/).waitFor()
      await advance(page)
      await train(page, 'Gaviota').getByText('12/60').waitFor()
    },
  },
  {
    name: 'móvil: las órdenes en cola se ven y se quitan en su pestaña',
    options: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
    async run(page) {
      await openMission(page)
      await skipTutorial(page)
      await train(page, 'Gaviota').tap()
      await station(page, 'mercado').tap()
      await page.getByRole('tab', { name: /Órdenes\s*1/ }).tap()
      await page.locator('.panel.ordenes').getByRole('button', { name: /^Quitar: Gaviota/ }).tap()
      await page.locator('.panel.ordenes').getByText('Sin órdenes nuevas este turno').waitFor()
    },
  },
  {
    name: 'ganar con el almacenamiento lleno no pierde la victoria',
    async run(page, { url }) {
      await ready(page)
      await playSalinas(page, 0, 10)
      await page.evaluate(() => { let n = 1 << 20; for (let i = 0; n >= 1;) { try { localStorage.setItem(`relleno${i}`, 'x'.repeat(n)); i++ } catch { n = Math.floor(n / 2) } } })
      await playSalinas(page, 10)
      await page.locator('.veredicto.bien').waitFor()
      await page.getByRole('button', { name: /^Siguiente/ }).click()
      assert.equal(await page.locator('.recorrido button[aria-disabled="true"], .recorrido button:disabled').count(), 4, 'Quedan cuatro misiones por abrir')
      await page.getByRole('button', { name: /^Empezar$/ }).waitFor()
      await page.goto(url)
      assert.equal(await page.getByRole('button', { name: /Empezar servicio/ }).count(), 0, 'Tras recargar, la campaña tiene que seguir superada')
    },
  },
  {
    name: 'salir durante la animación del último turno deja la victoria apuntada',
    async run(page, { url }) {
      await ready(page)
      await playSalinas(page, 0, 11)
      await page.getByRole('button', { name: 'Menú' }).click()
      await page.getByRole('button', { name: 'Ajustes' }).click()
      await page.getByLabel('Resolver los turnos al instante').uncheck()
      await page.keyboard.press('Escape')
      await page.locator('.avanzar').click()
      await page.goto(url)
      assert.equal(await page.getByRole('button', { name: /Continuar/ }).count(), 0)
      await page.getByRole('button', { name: /^Campaña/ }).click()
      await page.locator('.recorrido').getByRole('button', { name: /^Salinas/ }).click()
      await page.getByText('126 a salvo').first().waitFor()
    },
  },
  {
    name: 'dos pestañas con la misma partida no se pisan sin preguntar',
    async run(page, { url, context }) {
      await ready(page)
      await advance(page)
      const other = await context.newPage()
      await other.goto(url)
      await other.getByRole('button', { name: /Continuar/ }).click()
      for (let i = 0; i < 3; i++) await advance(other)
      await advance(page)
      const box = page.getByRole('dialog', { name: 'Hay otra partida guardada' })
      await box.getByText(/en el turno 4\. Esta va por el turno 2/).waitFor()
      await box.getByRole('button', { name: 'Abrir la otra' }).click()
      assert.equal(await turn(page), 5)
      await advance(other)
      await other.getByRole('button', { name: 'Guardar esta' }).count()
      await other.close()
    },
  },
  {
    name: 'si no se ha podido guardar, el menú lo dice y salir pide confirmación',
    async run(page) {
      await ready(page)
      await advance(page)
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('lleno', 'QuotaExceededError') } })
      await advance(page)
      await page.getByRole('button', { name: 'Menú' }).click()
      await page.getByText('Sin guardar desde el turno 1.').waitFor()
      await page.getByRole('button', { name: 'Salir a la portada' }).click()
      await page.getByRole('button', { name: 'Salir y perder lo que no está guardado' }).click()
      await page.getByRole('button', { name: /Continuar.*turno 2/s }).waitFor()
    },
  },
  {
    name: 'la radio no se pierde: lo que no se ha leído espera al turno siguiente',
    async run(page) {
      await instant(page)
      await openMission(page)
      await advance(page)
      await skipTutorial(page)
      const radio = page.locator('.comunicados'), first = await radio.locator('.radio-texto').innerText()
      await radio.getByRole('button', { name: /Siguiente mensaje, quedan \d/ }).waitFor()
      // Avanzar da por leído el que se veía. El que esperaba detrás sale ahora.
      await advance(page)
      await radio.locator('.radio-texto').waitFor()
      assert.notEqual(await radio.locator('.radio-texto').innerText(), first)
    },
  },
]
