/** Datos de un partido. Solo el título es obligatorio; el resto se puede dejar para otro día. */
import { useFormats } from '@/api/queries'
import type { Match, MatchFormat, Team } from '@/api/types'
import { t } from '@/i18n'
import { Field, Input, Select, Textarea } from '@/ui'
import { seasonOf } from './format'

export interface MatchDraft {
  kind: Match['kind']; title: string; date: string; season: string; competition: string; venue: string
  format: MatchFormat; camera_kind: Match['camera_kind']; home: string; away: string; own_side: '' | 'home' | 'away'
  score_home: string; score_away: string; tags: string; notes: string
}
export const defaultFormat = (kind: Match['kind']): MatchFormat => (kind === 'match' ? 'F11' : 'custom')
export const emptyDraft = (): MatchDraft => ({
  kind: 'match', title: '', date: '', season: '', competition: '', venue: '', format: 'F11', camera_kind: '', home: '', away: '', own_side: '',
  score_home: '', score_away: '', tags: '', notes: '',
})
export const draftOf = (m: Match): MatchDraft => ({
  kind: m.kind, title: m.title, date: m.date ?? '', season: m.season, competition: m.competition, venue: m.venue, format: m.format, camera_kind: m.camera_kind,
  home: m.home_team_name ?? '', away: m.away_team_name ?? '', own_side: m.own_side ?? '', score_home: m.score_home?.toString() ?? '', score_away: m.score_away?.toString() ?? '',
  tags: m.tags.join(', '), notes: m.notes,
})
const score = (s: string) => (s.trim() === '' ? null : Number(s))
export const splitTags = (s: string) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))]

/** Lo que se envía. Sin equipos: van aparte, por nombre al crear y desde Configurar después. */
export const draftPayload = (d: MatchDraft) => ({
  kind: d.kind, title: d.title.trim(), date: d.date || null, season: d.season.trim(), competition: d.competition.trim(), venue: d.venue.trim(),
  format: d.format, camera_kind: d.camera_kind, own_side: d.own_side || null, score_home: score(d.score_home), score_away: score(d.score_away),
  tags: splitTags(d.tags), notes: d.notes.trim(),
})

const CAMERAS = ['', 'stand_fixed', 'stand_pan', 'phone', 'broadcast', 'drone', 'other'] as const
export function CameraSelect(p: { id?: string; value: Match['camera_kind']; onChange: (v: Match['camera_kind']) => void }) {
  return (
    <Select id={p.id} value={p.value} onChange={(e) => p.onChange(e.target.value as Match['camera_kind'])}>
      {CAMERAS.map((c) => <option key={c} value={c}>{t(`biblioteca.camara_${c || 'sin'}`)}</option>)}
    </Select>
  )
}

export function MatchFields({ draft, onChange, teams }: { draft: MatchDraft; onChange: (p: Partial<MatchDraft>) => void; teams?: Team[] }) {
  const formats = useFormats().data
  const text = (key: 'season' | 'competition' | 'venue' | 'tags', hint?: string) => (
    <Field label={t(`biblioteca.campo_${key}`)} hint={hint}>{(p) => <Input {...p} value={draft[key]} onChange={(e) => onChange({ [key]: e.target.value })} />}</Field>
  )
  return (
    <div className="lib-fields">
      <Field label={t('biblioteca.campo_date')}>
        {(p) => <Input {...p} type="date" value={draft.date} onChange={(e) => {
          const season = !draft.season || draft.season === seasonOf(draft.date) ? seasonOf(e.target.value) : draft.season
          onChange({ date: e.target.value, season })
        }} />}
      </Field>
      {text('season')}
      {draft.kind === 'match' && teams && (
        <>
          <datalist id="lib-teams">{teams.map((x) => <option key={x.id} value={x.name} />)}</datalist>
          <Field label={t('biblioteca.campo_home')}>{(p) => <Input {...p} list="lib-teams" value={draft.home} onChange={(e) => onChange({ home: e.target.value })} />}</Field>
          <Field label={t('biblioteca.campo_away')}>{(p) => <Input {...p} list="lib-teams" value={draft.away} onChange={(e) => onChange({ away: e.target.value })} />}</Field>
          <Field label={t('biblioteca.campo_own_side')}>
            {(p) => (
              <Select {...p} value={draft.own_side} onChange={(e) => onChange({ own_side: e.target.value as MatchDraft['own_side'] })}>
                <option value="">{t('biblioteca.sin_indicar')}</option>
                <option value="home">{t('biblioteca.campo_home')}</option>
                <option value="away">{t('biblioteca.campo_away')}</option>
              </Select>
            )}
          </Field>
        </>
      )}
      {draft.kind === 'match' && (
        <fieldset className="lib-score">
          <legend className="small muted">{t('biblioteca.campo_score')}</legend>
          <Input type="number" min={0} max={99} aria-label={t('biblioteca.goles_local')} value={draft.score_home} onChange={(e) => onChange({ score_home: e.target.value })} />
          <span aria-hidden>–</span>
          <Input type="number" min={0} max={99} aria-label={t('biblioteca.goles_visitante')} value={draft.score_away} onChange={(e) => onChange({ score_away: e.target.value })} />
        </fieldset>
      )}
      {text('competition')}
      {text('venue')}
      <Field label={t('biblioteca.campo_format')}>
        {(p) => (
          <Select {...p} value={draft.format} onChange={(e) => onChange({ format: e.target.value as MatchFormat })}>
            {formats ? formats.map((f) => <option key={f.id} value={f.id}>{f.label}</option>) : <option value={draft.format}>{draft.format}</option>}
          </Select>
        )}
      </Field>
      <Field label={t('biblioteca.campo_camera')}>{(p) => <CameraSelect id={p.id} value={draft.camera_kind} onChange={(camera_kind) => onChange({ camera_kind })} />}</Field>
      {text('tags', t('biblioteca.campo_tags_ayuda'))}
      <div className="lib-wide">
        <Field label={t('biblioteca.campo_notes')}>{(p) => <Textarea {...p} value={draft.notes} onChange={(e) => onChange({ notes: e.target.value })} />}</Field>
      </div>
    </div>
  )
}
