/** Señales conseguidas. Encendida es un círculo lleno con halo; apagada, un aro vacío: no depende del color. */
export function Signals({ n, size = 'normal' }: { n: 0 | 1 | 2 | 3; size?: 'normal' | 'grande' }) {
  return <span className={`senales-mision ${size}`} role="img" aria-label={`${n} de 3 señales`}>{[1, 2, 3].map(k => <i key={k} className={k <= n ? 'encendida' : ''} />)}</span>
}
