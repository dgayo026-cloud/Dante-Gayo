import { t, type TextKey } from '@/i18n'

/** Motivos por los que no se ve al jugador. Los da `vision/paths.py`. */
const REASONS: Record<string, TextKey> = {
  occlusion: 'editor.hueco_occlusion', cut: 'editor.hueco_cut', exit: 'editor.hueco_exit', lost: 'editor.hueco_lost', unlinked: 'editor.hueco_unlinked', not_analysed: 'editor.hueco_not_analysed',
  replay: 'editor.hueco_replay', closeup: 'editor.hueco_closeup', no_field: 'editor.hueco_no_field', excluded: 'editor.hueco_excluded', break: 'editor.hueco_break',
}
export const gapReason = (code: string): string => (REASONS[code] ? t(REASONS[code]) : code || t('editor.hueco_lost'))
/** Señalar otra vez solo ayuda si hay algo que señalar: en una repetición o fuera de campo, no. */
export const canPointAgain = (code: string): boolean => ['occlusion', 'cut', 'exit', 'lost', 'unlinked', 'not_analysed'].includes(code)
