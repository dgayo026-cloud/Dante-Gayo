import { createBrowserRouter, Navigate, useParams } from 'react-router'
import { AppShell, MatchLayout, NotFound } from './pages/AppShell'

/** Cada pantalla se carga aparte. `lazy` espera un export `Component`. */
const page = (load: () => Promise<{ Component: React.ComponentType }>) => ({ lazy: load })
const ToEditor = () => <Navigate to={`/partido/${useParams().matchId}/editor`} replace />

export const router = createBrowserRouter([
  {
    path: '/', Component: AppShell, HydrateFallback: () => null,
    children: [
      { index: true, ...page(() => import('./pages/LibraryPage')) },
      { path: 'jugadores', ...page(() => import('./pages/PlayersPage')) },
      { path: 'jugadores/:playerId', ...page(() => import('./pages/PlayerPage')) },
      { path: 'equipos', ...page(() => import('./pages/TeamsPage')) },
      { path: 'equipos/:teamId', ...page(() => import('./pages/TeamPage')) },              // plantilla + análisis de rival
      { path: 'comparar', ...page(() => import('./pages/ComparePage')) },
      { path: 'clips', ...page(() => import('./pages/CollectionsPage')) },                 // colecciones de todo el proyecto
      { path: 'clips/:collectionId', ...page(() => import('./pages/CollectionPage')) },
      { path: 'informes/:reportId', ...page(() => import('./pages/ReportPage')) },
      { path: 'ajustes', ...page(() => import('./pages/SettingsPage')) },
      {
        path: 'partido/:matchId', Component: MatchLayout,
        children: [
          { index: true, Component: ToEditor },
          { path: 'configurar', ...page(() => import('./pages/SetupPage')) },
          { path: 'editor', ...page(() => import('./pages/EditorPage')) },                 // ?video=&t=&evento=&jugador=
          { path: 'revision', ...page(() => import('./pages/ReviewPage')) },
          { path: 'antes-de-recibir', ...page(() => import('./pages/BeforeReceivingPage')) },
          { path: 'datos', ...page(() => import('./pages/StatsPage')) },
          { path: 'campo', ...page(() => import('./pages/PitchPage')) },
          { path: 'clips', ...page(() => import('./pages/MatchClipsPage')) },
          { path: 'informes', ...page(() => import('./pages/MatchReportsPage')) },
        ],
      },
      { path: '*', Component: NotFound },
    ],
  },
])
