import { advance, assert, openMission, playSalinas, send, skipTutorial, station, train } from '../apoyo.mjs'

const settings = async (page, change) => {
  await page.getByRole('button', { name: 'Ajustes' }).click()
  await change(page.getByRole('dialog', { name: 'Ajustes' }))
  await page.keyboard.press('Escape')
}
/** Mesa de Salinas. Sin animación la cámara obedece al instante y las medidas no dependen de la velocidad del equipo. */
const ready = async (page, { still = true, more } = {}) => {
  await settings(page, async box => {
    if (still) await box.getByText('Sin animación', { exact: true }).click()
    await box.getByLabel('Resolver los turnos al instante').check()
    if (more) await more(box)
  })
  await openMission(page)
  await skipTutorial(page)
  await page.locator('.mapa canvas').waitFor()
  await settle(page)
}
const at = async (page, id) => { const r = await station(page, id).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }
const frame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
/** Espera a que el plano deje de moverse. Entre mirada y mirada tiene que haberse pintado algo: un equipo lento no es un plano quieto. */
const settle = async page => { for (let old = '', n = 0; n < 60; n++) { await page.waitForTimeout(60); await frame(page); const p = JSON.stringify([await at(page, 'inter'), await at(page, 'salinas')]); if (p === old) return; old = p } }
const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
const angle = async page => { const p = await at(page, 'muelle'), q = await at(page, 'parque'); return Math.atan2(q.y - p.y, q.x - p.x) }
const drag = async (page, from, dx, dy, { button = 'left', hold = false } = {}) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down({ button })
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (dx * i) / 10, from.y + (dy * i) / 10)
  await frame(page)
  if (!hold) { await page.mouse.up({ button }); await settle(page) }
}
/** El dibujo tiene algo dentro: un lienzo en negro comprime a casi nada. */
const painted = async page => (await page.locator('.mapa .lienzo').screenshot()).length > 60_000
const mode = (page, kind) => page.locator(`.mapa.plano-${kind}`).waitFor()

export default [
  {
    name: 'al arrastrar, el suelo va con el cursor y al soltar no se pulsa nada',
    async run(page) {
      await ready(page)
      await mode(page, '3d')
      assert.ok(await painted(page), 'El plano en 3D tiene que verse')
      const p = await at(page, 'inter')
      await drag(page, p, -140, 90, { hold: true })
      const q = await at(page, 'inter')
      assert.ok(Math.abs(q.x - p.x + 140) < 9 && Math.abs(q.y - p.y - 90) < 9, `Intercambiador se ha movido ${Math.round(q.x - p.x)}, ${Math.round(q.y - p.y)} en vez de -140, 90`)
      await page.mouse.up()
      assert.equal(await page.locator('.marca.elegida').count(), 0, 'Arrastrar desde una estación no la elige')
      await page.getByRole('button', { name: 'Encuadrar toda la red' }).click()
      await settle(page)
      assert.ok(gap(await at(page, 'inter'), p) < 2, 'Encuadrar devuelve el plano a su sitio')
    },
  },
  {
    name: 'con animación, el plano sigue un poco al soltarlo en marcha y luego para',
    async run(page) {
      await ready(page, { still: false })
      const p = await at(page, 'inter')
      // Los gestos rápidos se mandan desde la página: entre uno y otro, el control remoto tarda más que una mano.
      // Cada aviso lleva la hora de la mano, uno cada 8 ms, como los del ratón de verdad: la del equipo ocupado en dibujar sería otra.
      await page.evaluate(async ({ x, y }) => {
        const el = document.querySelector('.mapa canvas'), start = performance.now()
        const fire = (type, dx, buttons) => { const e = new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x + dx, clientY: y }); Object.defineProperty(e, 'timeStamp', { value: start - dx / 2 }); el.dispatchEvent(e) }
        fire('pointerdown', 0, 1)
        for (let i = 1; i <= 10; i++) { await new Promise(r => setTimeout(r, 8)); fire('pointermove', -16 * i, 1) }
        fire('pointerup', -160, 0)
      }, p)
      await settle(page)
      const r = await at(page, 'inter')
      assert.ok(r.x < p.x - 166, `Tendría que pasar de largo los 160 px arrastrados: ${p.x - r.x}`)
      await page.waitForTimeout(200)
      assert.ok(gap(await at(page, 'inter'), r) < 1, 'Al final se queda quieto')
    },
  },
  {
    name: 'la rueda acerca lo que está bajo el cursor',
    async run(page) {
      await ready(page)
      const p = await at(page, 'mercado'), before = gap(p, await at(page, 'inter'))
      await page.mouse.move(p.x, p.y + 6)
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -150)
      await settle(page)
      const q = await at(page, 'mercado'), after = gap(q, await at(page, 'inter'))
      assert.ok(after > before * 1.7, `De ${before} a ${after}`)
      assert.ok(gap(p, q) < 60, `Mercado se ha ido ${gap(p, q)} px`)
      await page.mouse.wheel(0, 900)
      await settle(page)
      assert.ok(gap(await at(page, 'mercado'), await at(page, 'inter')) < after)
    },
  },
  {
    name: 'el botón derecho gira e inclina, y la sensibilidad de Ajustes manda y se guarda',
    async run(page) {
      const turnBy = async () => { const a = await angle(page); await drag(page, { x: 470, y: 560 }, 90, 0, { button: 'right' }); const b = await angle(page); await page.keyboard.press('0'); await settle(page); return Math.abs(b - a) }
      await ready(page)
      const usual = await turnBy()
      assert.ok(usual > 0.15, `Giro de ${usual} rad`)
      await page.getByRole('button', { name: 'Menú' }).click()
      await settings(page, box => box.getByRole('slider', { name: /Sensibilidad/ }).fill('2'))
      const quick = await turnBy()
      assert.ok(quick > usual * 1.4, `Con el doble de sensibilidad gira más: ${usual} y ${quick}`)
      await page.reload()
      await page.getByRole('button', { name: 'Ajustes' }).click()
      assert.equal(await page.getByRole('slider', { name: /Sensibilidad/ }).inputValue(), '2')
    },
  },
  {
    name: 'tras girar, los botones responden a la primera, y un clic con pulso tembloroso también elige',
    async run(page) {
      await ready(page)
      const p = await at(page, 'inter')
      for (const button of ['right', 'middle']) {
        await drag(page, { x: 470, y: 560 }, 90, -30, { button })
        assert.ok(gap(await at(page, 'inter'), p) > 5)
        await page.getByRole('button', { name: 'Encuadrar toda la red' }).click()
        await settle(page)
        assert.ok(gap(await at(page, 'inter'), p) < 2, `Un solo clic encuadra tras girar con ${button}`)
      }
      // Soltar el botón derecho fuera del plano no saca el menú del navegador; pulsarlo fuera, sí.
      const cancelled = sel => page.evaluate(s => !document.querySelector(s).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), sel)
      await page.mouse.move(700, 400); await page.mouse.down({ button: 'right' }); await page.mouse.move(1100, 420, { steps: 5 })
      assert.equal(await cancelled('.lateral'), true)
      await page.mouse.up({ button: 'right' })
      await page.waitForTimeout(200)
      assert.equal(await cancelled('.lateral'), false)
      await page.keyboard.press('0')
      await settle(page)
      const m = await at(page, 'mercado')
      await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.move(m.x + 3, m.y + 2); await page.mouse.move(m.x + 5, m.y + 1); await page.mouse.up()
      assert.equal(await station(page, 'mercado').getAttribute('aria-pressed'), 'true')
    },
  },
  {
    name: 'el teclado no pierde la cámara ni el foco: opciones de ruta, flechas rápidas y vía elegida',
    async run(page) {
      await ready(page, { still: false })
      await send(page, 'Gaviota', 'astilleros')
      await page.locator('.panel.detalle input[type=radio]').nth(1).check()
      const a = await angle(page)
      await page.keyboard.down('e'); await page.waitForTimeout(300); await page.keyboard.up('e')
      await settle(page)
      assert.ok(Math.abs(await angle(page) - a) > 0.08, 'E gira con el foco en una opción')
      await page.keyboard.press('Escape')
      await page.keyboard.press('0')
      await settle(page)
      const inside = async () => { const r = await page.evaluate(() => { if (!document.activeElement.matches('.marcas button')) return { x: -1 }; const q = document.activeElement.getBoundingClientRect(), o = document.querySelector('.mapa').getBoundingClientRect(); return { x: q.x + q.width / 2 - o.x, y: q.y + q.height / 2 - o.y, w: o.width, h: o.height } }); return r.x > 20 && r.y > 20 && r.x < r.w - 20 && r.y < r.h - 20 }
      const m = await at(page, 'mercado')
      await page.mouse.move(m.x, m.y)
      for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -250)
      await settle(page)
      await station(page, 'mercado').focus()
      // Dos flechas seguidas: la segunda llega con la cámara aún de camino.
      await page.evaluate(async () => { for (const key of ['ArrowLeft', 'ArrowRight']) { document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 110)) } })
      await page.keyboard.press('Shift')
      await settle(page)
      assert.ok(await inside(), 'Lo enfocado acaba a la vista')
      for (const key of ['ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft']) { await page.keyboard.press(key); await settle(page); assert.ok(await inside(), `${key} deja el foco a la vista`) }
      await page.keyboard.press('0')
      await settle(page)
      const s = await at(page, 'salinas'), q = await at(page, 'astilleros')
      await page.mouse.click((s.x + q.x) / 2, (s.y + q.y) / 2 + 12)
      await page.locator('.panel.detalle').getByText(/Salinas.*Astilleros|Astilleros.*Salinas/).first().waitFor()
      assert.equal(await page.locator('.marcas button[tabindex="0"]').count(), 1, 'Con una vía elegida se entra al plano con el tabulador')
    },
  },
  {
    name: 'la cámara entera se maneja con el teclado, y no mientras hay un diálogo',
    async run(page) {
      await ready(page)
      const home = await angle(page), p = await at(page, 'inter')
      const press = async (key, ms = 350) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); await settle(page) }
      await press('e')
      assert.ok(Math.abs(await angle(page) - home) > 0.08, 'E gira')
      await page.keyboard.press('0')
      await settle(page)
      const tall = async () => (await at(page, 'astilleros')).y - (await at(page, 'refugio')).y, low = await tall()
      await press('r')
      assert.ok(await tall() > low * 1.05, 'R mira más desde arriba')
      await page.keyboard.press('0')
      await settle(page)
      await page.keyboard.down('Shift')
      await press('ArrowRight')
      await page.keyboard.up('Shift')
      assert.ok((await at(page, 'inter')).x < p.x - 20, 'Mayús y flecha derecha avanza hacia la derecha')
      await page.keyboard.press('0')
      await settle(page)
      await page.getByRole('button', { name: 'Menú' }).click()
      await press('e')
      await page.keyboard.press('Escape')
      assert.ok(Math.abs(await angle(page) - home) < 0.01, 'Con el menú abierto la cámara no se mueve')
    },
  },
  {
    name: 'girado y acercado se sigue jugando: destino, vía y tren en el plano',
    async run(page) {
      await ready(page)
      await page.getByRole('button', { name: 'Girar el plano a la derecha' }).click()
      await page.getByRole('button', { name: 'Cambiar entre vista inclinada y vista desde arriba' }).click()
      await settle(page)
      await send(page, 'Gaviota', 'mercado')
      await page.locator('.panel.detalle').getByText('Mercado').first().waitFor()
      await advance(page)
      await page.keyboard.press('Escape')
      const p = await at(page, 'salinas'), q = await at(page, 'astilleros')
      await page.mouse.click((p.x + q.x) / 2, (p.y + q.y) / 2)
      await page.locator('.panel.detalle').getByText(/Salinas.*Astilleros|Astilleros.*Salinas/).first().waitFor()
      await page.locator('.marcas [data-tren]').filter({ hasText: 'Gaviota' }).click()
      assert.equal(await train(page, 'Gaviota').getAttribute('aria-pressed'), 'true')
    },
  },
  {
    name: 'móvil: un dedo mueve, dos acercan y giran, y Avanzar turno no se tapa',
    options: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    async run(page) {
      await ready(page)
      const touch = await page.context().newCDPSession(page), send = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
      const p = await at(page, 'inter')
      await send('touchStart', [[p.x, p.y]])
      for (let i = 1; i <= 8; i++) await send('touchMove', [[p.x - 5 * i, p.y + 4 * i]])
      await frame(page)
      const q = await at(page, 'inter')
      assert.ok(gap(q, { x: p.x - 40, y: p.y + 32 }) < 8, `El dedo ha ido 40, 32 y el plano ${p.x - q.x}, ${q.y - p.y}`)
      await send('touchEnd', [])
      await settle(page)
      const wide = gap(await at(page, 'inter'), await at(page, 'mercado')), a0 = await angle(page), c = { x: 180, y: 270 }
      await send('touchStart', [[c.x - 40, c.y], [c.x + 40, c.y]])
      for (let i = 1; i <= 12; i++) { const r = 40 + 4 * i, a = 0.05 * i; await send('touchMove', [[c.x - r * Math.cos(a), c.y - r * Math.sin(a)], [c.x + r * Math.cos(a), c.y + r * Math.sin(a)]]) }
      await send('touchEnd', [])
      await settle(page)
      assert.ok(gap(await at(page, 'inter'), await at(page, 'mercado')) > wide * 1.6, 'Separar los dedos acerca')
      assert.ok(await angle(page) - a0 > 0.2, 'Girarlos gira el plano en el mismo sentido')
      // Dos dedos que bajan a la par con un primer paso largo inclinan; no arrastran.
      await page.getByRole('button', { name: 'Encuadrar toda la red' }).tap()
      await settle(page)
      assert.ok(gap(await at(page, 'inter'), p) < 3, 'Encuadrar responde al primer toque')
      const tall = async () => (await at(page, 'astilleros')).y - (await at(page, 'refugio')).y, t0 = await tall()
      await send('touchStart', [[140, 200], [220, 200]])
      for (let i = 1; i <= 5; i++) await send('touchMove', [[140, 200 - 20 * i], [220, 200 - 20 * i]])
      await send('touchEnd', [])
      await settle(page)
      assert.ok(await tall() < t0 * 0.93, 'Subir dos dedos tumba la vista')
      await page.locator('.avanzar').tap()
      await page.getByText('2 de 12').waitFor()
    },
  },
  {
    name: 'móvil pequeño: los seis botones caben, elegir no cambia el tamaño y cada tren se reconoce',
    options: { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    async run(page) {
      const covered = () => page.evaluate(() => [...document.querySelectorAll('.mapa-controles .icono')].filter(el => { const r = el.getBoundingClientRect(); return r.width && ![[4, 4], [r.width - 4, r.height - 4]].every(([x, y]) => el.contains(document.elementFromPoint(r.x + x, r.y + y))) }).map(el => el.ariaLabel))
      const near = page.getByRole('button', { name: 'Acercar el plano' })
      await ready(page)
      const spot = await near.boundingBox()
      await near.tap()
      await settle(page)
      assert.deepEqual(await near.boundingBox(), spot, 'Acercar no cambia de sitio')
      assert.equal(await page.locator('.mapa-controles .icono:visible').count(), 6)
      assert.deepEqual(await covered(), [])
      const wide = async () => gap(await at(page, 'inter'), await at(page, 'mercado')), before = await wide()
      await station(page, 'inter').tap()
      await settle(page)
      assert.ok(Math.abs(await wide() - before) < 3, `Elegir una estación no acerca el plano: de ${before} a ${await wide()}`)
      for (const size of [{ width: 740, height: 360 }, { width: 320, height: 568 }]) { await page.setViewportSize(size); await settle(page); assert.deepEqual(await covered(), [], `${size.width}x${size.height}`) }
      // Hospital Norte junta tres trenes en un plano pequeño: el número de uno no cae sobre los vagones de otro.
      await page.setViewportSize({ width: 360, height: 740 })
      await page.evaluate(() => localStorage.setItem('marea/v1/progreso', JSON.stringify({ completed: ['salinas', 'cambio-de-anden'] })))
      await page.goto(page.url())
      await openMission(page, /^Hospital Norte/)
      await page.waitForTimeout(700)
      const wrong = await page.evaluate(() => {
        const trains = [...document.querySelectorAll('.marcas [data-tren]')], out = []
        for (const a of trains) for (const b of trains) if (a !== b) {
          const n = a.querySelector('b').getBoundingClientRect(), r = b.getBoundingClientRect(), half = parseFloat(b.style.getPropertyValue('--medio')) - 8, at = new DOMMatrix(getComputedStyle(b).transform), o = document.querySelector('.marcas').getBoundingClientRect(), x = o.x + at.e + 30, y = o.y + at.f + r.height / 2
          if (n.width && n.right > x - half + 2 && n.left < x + half - 2 && n.bottom > y - 5 && n.top < y + 5) out.push(`${a.textContent} sobre ${b.textContent}`)
        }
        return out
      })
      assert.deepEqual(wrong, [])
      // El vagón de la punta, que queda fuera del botón, también elige el tren.
      const ballena = page.locator('.marcas [data-tren]').filter({ hasText: 'Ballena' })
      const tip = await ballena.evaluate(el => { const m = new DOMMatrix(getComputedStyle(el).transform), o = document.querySelector('.marcas').getBoundingClientRect(); return { x: o.x + m.e + 30 + parseFloat(el.style.getPropertyValue('--medio')) - 14, y: o.y + m.f + el.offsetHeight / 2 } })
      await page.touchscreen.tap(tip.x, tip.y)
      assert.equal(await train(page, 'Ballena').getAttribute('aria-pressed'), 'true')
    },
  },
  {
    name: 'móvil bajo: los trenes asoman enteros y no se corta ningún nombre ni nivel de agua',
    options: { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    async run(page) {
      await ready(page)
      await page.evaluate(() => localStorage.setItem('marea/v1/progreso', JSON.stringify({ completed: ['salinas', 'cambio-de-anden', 'hospital-norte', 'barrera-de-hierro', 'subestacion-dormida'] })))
      for (const mission of [/^Hospital Norte/, /^Barrera de Hierro/, /^La Línea de la Marea/]) {
        await page.goto(page.url())
        await openMission(page, mission)
        await page.waitForTimeout(700)
        const bad = await page.evaluate(() => {
          const o = document.querySelector('.marcas').getBoundingClientRect(), out = [], rect = el => el.getBoundingClientRect()
          const nodes = [...document.querySelectorAll('.estacion .nodo')].map(el => ({ r: rect(el), sign: !!el.closest('.refugio') }))
          const under = (x, y) => nodes.some(({ r, sign }) => (sign ? x > r.left && x < r.right && y > r.top && y < r.bottom : Math.hypot(x - r.x - r.width / 2, y - r.y - r.height / 2) < r.width / 2))
          for (const el of document.querySelectorAll('.marcas [data-tren]')) {
            const m = new DOMMatrix(getComputedStyle(el).transform), half = parseFloat(el.style.getPropertyValue('--medio')) - 8, x = o.x + m.e + 30, y = o.y + m.f + rect(el).height / 2
            let n = 0, hidden = 0
            for (let dx = 1 - half; dx < half; dx += 2) for (let dy = -5; dy <= 5; dy += 2) { n++; if (under(x + dx, y + dy)) hidden++ }
            if (hidden > n * 0.3) out.push(`${el.textContent} tapado al ${Math.round((100 * hidden) / n)} %`)
          }
          for (const el of document.querySelectorAll('.estacion .rotulo, .zona-nivel')) { const r = rect(el); if (r.top < o.top - 1 || r.bottom > o.bottom + 1 || r.left < o.left - 1 || r.right > o.right + 1) out.push(`${el.textContent} se sale`) }
          // Ningún nombre tapa el número de un tren ni la cuenta de otra estación.
          const names = [...document.querySelectorAll('.estacion .nombre')], order = [...document.querySelectorAll('.marcas > *')], level = el => Number(getComputedStyle(el).zIndex) * 1000 + order.indexOf(el)
          for (const el of document.querySelectorAll('.marcas [data-tren] > b, .estacion .nodo > b')) for (const name of names) {
            const mine = el.closest('.marca'), other = name.closest('.marca'), r = rect(el), q = rect(name)
            const share = (Math.max(0, Math.min(r.right, q.right) - Math.max(r.left, q.left)) * Math.max(0, Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top))) / (r.width * r.height)
            if (mine !== other && level(other) > level(mine) && share > 0.25) out.push(`${name.textContent} tapa ${mine.textContent}`)
          }
          return out
        })
        assert.deepEqual(bad, [], String(mission))
      }
    },
  },
  {
    name: 'sin WebGL sale el plano en 2D y se puede ganar',
    async run(page) {
      await page.addInitScript(() => { const old = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...more) { return kind === 'webgl2' ? null : old.call(this, kind, ...more) } })
      await page.reload()
      await page.getByRole('button', { name: 'Ajustes' }).click()
      assert.ok(await page.getByLabel('Plano en 3D').isDisabled())
      await page.keyboard.press('Escape')
      await ready(page)
      await mode(page, '2d')
      assert.ok(await painted(page))
      const p = await at(page, 'inter')
      await drag(page, p, 80, 50, { hold: true })
      assert.ok(gap(await at(page, 'inter'), { x: p.x + 80, y: p.y + 50 }) < 2)
      await page.mouse.up()
      await playSalinas(page)
      await page.locator('.veredicto').waitFor()
    },
  },
  {
    name: 'se puede pasar a 2D y volver, y perder la tarjeta gráfica no deja el plano en negro',
    async run(page) {
      const flat = async on => { await page.getByRole('button', { name: 'Menú' }).click(); await settings(page, box => box.getByLabel('Plano en 3D').setChecked(!on)); await mode(page, on ? '2d' : '3d'); await settle(page) }
      const sides = () => page.locator('.estacion').evaluateAll(all => all.map(el => el.className.match(/rotulo-./)[0]).join())
      await ready(page)
      await flat(true)
      for (const key of ['Shift', 'Control']) {
        const p = await at(page, 'inter')
        await page.keyboard.down(key)
        await drag(page, { x: 400, y: 600 }, 60, -30)
        await page.keyboard.up(key)
        assert.ok(gap(await at(page, 'inter'), { x: p.x + 60, y: p.y - 30 }) < 2, `En 2D también se arrastra con ${key} pulsada`)
      }
      await page.keyboard.press('0')
      await flat(false)
      const usual = await sides()
      for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Girar el plano a la derecha' }).click()
      await settle(page)
      assert.notEqual(await sides(), usual)
      await flat(true)
      await flat(false)
      assert.equal(await sides(), usual, 'De vuelta al lado de siempre, los nombres también')
      await page.getByRole('button', { name: 'Girar el plano a la derecha' }).click()
      await settle(page)
      const turned = await angle(page)
      const lose = () => page.evaluate(() => { const c = document.querySelector('.mapa canvas'); c.dataset.viejo = '1'; c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext() })
      await lose()
      await page.locator('.mapa canvas:not([data-viejo])').waitFor()
      await settle(page)
      await mode(page, '3d')
      assert.ok(await painted(page), 'Se rehace solo')
      assert.ok(Math.abs(await angle(page) - turned) < 0.02, 'y sigue mirando desde el mismo lado')
      for (let i = 0; i < 2; i++) { await lose(); await page.locator('.mapa canvas:not([data-viejo])').waitFor() }
      await mode(page, '2d')
      assert.ok(await painted(page), 'Si insiste en fallar, queda el de 2D')
      await flat(true)
      await flat(false)
      assert.ok(await painted(page), 'y volver a marcar 3D lo intenta otra vez')
      await send(page, 'Gaviota', 'mercado')
      await advance(page)
    },
  },
]
