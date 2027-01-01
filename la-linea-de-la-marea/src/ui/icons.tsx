// Iconos propios, dibujados sobre una rejilla de 20. Heredan el color del texto.
import type { ReactNode, SVGProps } from 'react'

const P: Record<string, ReactNode> = {
  ligero: <><rect x="4" y="6" width="12" height="8" rx="2.5" /><path d="M7 9h6" /></>,
  metropolitano: <><rect x="1.5" y="6" width="8" height="8" rx="2" /><rect x="10.8" y="6" width="8" height="8" rx="2" /><path d="M4 9h3M13.3 9h3" /></>,
  evacuacion: <><rect x="0.8" y="6" width="5.4" height="8" rx="1.5" /><rect x="7.3" y="6" width="5.4" height="8" rx="1.5" /><rect x="13.8" y="6" width="5.4" height="8" rx="1.5" /></>,
  ola: <><path d="M1.5 8c2-3 4-3 6 0s4 3 6 0 3.5-2.5 5 0" /><path d="M1.5 13.5c2-3 4-3 6 0s4 3 6 0 3.5-2.5 5 0" /></>,
  rayo: <path d="M11.5 1.5 4.5 11.5h5l-1 7 7-10h-5z" />,
  compuerta: <><path d="M4 3v14M16 3v14" /><path d="M4 7h12M4 11h12M4 15h12" /></>,
  bomba: <><circle cx="10" cy="10" r="6.5" /><path d="M10 5.5v4.5l3.5 2" /></>,
  refugio: <path d="M2.5 9.5 10 3l7.5 6.5M4.5 8.5V17h11V8.5" />,
  persona: <><circle cx="10" cy="6" r="3" /><path d="M4 17c0-4 2.5-6 6-6s6 2 6 6" /></>,
  prioritario: <path d="M8 3h4v5h5v4h-5v5H8v-5H3V8h5z" />,
  reloj: <><circle cx="10" cy="10" r="7.5" /><path d="M10 5.5V10l3 2" /></>,
  deshacer: <path d="M4 8h8a4.5 4.5 0 0 1 0 9H8M4 8l4-4M4 8l4 4" />,
  avanzar: <path d="M4 3.5 12 10l-8 6.5zM14 4v12" />,
  saltar: <path d="M3 4l7 6-7 6zM11 4l7 6-7 6z" />,
  pausa: <path d="M6 4v12M14 4v12" />,
  jugar: <path d="M5 3.5 16 10 5 16.5z" />,
  atras: <path d="M16 3.5 8 10l8 6.5zM5 4v12" />,
  sonido: <path d="M3 8v4h3l4 4V4L6 8zM13 7a4 4 0 0 1 0 6M15.5 4.5a7.5 7.5 0 0 1 0 11" />,
  silencio: <path d="M3 8v4h3l4 4V4L6 8zM13 7.5l5 5M18 7.5l-5 5" />,
  menu: <path d="M3 5.5h14M3 10h14M3 14.5h14" />,
  cerrar: <path d="M4.5 4.5l11 11M15.5 4.5l-11 11" />,
  aviso: <><path d="M10 2.5 18 17H2z" /><path d="M10 8v4M10 14.5v.5" /></>,
  bandera: <path d="M5 18V3M5 3.5h9l-2 3.5 2 3.5H5" />,
  mas: <path d="M10 4v12M4 10h12" />,
  menos: <path d="M4 10h12" />,
  'girar-izquierda': <><path d="M4.5 10a6 6 0 1 1 2 4.5" /><path d="M1.5 7.5l3 3 3-3" /></>,
  'girar-derecha': <><path d="M15.5 10a6 6 0 1 0-2 4.5" /><path d="M18.5 7.5l-3 3-3-3" /></>,
  inclinar: <><path d="M10 2.5v4M7.5 5 10 2.5 12.5 5" /><path d="M5.5 10h9l3.5 6.5H2z" /></>,
  encuadrar: <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />,
  candado: <><rect x="4" y="9" width="12" height="8.5" rx="1.5" /><path d="M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" /></>,
  radio: <><path d="M10 9v9M7.5 18h5" /><path d="M6.5 9.5a4.5 4.5 0 1 1 7 0M4 12a8 8 0 1 1 12 0" /></>,
  objetivo: <><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="3.5" /></>,
  hecho: <path d="M3.5 10.5 8 15l8.5-10" />,
  exportar: <path d="M10 13V3M6 7l4-4 4 4M3.5 12v5h13v-5" />,
  importar: <path d="M10 3v10M6 9l4 4 4-4M3.5 12v5h13v-5" />,
  papelera: <path d="M4 6h12M8 6V3.5h4V6M5.5 6l1 11h7l1-11" />,
  copiar: <><rect x="6.5" y="6.5" width="10" height="10" rx="1.5" /><path d="M13.5 3.5h-10v10" /></>,
  ajustes: <><path d="M3 6h9M16 6h1M3 14h1M8 14h9" /><circle cx="14" cy="6" r="2" /><circle cx="6" cy="14" r="2" /></>,
  ayuda: <><circle cx="10" cy="10" r="7.5" /><path d="M7.8 8a2.3 2.3 0 1 1 3.3 2c-.8.4-1.1.900-1.1 1.7M10 14v.300" /></>,
  rama: <><circle cx="5" cy="4.5" r="2" /><circle cx="5" cy="15.5" r="2" /><circle cx="15" cy="7" r="2" /><path d="M5 6.5v7M5 12c6 0 8-1 10-3" /></>,
  flecha: <path d="M4 10h12M11 5l5 5-5 5" />,
  dado: <><rect x="3" y="3" width="14" height="14" rx="2.5" /><path d="M7 7v.01M13 7v.01M10 10v.01M7 13v.01M13 13v.01" strokeWidth="2.6" /></>,
  principio: <path d="M17 4l-6 6 6 6zM10 4l-6 6 6 6zM2.5 4v12" />,
  final: <path d="M3 4l6 6-6 6zM10 4l6 6-6 6zM17.5 4v12" />,
  mover: <path d="M5 2.5 15.5 11l-4.6.7 2.6 4.8-2.4 1.2-2.5-4.9L5 16z" />,
  estacion: <><circle cx="8.5" cy="11.5" r="5" /><path d="M15.5 1.8v6M12.5 4.8h6" /></>,
  via: <><circle cx="4" cy="15.5" r="2.3" /><circle cx="16" cy="4.5" r="2.3" /><path d="M5.8 13.8 14.2 6.2" /></>,
  rejilla: <path d="M3 3h14v14H3zM3 7.7h14M3 12.3h14M7.7 3v14M12.3 3v14" />,
  rehacer: <path d="M16 8H8a4.5 4.5 0 0 0 0 9h4M16 8l-4-4M16 8l-4 4" />,
}
export type IconName = keyof typeof P
const FILLED = new Set(['prioritario', 'rayo', 'jugar'])

export function Icon({ name, size = 16, ...rest }: { name: string; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill={FILLED.has(name) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>{P[name]}</svg>
  )
}
