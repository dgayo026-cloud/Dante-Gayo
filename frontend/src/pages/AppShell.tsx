import { Film, GitCompareArrows, ListVideo, Settings, Shield, UserRound } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router'
import { useMatch } from '@/api/queries'
import type { MatchDetail } from '@/api/types'
import { useAnnounceProposals } from '@/features/jobs/Proposals'
import { t } from '@/i18n'
import { Empty, ErrorBox, Loading } from '@/ui'
import { ErrorBoundary } from '@/ui/ErrorBoundary'
import { centre, useScrollMemory } from '@/ui/focus'

export function AppShell() {
  const { pathname } = useLocation(), main = useScrollMemory<HTMLElement>()
  return (
    <div className="shell">
      <nav className="rail" aria-label={t('comun.app')}>
        <Link to="/" className="brand" aria-label={t('comun.app')}><img src="/icono.svg" width={32} height={32} alt="" /></Link>
        <NavLink to="/" end><ListVideo size={20} aria-hidden />{t('comun.nav_partidos')}</NavLink>
        <NavLink to="/jugadores"><UserRound size={20} aria-hidden />{t('comun.nav_jugadores')}</NavLink>
        <NavLink to="/equipos"><Shield size={20} aria-hidden />{t('comun.nav_equipos')}</NavLink>
        <NavLink to="/comparar"><GitCompareArrows size={20} aria-hidden />{t('comun.nav_comparar')}</NavLink>
        <NavLink to="/clips"><Film size={20} aria-hidden />{t('comun.nav_colecciones')}</NavLink>
        <NavLink to="/ajustes" className="end"><Settings size={20} aria-hidden />{t('comun.nav_ajustes')}</NavLink>
      </nav>
      <main ref={main} className="main"><ErrorBoundary resetKey={pathname}><Outlet /></ErrorBoundary></main>
    </div>
  )
}

const TABS = [
  ['editor', 'comun.tab_editor'], ['revision', 'comun.tab_revision'], ['antes-de-recibir', 'comun.tab_recibir'], ['datos', 'comun.tab_datos'],
  ['campo', 'comun.tab_tactica'], ['clips', 'comun.tab_clips'], ['informes', 'comun.tab_informes'], ['configurar', 'comun.tab_configurar'],
] as const

/** Carga el partido una vez y lo entrega a sus pantallas con useMatchContext(). */
export function MatchLayout() {
  const { matchId = '' } = useParams(), { pathname } = useLocation()
  const q = useMatch(matchId)
  const nav = useRef<HTMLElement>(null), content = useScrollMemory<HTMLDivElement>()
  useAnnounceProposals(q.data)
  // En una pantalla estrecha no caben todas: la actual, siempre a la vista.
  useEffect(() => { centre(nav.current, nav.current?.querySelector('.active')) }, [pathname, q.isSuccess])
  if (q.isPending) return <div className="page"><Loading height={240} /></div>
  if (q.isError) return <div className="page"><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></div>
  const m = q.data
  return (
    <div className="match-view">
      <header className="match-bar">
        <strong className="truncate" title={m.title}>{m.title}</strong>
        <nav ref={nav} aria-label={m.title}>{TABS.map(([to, key]) => <NavLink key={to} to={to}>{t(key)}{to === 'revision' && m.n_open_reviews > 0 && <span className="num"> · {m.n_open_reviews}</span>}</NavLink>)}</nav>
      </header>
      <div ref={content} className="content"><ErrorBoundary resetKey={pathname}><Outlet context={m} /></ErrorBoundary></div>
    </div>
  )
}
export const useMatchContext = () => useOutletContext<MatchDetail>()

export function NotFound() {
  return <div className="page"><Empty title={t('comun.pagina_no_existe')} action={<Link className="btn" to="/">{t('comun.ir_a_partidos')}</Link>} /></div>
}
