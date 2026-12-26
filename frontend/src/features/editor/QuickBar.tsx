/** Etiquetado rápido: tipos con su tecla y, debajo, las preguntas sobre lo último que se ha etiquetado. */
import { ChevronDown, ChevronUp, Search, SkipForward, Undo2, UserRound } from 'lucide-react'
import type { EventTypeDef, PresetDef, TaxonomyDef } from '@/api/types'
import { t } from '@/i18n'
import { Button, cx, Kbd } from '@/ui'
import { personLabel, sideLabel, type Person, type Side } from './people'
import { keyLabel } from './shortcuts'
import { answerOf } from './tagging'
import type { LastEvent } from './useTagging'

export function TypeBar({ tax, keyOf, player, side, onPlayer, onType, onPreset, onSearch, open, onToggle }: {
  tax: TaxonomyDef; keyOf: (id: string) => string; player: Person | null; /** Equipo elegido para etiquetar sin jugador. */ side: Side | null; onPlayer: () => void
  onType: (x: EventTypeDef) => void; onPreset: (x: PresetDef) => void; onSearch: () => void; open: boolean; onToggle: () => void
}) {
  const types = tax.types.filter((x) => keyOf(`tipo.${x.id}`)), presets = tax.presets.filter((x) => keyOf(`preset.${x.id}`))
  return (
    <div className="ed-types">
      <Button size="sm" className="ed-player" variant={player || side ? undefined : 'primary'} icon={<UserRound size={15} />} onClick={onPlayer} title={t(player || side ? 'editor.jugador_activo_ayuda' : 'editor.elige_a_quien_ayuda')}>
        <span className="truncate">{player ? personLabel(player) : side ? sideLabel(side) : t('editor.elige_a_quien')}</span><Kbd>{keyOf('jugador.elegir')}</Kbd>
      </Button>
      {open && (
        <div className="ed-types-scroll" role="toolbar" aria-label={t('editor.etiquetar')}>
          {types.map((x) => <button key={x.id} type="button" className="ed-type" onClick={() => onType(x)}><Kbd>{keyOf(`tipo.${x.id}`)}</Kbd>{x.label}</button>)}
          {presets.length > 0 && <span className="ed-types-sep" />}
          {presets.map((x) => <button key={x.id} type="button" className="ed-type" onClick={() => onPreset(x)}><Kbd>{keyOf(`preset.${x.id}`)}</Kbd>{x.label}</button>)}
        </div>
      )}
      <span className={open ? undefined : 'grow'} />
      <Button size="sm" variant="ghost" icon={<Search size={14} />} onClick={onSearch}>{t('editor.otros_tipos')} <Kbd>{keyOf('evento.buscar_tipo')}</Kbd></Button>
      <Button size="sm" variant="ghost" aria-label={t(open ? 'editor.ocultar_tipos' : 'editor.mostrar_tipos')} icon={open ? <ChevronUp size={15} /> : <ChevronDown size={15} />} onClick={onToggle} />
    </div>
  )
}

export function RefineBar({ last, clock, keyOf, onAnswer, onSkip, onStep, onUndo, onOpen }: {
  last: LastEvent | null; clock: string; keyOf: (id: string) => string
  onAnswer: (v: string | boolean | null) => void; onSkip: () => void; onStep: (i: number) => void; onUndo: () => void; onOpen: () => void
}) {
  if (!last) return (
    <div className="ed-refine muted small">
      <span className="ed-with-keys">{t('editor.refinar_vacio')} <Kbd>{keyOf('general.guia')}</Kbd></span><span className="ed-with-touch">{t('editor.refinar_vacio_tactil')}</span>
    </div>
  )
  const step = last.steps[last.step]
  const answered = last.steps.filter((s) => answerOf(last, s.id) !== null)
  return (
    <div className="ed-refine">
      <button type="button" className="ed-last" onClick={onOpen} title={t('editor.at_ficha')} aria-live="polite"><strong>{last.label}</strong> <span className="num">{clock}</span></button>
      {last.open && <span className="small ed-open">{t('editor.episodio_abierto')} <Kbd>{keyOf(`tipo.${last.type.id}`)}</Kbd></span>}
      {step ? (
        <div className="ed-question">
          <span className="small ed-question-label">{step.label}<span className="xs muted num"> {last.step + 1}/{last.steps.length}</span></span>
          <div className="ed-choice" role="group" aria-label={step.label}>
            {step.options.map((o, i) => <button key={String(o.value)} type="button" className={cx(answerOf(last, step.id) === o.value && 'on')} aria-pressed={answerOf(last, step.id) === o.value} onClick={() => onAnswer(o.value)}>{i < 9 && <Kbd>{keyOf(`matiz.${i + 1}`)}</Kbd>}{o.label}</button>)}
          </div>
          <Button size="sm" variant="ghost" icon={<SkipForward size={14} />} onClick={onSkip}>{t('editor.saltar')} <Kbd>{keyOf('matiz.saltar')}</Kbd></Button>
        </div>
      ) : (
        <span className="small muted ed-answers">{answered.length ? answered.map((s) => (
          <button key={s.id} type="button" className="ed-link" title={t('editor.cambiar_respuesta')} onClick={() => onStep(last.steps.indexOf(s))}>{s.label}: {s.options.find((o) => o.value === answerOf(last, s.id))?.label}</button>
        )) : t('editor.sin_mas_preguntas')}</span>
      )}
      <span className="grow" />
      <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} onClick={onUndo}>{t('comun.deshacer')} <Kbd>{keyOf('general.deshacer')}</Kbd></Button>
    </div>
  )
}
export const makeKeyOf = (map: Map<string, string>) => (id: string) => keyLabel(map.get(id))
