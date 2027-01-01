import { advance, assert, instant, noOverflow, openMission, playSalinas, send, skipTutorial, station, train, turn } from '../apoyo.mjs'

const saved = page => page.locator('.informe h1 .cifra').textContent()

export default [
  {
    name: 'primera orden en dos clics desde una instalación limpia',
    async run(page) {
      await page.getByRole('button', { name: /Empezar servicio/ }).click()
      await train(page, 'Gaviota').click()
      await page.getByText('Dale un destino').waitFor()
      await station(page, 'mercado').click()
      await page.locator('.consola .cola li', { hasText: 'Mercado' }).waitFor()
      // El tutorial sigue la partida: no hace falta pulsar «siguiente».
      await page.getByRole('heading', { name: 'Avanza el turno' }).waitFor()
    },
  },
  {
    name: 'ganar con animaciones, ver el resultado y repetir con la misma semilla',
    async run(page) {
      await openMission(page)
      await skipTutorial(page)
      await playSalinas(page)
      await page.locator('.veredicto.bien').waitFor()
      assert.equal(await saved(page), '126')
      await page.getByText('Puntuación').waitFor()
      await page.getByRole('button', { name: 'Repetir con la misma semilla' }).click()
      assert.equal(await turn(page), 1)
      assert.equal(await page.locator('.guia').count(), 0, 'El tutorial no debe volver tras saltarlo')
    },
  },
  {
    name: 'perder sin hacer nada y entender por qué',
    async run(page) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      while (await page.locator('.avanzar').count()) await advance(page)
      await page.getByText('Han faltado 120 personas').waitFor()
      assert.match(await page.locator('.clave').textContent(), /T10.*Astilleros queda aislada con 58/)
      await page.locator('.clave button').click()
      await page.locator('[data-estacion="astilleros"].elegida').waitFor()
    },
  },
  {
    name: 'recargar a mitad de partida y terminarla igual',
    async run(page, { url }) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      await playSalinas(page, 0, 6)
      await page.goto(url)
      await page.getByRole('button', { name: /Continuar.*turno 7/s }).click()
      assert.equal(await turn(page), 7)
      await playSalinas(page, 6)
      assert.equal(await saved(page), '126')
      // La marca y el progreso siguen ahí después de recargar, y la partida acabada ya no se ofrece.
      await page.goto(url)
      assert.equal(await page.getByRole('button', { name: /Continuar/ }).count(), 0)
      await page.getByRole('button', { name: /^Campaña/ }).click()
      await page.locator('.recorrido').getByRole('button', { name: /^Salinas/ }).click()
      await page.locator('.datos', { hasText: '126 a salvo' }).waitFor()
    },
  },
  {
    name: 'cerrar la pestaña mientras se anima un turno no lo pierde ni lo repite',
    async run(page, { url }) {
      await openMission(page)
      await skipTutorial(page)
      await send(page, 'Gaviota', 'mercado')
      await page.locator('.avanzar').click()
      await page.locator('.avanzar.saltando').waitFor()
      await page.goto(url)
      await page.getByRole('button', { name: /Continuar.*turno 2/s }).click()
      await page.locator('.tren', { hasText: 'Gaviota' }).filter({ hasText: '26/60' }).waitFor()
    },
  },
  {
    name: 'pulsar avanzar muchas veces seguidas no resuelve dos turnos',
    async run(page) {
      await openMission(page)
      await skipTutorial(page)
      // El doble clic avanza y salta la animación. El tercero y los siguientes llegan justo al acabar el turno.
      const { x, y, width, height } = await page.locator('.avanzar').boundingBox()
      await page.mouse.click(x + width / 2, y + height / 2, { clickCount: 5, delay: 5 })
      await page.locator('.avanzar:not(.saltando)').waitFor()
      assert.equal(await turn(page), 2)
      await page.locator('.avanzar:not([aria-disabled])').waitFor()
      // Cuatro pulsaciones seguidas, mandadas desde la página para que lleguen al ritmo de una mano aunque el equipo vaya cargado.
      await page.evaluate(async () => { for (let i = 0; i < 4; i++) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true })); await new Promise(r => setTimeout(r, 25)) } })
      await page.locator('.avanzar:not(.saltando)').waitFor()
      assert.equal(await turn(page), 3)
    },
  },
  {
    name: 'sin animaciones, un doble clic tampoco gasta dos turnos',
    async run(page) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      await page.locator('.avanzar').dblclick()
      await page.waitForTimeout(600)
      assert.equal(await turn(page), 2)
      await page.locator('.avanzar').click()
      await page.waitForTimeout(100)
      assert.equal(await turn(page), 3)
    },
  },
  {
    name: 'deshacer y quitar órdenes',
    async run(page) {
      await openMission(page)
      await skipTutorial(page)
      await send(page, 'Gaviota', 'mercado')
      await send(page, 'Sardina', 'salinas')
      await page.keyboard.press('Control+z')
      assert.equal(await page.locator('.consola .cola li:not(.vacia)').count(), 1)
      await page.locator('.consola').getByRole('button', { name: /^Quitar: Gaviota/ }).click()
      await page.locator('.consola').getByText('Sin órdenes nuevas este turno').waitFor()
      await page.keyboard.press('Control+z')
      await page.locator('.consola .cola li', { hasText: 'Mercado' }).waitFor()
    },
  },
  {
    name: 'jugar un turno entero solo con el teclado',
    async run(page) {
      const focused = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? '' : a.getAttribute('aria-label') ?? a.textContent })
      const tabTo = async re => { for (let i = 0; i < 40; i++) { if (re.test(await focused())) return; await page.keyboard.press('Tab') } throw new Error(`El tabulador no llega a ${re}`) }
      await tabTo(/Empezar servicio/)
      await page.keyboard.press('Enter')
      await page.locator('.mesa').waitFor()
      await page.keyboard.press('1')
      await page.locator('.tren.elegido', { hasText: 'Gaviota' }).waitFor()
      // El plano es una sola parada de tabulador. Dentro se anda con las flechas.
      await page.locator('.marcas').getByRole('button').first().evaluate(() => document.querySelector('[data-estacion=inter]').focus())
      await page.keyboard.press('ArrowLeft')
      for (let i = 0; i < 4 && !/a Mercado/.test(await focused()); i++) await page.keyboard.press('ArrowLeft')
      assert.match(await focused(), /Enviar Gaviota a Mercado/)
      await page.keyboard.press('Enter')
      await page.locator('.consola .cola li', { hasText: 'Mercado' }).waitFor()
      await page.keyboard.press('a')
      await page.keyboard.press('a')
      await page.locator('.avanzar:not(.saltando)').waitFor()
      assert.equal(await turn(page), 2)
      await page.keyboard.press('Escape')
      await page.locator('.ficha h2', { hasText: 'Salinas, 00:17' }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('dialog', { name: 'Salinas, 00:17' }).waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('dialog[open]').count(), 0)
    },
  },
  {
    name: 'partida guardada dañada: se explica, se puede descargar y no bloquea',
    async run(page, { url }) {
      await page.evaluate(() => localStorage.setItem('marea/v1/partida/campana', '{"kind":"marea-partida","schema":1,'))
      await page.goto(url)
      await page.getByRole('button', { name: /no se puede leer/ }).click()
      await page.getByText(/no es JSON válido/).waitFor()
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar una copia' }).click()])
      assert.match(file.suggestedFilename(), /^partida-danada/)
      await page.getByRole('button', { name: 'Borrarla y seguir' }).click()
      assert.equal(await page.getByRole('button', { name: /no se puede leer/ }).count(), 0)
      await page.getByRole('button', { name: /Empezar servicio/ }).click()
      await page.locator('.mesa').waitFor()
    },
  },
  {
    name: 'móvil de 360 px: jugar tocando, sin tapar avanzar ni los riesgos',
    options: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    async run(page) {
      await noOverflow(page)
      await page.getByRole('button', { name: /Empezar servicio/ }).tap()
      await skipTutorial(page)
      await train(page, 'Gaviota').tap()
      await station(page, 'mercado').tap()
      await page.locator('.tren.elegido', { hasText: 'Mercado' }).waitFor()
      for (let i = 0; i < 7; i++) {
        await page.locator('.avanzar').tap()
        const at = await page.locator('.avanzar').boundingBox()
        await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2) // salta la animación, o cae en el descanso si ya ha acabado
        await page.locator('.avanzar:not(.saltando)').waitFor()
        assert.equal(await turn(page), i + 2)
      }
      const box = await page.locator('.avanzar').boundingBox(), risk = await page.locator('.riesgo-movil').boundingBox()
      assert.ok(box.y + box.height <= 740 && box.height >= 44, 'Avanzar turno tiene que verse entero')
      assert.ok(risk && risk.y > 0 && risk.y + risk.height <= box.y, 'El riesgo principal tiene que verse encima de avanzar')
      for (const tab of ['Previsión', 'Parte', 'Detalle']) { await page.getByRole('tab', { name: tab }).tap(); assert.ok(await page.locator('.avanzar').isVisible()) }
      await noOverflow(page)
    },
  },
  {
    name: 'con movimiento reducido no hay animación de turno',
    options: { reducedMotion: 'reduce' },
    async run(page) {
      await openMission(page)
      await skipTutorial(page)
      await page.locator('.avanzar').click()
      assert.equal(await page.locator('.avanzar.saltando').count(), 0)
      assert.equal(await turn(page), 2)
    },
  },
  {
    name: 'reabrir el tutorial a mitad de partida sin perderla',
    async run(page) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      await playSalinas(page, 0, 3)
      await page.getByRole('button', { name: 'Menú' }).click()
      await page.getByRole('button', { name: 'Ver el tutorial' }).click()
      assert.equal(await turn(page), 4)
      for (const title of ['Elige un tren', 'Dale un destino', 'Avanza el turno', 'Mira por dónde entra el agua', 'La compuerta tiene un precio']) {
        await page.locator('.guia h2', { hasText: title }).waitFor()
        await page.locator('.guia').getByRole('button', { name: 'Siguiente' }).click()
      }
      await page.locator('.guia').getByRole('button', { name: 'Entendido' }).click()
      assert.equal(await page.locator('.guia').count(), 0)
      assert.equal(await turn(page), 4)
    },
  },
  {
    name: 'sin almacenamiento: se avisa, se sigue jugando y la partida se puede exportar',
    async run(page, { url }) {
      await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('lleno', 'QuotaExceededError') } })
      await page.goto(url)
      await openMission(page)
      await skipTutorial(page)
      await send(page, 'Gaviota', 'mercado')
      await advance(page)
      await page.locator('.mesa').getByText(/No queda sitio en el almacenamiento|no deja guardar datos/).first().waitFor()
      await advance(page)
      assert.equal(await turn(page), 3)
      await page.getByRole('button', { name: 'Menú' }).click()
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar esta partida' }).click()])
      const save = JSON.parse(await (await import('node:fs/promises')).readFile(await file.path(), 'utf8'))
      assert.equal(save.turns.length, 2)
    },
  },
  {
    name: 'encadenar salidas, ver de qué dependen y quitar las que sobran',
    async run(page) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      await send(page, 'Gaviota', 'mercado')
      await advance(page)
      await send(page, 'Gaviota', 'salinas')
      for (const id of ['mercado', 'refugio']) { await page.getByRole('button', { name: 'Añadir parada' }).click(); await station(page, id).click() }
      const legs = page.locator('.tramos li')
      assert.equal(await legs.count(), 3)
      assert.equal(await legs.filter({ hasText: 'Solo si la compuerta sigue abierta' }).count(), 2)
      await page.getByRole('button', { name: /^Quitar Refugio Alto/ }).click()
      assert.equal(await legs.count(), 2)
      await page.keyboard.press('Control+z')
      assert.equal(await legs.count(), 3)
    },
  },
]
