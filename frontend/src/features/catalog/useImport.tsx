/** «Añadir vídeo» desde un calendario: el mismo diálogo que en Partidos, con el encuentro o el partido ya puesto. */
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import type { Fixture, Id, Match } from '@/api/types'
import { ImportDialog } from '@/features/library/ImportDialog'
import { t } from '@/i18n'
import { toast } from '@/ui'

const NONE: File[] = []
type Target = { fixture?: Fixture | null; match?: Pick<Match, 'id' | 'title'> | null }
export function useImport(projectId: Id): [(to: Target) => void, ReactNode] {
  const nav = useNavigate()
  const [to, setTo] = useState<Target | null>(null)
  return [setTo, to && (
    <ImportDialog projectId={projectId} initial={NONE} {...to} onClose={() => setTo(null)} onImported={(id) => {
      setTo(null)
      toast(t('biblioteca.importado'), { action: { label: t('biblioteca.importado_configurar'), run: () => void nav(`/partido/${id}/configurar?paso=video`) } })
    }} />
  )]
}
