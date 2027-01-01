/** Paso intermedio para un archivo de otro programa: qué es cada columna, qué reloj usa y quién es quién. */
import { useId, type ReactNode } from 'react'
import type { Id, ImportInspection } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Field, Input, Notice, Segmented, Select } from '@/ui'
import { useEditor } from './context'
import { PersonSelect } from './EventFields'
import { FIELDS, parseOffset, setColumn, typeFor, type Draft } from './importMapping'
import { personLabel, sidesOf } from './people'
import './importEvents.css'

export function ImportMap({ inspection: i, draft, onChange }: { inspection: ImportInspection; draft: Draft; onChange: (d: Draft) => void }) {
  const { match, asset, tax, people } = useEditor()
  const set = (p: Partial<Draft>) => onChange({ ...draft, ...p })
  const teamName = (id: Id) => match.teams.find((x) => x.id === id)?.name ?? null
  const personName = (id: Id) => { const p = people.find((x) => x.id === id); return p ? personLabel(p) : null }
  const loose = i.values.teams.filter((v) => !draft.teams[v]).length + i.values.players.filter((v) => !draft.players[v]).length
  const out = i.values.types.filter((v) => !typeFor(draft, i, v)).length
  return (
    <>
      <p className="small">{t('editor.mapa_ayuda')} {tn('editor.mapa_filas', i.total)}</p>
      <Part title={t('editor.mapa_origen')}>
        <div className="im-pair">
          <Field label={t('editor.mapa_proveedor')} hint={t('editor.mapa_proveedor_ayuda')}>{(p) => <Input {...p} value={draft.provider} maxLength={80} onChange={(e) => set({ provider: e.target.value })} />}</Field>
          <Field label={t('editor.mapa_version')}>{(p) => <Input {...p} value={draft.version} maxLength={80} onChange={(e) => set({ version: e.target.value })} />}</Field>
        </div>
      </Part>
      <Part title={t('editor.mapa_columnas')}>
        <ul className="im-rows">
          {i.columns.map((c) => (
            <Row key={c.name} name={c.name} note={c.samples.length ? t('editor.mapa_ejemplos', { x: c.samples.join(' · ') }) : t('editor.mapa_vacia')}>
              <Select aria-label={t('editor.mapa_que_es', { x: c.name })} value={draft.columns[c.name] ?? ''} onChange={(e) => set({ columns: setColumn(draft.columns, c.name, e.target.value || null) })}>
                <option value="">{t('editor.mapa_no_usar')}</option>{FIELDS.map((f) => <option key={f} value={f}>{t(`editor.campo_${f}`)}</option>)}
              </Select>
            </Row>
          ))}
        </ul>
      </Part>
      <Part title={t('editor.mapa_reloj')}>
        <Segmented label={t('editor.mapa_reloj')} value={draft.clock} onChange={(clock) => set({ clock })} options={(['video', 'match', 'period'] as const).map((value) => ({ value, label: t(`editor.mapa_reloj_${value}`) }))} />
        <p className="small muted">{t(`editor.mapa_reloj_${draft.clock}_ayuda`, { x: asset.label })}</p>
        <Field label={t('editor.mapa_desfase')} hint={t('editor.mapa_desfase_ayuda')} error={parseOffset(draft.offset) === null ? t('editor.mapa_desfase_mal') : null}>
          {(p) => <Input {...p} className="im-offset" value={draft.offset} onChange={(e) => set({ offset: e.target.value })} />}
        </Field>
      </Part>
      {i.values.types.length > 0 && (
        <Part title={t('editor.mapa_tipos')} note={out > 0 && tn('editor.mapa_tipos_fuera', out)}>
          <ul className="im-rows">
            {i.values.types.map((v) => {
              const chosen = typeFor(draft, i, v), def = tax.types.find((x) => x.id === chosen?.type)
              const put = (type: string, outcome: string | null) => set({ types: { ...draft.types, [v]: type ? { type, outcome } : null } })
              return (
                <Row key={v} name={v}>
                  <Select aria-label={t('editor.mapa_tipo', { x: v })} value={chosen?.type ?? ''} onChange={(e) => put(e.target.value, null)}>
                    <option value="">{t('editor.mapa_no_importar')}</option>
                    {tax.families.map((f) => <optgroup key={f.id} label={f.label}>{tax.types.filter((x) => x.family === f.id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}
                  </Select>
                  {chosen && !!def?.outcomes.length && (
                    <Select aria-label={t('editor.mapa_resultado', { x: v })} value={chosen.outcome ?? ''} onChange={(e) => put(chosen.type, e.target.value || null)}>
                      <option value="">{t('editor.mapa_resultado_archivo')}</option>{def.outcomes.map((o) => <option key={o} value={o}>{tax.outcomes[o] ?? o}</option>)}
                    </Select>
                  )}
                </Row>
              )
            })}
          </ul>
        </Part>
      )}
      {i.values.teams.length > 0 && (
        <Part title={t('editor.mapa_equipos')}>
          <ul className="im-rows">
            {i.values.teams.map((v) => (
              <Row key={v} name={v}>
                <Select aria-label={t('editor.mapa_equipo', { x: v })} value={draft.teams[v] ?? ''} onChange={(e) => set({ teams: { ...draft.teams, [v]: e.target.value || null } })}>
                  <option value="">{t('editor.mapa_sin_equipo')}</option>{sidesOf(match).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
                <Guess id={i.suggestion.teams[v]} chosen={draft.teams[v]} name={teamName} onYes={(id) => set({ teams: { ...draft.teams, [v]: id } })} />
              </Row>
            ))}
          </ul>
        </Part>
      )}
      {i.values.players.length > 0 && (
        <Part title={t('editor.mapa_jugadores')} note={t('editor.mapa_personas_ayuda')}>
          <ul className="im-rows">
            {i.values.players.map((v) => (
              <Row key={v} name={v}>
                <PersonSelect aria-label={t('editor.mapa_quien', { x: v })} people={people} match={match} value={draft.players[v] ?? null} empty={t('editor.mapa_sin_jugador')} onChange={(id) => set({ players: { ...draft.players, [v]: id } })} />
                <Guess id={i.suggestion.players[v]} chosen={draft.players[v]} name={personName} onYes={(id) => set({ players: { ...draft.players, [v]: id } })} />
              </Row>
            ))}
          </ul>
        </Part>
      )}
      {loose > 0 && <Notice tone="warn">{tn('editor.mapa_sin_decidir', loose)}</Notice>}
    </>
  )
}

function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  const id = useId()
  return <section className="im-part" aria-labelledby={id}><h3 id={id}>{title}</h3>{note && <p className="small muted">{note}</p>}{children}</section>
}
const Row = ({ name, note, children }: { name: string; note?: string; children: ReactNode }) => <li><span className="im-name"><strong>{name}</strong>{note && <span className="xs muted">{note}</span>}</span><span className="im-set">{children}</span></li>

/** La sugerencia se enseña y se confirma: nunca llega puesta. */
function Guess({ id, chosen, name, onYes }: { id: Id | null | undefined; chosen: Id | null | undefined; name: (id: Id) => string | null; onYes: (id: Id) => void }) {
  const x = id && !chosen ? name(id) : null
  return x ? <span className="im-guess"><span className="small">{t('editor.mapa_sugerencia', { x })}</span><Button size="sm" onClick={() => onYes(id!)}>{t('editor.mapa_sugerencia_si', { x })}</Button></span> : null
}
