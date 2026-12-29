import type { Leg, Order, StopMode } from '../../engine/types.ts'
import type { ReferenceGames } from './types.ts'

const cede = (feeder: 'a-levante' | 'a-poniente'): Order => ({ type: 'cesion', feeder })
const go = (train: 'ballena' | 'garza' | 'chispa', ...path: [track: string, to: string, mode?: StopMode][]): Order => ({
  type: 'ruta', train, here: 'para', legs: path.map(([track, to, mode = 'para']): Leg => ({ track, to, mode })),
})

export const subestacionDormidaGames: ReferenceGames = {
  win: {
    people: 298,
    note: 'Una cesión en el turno 1 para llevar a Ballena de Faro Chico a Almadraba y salida por el oeste, ya con la corriente de Poniente. La segunda cesión espera al turno 7, con Ballena ya en Telares, y sigue activa cuando entrega a 96 personas en el turno 9. En el turno 12, Levante cede a Poniente y Ballena recoge a los 54 de La Noria.',
    orders: [
      [cede('a-levante'), go('garza', ['cuesta', 'telares']), go('chispa', ['eje', 'mercado', 'pasa'])],
      [go('chispa', ['bajada', 'almadraba'])],
      [go('ballena', ['espigon', 'almadraba', 'pasa']), go('chispa', ['bajada', 'mercado'])],
      [go('ballena', ['paseo', 'playa-honda']), go('garza', ['batanes', 'noria']), go('chispa', ['eje', 'inter'])],
      [go('ballena', ['marisma', 'noria'], ['batanes', 'telares']), go('garza', ['batanes', 'telares'], ['cuesta', 'refugio']), go('chispa', ['norte', 'hospital'])],
      [],
      [cede('a-levante'), go('chispa', ['ladera', 'cristal'])],
      [go('ballena', ['cuesta', 'refugio']), go('garza', ['cornisa', 'inter'], ['eje', 'mercado'], ['eje', 'inter'], ['norte', 'hospital']), go('chispa', ['ladera', 'hospital'])],
      [go('chispa', ['ladera', 'cristal'])],
      [go('ballena', ['cuesta', 'telares'])],
      [go('chispa', ['ladera', 'hospital'])],
      [cede('a-poniente'), go('ballena', ['batanes', 'noria'], ['batanes', 'telares'], ['cuesta', 'refugio'])],
      [],
      [],
      [],
      [],
    ],
  },
  other: {
    people: 274,
    note: 'Primero Poniente: Garza vacía La Noria y sale de Telares en el turno 5, y entonces se cede dos veces seguidas. Ballena se llena en Almadraba y sale por el este hasta el Hospital de Campaña. Playa Honda se pierde.',
    orders: [
      [go('garza', ['cuesta', 'telares']), go('chispa', ['eje', 'mercado'])],
      [go('chispa', ['eje', 'inter'], ['norte', 'hospital'])],
      [go('garza', ['batanes', 'noria'], ['batanes', 'telares'], ['cuesta', 'refugio'])],
      [go('chispa', ['norte', 'inter'], ['norte', 'hospital'])],
      [cede('a-levante'), go('ballena', ['espigon', 'almadraba'], ['espigon', 'faro'], ['hornos', 'cristal'], ['ladera', 'hospital'])],
      [go('chispa', ['ladera', 'cristal'], ['ladera', 'hospital'])],
      [go('garza', ['cuesta', 'telares'])],
      [cede('a-levante'), go('chispa', ['ladera', 'cristal'])],
      [],
      [],
      [cede('a-poniente'), go('garza', ['batanes', 'noria'], ['batanes', 'telares'], ['cuesta', 'refugio'])],
      [],
      [],
      [go('chispa', ['ladera', 'hospital'])],
      [],
      [],
    ],
  },
  loss: {
    people: 148,
    note: 'Empieza como la ganadora, pero la segunda cesión se adelanta al turno 5 para que Chispa llegue antes a Cristalería. Ballena se queda sin corriente en Playa Honda con 96 personas y el agua corta la vía en el turno 6.',
    orders: [
      [cede('a-levante'), go('garza', ['cuesta', 'telares']), go('chispa', ['eje', 'mercado', 'pasa'])],
      [go('chispa', ['bajada', 'almadraba'])],
      [go('ballena', ['espigon', 'almadraba', 'pasa']), go('chispa', ['bajada', 'mercado'])],
      [go('ballena', ['paseo', 'playa-honda']), go('garza', ['batanes', 'noria']), go('chispa', ['eje', 'inter'])],
      [cede('a-levante'), go('ballena', ['marisma', 'noria'], ['batanes', 'telares']), go('garza', ['batanes', 'telares'], ['cuesta', 'refugio']), go('chispa', ['norte', 'hospital'])],
      [go('chispa', ['ladera', 'cristal'], ['ladera', 'hospital'])],
      [],
      [go('chispa', ['norte', 'inter'], ['eje', 'mercado'])],
      [],
      [go('chispa', ['eje', 'inter'], ['norte', 'hospital'])],
      [go('garza', ['cornisa', 'inter'], ['eje', 'mercado'], ['eje', 'inter'], ['norte', 'hospital'])],
      [go('chispa', ['ladera', 'cristal'], ['ladera', 'hospital'])],
      [],
      [],
      [],
      [],
    ],
  },
}
