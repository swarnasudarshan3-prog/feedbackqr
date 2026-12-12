import type { ComponentType } from 'react'
import { Navigate, createBrowserRouter, type RouteObject } from 'react-router-dom'
import { ProtectedLayout, RootLayout } from '@/components/layout/AppLayouts'
import { RouteError } from '@/components/layout/RouteError'
import { RouteFallback } from '@/components/layout/RouteFallback'

/** Each page is its own chunk: it is only downloaded when its route is first visited. */
function page(load: () => Promise<{ default: ComponentType }>): Pick<RouteObject, 'lazy'> {
  return { lazy: async () => ({ Component: (await load()).default }) }
}

export const appRoutes: RouteObject[] = [
  {
    Component: RootLayout,
    HydrateFallback: RouteFallback,
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <Navigate to="/dashboard" replace /> },
      { path: '/login', ...page(() => import('@/pages/LoginPage')) },
      { path: '/register', ...page(() => import('@/pages/RegisterPage')) },
      { path: '/forgot-password', ...page(() => import('@/pages/ForgotPasswordPage')) },
      { path: '/reset-password', ...page(() => import('@/pages/ResetPasswordPage')) },
      { path: '/auth/callback', ...page(() => import('@/pages/AuthCallbackPage')) },
      { path: '/f/:slug', ...page(() => import('@/pages/PublicFormPage')) },
      {
        Component: ProtectedLayout,
        children: [
          { path: '/profile', ...page(() => import('@/pages/ProfilePage')) },
          { path: '/dashboard', ...page(() => import('@/pages/DashboardPage')) },
          { path: '/forms', ...page(() => import('@/pages/FormsListPage')) },
          { path: '/forms/new', ...page(() => import('@/pages/FormBuilderPage')) },
          { path: '/forms/:id/edit', ...page(() => import('@/pages/FormBuilderPage')) },
          { path: '/forms/:id/share', ...page(() => import('@/pages/SharePage')) },
          { path: '/forms/:id/responses', ...page(() => import('@/pages/ResponsesPage')) },
          { path: '/forms/:id/analytics', ...page(() => import('@/pages/FormAnalyticsPage')) },
        ],
      },
      { path: '*', element: <Navigate to="/dashboard" replace /> },
    ],
  },
]

/** A data router is required for useBlocker; created per mount so tests can start at any URL. */
export function createAppRouter() {
  return createBrowserRouter(appRoutes)
}
