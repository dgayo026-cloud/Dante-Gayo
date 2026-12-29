import '@fontsource/b612/latin-400.css'
import '@fontsource/b612/latin-700.css'
import '@fontsource/barlow-condensed/latin-500.css'
import '@fontsource/barlow-condensed/latin-600.css'
import './ui/styles.css'
import './ui/screens.css'
import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/app/App.tsx'

/** Si algo falla al dibujar, se puede volver: la partida está guardada hasta el último turno resuelto. */
class Safety extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  override render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="averia">
        <h1>El juego se ha parado</h1>
        <p>Ha fallado algo al dibujar la pantalla. Tu partida está guardada hasta el último turno resuelto.</p>
        <p className="menor">{this.state.error.message}</p>
        <button className="boton principal" onClick={() => location.reload()}>Volver a la portada</button>
      </main>
    )
  }
}
createRoot(document.getElementById('raiz')!).render(<Safety><App /></Safety>)
