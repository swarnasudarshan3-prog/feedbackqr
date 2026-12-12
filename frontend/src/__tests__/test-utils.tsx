import type { ReactElement, ReactNode } from 'react'
import { render, type RenderResult } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Outlet, RouterProvider, createMemoryRouter, type DataRouter } from 'react-router-dom'
import { AuthProvider } from '@/context/AuthContext'
import { AuthContext } from '@/hooks/useAuth'
import type { AuthContextValue } from '@/types/auth'
import { LocationDisplay } from './LocationDisplay'

/* ------------------------------------------------------------------ rendering */

interface RenderOptions {
  /** Initial URL, e.g. `/forms/7/edit?days=7`. Default `/`. */
  route?: string
  /** Route pattern the element is mounted on, e.g. `/forms/:id/edit`. Default matches everything. */
  path?: string
  /**
   * `'real'` mounts the real AuthProvider (talks to msw); an object is a stub context value;
   * omitted means "not logged in" stub.
   */
  auth?: 'real' | Partial<AuthContextValue>
  /** Entries visited BEFORE `route` (so browser Back / `router.navigate(-1)` has somewhere to go). */
  history?: string[]
  /** Extra routes (for redirect targets). */
  extraRoutes?: ReadonlyArray<{ path: string; element: ReactNode }>
}

function stubAuth(partial: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: null,
    isLoading: false,
    login: vi.fn().mockResolvedValue(undefined),
    register: vi.fn().mockResolvedValue(undefined),
    loginWithToken: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    ...partial,
  }
}

export interface RenderWithProvidersResult extends RenderResult {
  queryClient: QueryClient
  authValue: AuthContextValue | null
  /** The memory data router (needed for useBlocker); use it to navigate(-1) or inspect state. */
  router: DataRouter
}

export function renderWithProviders(
  ui: ReactElement,
  { route = '/', path = '*', auth, extraRoutes = [], history = [] }: RenderOptions = {},
): RenderWithProvidersResult {
  const queryClient = new QueryClient({
    // retryDelay 0 so pages that opt into their own `retry` (PublicFormPage) do not slow the suite.
    defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 }, mutations: { retry: false } },
  })
  const authValue = auth === 'real' ? null : stubAuth(auth)

  // A data router (not <MemoryRouter>) so components using useBlocker work under test.
  function Layout() {
    const outlet = (
      <>
        <Outlet />
        <LocationDisplay />
      </>
    )
    return auth === 'real' ? (
      <AuthProvider>{outlet}</AuthProvider>
    ) : (
      <AuthContext.Provider value={authValue as AuthContextValue}>{outlet}</AuthContext.Provider>
    )
  }

  const router = createMemoryRouter(
    [
      {
        Component: Layout,
        children: [
          { path, element: ui },
          ...extraRoutes.map((r) => ({ path: r.path, element: r.element })),
        ],
      },
    ],
    { initialEntries: [...history, route], initialIndex: history.length },
  )

  const result = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...result, queryClient, authValue, router }
}
