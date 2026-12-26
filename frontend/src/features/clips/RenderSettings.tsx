/** Cómo se exporta un clip o un montaje. */
import { KeyRound, Trash2 } from 'lucide-react'
import type { ClipRender, Id } from '@/api/types'
import type { TimeSource } from '@/features/player/timeSource'
import { useAtTime } from '@/features/player/timeSource'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Check, Field, Segmented, Select } from '@/ui'
import { keyNear, removeKey, SAME_KEY_S, type CropKey } from './crop'
import './clips.css'

export interface Followable { id: Id; name: string; /** Parte del clip en la que se sabe dónde está, 0-1. null: no se ha podido mirar. */ ratio: number | null; /** Centro en cada momento en que se le ve de verdad. */ seen: CropKey[] }
/** Por debajo de esto el servidor no sigue a nadie: el encuadre iría a ciegas más de la mitad del clip. */
export const MIN_FOLLOW = 0.4

export function AspectField({ render, onChange }: { render: ClipRender; onChange: (p: Partial<ClipRender>) => void }) {
  return <Segmented label={t('informes.formato')} value={render.aspect ?? 'source'} onChange={(aspect) => onChange({ aspect })} options={[{ value: 'source', label: t('informes.formato_original') }, { value: '9:16', label: t('informes.formato_vertical') }, { value: '1:1', label: t('informes.formato_cuadrado') }]} />
}

export function RenderSettings({ render, onChange, people, time, onSeek }: { render: ClipRender; onChange: (p: Partial<ClipRender>) => void; people: Followable[]; time: TimeSource; onSeek: (t: number) => void }) {
  const cropped = render.aspect === '9:16' || render.aspect === '1:1'
  const followed = people.find((p) => p.id === render.follow_player_id)
  const at = useAtTime(time, (x) => keyNear(render.crop, x)?.t ?? null)
  const weak = followed && (followed.ratio === null || followed.ratio < MIN_FOLLOW)
  return (
    <div className="rs">
      <AspectField render={render} onChange={onChange} />
      <Field label={t('informes.seguir')} hint={t('informes.seguir_ayuda')} error={weak ? t(followed.ratio === null ? 'informes.seguir_sin_datos' : 'informes.seguir_poco', { nombre: followed.name, n: Math.round((followed.ratio ?? 0) * 100) }) : null}>
        {(p) => <Select {...p} value={render.follow_player_id ?? ''} onChange={(e) => onChange({ follow_player_id: e.target.value || null, ...(e.target.value ? {} : { highlight: 'none' }) })}>
          <option value="">{t('informes.seguir_nadie')}</option>
          {people.map((x) => <option key={x.id} value={x.id}>{x.ratio === null ? x.name : t('informes.seguir_opcion', { nombre: x.name, n: Math.round(x.ratio * 100) })}</option>)}
        </Select>}
      </Field>
      {followed && <Segmented label={t('informes.senalar')} value={render.highlight ?? 'none'} onChange={(highlight) => onChange({ highlight })} options={[{ value: 'none', label: t('informes.senalar_no') }, { value: 'circle', label: t('informes.senalar_circulo') }, { value: 'spot', label: t('informes.senalar_foco') }]} />}
      {cropped && (!followed || weak) && (
        <div className="rs-keys">
          <p className="small muted">{render.crop?.length ? tn('informes.claves', render.crop.length) : t('informes.claves_ninguna')}</p>
          {!!render.crop?.length && <div className="row wrap">{render.crop.map((k) => <Button key={k.t} size="sm" pressed={at !== null && Math.abs(k.t - at) <= SAME_KEY_S} icon={<KeyRound size={13} />} aria-label={t('informes.ir_a_clave', { t: fmtTime(k.t, 1) })} onClick={() => onSeek(k.t)}><span className="num">{fmtTime(k.t, 1)}</span></Button>)}
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={at === null} onClick={() => onChange({ crop: removeKey(render.crop, at!) })}>{t('informes.quitar_clave')}</Button></div>}
        </div>
      )}
      <Check label={t('informes.con_dibujos')} checked={render.annotations ?? false} onChange={(e) => onChange({ annotations: e.target.checked })} />
      <Check label={t('informes.con_sonido')} checked={(render.audio ?? 'original') === 'original'} onChange={(e) => onChange({ audio: e.target.checked ? 'original' : 'mute' })} />
      <Check label={t('informes.con_rotulo')} checked={render.title_card ?? false} onChange={(e) => onChange({ title_card: e.target.checked })} />
    </div>
  )
}
