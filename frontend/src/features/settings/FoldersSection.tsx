import { useQuery } from '@tanstack/react-query'
import { Folder, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { useAction } from '@/api/queries'
import { changeDirs, DIRS_KEY } from '@/features/library/importDirs'
import { t } from '@/i18n'
import { Button, Chip, ErrorBox, errorText, Field, Input, Loading, toast } from '@/ui'

/** De qué carpetas se puede traer un vídeo escribiendo su ruta, sin subirlo. */
export function FoldersSection() {
  const q = useQuery({ queryKey: DIRS_KEY, queryFn: api.importDirs })
  const [path, setPath] = useState('')
  // El motivo de un «no» se lee junto al campo, donde se corrige.
  const add = useAction((dir: string) => changeDirs((own) => [...own, dir]), { onSuccess: () => { setPath(''); toast(t('biblioteca.carpeta_anadida')) }, onError: () => undefined })
  const remove = useAction((dir: string) => changeDirs((own) => own.filter((x) => x !== dir)), { onSuccess: () => toast(t('biblioteca.carpeta_quitada')) })
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.carpetas_texto')}</p>
      {q.isPending ? <Loading height={120} /> : q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <ul className="aj-list aj-folders">{q.data.dirs.map((d) => (
          <li key={d.path}>
            <Folder size={16} aria-hidden />
            <div className="grow"><code className="aj-break">{d.path}</code>{!d.exists && <p className="xs muted">{t(d.fixed ? 'biblioteca.carpeta_no_existe' : 'biblioteca.carpeta_no_esta')}</p>}</div>
            {d.fixed ? <Chip outline>{t('biblioteca.carpeta_fija')}</Chip>
              : <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={t('biblioteca.carpeta_quitar', { carpeta: d.path })} title={t('comun.quitar')} busy={remove.isPending && remove.variables === d.path} onClick={() => remove.mutate(d.path)} />}
          </li>
        ))}</ul>
      )}
      <form className="aj-folder" noValidate onSubmit={(e) => { e.preventDefault(); if (path.trim()) add.mutate(path.trim()) }}>
        <Field label={t('biblioteca.carpeta_nueva')} hint={t('biblioteca.carpeta_nueva_ayuda')} error={add.isError ? errorText(add.error) : null}>
          {(p) => <Input {...p} value={path} spellCheck={false} autoCapitalize="off" placeholder={t('biblioteca.carpeta_ejemplo')} onChange={(e) => { setPath(e.target.value); add.reset() }} />}
        </Field>
        <Button type="submit" icon={<Plus size={15} />} disabled={!path.trim()} busy={add.isPending}>{t('comun.anadir')}</Button>
      </form>
    </div>
  )
}
