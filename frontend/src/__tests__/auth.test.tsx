import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { useLocation } from 'react-router-dom'
import { AuthProvider } from '@/context/AuthContext'
import { useAuth } from '@/hooks/useAuth'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import LoginPage from '@/pages/LoginPage'
import RegisterPage from '@/pages/RegisterPage'
import AuthCallbackPage from '@/pages/AuthCallbackPage'
import ProfilePage from '@/pages/ProfilePage'
import {
  SESSION_MARKER_KEY,
  getAccessToken,
  hasSessionMarker,
  markSessionStarted,
} from '@/lib/tokenStore'
import { getErrorMessage, getErrorStatus } from '@/services/authService'
import { API, server } from './server'
import { expectNoSecretsInWebStorage, makeUser, seedSession, stubLocation } from './fixtures'
import { renderWithProviders } from './test-utils'
import { OAUTH_PKCE_KEY } from '@/lib/pkce'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'

const token = { access_token: 'acc-new', token_type: 'bearer' }

/** Exposes AuthContext state + actions through plain DOM so tests can drive the real provider. */
function Probe() {
  const { user, isLoading, login, register, logout } = useAuth()
  return (
    <div>
      <p data-testid="loading">{String(isLoading)}</p>
      <p data-testid="user">{user ? user.email : 'none'}</p>
      <button onClick={() => void login('ada@example.com', 'a-long-passphrase-123').catch(() => undefined)}>do-login</button>
      <button
        onClick={() => void register({ email: 'new@example.com', password: 'a-long-passphrase-123' }).catch(() => undefined)}
      >
        do-register
      </button>
      <button onClick={() => void logout()}>do-logout</button>
    </div>
  )
}

function mountProbe() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  )
}

describe('useAuth', () => {
  it('throws a helpful error outside <AuthProvider>', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined) // React logs the thrown render error
    expect(() => render(<Probe />)).toThrow('useAuth must be used inside <AuthProvider>')
    spy.mockRestore()
  })
})

describe('AuthProvider', () => {
  /** Counts /auth/refresh calls and records what the browser sent. */
  function mockRefresh(token = 'acc-restored') {
    const seen = { calls: 0, csrf: null as string | null, credentials: null as string | null, body: 'unset' }
    server.use(
      http.post(`${API}/auth/refresh`, async ({ request }) => {
        seen.calls += 1
        seen.csrf = request.headers.get('x-requested-with')
        seen.credentials = request.credentials
        seen.body = await request.text()
        return HttpResponse.json({ access_token: token, token_type: 'bearer' })
      }),
    )
    return seen
  }

  it('starts anonymous WITHOUT calling /auth/refresh or /auth/me when there is no session marker', async () => {
    let meCalls = 0
    server.use(
      http.get(`${API}/auth/me`, () => {
        meCalls += 1
        return HttpResponse.json(makeUser())
      }),
    )
    const refresh = mockRefresh()
    mountProbe()
    expect(screen.getByTestId('loading')).toHaveTextContent('false')
    expect(screen.getByTestId('user')).toHaveTextContent('none')
    await Promise.resolve()
    expect(meCalls).toBe(0)
    expect(refresh.calls).toBe(0)
  })

  it('with a marker: silently refreshes (cookie, CSRF header, no body) then loads /auth/me', async () => {
    markSessionStarted()
    const refresh = mockRefresh('acc-restored')
    let authHeader: string | null = null
    server.use(
      http.get(`${API}/auth/me`, ({ request }) => {
        authHeader = request.headers.get('authorization')
        return HttpResponse.json(makeUser())
      }),
    )
    mountProbe()
    expect(screen.getByTestId('loading')).toHaveTextContent('true')
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
    expect(screen.getByTestId('loading')).toHaveTextContent('false')
    expect(refresh.calls).toBe(1)
    expect(refresh.csrf).toBe('FeedbackQR')
    expect(refresh.credentials).toBe('include')
    expect(refresh.body).toBe('')
    expect(authHeader).toBe('Bearer acc-restored')
    expect(getAccessToken()).toBe('acc-restored')
  })

  it('with a marker AND an in-memory token it skips the refresh and just validates with /auth/me', async () => {
    seedSession('good-token')
    const refresh = mockRefresh()
    let authHeader: string | null = null
    server.use(
      http.get(`${API}/auth/me`, ({ request }) => {
        authHeader = request.headers.get('authorization')
        return HttpResponse.json(makeUser())
      }),
    )
    mountProbe()
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
    expect(authHeader).toBe('Bearer good-token')
    expect(refresh.calls).toBe(0)
  })

  it('removes legacy localStorage tokens on startup (and does not treat them as a session)', async () => {
    localStorage.setItem('access_token', 'legacy-a')
    localStorage.setItem('refresh_token', 'legacy-r')
    localStorage.setItem('theme', 'dark')
    const refresh = mockRefresh()
    mountProbe()
    expect(localStorage.getItem('access_token')).toBeNull()
    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('theme')).toBe('dark')
    expect(screen.getByTestId('user')).toHaveTextContent('none')
    expect(refresh.calls).toBe(0)
  })

  it('drops the session marker (but not other storage) when the refresh cookie is rejected', async () => {
    stubLocation('/dashboard')
    markSessionStarted()
    localStorage.setItem('theme', 'dark')
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ error: { code: 'invalid_token', message: 'x' } }, { status: 401 }),
      ),
    )
    mountProbe()
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
    expect(screen.getByTestId('user')).toHaveTextContent('none')
    expect(hasSessionMarker()).toBe(false)
    expect(getAccessToken()).toBeNull()
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  it('keeps the marker when the silent refresh fails only because of a network error', async () => {
    markSessionStarted()
    server.use(http.post(`${API}/auth/refresh`, () => HttpResponse.error()))
    mountProbe()
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
    expect(screen.getByTestId('user')).toHaveTextContent('none')
    expect(hasSessionMarker()).toBe(true)
  })

  it('keeps the marker when the silent refresh gets a 503', async () => {
    markSessionStarted()
    server.use(http.post(`${API}/auth/refresh`, () => new HttpResponse(null, { status: 503 })))
    mountProbe()
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
    expect(hasSessionMarker()).toBe(true)
  })

  describe('cross-tab sync (storage event on the marker key)', () => {
    /** Mimics another tab changing localStorage (the event only fires in OTHER tabs). */
    function otherTab(change: () => void, key: string | null = SESSION_MARKER_KEY): void {
      change()
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }))
      })
    }

    it('logs this tab out (memory token + user) when another tab logs out', async () => {
      seedSession('acc')
      server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())))
      mountProbe()
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
      otherTab(() => localStorage.removeItem(SESSION_MARKER_KEY))
      expect(screen.getByTestId('user')).toHaveTextContent('none')
      expect(getAccessToken()).toBeNull()
    })

    it('logs this tab out when another tab clears storage (key === null)', async () => {
      seedSession('acc')
      server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())))
      mountProbe()
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
      otherTab(() => localStorage.clear(), null)
      expect(screen.getByTestId('user')).toHaveTextContent('none')
      expect(getAccessToken()).toBeNull()
    })

    it('signs this tab in (silent refresh + /me) when another tab logs in', async () => {
      const refresh = mockRefresh('acc-from-cookie')
      server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())))
      mountProbe()
      expect(screen.getByTestId('user')).toHaveTextContent('none')
      otherTab(() => markSessionStarted())
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
      expect(refresh.calls).toBe(1)
    })

    it('does nothing when the marker changes while this tab is already signed in', async () => {
      seedSession('acc')
      let meCalls = 0
      const refresh = mockRefresh()
      server.use(
        http.get(`${API}/auth/me`, () => {
          meCalls += 1
          return HttpResponse.json(makeUser())
        }),
      )
      mountProbe()
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
      otherTab(() => localStorage.setItem(SESSION_MARKER_KEY, 'another-timestamp'))
      expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com')
      expect(meCalls).toBe(1)
      expect(refresh.calls).toBe(0)
    })

    it('ignores unrelated storage keys and removes its listener on unmount', async () => {
      seedSession('acc')
      server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())))
      const { unmount } = mountProbe()
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
      otherTab(() => localStorage.removeItem(SESSION_MARKER_KEY), 'theme')
      expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com')
      const remove = vi.spyOn(window, 'removeEventListener')
      unmount()
      expect(remove).toHaveBeenCalledWith('storage', expect.any(Function))
    })

    it('ignores storage events from sessionStorage', async () => {
      seedSession('acc')
      server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())))
      mountProbe()
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
      localStorage.removeItem(SESSION_MARKER_KEY)
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', { key: SESSION_MARKER_KEY, storageArea: sessionStorage }),
        )
      })
      expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com')
    })
  })

  it('login posts form-data credentials (with cookies), keeps the token in memory, sets the marker, loads the user', async () => {
    let form: FormData | null = null
    let credentials: string | null = null
    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        form = await request.formData()
        credentials = request.credentials
        return HttpResponse.json(token)
      }),
      http.get(`${API}/auth/me`, ({ request }) => {
        expect(request.headers.get('authorization')).toBe('Bearer acc-new')
        return HttpResponse.json(makeUser())
      }),
    )
    const user = userEvent.setup()
    mountProbe()
    await user.click(screen.getByText('do-login'))
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
    expect((form as FormData | null)?.get('username')).toBe('ada@example.com')
    expect((form as FormData | null)?.get('password')).toBe('a-long-passphrase-123')
    expect(credentials).toBe('include')
    expect(getAccessToken()).toBe('acc-new')
    expect(hasSessionMarker()).toBe(true)
    expectNoSecretsInWebStorage()
  })

  it('failed login stores nothing and leaves the user logged out', async () => {
    server.use(http.post(`${API}/auth/login`, () => new HttpResponse(null, { status: 401 })))
    const user = userEvent.setup()
    mountProbe()
    await user.click(screen.getByText('do-login'))
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'))
    expect(getAccessToken()).toBeNull()
    expect(hasSessionMarker()).toBe(false)
  })

  it('removes the freshly started session when /auth/me fails right after login', async () => {
    stubLocation('/login')
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json(token)),
      http.get(`${API}/auth/me`, () => new HttpResponse(null, { status: 500 })),
    )
    const user = userEvent.setup()
    mountProbe()
    await user.click(screen.getByText('do-login'))
    await waitFor(() => expect(hasSessionMarker()).toBe(false))
    expect(getAccessToken()).toBeNull()
    expect(screen.getByTestId('user')).toHaveTextContent('none')
  })

  it('register creates the account then logs in (register returns no tokens)', async () => {
    let registerBody: unknown = null
    server.use(
      http.post(`${API}/auth/register`, async ({ request }) => {
        registerBody = await request.json()
        return HttpResponse.json(makeUser({ email: 'new@example.com' }), { status: 201 })
      }),
      http.post(`${API}/auth/login`, () => HttpResponse.json(token)),
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser({ email: 'new@example.com' }))),
    )
    const user = userEvent.setup()
    mountProbe()
    await user.click(screen.getByText('do-register'))
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('new@example.com'))
    expect(registerBody).toEqual({ email: 'new@example.com', password: 'a-long-passphrase-123' })
    expect(getAccessToken()).toBe('acc-new')
  })

  it('logout posts with no body but the CSRF header and credentials, then clears memory + marker only', async () => {
    seedSession('acc')
    localStorage.setItem('theme', 'dark')
    let logoutBody = 'unset'
    let csrf: string | null = null
    let credentials: string | null = null
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
      http.post(`${API}/auth/logout`, async ({ request }) => {
        logoutBody = await request.text()
        csrf = request.headers.get('x-requested-with')
        credentials = request.credentials
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    mountProbe()
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
    await user.click(screen.getByText('do-logout'))
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'))
    expect(logoutBody).toBe('')
    expect(csrf).toBe('FeedbackQR')
    expect(credentials).toBe('include')
    expect(getAccessToken()).toBeNull()
    expect(hasSessionMarker()).toBe(false)
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  it('logout still logs out locally when the server revoke fails', async () => {
    seedSession('acc')
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
      http.post(`${API}/auth/logout`, () => HttpResponse.error()),
    )
    const user = userEvent.setup()
    mountProbe()
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ada@example.com'))
    await user.click(screen.getByText('do-logout'))
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'))
    expect(hasSessionMarker()).toBe(false)
    expect(getAccessToken()).toBeNull()
  })
})

describe('error helpers', () => {
  function axiosErr(status: number, data: unknown): AxiosError {
    const config = { headers: {} } as InternalAxiosRequestConfig
    const response: AxiosResponse = { status, data, statusText: '', headers: {}, config }
    return new AxiosError('x', 'ERR', config, undefined, response)
  }

  it('reads {error:{message}}, string detail, and FastAPI detail arrays', () => {
    expect(getErrorMessage(axiosErr(409, { error: { message: 'Email taken' } }), 'fb')).toBe('Email taken')
    expect(getErrorMessage(axiosErr(400, { detail: 'plain detail' }), 'fb')).toBe('plain detail')
    expect(getErrorMessage(axiosErr(422, { detail: [{ msg: 'bad field' }] }), 'fb')).toBe('bad field')
    expect(getErrorMessage(axiosErr(500, {}), 'fallback text')).toBe('fallback text')
  })

  it('reports a network error for axios errors without a response, fallback for non-axios', () => {
    expect(getErrorMessage(new AxiosError('Network Error'), 'fb')).toMatch(/cannot reach the server/i)
    expect(getErrorMessage(new Error('boom'), 'fb')).toBe('fb')
  })

  it('getErrorStatus returns the HTTP status or null', () => {
    expect(getErrorStatus(axiosErr(409, {}))).toBe(409)
    expect(getErrorStatus(new AxiosError('Network Error'))).toBeNull()
    expect(getErrorStatus('nope')).toBeNull()
  })
})

describe('ProtectedRoute', () => {
  it('shows an accessible loading status while the session is being validated', () => {
    renderWithProviders(
      <ProtectedRoute>
        <p>secret</p>
      </ProtectedRoute>,
      { auth: { isLoading: true } },
    )
    expect(screen.getByRole('status')).toHaveTextContent('Loading your session')
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
  })

  it('renders children for a logged-in user', () => {
    renderWithProviders(
      <ProtectedRoute>
        <p>secret</p>
      </ProtectedRoute>,
      { auth: { user: makeUser() } },
    )
    expect(screen.getByText('secret')).toBeInTheDocument()
  })

  it('redirects anonymous visitors to /login, passing the original location in state', () => {
    function LoginSpy() {
      const location = useLocation()
      const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from
      return <p data-testid="from">{from ? `${from.pathname}${from.search}` : 'no-state'}</p>
    }
    renderWithProviders(
      <ProtectedRoute>
        <p>secret</p>
      </ProtectedRoute>,
      { route: '/forms/7/edit?tab=2', path: '/forms/:id/edit', extraRoutes: [{ path: '/login', element: <LoginSpy /> }] },
    )
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/login')
    expect(screen.getByTestId('from')).toHaveTextContent('/forms/7/edit?tab=2')
  })

  it('full flow with the real provider: bounce to /login, sign in, land back on the original page', async () => {
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json(token)),
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
    )
    const user = userEvent.setup()
    renderWithProviders(
      <ProtectedRoute>
        <p>secret page</p>
      </ProtectedRoute>,
      { auth: 'real', route: '/forms/7/edit?tab=2', path: '/forms/:id/edit', extraRoutes: [{ path: '/login', element: <LoginPage /> }] },
    )
    expect(await screen.findByRole('form', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/login')

    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'a-long-passphrase-123')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('secret page')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/forms/7/edit?tab=2')
  })
})

describe('login / register pages for logged-in users', () => {
  it('LoginPage redirects a logged-in user to /dashboard by default', () => {
    renderWithProviders(<LoginPage />, {
      route: '/login',
      path: '/login',
      auth: { user: makeUser() },
      extraRoutes: [{ path: '/dashboard', element: <p>dashboard here</p> }],
    })
    expect(screen.getByText('dashboard here')).toBeInTheDocument()
  })

  it('LoginPage does not redirect while the session is still loading', () => {
    renderWithProviders(<LoginPage />, { route: '/login', path: '/login', auth: { user: makeUser(), isLoading: true } })
    expect(screen.getByRole('form', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('RegisterPage redirects a logged-in user to /dashboard', () => {
    renderWithProviders(<RegisterPage />, {
      route: '/register',
      path: '/register',
      auth: { user: makeUser() },
      extraRoutes: [{ path: '/dashboard', element: <p>dashboard here</p> }],
    })
    expect(screen.getByText('dashboard here')).toBeInTheDocument()
  })

  it('RegisterPage shows the form to anonymous visitors', () => {
    renderWithProviders(<RegisterPage />, { route: '/register', path: '/register' })
    expect(screen.getByRole('form', { name: 'Create account' })).toBeInTheDocument()
  })
})

describe('AuthCallbackPage', () => {
  const callbackRoutes = [{ path: '/dashboard', element: <p>dashboard here</p> }]
  const SAFE_ERROR = 'This sign-in was not started in this browser. Please try again.'

  function seedPkce(nonce = 'nonce-43', code_verifier = 'verifier-43'): void {
    sessionStorage.setItem(OAUTH_PKCE_KEY, JSON.stringify({ nonce, code_verifier }))
  }

  function renderCallback(search = '?code=abc&state=xyz') {
    window.history.pushState({}, '', `/auth/callback${search}`)
    return renderWithProviders(<AuthCallbackPage />, {
      auth: 'real',
      route: `/auth/callback${search}`,
      path: '/auth/callback',
      extraRoutes: callbackRoutes,
    })
  }

  afterEach(() => {
    window.history.pushState({}, '', '/')
  })

  it('exchanges code+state+nonce+verifier, keeps the access token in memory, sets the marker, loads the user and goes to /dashboard', async () => {
    seedPkce('my-nonce', 'my-verifier')
    let query: URLSearchParams | null = null
    let credentials: string | null = null
    server.use(
      http.get(`${API}/auth/google/callback`, ({ request }) => {
        query = new URL(request.url).searchParams
        credentials = request.credentials
        return HttpResponse.json(token)
      }),
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
    )
    renderCallback()
    expect(screen.getByRole('status')).toHaveTextContent(/completing google sign-in/i)
    expect(await screen.findByText('dashboard here')).toBeInTheDocument()
    const q = query as URLSearchParams | null
    expect(q?.get('code')).toBe('abc')
    expect(q?.get('state')).toBe('xyz')
    expect(q?.get('nonce')).toBe('my-nonce')
    expect(q?.get('code_verifier')).toBe('my-verifier')
    expect(getAccessToken()).toBe('acc-new')
    expect(hasSessionMarker()).toBe(true)
    expect(credentials).toBe('include')
    expectNoSecretsInWebStorage()
  })

  it('consumes the stored PKCE values immediately (single use) and strips code/state from the URL', async () => {
    seedPkce()
    // Hold the exchange open so the state is observed mid-flight, not after completion.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.get(`${API}/auth/google/callback`, async () => {
        await gate
        return HttpResponse.json(token)
      }),
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
    )
    renderCallback('?code=abc&state=xyz&keep=1')
    await waitFor(() => expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull())
    expect(window.location.search).toBe('?keep=1')
    release()
    expect(await screen.findByText('dashboard here')).toBeInTheDocument()
  })

  it('without stored PKCE values (other browser/tab) shows the safe error and never calls the API', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/auth/google/callback`, () => {
        calls += 1
        return HttpResponse.json(token)
      }),
    )
    renderCallback()
    expect(await screen.findByRole('alert')).toHaveTextContent(SAFE_ERROR)
    expect(screen.getByRole('link', { name: /back to sign in/i })).toHaveAttribute('href', '/login')
    expect(calls).toBe(0)
    expect(getAccessToken()).toBeNull()
  })

  it('treats malformed stored PKCE data like missing data', async () => {
    sessionStorage.setItem(OAUTH_PKCE_KEY, '{not json')
    renderCallback()
    expect(await screen.findByRole('alert')).toHaveTextContent(SAFE_ERROR)
    expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull()
  })

  it('shows the same safe error on a backend 400 invalid_state, without echoing code/state', async () => {
    seedPkce()
    server.use(
      http.get(`${API}/auth/google/callback`, () =>
        HttpResponse.json({ error: { code: 'invalid_state', message: 'state mismatch abc xyz' } }, { status: 400 }),
      ),
    )
    renderCallback()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(SAFE_ERROR)
    expect(alert).not.toHaveTextContent('abc')
    expect(alert).not.toHaveTextContent('xyz')
    expect(screen.getByRole('link', { name: /back to sign in/i })).toHaveAttribute('href', '/login')
  })

  it('shows the server message for other exchange failures, with a way back to sign in', async () => {
    seedPkce()
    server.use(
      http.get(`${API}/auth/google/callback`, () =>
        HttpResponse.json({ error: { code: 'google_unavailable', message: 'Google is down' } }, { status: 502 }),
      ),
    )
    renderCallback()
    expect(await screen.findByRole('alert')).toHaveTextContent('Google is down')
    expect(screen.getByRole('link', { name: /back to sign in/i })).toHaveAttribute('href', '/login')
  })

  it('reports a denied Google consent (error param) without calling the API', () => {
    seedPkce()
    renderCallback('?error=access_denied')
    expect(screen.getByRole('alert')).toHaveTextContent(/cancelled or denied/i)
    expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull()
  })

  it('reports missing code/state', () => {
    renderCallback('?code=abc')
    expect(screen.getByRole('alert')).toHaveTextContent(/missing required information/i)
  })
})

describe('ProfilePage', () => {
  it('renders nothing without a user', () => {
    const { container } = renderWithProviders(<ProfilePage />)
    expect(container.querySelector('main')).toBeNull()
  })

  it('shows name, email, role, member-since date and initials when there is no avatar', () => {
    renderWithProviders(<ProfilePage />, { auth: { user: makeUser({ role: 'admin' }) } })
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    expect(screen.getByText('admin')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Avatar initials' })).toHaveTextContent('AL')
    expect(screen.getByText(/2024/)).toBeInTheDocument()
  })

  it('derives initials from the email when the user has no name, and shows an avatar image when set', () => {
    const { unmount } = renderWithProviders(<ProfilePage />, {
      auth: { user: makeUser({ full_name: null, email: 'zed@corp.io' }) },
    })
    expect(screen.getByText('Unnamed user')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Avatar initials' })).toHaveTextContent('ZC')
    unmount()

    renderWithProviders(<ProfilePage />, { auth: { user: makeUser({ avatar_url: 'https://img.test/a.png' }) } })
    expect(screen.getByRole('img', { name: 'Ada Lovelace avatar' })).toHaveAttribute('src', 'https://img.test/a.png')
  })

  it('shows a dash for an unparseable created_at', () => {
    renderWithProviders(<ProfilePage />, { auth: { user: makeUser({ created_at: 'not-a-date' }) } })
    expect(screen.getByText('-')).toBeInTheDocument()
  })

  it('logs out and navigates to /login', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<ProfilePage />, {
      route: '/profile',
      path: '/profile',
      auth: { user: makeUser() },
      extraRoutes: [{ path: '/login', element: <p>login page</p> }],
    })
    await user.click(screen.getByRole('button', { name: 'Log out' }))
    expect(authValue?.logout).toHaveBeenCalledOnce()
    expect(await screen.findByText('login page')).toBeInTheDocument()
  })
})
