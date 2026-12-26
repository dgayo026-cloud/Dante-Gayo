import { useQuery } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, useAction, useProject } from '@/api/queries'
import type { Player } from '@/api/types'
import '@/features/library/library.css'
import { Kit } from '@/features/library/ColorField'
import { DeletePersonDialog, PlayerDialog } from '@/features/library/PeopleDialogs'
import { positionText } from '@/features/stats/value'
import { t, tn } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Input, Loading, Select, toast } from '@/ui'

export function Component() {
  const project = useProject()
  const id = project.project?.id
  const players = useQuery({ queryKey: keys.players(id ?? ''), queryFn: () => api.players({ project_id: id! }), enabled: !!id })
  const teams = useQuery({ queryKey: keys.teams(id ?? ''), queryFn: () => api.teams(id!), enabled: !!id })
  const [q, setQ] = useState('')
  const [team, setTeam] = useState('')
  const [dialog, setDialog] = useState<{ kind: 'edit'; player: Player | null } | { kind: 'delete'; player: Player } | null>(null)
  const setMe = useAction((p: Player) => api.updatePlayer(p.id, { is_me: true }), { onSuccess: () => { refresh(['players'], ['player']); toast(t('biblioteca.guardado')) } })
  const failed = project.error ?? players.error
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
  const list = (players.data ?? []).filter((p) => plain(p.name).includes(plain(q)) && (!team || p.team_id === team)).sort((a, b) => Number(b.is_me) - Number(a.is_me) || a.name.localeCompare(b.name))

  return (
    <div className="page lib-page">
      <header className="page-head"><h1>{t('comun.nav_jugadores')}</h1><Button variant="primary" icon={<Plus size={16} />} disabled={!id} onClick={() => setDialog({ kind: 'edit', player: null })}>{t('biblioteca.jugador_nuevo')}</Button></header>
      {failed ? <ErrorBox error={failed} onRetry={() => { void project.refetch(); void players.refetch() }} /> : !players.data ? <Loading height={240} />
        : players.data.length === 0 ? <Empty title={t('biblioteca.jugadores_vacio')} action={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setDialog({ kind: 'edit', player: null })}>{t('biblioteca.jugador_nuevo')}</Button>}>{t('biblioteca.jugadores_vacio_texto')}</Empty> : (
          <>
            <div className="lib-filters">
              <Input type="search" className="lib-people-search" aria-label={t('biblioteca.jugador_buscar')} placeholder={t('biblioteca.jugador_buscar')} value={q} onChange={(e) => setQ(e.target.value)} />
              {(teams.data?.length ?? 0) > 0 && <Select aria-label={t('biblioteca.filtro_equipo')} value={team} onChange={(e) => setTeam(e.target.value)}><option value="">{t('biblioteca.todos_equipos')}</option>{teams.data!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
            </div>
            {list.length === 0 ? <p className="muted">{t('biblioteca.jugador_sin_resultados')}</p> : (
              <div className="lib-table">
                <table className="table">
                  <thead><tr><th className="right">{t('biblioteca.dorsal_corto')}</th><th>{t('biblioteca.jugador_nombre')}</th><th>{t('biblioteca.filtro_equipo')}</th><th className="lib-optional">{t('biblioteca.jugador_posicion')}</th><th className="right lib-optional">{t('biblioteca.col_partidos')}</th><th><span className="sr-only">{t('biblioteca.col_acciones')}</span></th></tr></thead>
                  <tbody>{list.map((p) => {
                    const own = teams.data?.find((x) => x.id === p.team_id)
                    return (
                      <tr key={p.id}>
                        <td className="right num">{p.default_number ?? '–'}</td>
                        <td><span className="row wrap"><Link to={`/jugadores/${p.id}`}><strong>{p.name}</strong></Link>{p.is_me && <Chip>{t('biblioteca.soy_yo')}</Chip>}</span></td>
                        <td>{p.team_id ? <span className="row">{own && <Kit primary={own.color_primary} secondary={own.color_secondary} />}{p.team_name ?? own?.name}</span> : <span className="muted">{t('biblioteca.sin_equipo')}</span>}</td>
                        <td className="lib-optional">{positionText(p) ?? <span className="muted">{t('biblioteca.sin_indicar')}</span>}</td>
                        <td className="right num lib-optional">{p.n_matches ?? '–'}</td>
                        <td><span className="row lib-row-actions">
                          {!p.is_me && <Button size="sm" variant="ghost" className="lib-optional" busy={setMe.isPending && setMe.variables?.id === p.id} onClick={() => setMe.mutate(p)}>{t('biblioteca.soy_yo_marcar')}</Button>}
                          <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={t('biblioteca.jugador_editar', { nombre: p.name })} onClick={() => setDialog({ kind: 'edit', player: p })} />
                          <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('biblioteca.borrar_de', { nombre: p.name })} onClick={() => setDialog({ kind: 'delete', player: p })} />
                        </span></td>
                      </tr>
                    )
                  })}</tbody>
                </table>
              </div>
            )}
            <p className="small muted">{tn('biblioteca.n_jugadores', list.length)}</p>
          </>
        )}
      {dialog?.kind === 'edit' && id && <PlayerDialog projectId={id} player={dialog.player} teams={teams.data ?? []} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeletePersonDialog target={{ kind: 'player', item: dialog.player }} onClose={() => setDialog(null)} />}
    </div>
  )
}
