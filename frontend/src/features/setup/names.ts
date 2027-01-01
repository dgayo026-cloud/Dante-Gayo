/** Nombres: sirven para buscar y proponer. Quién es quién lo dice la persona, nunca un nombre igual. */
import type { Player, Team } from '@/api/types'
import { t, tn } from '@/i18n'

export interface Known { id: string; name: string; /** Lo que lo distingue de otro con el mismo nombre. */ detail: string; /** Por qué no se puede elegir. */ blocked?: string }

export const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
/** Los que se llaman igual, sin mirar mayúsculas ni tildes. */
export const namesakes = <K extends Known>(name: string, known: K[]): K[] => known.filter((k) => plain(k.name) === plain(name))
/** Hasta ocho que contienen lo escrito; primero los que empiezan así. */
export function matching<K extends Known>(text: string, known: K[]): K[] {
  const x = plain(text), at = (k: K) => plain(k.name).indexOf(x)
  return known.filter((k) => at(k) >= 0).sort((a, b) => Number(at(a) > 0) - Number(at(b) > 0) || a.name.localeCompare(b.name)).slice(0, 8)
}

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')
export const teamOption = (x: Team): Known => ({ id: x.id, name: x.name, detail: join(x.is_own && t('biblioteca.equipo_mio_corto'), x.n_players !== undefined && tn('preparar.n_jugadores', x.n_players), x.n_matches !== undefined && tn('preparar.n_partidos', x.n_matches)) })
export const playerOption = (x: Player, blocked?: string): Known => ({
  id: x.id, name: x.name, blocked,
  detail: join(x.is_me && t('biblioteca.soy_yo'), x.team_name ?? t('biblioteca.sin_equipo'), x.default_number !== null && t('preparar.dorsal_n', { n: x.default_number }), x.n_matches !== undefined && tn('preparar.n_partidos', x.n_matches)),
})
