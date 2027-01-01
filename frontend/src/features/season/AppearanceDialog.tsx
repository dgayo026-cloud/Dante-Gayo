/** Corregir cómo estuvo en un partido suelto. Es del partido, no de la ficha: por eso los demás no cambian. */
import { useId, useState } from 'react'
import { api } from '@/api/client'
import { refreshMatch, useAction } from '@/api/queries'
import type { Id, Role, SeasonMatchRow } from '@/api/types'
import { ROLES } from '@/features/library/roles'
import { t } from '@/i18n'
import { Button, Field, Input, Modal, Select, toast } from '@/ui'
import { matchName } from './metrics'

export function AppearanceDialog({ row, playerId, onClose }: { row: SeasonMatchRow; playerId: Id; onClose: () => void }) {
  const was = { number: row.number?.toString() ?? '', role: row.role ?? '', position: row.position_label, starter: row.starter === null ? '' : row.starter ? 'si' : 'no' }
  const [d, setD] = useState(was)
  const id = useId(), name = matchName(row)
  // La ficha no trae la participación: se busca al guardar, y solo se manda lo que ha cambiado.
  const save = useAction(async () => {
    const patch = {
      ...(d.number !== was.number && { number: d.number === '' ? null : Number(d.number) }), ...(d.role !== was.role && { role: (d.role || null) as Role | null }),
      ...(d.position !== was.position && { position_label: d.position.trim() }), ...(d.starter !== was.starter && { starter: d.starter === '' ? null : d.starter === 'si' }),
    }
    if (!Object.keys(patch).length) return
    const found = (await api.match(row.match.id)).participations.find((p) => p.player_id === playerId)
    await (found ? api.updateParticipation(found.id, patch) : api.addParticipation(row.match.id, { player_id: playerId, ...patch }))
    refreshMatch(row.match.id)
    toast(t('biblioteca.guardado'))
  }, { onSuccess: onClose })
  return (
    <Modal open title={t('temporada.dia_titulo', { x: name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" type="submit" form={id} busy={save.isPending}>{t('comun.guardar')}</Button></>}>
      <p className="small muted">{t('temporada.dia_ayuda')}</p>
      <form id={id} className="se-form" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label={t('temporada.dia_dorsal')}>{(p) => <Input {...p} type="number" min={0} max={99} value={d.number} onChange={(e) => setD({ ...d, number: e.target.value })} />}</Field>
        <Field label={t('temporada.dia_titular')}>{(p) => <Select {...p} value={d.starter} onChange={(e) => setD({ ...d, starter: e.target.value })}><option value="">{t('temporada.dia_no_consta')}</option><option value="si">{t('comun.si')}</option><option value="no">{t('comun.no')}</option></Select>}</Field>
        <Field label={t('analisis.rol')}>{(p) => <Select {...p} value={d.role} onChange={(e) => setD({ ...d, role: e.target.value })}><option value="">{t('analisis.sin_rol')}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`biblioteca.rol_${r}`)}</option>)}</Select>}</Field>
        <Field label={t('analisis.posicion')}>{(p) => <Input {...p} maxLength={60} value={d.position} onChange={(e) => setD({ ...d, position: e.target.value })} />}</Field>
      </form>
    </Modal>
  )
}
