/** Lo que describe la acción: quién, con quién, resultado y atributos. Sirve para editar y para corregir propuestas. */
import type { EventInput, EventTypeDef, Id, MatchDetail, MatchEvent, TaxonomyDef } from '@/api/types'
import { t, type TextKey } from '@/i18n'
import { Field, Select } from '@/ui'
import { AttrInput, Choice } from './AttrInput'
import { personLabel, sidesOf, type Person } from './people'
import { typeOf } from './taxonomy'

export function PersonSelect({ people, match, value, onChange, exclude, empty, ...rest }: {
  people: Person[]; match: Pick<MatchDetail, 'teams'>; value: Id | null; onChange: (id: Id | null) => void; exclude?: Id | null; empty?: string
  id?: string; 'aria-label'?: string; 'aria-describedby'?: string
}) {
  const list = people.filter((p) => p.id !== exclude), playing = list.filter((p) => p.inMatch), others = list.filter((p) => !p.inMatch)
  const teams = [...new Set(playing.map((p) => p.teamId))]
  return (
    <Select {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{empty ?? t('editor.sin_jugador')}</option>
      {teams.map((id) => <optgroup key={id ?? 'x'} label={match.teams.find((x) => x.id === id)?.name ?? t('editor.sin_equipo')}>{playing.filter((p) => p.teamId === id).map((p) => <option key={p.id} value={p.id}>{personLabel(p)}</option>)}</optgroup>)}
      {others.length > 0 && <optgroup label={t('editor.no_apuntados')}>{others.map((p) => <option key={p.id} value={p.id}>{personLabel(p)}</option>)}</optgroup>}
    </Select>
  )
}

export function TypeSelect({ tax, value, onChange, ...rest }: { tax: TaxonomyDef; value: string; onChange: (id: string) => void; id?: string; 'aria-label'?: string }) {
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      {!typeOf(tax, value) && <option value={value}>{value}</option>}
      {tax.families.map((f) => <optgroup key={f.id} label={f.label}>{tax.types.filter((x) => x.family === f.id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}
    </Select>
  )
}

const ROLES: Record<string, TextKey> = { receiver: 'editor.rol_receiver', opponent: 'editor.rol_opponent', player_off: 'editor.rol_player_off' }
export const roleLabel = (role: string) => (ROLES[role] ? t(ROLES[role]) : t('editor.rol_otro'))

type Editable = Pick<MatchEvent, 'type' | 'player_id' | 'team_id' | 'participants' | 'outcome' | 'attrs' | 'derived'>
export function EventFields({ event, type, tax, match, people, onPatch }: {
  event: Editable; type: EventTypeDef | null; tax: TaxonomyDef; match: Pick<MatchDetail, 'teams' | 'home_team_id' | 'away_team_id' | 'own_side'>; people: Person[]; onPatch: (p: Partial<EventInput>) => void
}) {
  const role = type?.secondary, sides = sidesOf(match)
  // Atributos que ya no admite el tipo se siguen enseñando: son datos guardados con un vocabulario anterior.
  const attributes = [...new Set([...(type?.attributes ?? []), ...Object.keys(event.attrs)])].filter((id) => tax.attributes[id])
  return (
    <>
      <div className="ed-two">
        <Field label={t('editor.jugador')}>{(p) => <PersonSelect {...p} people={people} match={match} value={event.player_id} onChange={(player_id) => onPatch({ player_id })} />}</Field>
        {!event.player_id && sides.length > 0 && (
          <Field label={t('editor.equipo')}>{(p) => <Select {...p} value={event.team_id ?? ''} onChange={(e) => onPatch({ team_id: e.target.value || null })}><option value="">{t('editor.sin_indicar')}</option>{sides.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>
        )}
        {role && (
          <Field label={roleLabel(role)}>{(p) => (
            <PersonSelect {...p} people={people} match={match} exclude={event.player_id} empty={t('editor.sin_indicar')} value={event.participants.find((x) => x.role === role)?.player_id ?? null}
              onChange={(id) => onPatch({ participants: [...event.participants.filter((x) => x.role !== role), ...(id ? [{ player_id: id, role }] : [])] })} />
          )}</Field>
        )}
      </div>
      {type && type.outcomes.length > 0 && (
        <div className="field"><span className="label">{t('editor.resultado')}</span>
          <Choice label={t('editor.resultado')} value={event.outcome} options={type.outcomes.map((o) => ({ value: o, label: tax.outcomes[o] ?? o }))} onChange={(outcome) => onPatch({ outcome })} /></div>
      )}
      {attributes.map((id) => (
        <div className="field" key={id}><span className="label">{tax.attributes[id].label}</span>
          <AttrInput def={tax.attributes[id]} value={event.attrs[id]} derived={event.derived[id]} onChange={(v) => onPatch({ attrs: { [id]: v } })} /></div>
      ))}
    </>
  )
}
