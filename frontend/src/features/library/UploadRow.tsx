import { RotateCcw, X } from 'lucide-react'
import { t } from '@/i18n'
import { Button, Progress, Status } from '@/ui'
import '../jobs/jobs.css'
import { cancelUpload, dismissUpload, retryUpload, type Upload } from './uploads'

export function UploadRow({ upload: u }: { upload: Upload }) {
  if (u.status === 'waiting' || u.status === 'uploading') {
    return (
      <div className="job-row">
        <div className="job-line">
          <Status tone={u.status === 'waiting' ? 'idle' : 'busy'}>{t(u.status === 'waiting' ? 'biblioteca.subida_espera' : 'biblioteca.subida_en_curso')}</Status>
          <span className="muted small truncate grow">{u.file.name}</span>
          <span className="num small">{Math.floor(u.progress * 100)} %</span>
          <Button size="sm" variant="ghost" icon={<X size={15} />} aria-label={t('biblioteca.subida_cancelar', { nombre: u.file.name })} onClick={() => cancelUpload(u.id)} />
        </div>
        <Progress value={u.progress} label={t('biblioteca.subida_progreso', { nombre: u.file.name })} />
      </div>
    )
  }
  const failed = u.status === 'error', other = u.status === 'strange'
  return (
    <div className="job-row" role={failed || other ? 'alert' : undefined}>
      <div className="job-line">
        <Status tone={failed ? 'bad' : other ? 'warn' : 'idle'}>{t(failed ? 'biblioteca.subida_fallo' : other ? 'biblioteca.subida_distinta' : 'biblioteca.subida_cancelada')}</Status>
        <span className="muted small truncate grow">{u.file.name}</span>
        {!other && <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => retryUpload(u.id)}>{t('biblioteca.subida_reintentar')}</Button>}
        <Button size="sm" variant="ghost" icon={<X size={15} />} aria-label={t('biblioteca.subida_descartar', { nombre: u.file.name })} onClick={() => dismissUpload(u.id)} />
      </div>
      {u.error && <p className="small">{u.error}</p>}
    </div>
  )
}
