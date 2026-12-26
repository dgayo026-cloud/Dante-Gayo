import type { MetricStatus } from '@/api/types'
import { t } from '@/i18n'
import { cx } from '@/ui'
import { STATUS } from './value'

export function MetricStatusTag({ status, title, className }: { status: MetricStatus; title?: string | null; className?: string }) {
  const { icon: I, tone } = STATUS[status]
  return <span className={cx('status', tone, className)} title={title ?? undefined}><I size={15} aria-hidden />{t(`comun.estado_${status}`)}</span>
}
