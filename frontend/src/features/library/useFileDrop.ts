import { useEffect, useRef, useState } from 'react'

/** Las mismas que admite el servidor. */
const EXTENSIONS = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'mts', 'm2ts', 'ts', 'avi']
const ACCEPTED = new RegExp(`\\.(${EXTENSIONS.join('|')})$`, 'i')
export const ACCEPT = ['video/mp4', 'video/quicktime', ...EXTENSIONS.map((x) => `.${x}`)].join()
export const isVideoFile = (f: Pick<File, 'name' | 'type'>) => ACCEPTED.test(f.name) || f.type === 'video/mp4' || f.type === 'video/quicktime'

/** Soltar archivos en cualquier punto de la ventana. Devuelve si hay archivos encima ahora mismo. */
export function useFileDrop(onFiles: (files: File[]) => void, enabled = true): boolean {
  const [over, setOver] = useState(false)
  const handler = useRef(onFiles)
  handler.current = onFiles
  useEffect(() => {
    if (!enabled) return
    let depth = 0                       // dragenter y dragleave saltan también al pasar por cada hijo
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false
    const enter = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); depth++; setOver(true) } }
    const move = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false) } }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault(); depth = 0; setOver(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length) handler.current(files)
    }
    const all = { dragenter: enter, dragover: move, dragleave: leave, drop }
    for (const [k, f] of Object.entries(all)) window.addEventListener(k, f as EventListener)
    return () => { for (const [k, f] of Object.entries(all)) window.removeEventListener(k, f as EventListener); setOver(false) }
  }, [enabled])
  return over
}
