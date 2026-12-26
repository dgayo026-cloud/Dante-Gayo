/** Si una pantalla falla al dibujarse, lo dice en cristiano y deja salir de ahí. El resto de la aplicación sigue en pie. */
import { Component, type ReactNode } from 'react'
import { Link } from 'react-router'
import { t } from '@/i18n'
import { Button, Empty } from './index'

export function ErrorScreen({ error }: { error: unknown }) {
  return (
    <div className="page" role="alert">
      <Empty title={t('comun.pantalla_fallo')} action={<div className="row wrap"><Button variant="primary" onClick={() => window.location.reload()}>{t('comun.recargar')}</Button><Link className="btn" to="/">{t('comun.ir_a_partidos')}</Link></div>}>
        {t('comun.pantalla_fallo_ayuda')}
      </Empty>
      <details className="small muted"><summary>{t('comun.detalle_tecnico')}</summary><code className="error-detail">{error instanceof Error ? error.stack ?? error.message : String(error)}</code></details>
    </div>
  )
}

/** `resetKey`: al cambiar (otra ruta), se vuelve a intentar. */
export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }
  static getDerivedStateFromError(error: unknown) { return { error: error ?? new Error('?') } }
  componentDidUpdate(before: { resetKey: string }) { if (this.state.error !== null && before.resetKey !== this.props.resetKey) this.setState({ error: null }) }
  render() { return this.state.error === null ? this.props.children : <ErrorScreen error={this.state.error} /> }
}
