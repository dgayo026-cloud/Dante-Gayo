/** Guía de atajos (?). Desde aquí mismo se cambian: se guardan en los ajustes del proyecto. */
import { RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '@/api/client'
import { keys, refresh, useAction, useProject } from '@/api/queries'
import { t } from '@/i18n'
import { Button, Kbd, Modal, Notice } from '@/ui'
import { comboOf, keyLabel, type Bindings, type ShortcutDef, type ShortcutGroup } from './shortcuts'

/** Lo propio de cada pantalla, primero: ninguna enseña a la vez lo de Revisión, lo de «Antes de recibir» y lo de etiquetar. */
const ORDER: ShortcutGroup[] = ['revision', 'recibir', 'etiquetar', 'matizar', 'video', 'jugador', 'rangos', 'cronologia', 'general']
/** Las series numeradas (opción 1…9) se enseñan en una sola línea y no se cambian una a una. */
const SERIES = /^(matiz|candidato|respuesta)\.(\d)$/

export function ShortcutGuide({ bindings, onClose }: { bindings: Bindings & { defs: ShortcutDef[] }; onClose: () => void }) {
  const { project } = useProject()
  const [listening, setListening] = useState<string | null>(null)
  const overrides = useMemo(() => project?.settings.shortcuts ?? {}, [project])
  const save = useAction((shortcuts: Record<string, string>) => api.updateProject(project!.id, { settings: { ...project!.settings, shortcuts } }), { onSuccess: () => refresh(keys.projects) })
  const { defs, keyOf, conflicts } = bindings
  const label = (id: string) => defs.find((d) => d.id === id)?.label ?? id

  useEffect(() => {
    if (!listening) return
    const onKey = (e: KeyboardEvent) => {
      const combo = comboOf(e)
      if (!combo) return
      e.preventDefault(); e.stopPropagation()
      setListening(null)
      if (combo === 'Escape') return
      const next = { ...overrides, [listening]: combo === 'Delete' ? '' : combo }
      if (next[listening] === defs.find((d) => d.id === listening)?.key) delete next[listening]
      save.mutate(next)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [listening, overrides, defs]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal open wide title={t('editor.guia_titulo')} onClose={onClose}
      footer={Object.keys(overrides).length > 0 && <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} busy={save.isPending} onClick={() => save.mutate({})}>{t('editor.guia_restaurar')}</Button>}>
      <p className="small muted">{t('editor.guia_ayuda')}</p>
      {conflicts.map((c) => <Notice key={c.key} tone="warn">{t('editor.guia_conflicto', { tecla: keyLabel(c.key), gana: label(c.winner), pierde: c.losers.map(label).join(', ') })}</Notice>)}
      <div className="ed-guide">
        {ORDER.map((g) => {
          const items = defs.filter((d) => d.group === g && !(SERIES.test(d.id) && !d.id.endsWith('.1')))
          // Los tipos sin tecla van aparte: son muchos y se usan desde el buscador, pero también se les puede dar una.
          const bare = items.filter((d) => /^(tipo|preset)\./.test(d.id) && !keyOf.has(d.id))
          const row = (d: ShortcutDef) => {
            const series = SERIES.test(d.id), key = keyOf.get(d.id)
            return (
              <li key={d.id}>
                <span className="grow">{series ? t('editor.guia_serie') : d.label}</span>
                {series ? <span><Kbd>{keyLabel(key)}</Kbd> … <Kbd>{keyLabel(keyOf.get(d.id.replace('.1', '.9')))}</Kbd></span>
                  : <button type="button" className="ed-key" aria-label={t('editor.guia_cambiar_tecla', { x: d.label, tecla: keyLabel(key) || t('editor.guia_sin_tecla') })} onClick={() => setListening(d.id)}>{listening === d.id ? <span className="xs">{t('editor.guia_pulsa')}</span> : <Kbd>{keyLabel(key) || '–'}</Kbd>}</button>}
              </li>
            )
          }
          return items.length > 0 && (
            <section key={g}>
              <h4>{t(`editor.grupo_${g}`)}</h4>
              <ul>{items.filter((d) => !bare.includes(d)).map(row)}</ul>
              {bare.length > 0 && <details><summary className="small muted">{t('editor.guia_sin_tecla_lista', { n: bare.length })}</summary><ul>{bare.map(row)}</ul></details>}
            </section>
          )
        })}
      </div>
    </Modal>
  )
}
