/** Herramientas de dibujo. Lo que se dibuja empieza en el fotograma actual y dura lo que se indique. */
import { Circle, CirclePause, Minus, MousePointer2, MoveUpRight, Radar, SunDim, Trash2, Type, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fmtNumber, t, type TextKey } from '@/i18n'
import { focusFirst } from '@/features/editor/focusFirst'
import { Button, cx, Input, Modal } from '@/ui'
import type { TimeSource } from '@/features/player/timeSource'
import type { Drawable, Geometry } from './geometry'
import { COLORS, type AnnotationsState } from './useAnnotations'
import './annotations.css'

const TOOLS: [Drawable, TextKey, typeof Circle][] = [
  ['arrow', 'editor.an_flecha', MoveUpRight], ['line', 'editor.an_linea', Minus], ['circle', 'editor.an_circulo', Circle],
  ['spot', 'editor.an_foco', SunDim], ['cone', 'editor.an_cono', Radar], ['text', 'editor.an_texto', Type],
]
const COLOR_NAMES: TextKey[] = ['editor.color_lima', 'editor.color_blanco', 'editor.color_azul', 'editor.color_naranja', 'editor.color_rosa']

export function AnnotationBar({ state, time, onClose, onUse }: { state: AnnotationsState; time: TimeSource; onClose: () => void; /** Al elegir herramienta: parar el vídeo. */ onUse: () => void }) {
  const { tool, selected } = state
  const setTool = state.setTool
  useEffect(() => { setTool('select'); return () => setTool(null) }, [setTool])
  return (
    <div className="an-bar" role="toolbar" aria-label={t('editor.an_herramientas')}>
      <Button size="sm" variant="ghost" aria-label={t('editor.an_mover')} icon={<MousePointer2 size={16} />} pressed={tool === 'select'} onClick={() => setTool('select')} />
      {TOOLS.map(([id, label, I]) => <Button key={id} size="sm" variant="ghost" aria-label={t(label)} icon={<I size={16} />} pressed={tool === id} onClick={() => { onUse(); setTool(tool === id ? 'select' : id) }} />)}
      <Button size="sm" variant="ghost" aria-label={t('editor.an_pausa')} icon={<CirclePause size={16} />} busy={state.busy} onClick={() => { onUse(); state.create('pause', { hold_s: 3 }) }} />
      <span className="an-colors" role="group" aria-label={t('editor.an_color')}>
        {COLORS.map((c, i) => <button key={c} type="button" className={cx('an-color', (selected?.style.color ?? state.color) === c && 'on')} style={{ background: c }} title={t(COLOR_NAMES[i])} aria-label={t(COLOR_NAMES[i])} aria-pressed={(selected?.style.color ?? state.color) === c}
          onClick={() => { state.setColor(c); if (selected && selected.kind !== 'pause') state.patch(selected.id, { style: { ...selected.style, color: c } }) }} />)}
      </span>
      {selected ? <Selected state={state} time={time} key={selected.id} /> : <span className="xs muted grow">{t(tool && tool !== 'select' ? 'editor.an_ayuda_dibujar' : 'editor.an_ayuda_elegir')}</span>}
      <Button size="sm" variant="ghost" aria-label={t('editor.an_cerrar')} icon={<X size={16} />} onClick={onClose} />
    </div>
  )
}

function Selected({ state, time }: { state: AnnotationsState; time: TimeSource }) {
  const a = state.selected!
  const pause = a.kind === 'pause'
  const [seconds, setSeconds] = useState(fmtNumber(pause ? a.geometry.hold_s : a.t_end - a.t_start, 1))
  const save = () => {
    const n = Number(seconds.replace(',', '.'))
    if (!(n >= 0.1 && n <= 600)) { setSeconds(fmtNumber(pause ? a.geometry.hold_s : a.t_end - a.t_start, 1)); return }
    state.patch(a.id, pause ? { geometry: { hold_s: n } } : { t_end: a.t_start + n })
  }
  return (
    <span className="row grow">
      {a.kind === 'text' && <Input className="an-text-input" aria-label={t('editor.an_texto')} defaultValue={a.text} onBlur={(e) => e.target.value !== a.text && state.patch(a.id, { text: e.target.value })} />}
      <label className="row xs muted">{t('editor.an_dura')}<Input className="an-seconds num" inputMode="decimal" value={seconds} onChange={(e) => setSeconds(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />s</label>
      {!pause && <Button size="sm" variant="ghost" onClick={() => time.t > a.t_start && state.patch(a.id, { t_end: time.t })}>{t('editor.an_hasta_aqui')}</Button>}
      <Button size="sm" variant="danger" aria-label={t('editor.an_borrar')} icon={<Trash2 size={15} />} onClick={() => state.remove(a.id)} />
    </span>
  )
}

/** Pide el texto antes de crear la anotación, para no dejar textos vacíos. */
export function TextPrompt({ at, onClose, state }: { at: Geometry | null; onClose: () => void; state: AnnotationsState }) {
  const [text, setText] = useState('')
  const save = () => { if (at && text.trim()) state.create('text', at, text.trim()); setText(''); onClose() }
  return (
    <Modal open={at !== null} title={t('editor.an_texto')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!text.trim()} onClick={save}>{t('editor.an_poner_texto')}</Button></>}>
      <input ref={focusFirst} className="input" aria-label={t('editor.an_texto')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
    </Modal>
  )
}
