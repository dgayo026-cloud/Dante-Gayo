import { CAMPAIGN, PUZZLES } from '../../src/scenarios/campaign.ts'
import { assert, instant, openMission, playGame } from '../apoyo.mjs'

// Cada misión y cada reto se gana desde la interfaz con las órdenes de su partida de referencia. El resultado tiene que ser el del motor.
const missions = CAMPAIGN.map(({ scenario, games }, i) => ({
  name: `ganar «${scenario.name}» desde la interfaz`,
  async run(page, { url }) {
    await page.evaluate(done => localStorage.setItem('marea/v1/progreso', JSON.stringify({ completed: done })), CAMPAIGN.slice(0, i).map(m => m.scenario.id))
    await page.goto(url)
    await instant(page)
    await openMission(page, new RegExp(`^${scenario.name}`))
    const skip = page.getByRole('button', { name: 'Saltar tutorial' })
    if (await skip.count()) await skip.click()
    await playGame(page, scenario, games.win)
    assert.equal(await page.locator('.informe h1 .cifra').textContent(), String(games.win.people))
    await page.locator('.veredicto.bien').waitFor()
  },
}))

// Los retos están abiertos desde el principio y no dependen de la campaña.
const puzzles = PUZZLES.map(({ scenario, games }) => ({
  name: `resolver el reto «${scenario.name}» desde la interfaz`,
  async run(page) {
    await instant(page)
    await openMission(page, new RegExp(`^${scenario.name}`), { puzzle: true })
    await playGame(page, scenario, games.win)
    assert.equal(await page.locator('.informe h1 .cifra').textContent(), String(games.win.people))
    await page.locator('.veredicto.bien').waitFor()
  },
}))

export default [...missions, ...puzzles]
