// Repeticiones, ficheros y ramas de práctica.
import { readFile } from 'node:fs/promises'
import { advance, assert, instant, noOverflow, openMission, playSalinas, send, skipTutorial } from '../apoyo.mjs'

const MOBILE = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const archive = page => page.getByRole('button', { name: /^Repeticiones y archivos/ }).click()
const home = async (page, url) => { await page.goto(url); await page.locator('.portada').waitFor() }
const upload = (page, name, text) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) })
const dialog = page => page.locator('dialog[open]')
const rows = page => page.locator('.archivo-lista li')
/** Los cuatro números del recuento: a salvo, a bordo, en andenes y aisladas. */
const tally = async page => (await page.locator('.rep-recuento dd').allTextContents()).map(Number)
const at = page => page.getByRole('slider', { name: 'Turno' }).inputValue()
/** Lo que hay guardado en el navegador cuya clave contiene ese texto. */
const stored = (page, part) => page.evaluate(k => Object.entries(localStorage).filter(([x]) => x.includes(k)), part)

/** Juega Salinas entera y se queda en el resultado. */
async function finishSalinas(page) {
  await instant(page)
  await openMission(page)
  await skipTutorial(page)
  await playSalinas(page)
  assert.equal(await page.locator('.informe h1 .cifra').textContent(), '126')
}
/** Pulsa algo que descarga un fichero y devuelve su texto. */
async function saved(page, button) {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()])
  return readFile(await d.path(), 'utf8')
}

export default [
  {
    name: 'exportar una partida, borrar el almacenamiento, importarla y acabar igual',
    async run(page, { url }) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      await playSalinas(page, 0, 6)
      await page.getByRole('button', { name: 'Menú' }).click()
      const text = await saved(page, page.getByRole('button', { name: 'Exportar esta partida' }))

      await page.evaluate(() => localStorage.clear())
      await home(page, url)
      await instant(page)
      await archive(page)
      await upload(page, 'partida.json', text)
      assert.match(await dialog(page).innerText(), /turno 7 de 12/)
      assert.equal((await stored(page, '/partida/')).length, 0, 'Nada se guarda antes de confirmar')
      await page.getByRole('button', { name: 'Continuar esta partida' }).click()
      await page.locator('.mesa').waitFor()
      await playSalinas(page, 6)
      assert.equal(await page.locator('.informe h1 .cifra').textContent(), '126')
    },
  },
  {
    name: 'un fichero que no vale no toca la partida a medias',
    async run(page, { url }) {
      await instant(page)
      await openMission(page)
      await skipTutorial(page)
      await playSalinas(page, 0, 3)
      const [[, earlier]] = await stored(page, '/partida/')
      await playSalinas(page, 3, 4)
      const [[key, good]] = await stored(page, '/partida/')
      const file = JSON.parse(good), changed = change => { const f = structuredClone(file); change(f); return JSON.stringify(f) }
      await home(page, url)
      await archive(page)
      const wrong = [
        [good.slice(0, 900), /cortado/], ['{"hola":1}', /estructura/], [changed(f => { f.schema = 99 }), /versión/],
        [changed(f => { f.scenario.id = 'el-faro' }), /misión de campaña que no existe/], [changed(f => { f.turns[1] = [{ type: 'bomba', pump: 'no-hay' }] }), /órdenes guardadas no son válidas/],
        [changed(f => { f.check = '00000000' }), /resultado distinto del guardado/], [' '.repeat(2.1 * 1024 * 1024), /Ocupa demasiado/],
      ]
      const seen = new Set()
      for (const [text, message] of wrong) {
        await upload(page, 'malo.json', text)
        const said = await dialog(page).locator('.alerta b').textContent()
        assert.match(said, message)
        seen.add(said)
        await page.getByRole('button', { name: 'Cerrar', exact: true }).last().click()
        await dialog(page).waitFor({ state: 'detached' })
      }
      assert.equal(seen.size, wrong.length, 'Cada fallo lleva su propio mensaje')
      assert.deepEqual(await stored(page, '/partida/'), [[key, good]])

      // Una partida que sí vale avisa antes de sustituir a la que hay. Cancelar la deja como estaba.
      await upload(page, 'otra.json', earlier)
      assert.match(await dialog(page).innerText(), /Ya tienes una partida de campaña a medias[^.]*turno 5 de 12/)
      await page.getByRole('button', { name: 'Cancelar' }).click()
      assert.deepEqual(await stored(page, '/partida/'), [[key, good]])
      // Si no hay sitio para guardarla, tampoco se pierde.
      await page.evaluate(() => {
        const real = Storage.prototype.setItem
        Storage.prototype.setItem = () => { Storage.prototype.setItem = real; throw new DOMException('', 'QuotaExceededError') }
      })
      await upload(page, 'otra.json', earlier)
      await page.getByRole('button', { name: 'Sustituir y continuar' }).click()
      await dialog(page).getByText('no queda sitio en el navegador').waitFor()
      assert.deepEqual(await stored(page, '/partida/'), [[key, good]])
      await page.getByRole('button', { name: 'Sustituir y continuar' }).click()
      await page.locator('.mesa').waitFor()
      assert.match(await page.locator('.avanzar small').textContent(), /\b4\b/)
    },
  },
  {
    name: 'una repetición llega hasta el final con el mismo recuento',
    async run(page, { url }) {
      await finishSalinas(page)
      const [safe, total] = [126, Number((await page.locator('.informe h1 small').textContent()).match(/\d+/)[0])]
      await home(page, url)
      await archive(page)
      assert.match(await rows(page).first().innerText(), /Ganada[\s\S]*126 personas a salvo/)
      await rows(page).first().getByRole('button', { name: /^Ver / }).click()
      await page.getByText('4×', { exact: true }).click()
      await page.getByRole('button', { name: 'Reproducir' }).click()
      await page.locator('.rep-final').waitFor({ timeout: 15_000 })
      assert.equal(await at(page), '12')
      const end = await tally(page)
      assert.equal(end[0], safe)
      assert.equal(end.reduce((a, n) => a + n), total)
      assert.match(await page.locator('.rep-final').innerText(), /126 personas a salvo.*igual que en la partida guardada/)
      await page.getByRole('button', { name: 'Reproducir' }).waitFor()
    },
  },
  {
    name: 'una rama de práctica desde un turno intermedio conserva la original',
    async run(page, { url }) {
      await finishSalinas(page)
      const [marks, progress] = [await stored(page, '/marcas'), await stored(page, '/progreso')], [[key, original]] = await stored(page, '/repeticion/')
      await home(page, url)
      await archive(page)
      await rows(page).first().getByRole('button', { name: /^Ver / }).click()
      await page.getByRole('slider', { name: 'Turno' }).fill('3')
      const then = await tally(page)
      await page.getByRole('button', { name: /^Probar otra decisión/ }).click()
      assert.match(await dialog(page).innerText(), /práctica[\s\S]*No cuenta[\s\S]*original se queda como está/)
      assert.equal(await dialog(page).locator('select').inputValue(), '4')
      await page.getByRole('button', { name: 'Empezar la práctica' }).click()
      await page.locator('.mesa').waitFor()
      assert.match(await page.locator('.avanzar small').textContent(), /4/)
      await send(page, 'Gaviota', 'refugio')
      for (let k = 0; k < 12 && await page.locator('.mesa').count(); k++) await advance(page)
      await page.locator('.informe').waitFor()
      const branch = Number(await page.locator('.informe h1 .cifra').textContent())
      assert.ok(branch >= then[0] && branch !== 126)

      assert.deepEqual([await stored(page, '/marcas'), await stored(page, '/progreso')], [marks, progress], 'La práctica no toca marcas ni progreso')
      assert.deepEqual((await stored(page, '/repeticion/')).find(([k]) => k === key)?.[1], original)
      await home(page, url)
      await archive(page)
      assert.equal(await rows(page).count(), 2)
      assert.match(await rows(page).nth(0).innerText(), /Práctica/)
      assert.match(await rows(page).nth(1).innerText(), /Campaña[\s\S]*126 personas/)
    },
  },
  {
    name: 'teclado, barra de turnos y ficha del plano',
    async run(page) {
      await finishSalinas(page)
      await page.getByRole('button', { name: 'Probar otra decisión' }).click()
      await page.locator('.repeticion').waitFor()
      const press = async (key, n) => { await page.keyboard.press(key); assert.equal(await at(page), n, key) }
      await press('ArrowRight', '1'); await press('End', '12'); await press('ArrowLeft', '11'); await press('Home', '0')
      await page.keyboard.press(' ')
      await page.getByRole('button', { name: 'Pausar' }).waitFor()
      await page.keyboard.press(' ')
      await page.getByRole('button', { name: 'Reproducir' }).waitFor()
      // Cada casilla de la barra lleva a su turno.
      const bar = await page.locator('.rep-barra').boundingBox()
      for (const n of [0, 1, 5, 9, 12]) { await page.mouse.click(bar.x + bar.width * (n + 0.5) / 13, bar.y + 20); assert.equal(await at(page), String(n)) }
      // Con el foco en la barra manda el control nativo, y no se avanza dos veces.
      await press('ArrowLeft', '11'); await press('Home', '0')
      await page.locator('[data-estacion="astilleros"]').click()
      await page.locator('.rep-ficha').getByText('Astilleros').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.rep-ficha').waitFor({ state: 'detached' })
    },
  },
  {
    name: 'lista con una repetición ilegible, exportar, borrar y volver a importar',
    async run(page, { url }) {
      await archive(page)
      await page.getByText('Todavía no hay ninguna.').waitFor()
      await home(page, url)
      await finishSalinas(page)
      await page.evaluate(() => localStorage.setItem('marea/v1/repeticion/99', '{"kind":"marea-repeticion","sch'))
      await home(page, url)
      await archive(page)
      assert.equal(await rows(page).count(), 2)
      const broken = page.locator('.ilegible'), good = page.locator('.archivo-lista li:not(.ilegible)')
      assert.match(await broken.innerText(), /cortado/)
      assert.equal(await saved(page, broken.getByRole('button', { name: 'Descargar' })), '{"kind":"marea-repeticion","sch')
      // Con la cabecera sana y el contenido cambiado, se descubre al abrirla: la fila lo dice y ofrece la copia.
      await page.evaluate(() => { const f = JSON.parse(localStorage['marea/v1/repeticion/1']); f.check = '00000000'; localStorage['marea/v1/repeticion/100'] = JSON.stringify(f) })
      await home(page, url)
      await archive(page)
      await rows(page).first().getByRole('button', { name: /^Ver / }).click()
      const changed = broken.filter({ hasText: 'resultado distinto del guardado' })
      await changed.getByRole('button', { name: /^Borrar/ }).click()
      await dialog(page).getByRole('button', { name: 'Borrar' }).click()
      await changed.waitFor({ state: 'detached' })

      const text = await saved(page, good.getByRole('button', { name: /^Exportar/ }))
      await good.getByRole('button', { name: /^Borrar/ }).click()
      await page.getByRole('button', { name: 'Cancelar' }).click()
      assert.equal(await rows(page).count(), 2)
      for (const row of [good, broken]) { await row.getByRole('button', { name: /^Borrar/ }).click(); await dialog(page).getByRole('button', { name: 'Borrar' }).click() }
      await page.getByText('Todavía no hay ninguna.').waitFor()
      assert.equal((await stored(page, '/repeticion/')).length, 0)

      await upload(page, 'repeticion.json', text)
      assert.match(await dialog(page).innerText(), /Ganada, 126 a salvo/)
      await page.getByRole('button', { name: 'Guardarla y verla' }).click()
      await page.locator('.repeticion').waitFor()
      await page.getByRole('button', { name: 'Volver' }).click()
      assert.equal(await rows(page).count(), 1)
      await upload(page, 'repeticion.json', text)
      await dialog(page).getByText('Ya la tienes en la lista.').waitFor()
    },
  },
  {
    name: 'en un móvil no se sale nada',
    options: MOBILE,
    async run(page, { url, shots }) {
      await finishSalinas(page)
      await home(page, url)
      await archive(page)
      await noOverflow(page)
      await page.screenshot({ path: `${shots}repeticiones-archivo-movil.png` })
      await rows(page).first().getByRole('button', { name: /^Ver / }).tap()
      await page.getByRole('button', { name: 'Ir al final' }).tap()
      await page.locator('.rep-final').waitFor()
      await noOverflow(page)
      for (const b of await page.locator('.rep-mandos button, .rep-velocidad label').all()) { const r = await b.boundingBox(); assert.ok(r.width >= 40 && r.height >= 40, `${await b.innerText()}: ${r.width}×${r.height}`) }
      await page.screenshot({ path: `${shots}repeticiones-final-movil.png` })
    },
  },
  {
    name: 'momentos decisivos en el resultado, y volver de una rama al mismo turno',
    async run(page) {
      await finishSalinas(page)
      const moments = page.locator('.momentos')
      assert.match(await moments.locator('h2').innerText(), /decisivo/i)
      await moments.getByRole('button', { name: /Reproducir|Ver cómo quedó/ }).click()
      const jump = moments.getByRole('button', { name: /^Abrir la repetición en el turno/ })
      const turn = (await jump.innerText()).match(/\d+/)[0]
      await jump.click()
      assert.equal(await at(page), turn)
      await page.keyboard.press('ArrowLeft')
      await page.getByRole('button', { name: /^Probar otra decisión/ }).click()
      await dialog(page).getByRole('button', { name: /^(Empezar|Probar|Jugar)/ }).click()
      await page.locator('.mesa').waitFor()
      assert.match(await page.locator('.reloj').innerText(), /Práctica/)
      await page.goBack()
      assert.equal(await at(page), String(turn - 1))
    },
  },
]
