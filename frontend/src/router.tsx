import { createBrowserRouter, Navigate, useParams, useRouteError, type RouteObject } from 'react-router'
import { AppShell, MatchLayout, NotFound } from './pages/AppShell'
import { ErrorScreen } from './ui/ErrorBoundary'

/** Cada pantalla se carga aparte. `lazy` espera un export `Component`. */
const page = (load: () => Promise<{ Component: React.ComponentType }>) => ({ lazy: load })
const ToEditor = () => <Navigate to={`/partido/${useParams().matchId}/editor`} replace />
const RouteError = () => <ErrorScreen error={useRouteError()} />
/**
 * Si el código de una pantalla no llega, se dice en su hueco y el menú sigue ahí. Va en una ruta intermedia y no en cada pantalla:
 * con la carga fallida, el router deja en blanco la que tiene `lazy` aunque traiga su propio aviso.
 */
const guarded = (children: RouteObject[]): RouteObject[] => [{ ErrorBoundary: RouteError, children }]

export const router = createBrowserRouter([
  {
    path: '/', Component: AppShell, ErrorBoundary: RouteError, HydrateFallback: () => null,
    children: guarded([
      { index: true, ...page(() => import('./pages/LibraryPage')) },
      { path: 'jugadores', ...page(() => import('./pages/PlayersPage')) },
      { path: 'jugadores/:playerId', ...page(() => import('./pages/PlayerPage')) },
      { path: 'equipos', ...page(() => import('./pages/TeamsPage')) },
      { path: 'equipos/competiciones', ...page(() => import('./pages/CompetitionsPage')) },
      { path: 'equipos/:teamId', ...page(() => import('./pages/TeamPage')) },              // plantilla + análisis de rival
      { path: 'comparar', ...page(() => import('./pages/ComparePage')) },
      { path: 'clips', ...page(() => import('./pages/CollectionsPage')) },                 // colecciones de todo el proyecto
      { path: 'clips/:collectionId', ...page(() => import('./pages/CollectionPage')) },
      { path: 'informes/:reportId', ...page(() => import('./pages/ReportPage')) },
      { path: 'ajustes', ...page(() => import('./pages/SettingsPage')) },
      {
        path: 'partido/:matchId', Component: MatchLayout,
        children: guarded([
          { index: true, Component: ToEditor },
          { path: 'configurar', ...page(() => import('./pages/SetupPage')) },
          { path: 'editor', ...page(() => import('./pages/EditorPage')) },                 // ?video=&t=&evento=&jugador=
          { path: 'revision', ...page(() => import('./pages/ReviewPage')) },
          { path: 'antes-de-recibir', ...page(() => import('./pages/BeforeReceivingPage')) },
          { path: 'datos', ...page(() => import('./pages/StatsPage')) },
          { path: 'campo', ...page(() => import('./pages/PitchPage')) },
          { path: 'clips', ...page(() => import('./pages/MatchClipsPage')) },
          { path: 'informes', ...page(() => import('./pages/MatchReportsPage')) },
        ]),
      },
      { path: '*', Component: NotFound },
    ]),
  },
])
