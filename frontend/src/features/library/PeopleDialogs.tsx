import { useId, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, ApiError } from '@/api/client'
import { refresh, useAction } from '@/api/queries'
import type { Id, Player, Role, Team } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Check, errorText, Field, Input, Modal, Notice, Select, Textarea, toast } from '@/ui'
import { ColorField } from './ColorField'
import { ROLES } from './roles'

/** Un nombre cambia en fichas, partidos, clips e informes. */
const refreshPeople = () => refresh(['players'], ['player'], ['teams'], ['matches'], ['match'], ['m'], ['season'], ['compare'])

export function PlayerDialog({ projectId, player, teams, onClose }: { projectId: Id; player: Player | null; teams: Team[]; onClose: () => void }) {
  const [d, setD] = useState({
    name: player?.name ?? '', team_id: player?.team_id ?? '', number: player?.default_number?.toString() ?? '', role: player?.role ?? '',
    position_label: player?.position_label ?? '', dominant_foot: player?.dominant_foot ?? '', is_me: player?.is_me ?? false, notes: player?.notes ?? '',
  })
  const formId = useId()
  const save = useAction(() => {
    const body = {
      name: d.name.trim(), team_id: d.team_id || null, default_number: d.number === '' ? null : Number(d.number), role: (d.role || null) as Role | null,
      position_label: d.position_label.trim(), dominant_foot: (d.dominant_foot || null) as Player['dominant_foot'], is_me: d.is_me, notes: d.notes.trim(),
    }
    return player ? api.updatePlayer(player.id, body) : api.createPlayer({ project_id: projectId, ...body })
  }, { onSuccess: () => { refreshPeople(); toast(t('biblioteca.guardado')); onClose() } })
  return (
    <Modal open title={player ? t('biblioteca.jugador_editar', { nombre: player.name }) : t('biblioteca.jugador_nuevo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={formId} busy={save.isPending} disabled={!d.name.trim()}>{t('comun.guardar')}</Button></>}>
      <form id={formId} className="col" onSubmit={(e) => { e.preventDefault(); if (d.name.trim()) save.mutate() }}>
        <Field label={t('biblioteca.jugador_nombre')}>{(p) => <Input {...p} autoFocus required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
        <Check label={t('biblioteca.jugador_soy_yo')} checked={d.is_me} onChange={(e) => setD({ ...d, is_me: e.target.checked })} />
        <div className="lib-fields">
          <Field label={t('biblioteca.filtro_equipo')}>{(p) => <Select {...p} value={d.team_id} onChange={(e) => setD({ ...d, team_id: e.target.value })}><option value="">{t('biblioteca.sin_equipo')}</option>{teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
          <Field label={t('biblioteca.jugador_dorsal_habitual')}>{(p) => <Input {...p} type="number" min={0} max={99} value={d.number} onChange={(e) => setD({ ...d, number: e.target.value })} />}</Field>
          <Field label={t('biblioteca.jugador_rol')}>{(p) => <Select {...p} value={d.role} onChange={(e) => setD({ ...d, role: e.target.value })}><option value="">{t('biblioteca.sin_indicar')}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`biblioteca.rol_${r}`)}</option>)}</Select>}</Field>
          <Field label={t('biblioteca.jugador_posicion')}>{(p) => <Input {...p} value={d.position_label} placeholder={t('biblioteca.jugador_posicion_ejemplo')} onChange={(e) => setD({ ...d, position_label: e.target.value })} />}</Field>
          <Field label={t('biblioteca.jugador_pie')}>{(p) => <Select {...p} value={d.dominant_foot} onChange={(e) => setD({ ...d, dominant_foot: e.target.value })}><option value="">{t('biblioteca.sin_indicar')}</option>{(['right', 'left', 'both'] as const).map((f) => <option key={f} value={f}>{t(`biblioteca.pie_${f}`)}</option>)}</Select>}</Field>
        </div>
        {player && <p className="small muted">{t('temporada.ficha_futuro')}</p>}
        <Field label={t('biblioteca.campo_notes')}>{(p) => <Textarea {...p} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />}</Field>
      </form>
    </Modal>
  )
}

export function TeamDialog({ projectId, team, onClose }: { projectId: Id; team: Team | null; onClose: () => void }) {
  const [d, setD] = useState({ name: team?.name ?? '', short_name: team?.short_name ?? '', color_primary: team?.color_primary ?? null, color_secondary: team?.color_secondary ?? null, is_own: team?.is_own ?? false, notes: team?.notes ?? '' })
  const formId = useId()
  const save = useAction(() => {
    const body = { ...d, name: d.name.trim(), short_name: d.short_name.trim(), notes: d.notes.trim() }
    return team ? api.updateTeam(team.id, body) : api.createTeam({ project_id: projectId, ...body })
  }, { onSuccess: () => { refreshPeople(); toast(t('biblioteca.guardado')); onClose() } })
  return (
    <Modal open title={team ? t('biblioteca.equipo_editar', { nombre: team.name }) : t('biblioteca.equipo_nuevo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={formId} busy={save.isPending} disabled={!d.name.trim()}>{t('comun.guardar')}</Button></>}>
      <form id={formId} className="col" onSubmit={(e) => { e.preventDefault(); if (d.name.trim()) save.mutate() }}>
        <div className="lib-fields">
          <Field label={t('biblioteca.equipo_nombre')}>{(p) => <Input {...p} autoFocus required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
          <Field label={t('biblioteca.equipo_corto')} hint={t('biblioteca.equipo_corto_ayuda')}>{(p) => <Input {...p} maxLength={12} value={d.short_name} onChange={(e) => setD({ ...d, short_name: e.target.value })} />}</Field>
        </div>
        <Check label={t('biblioteca.equipo_mio')} checked={d.is_own} onChange={(e) => setD({ ...d, is_own: e.target.checked })} />
        <ColorField label={t('biblioteca.equipo_color')} value={d.color_primary} onChange={(color_primary) => setD({ ...d, color_primary })} />
        <ColorField label={t('biblioteca.equipo_color_2')} value={d.color_secondary} onChange={(color_secondary) => setD({ ...d, color_secondary })} />
        <Field label={t('biblioteca.campo_notes')}>{(p) => <Textarea {...p} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />}</Field>
      </form>
    </Modal>
  )
}

export function DeletePersonDialog({ target, onClose }: { target: { kind: 'player'; item: Player } | { kind: 'team'; item: Team }; onClose: () => void }) {
  const nav = useNavigate()
  const n = target.item.n_matches ?? 0
  // El servidor se niega si está en uso y dice qué se perdería. Con eso a la vista, se puede insistir.
  const [inUse, setInUse] = useState<string | null>(null)
  const remove = useAction((force: boolean) => (target.kind === 'player' ? api.deletePlayer(target.item.id, force) : api.deleteTeam(target.item.id, force)), {
    onSuccess: () => { refreshPeople(); toast(t('biblioteca.borrado', { titulo: target.item.name })); onClose() },
    onError: (e) => { if (e instanceof ApiError && e.status === 409) setInUse(e.message); else toast(errorText(e), { tone: 'bad' }) },
  })
  return (
    <Modal open title={t('biblioteca.borrar_titulo', { titulo: target.item.name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('biblioteca.borrar_no')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(inUse !== null)}>{t(inUse ? 'biblioteca.borrar_igualmente' : target.kind === 'player' ? 'biblioteca.borrar_jugador' : 'biblioteca.borrar_equipo')}</Button></>}>
      <p>{t(target.kind === 'player' ? 'biblioteca.borrar_jugador_texto' : 'biblioteca.borrar_equipo_texto')}</p>
      {inUse && <Notice tone="warn">{inUse}</Notice>}
      {n > 0 && !inUse && <Notice tone="warn" action={<Button size="sm" onClick={() => void nav(target.kind === 'player' ? `/?jugador=${target.item.id}` : `/?equipo=${target.item.id}`)}>{t('biblioteca.ver_partidos')}</Button>}>{tn(target.kind === 'player' ? 'biblioteca.jugador_en_partidos' : 'biblioteca.equipo_en_partidos', n)}</Notice>}
    </Modal>
  )
}
