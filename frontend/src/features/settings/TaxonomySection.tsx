import { Archive, ArchiveRestore, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { refresh, useAction, useProject, useTaxonomies } from '@/api/queries'
import type { AttrDef, EventTypeDef, Taxonomy, TaxonomyDef } from '@/api/types'
import { comboOf, keyLabel } from '@/features/editor/shortcuts'
import { t, tn } from '@/i18n'
import { Button, Chip, ErrorBox, Field, Input, Loading, Modal, Segmented, Select, toast } from '@/ui'
import { finalize, newAttribute, newTaxonomy, newType, optionsFrom, problemOf, tempId, withOutcomes } from './taxonomyDraft'

const refreshTaxonomies = () => refresh(['taxonomies'], ['m'])

export function TaxonomySection() {
  const { project } = useProject()
  const list = useTaxonomies(project?.id)
  const [editing, setEditing] = useState<{ taxonomy: Taxonomy | null } | null>(null)
  const archive = useAction((x: Taxonomy) => api.updateTaxonomy(x.id, { archived: !x.archived }), { onSuccess: refreshTaxonomies })
  if (list.isError) return <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
  if (!list.data || !project) return <Loading height={200} />
  const base = list.data.find((x) => x.builtin)
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.plantillas_texto')}</p>
      <ul className="aj-list">
        {list.data.map((x) => (
          <li key={x.id}>
            <div className="grow">
              <strong>{x.name}</strong> {x.builtin && <Chip outline>{t('biblioteca.plantilla_base')}</Chip>} {x.archived && <Chip outline>{t('biblioteca.plantilla_archivada')}</Chip>}
              <p className="small muted">{t('biblioteca.plantilla_resumen', { v: x.version, tipos: tn('biblioteca.plantilla_tipos', x.definition.types.length) })}</p>
            </div>
            {!x.builtin && (
              <>
                <Button size="sm" icon={<Pencil size={14} />} onClick={() => setEditing({ taxonomy: x })}>{t('comun.editar')}</Button>
                <Button size="sm" variant="ghost" icon={x.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />} busy={archive.isPending && archive.variables?.id === x.id} onClick={() => archive.mutate(x)}>{t(x.archived ? 'biblioteca.plantilla_recuperar' : 'biblioteca.plantilla_archivar')}</Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div><Button icon={<Plus size={15} />} onClick={() => setEditing({ taxonomy: null })}>{t('biblioteca.plantilla_nueva')}</Button></div>
      {editing && base && <TaxonomyEditor projectId={project.id} taxonomy={editing.taxonomy} base={base.definition} onClose={() => setEditing(null)} />}
    </div>
  )
}

function TaxonomyEditor({ projectId, taxonomy, base, onClose }: { projectId: string; taxonomy: Taxonomy | null; base: TaxonomyDef; onClose: () => void }) {
  const [name, setName] = useState(taxonomy?.name ?? '')
  const [def, setDef] = useState<TaxonomyDef>(() => taxonomy?.definition ?? newTaxonomy())
  const save = useAction(() => {
    const definition = finalize({ ...def, name: name.trim() })
    return taxonomy ? api.updateTaxonomy(taxonomy.id, { name: name.trim(), definition }) : api.createTaxonomy({ project_id: projectId, name: name.trim(), definition })
  }, { onSuccess: () => { refreshTaxonomies(); toast(t('biblioteca.guardado')); onClose() } })
  const setType = (id: string, p: Partial<EventTypeDef>) => setDef((d) => ({ ...d, types: d.types.map((x) => (x.id === id ? { ...x, ...p } : x)) }))
  const setAttr = (id: string, p: Partial<AttrDef>) => setDef((d) => ({ ...d, attributes: { ...d.attributes, [id]: { ...d.attributes[id], ...p } } }))
  const problem = !name.trim() ? t('biblioteca.plantilla_sin_nombre') : problemOf(def)
  // Se pueden usar también las familias y los matices de fútbol que trae la aplicación.
  const families = [...def.families, ...base.families.filter((f) => !def.families.some((x) => x.id === f.id))]
  const attributes = { ...base.attributes, ...def.attributes }

  return (
    <Modal open wide title={taxonomy ? t('biblioteca.plantilla_editar', { nombre: taxonomy.name }) : t('biblioteca.plantilla_nueva')} onClose={onClose}
      footer={<><span className="grow small muted">{problem ?? (taxonomy && t('biblioteca.plantilla_version', { v: taxonomy.version + 1 }))}</span><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!!problem} busy={save.isPending} onClick={() => save.mutate()}>{t('comun.guardar')}</Button></>}>
      <Field label={t('biblioteca.plantilla_nombre')}>{(p) => <Input {...p} autoFocus value={name} placeholder={t('biblioteca.plantilla_nombre_ejemplo')} onChange={(e) => setName(e.target.value)} />}</Field>

      <section className="aj-edit">
        <h4>{t('biblioteca.plantilla_que')}</h4>
        <p className="small muted">{t('biblioteca.plantilla_que_texto')}</p>
        {def.types.map((x) => (
          <article key={x.id} className="aj-type">
            <Field label={t('biblioteca.plantilla_tipo')}>{(p) => <Input {...p} value={x.label} onChange={(e) => setType(x.id, { label: e.target.value })} />}</Field>
            <Field label={t('biblioteca.plantilla_grupo')}>{(p) => <Select {...p} value={x.family} onChange={(e) => setType(x.id, { family: e.target.value })}>{families.map((f) => <option key={f.id} value={f.id}>{f.label || '…'}</option>)}</Select>}</Field>
            <div className="field"><span className="label">{t('biblioteca.plantilla_dura')}</span>
              <Segmented label={t('biblioteca.plantilla_dura')} value={x.kind} onChange={(kind) => setType(x.id, { kind })} options={[{ value: 'point', label: t('biblioteca.plantilla_instante') }, { value: 'episode', label: t('biblioteca.plantilla_tramo') }]} /></div>
            <Field label={t('biblioteca.plantilla_tecla')}>
              {(p) => <Input {...p} className="num" readOnly value={keyLabel(x.key)} placeholder="–" onKeyDown={(e) => {
                if (e.key === 'Tab') return
                e.preventDefault()
                const combo = comboOf(e.nativeEvent)
                if (combo) setType(x.id, { key: combo === 'Delete' || combo === 'Escape' ? undefined : combo })
              }} />}
            </Field>
            <Button variant="ghost" icon={<Trash2 size={15} />} aria-label={t('biblioteca.plantilla_quitar', { nombre: x.label || t('biblioteca.plantilla_tipo') })} onClick={() => setDef((d) => ({ ...d, types: d.types.filter((y) => y.id !== x.id) }))} />
            <div className="aj-type-wide">
              <LabelList label={t('biblioteca.plantilla_resultados')} hint={t('biblioteca.plantilla_comas')} value={x.outcomes.map((o) => def.outcomes[o] ?? base.outcomes[o] ?? o)} onCommit={(text) => setDef((d) => withOutcomes(d, x.id, text, base.outcomes))} />
              <div className="field"><span className="label">{t('biblioteca.plantilla_matices')}</span>
                <div className="row wrap">
                  {x.attributes.map((a) => <span key={a} className="chip">{attributes[a]?.label || '…'}<button type="button" className="aj-chip-x" aria-label={t('biblioteca.plantilla_quitar', { nombre: attributes[a]?.label ?? a })} onClick={() => setType(x.id, { attributes: x.attributes.filter((y) => y !== a) })}><X size={12} /></button></span>)}
                  <Select className="aj-add" value="" aria-label={t('biblioteca.plantilla_matiz_poner')} onChange={(e) => setType(x.id, { attributes: [...x.attributes, e.target.value] })}>
                    <option value="">{t('biblioteca.plantilla_matiz_poner')}</option>
                    {Object.entries(attributes).filter(([id]) => !x.attributes.includes(id)).map(([id, a]) => <option key={id} value={id}>{a.label || '…'}</option>)}
                  </Select>
                </div>
              </div>
            </div>
          </article>
        ))}
        <div><Button size="sm" icon={<Plus size={14} />} onClick={() => setDef((d) => ({ ...d, types: [...d.types, newType((d.types.at(-1)?.family) ?? families[0].id)] }))}>{t('biblioteca.plantilla_tipo_nuevo')}</Button></div>
      </section>

      <section className="aj-edit">
        <h4>{t('biblioteca.plantilla_matices')}</h4>
        <p className="small muted">{t('biblioteca.plantilla_matices_texto')}</p>
        {Object.entries(def.attributes).filter(([id]) => !(id in base.attributes)).map(([id, a]) => (
          <div key={id} className="aj-attr">
            <Field label={t('biblioteca.plantilla_matiz')}>{(p) => <Input {...p} value={a.label} onChange={(e) => setAttr(id, { label: e.target.value })} />}</Field>
            <Field label={t('biblioteca.plantilla_respuesta')}>
              {(p) => <Select {...p} value={a.type} onChange={(e) => setAttr(id, { type: e.target.value as AttrDef['type'] })}>{(['enum', 'bool', 'number', 'text', 'list'] as const).map((k) => <option key={k} value={k}>{t(`biblioteca.respuesta_${k}`)}</option>)}</Select>}
            </Field>
            {a.type === 'enum' ? <LabelList label={t('biblioteca.plantilla_opciones')} hint={t('biblioteca.plantilla_comas')} value={(a.options ?? []).map((o) => o.label)} onCommit={(text) => setAttr(id, { options: optionsFrom(text, a.options) })} /> : <span />}
            <Button variant="ghost" icon={<Trash2 size={15} />} aria-label={t('biblioteca.plantilla_quitar', { nombre: a.label || t('biblioteca.plantilla_matiz') })} onClick={() => setDef((d) => {
              const { [id]: _, ...rest } = d.attributes
              return { ...d, attributes: rest, types: d.types.map((x) => ({ ...x, attributes: x.attributes.filter((y) => y !== id) })) }
            })} />
          </div>
        ))}
        <div><Button size="sm" icon={<Plus size={14} />} onClick={() => setDef((d) => ({ ...d, attributes: { ...d.attributes, [tempId()]: newAttribute() } }))}>{t('biblioteca.plantilla_matiz_nuevo')}</Button></div>
      </section>

      <section className="aj-edit">
        <h4>{t('biblioteca.plantilla_grupos')}</h4>
        <div className="row wrap">
          {def.families.map((f) => (
            <span key={f.id} className="row aj-family">
              <Input value={f.label} aria-label={t('biblioteca.plantilla_grupo')} onChange={(e) => setDef((d) => ({ ...d, families: d.families.map((y) => (y.id === f.id ? { ...y, label: e.target.value } : y)) }))} />
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={def.types.some((x) => x.family === f.id)} aria-label={t('biblioteca.plantilla_quitar', { nombre: f.label })} onClick={() => setDef((d) => ({ ...d, families: d.families.filter((y) => y.id !== f.id) }))} />
            </span>
          ))}
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setDef((d) => ({ ...d, families: [...d.families, { id: tempId(), label: '' }] }))}>{t('biblioteca.plantilla_grupo_nuevo')}</Button>
        </div>
      </section>
    </Modal>
  )
}

/** Lista escrita separada por comas; se interpreta al salir del campo. */
function LabelList({ label, hint, value, onCommit }: { label: string; hint: string; value: string[]; onCommit: (text: string) => void }) {
  const shown = value.join(', ')
  return <Field label={label} hint={hint}>{(p) => <Input {...p} key={shown} defaultValue={shown} onBlur={(e) => { if (e.target.value !== shown) onCommit(e.target.value) }} />}</Field>
}
