import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, useProject } from '@/api/queries'
import type { Team } from '@/api/types'
import '@/features/library/library.css'
import { Kit } from '@/features/library/ColorField'
import { DeletePersonDialog, TeamDialog } from '@/features/library/PeopleDialogs'
import { t } from '@/i18n'
import { Button, Chip, Empty, ErrorBox, Loading } from '@/ui'

export function Component() {
  const project = useProject()
  const id = project.project?.id
  const teams = useQuery({ queryKey: keys.teams(id ?? ''), queryFn: () => api.teams(id!), enabled: !!id })
  const [dialog, setDialog] = useState<{ kind: 'edit'; team: Team | null } | { kind: 'delete'; team: Team } | null>(null)
  const failed = project.error ?? teams.error
  const own = teams.data?.filter((x) => x.is_own) ?? [], rivals = teams.data?.filter((x) => !x.is_own) ?? []
  const table = (title: string, list: Team[]) => list.length > 0 && (
    <section className="col">
      <h2>{title}</h2>
      <div className="lib-table">
        <table className="table">
          <thead><tr><th>{t('biblioteca.equipo_nombre')}</th><th className="right">{t('biblioteca.col_jugadores')}</th><th className="right">{t('biblioteca.col_partidos')}</th><th><span className="sr-only">{t('biblioteca.col_acciones')}</span></th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.id}>
              <td><span className="row"><Kit primary={x.color_primary} secondary={x.color_secondary} /><span className="row wrap"><Link to={`/equipos/${x.id}`}><strong>{x.name}</strong></Link>{x.short_name && <span className="muted">{x.short_name}</span>}{x.is_own && <Chip>{t('biblioteca.equipo_mio_corto')}</Chip>}</span></span></td>
              <td className="right num">{x.n_players ?? '–'}</td>
              <td className="right num">{x.n_matches ?? '–'}</td>
              <td><span className="row lib-row-actions">
                <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={t('biblioteca.equipo_editar', { nombre: x.name })} onClick={() => setDialog({ kind: 'edit', team: x })} />
                <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('biblioteca.borrar_de', { nombre: x.name })} onClick={() => setDialog({ kind: 'delete', team: x })} />
              </span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  )
  return (
    <div className="page lib-page">
      <header className="page-head"><h1>{t('comun.nav_equipos')}</h1><div className="row wrap"><Link className="btn" to="/equipos/competiciones" title={t('calendario.competiciones_ayuda')}><CalendarDays size={16} aria-hidden />{t('calendario.competiciones')}</Link><Button variant="primary" icon={<Plus size={16} />} disabled={!id} onClick={() => setDialog({ kind: 'edit', team: null })}>{t('biblioteca.equipo_nuevo')}</Button></div></header>
      {failed ? <ErrorBox error={failed} onRetry={() => { void project.refetch(); void teams.refetch() }} /> : !teams.data ? <Loading height={240} />
        : teams.data.length === 0 ? <Empty title={t('biblioteca.equipos_vacio')} action={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setDialog({ kind: 'edit', team: null })}>{t('biblioteca.equipo_nuevo')}</Button>}>{t('biblioteca.equipos_vacio_texto')}</Empty>
        : <>{table(t('biblioteca.equipos_tuyos'), own)}{table(t('biblioteca.equipos_rivales'), rivals)}</>}
      {dialog?.kind === 'edit' && id && <TeamDialog projectId={id} team={dialog.team} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeletePersonDialog target={{ kind: 'team', item: dialog.team }} onClose={() => setDialog(null)} />}
    </div>
  )
}
