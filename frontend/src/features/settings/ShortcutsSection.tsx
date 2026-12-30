import { useState } from 'react'
import { useProject } from '@/api/queries'
import { comboOf, keyLabel, SHORTCUTS, taxonomyShortcuts, type ShortcutDef, type ShortcutGroup } from '@/features/editor/shortcuts'
import { useTaxonomy } from '@/features/editor/taxonomy'
import { t } from '@/i18n'
import { Button, Kbd, Loading, Notice, Status } from '@/ui'
import { assign, clashes, keyOf, usedBy, type Keymap } from './keymap'
import { useSaveSettings } from './useSettings'

const GROUPS: ShortcutGroup[] = ['video', 'etiquetar', 'matizar', 'rangos', 'cronologia', 'jugador', 'general', 'revision', 'recibir']

export function ShortcutsSection() {
  const { project } = useProject()
  const { taxonomy } = useTaxonomy(project?.id)
  const save = useSaveSettings()
  const [listening, setListening] = useState<string | null>(null)
  const [pending, setPending] = useState<{ def: ShortcutDef; key: string; owners: ShortcutDef[] } | null>(null)
  if (!project) return <Loading height={300} />

  const defs = [...SHORTCUTS, ...(taxonomy ? taxonomyShortcuts(taxonomy) : [])]
  const map: Keymap = project.settings.shortcuts ?? {}
  const clashing = clashes(defs, map)
  const store = (next: Keymap) => { save.mutate({ shortcuts: next }); setListening(null); setPending(null) }
  const choose = (def: ShortcutDef, key: string) => {
    const owners = usedBy(defs, map, def.id, key)
    setListening(null)
    if (owners.length) setPending({ def, key, owners })
    else store(assign(defs, map, def.id, key))
  }
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.atajos_texto')}</p>
      <div className="row wrap between">
        {clashing.size > 0 ? <Status tone="warn">{t('biblioteca.atajos_repetidos')}</Status> : <Status tone="good">{t('biblioteca.atajos_sin_choques')}</Status>}
        {Object.keys(map).length > 0 && <Button size="sm" onClick={() => store({})}>{t('biblioteca.atajos_restaurar')}</Button>}
      </div>
      {GROUPS.map((g) => {
        const list = defs.filter((d) => d.group === g)
        return list.length > 0 && (
          <section key={g} className="aj-keys">
            <h3>{t(`biblioteca.atajos_${g}`)}</h3>
            <ul>{list.map((d) => {
              const key = keyOf(d, map), waiting = listening === d.id
              return (
                <li key={d.id}>
                  <span className="grow">{d.label}</span>
                  {clashing.has(d.id) && <Status tone="warn">{t('biblioteca.atajo_repetido')}</Status>}
                  <button type="button" tabIndex={0 /* Safari: que el clic lo enfoque */} className="aj-key" data-teclas-propias aria-pressed={waiting} aria-label={t('biblioteca.atajo_cambiar', { accion: d.label, tecla: keyLabel(key) || t('biblioteca.atajo_ninguno') })}
                    onClick={() => { setPending(null); setListening(waiting ? null : d.id) }} onBlur={() => setListening((x) => (x === d.id ? null : x))}
                    onKeyDown={(e) => {
                      if (!waiting || e.key === 'Tab') return
                      e.preventDefault(); e.stopPropagation()
                      if (e.key === 'Escape') return setListening(null)
                      const combo = comboOf(e.nativeEvent)
                      if (combo) choose(d, combo)
                    }}>{waiting ? t('biblioteca.atajo_pulsa') : key ? <Kbd>{keyLabel(key)}</Kbd> : <span className="muted">{t('biblioteca.atajo_ninguno')}</span>}</button>
                  <button type="button" className="aj-link xs" disabled={!key} onClick={() => store({ ...map, [d.id]: '' })}>{t('comun.quitar')}</button>
                  {pending?.def.id === d.id && (
                    <Notice tone="warn" action={<><Button size="sm" onClick={() => setPending(null)}>{t('comun.cancelar')}</Button><Button size="sm" variant="primary" onClick={() => store(assign(defs, map, d.id, pending.key))}>{t('biblioteca.atajo_usar_aqui')}</Button></>}>
                      {t('biblioteca.atajo_ocupado', { tecla: keyLabel(pending.key), accion: pending.owners.map((o) => o.label).join('», «') })}
                    </Notice>
                  )}
                </li>
              )
            })}</ul>
          </section>
        )
      })}
    </div>
  )
}
