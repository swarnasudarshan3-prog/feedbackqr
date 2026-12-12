import { http, HttpResponse } from 'msw'
import api, { isTransientAuthFailure, refreshSession } from '@/services/api'
import {
  SESSION_MARKER_KEY,
  clearAccessToken,
  clearSessionMarker,
  endLocalSession,
  ensureSessionMarker,
  getAccessToken,
  hasSessionMarker,
  markSessionStarted,
  purgeLegacyTokens,
  setAccessToken,
} from '@/lib/tokenStore'
import { API as base, server } from './server'
import { seedSession, stubLocation } from './fixtures'

let refreshCalls = 0

const ROTATED = { error: { code: 'refresh_token_rotated', message: 'rotated' } }
const INVALID = { error: { code: 'invalid_token', message: 'invalid' } }
const newToken = { access_token: 'new-access', token_type: 'bearer' }

beforeEach(() => {
  refreshCalls = 0
  server.use(
    http.get(`${base}/auth/me`, ({ request }) => {
      if (request.headers.get('authorization') === 'Bearer new-access') {
        return HttpResponse.json({ id: 1 })
      }
      return new HttpResponse(null, { status: 401 })
    }),
    http.post(`${base}/auth/refresh`, () => {
      refreshCalls += 1
      return HttpResponse.json(newToken)
    }),
  )
})

describe('token store', () => {
  it('keeps the access token in memory only (never in web storage)', () => {
    setAccessToken('a')
    expect(getAccessToken()).toBe('a')
    expect(JSON.stringify({ ...localStorage })).not.toContain('"a"')
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    clearAccessToken()
    expect(getAccessToken()).toBeNull()
  })

  it('marker helpers: set once, rewrite on login, clear; endLocalSession leaves other keys alone', () => {
    expect(hasSessionMarker()).toBe(false)
    ensureSessionMarker()
    const first = localStorage.getItem(SESSION_MARKER_KEY)
    expect(first).not.toBeNull()
    localStorage.setItem(SESSION_MARKER_KEY, 'fixed')
    ensureSessionMarker() // does not rewrite an existing marker
    expect(localStorage.getItem(SESSION_MARKER_KEY)).toBe('fixed')
    markSessionStarted()
    expect(localStorage.getItem(SESSION_MARKER_KEY)).not.toBe('fixed')

    localStorage.setItem('theme', 'dark')
    setAccessToken('a')
    endLocalSession()
    expect(getAccessToken()).toBeNull()
    expect(hasSessionMarker()).toBe(false)
    expect(localStorage.getItem('theme')).toBe('dark')
    clearSessionMarker()
  })

  it('purgeLegacyTokens removes the keys the old implementation used, and only those', () => {
    localStorage.setItem('access_token', 'old-a')
    localStorage.setItem('refresh_token', 'old-r')
    localStorage.setItem('theme', 'dark')
    purgeLegacyTokens()
    expect(localStorage.getItem('access_token')).toBeNull()
    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  it('tolerates unavailable storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(hasSessionMarker()).toBe(false)
    expect(() => {
      ensureSessionMarker()
      markSessionStarted()
      clearSessionMarker()
      purgeLegacyTokens()
    }).not.toThrow()
    spy.mockRestore()
    setSpy.mockRestore()
    removeSpy.mockRestore()
  })
})

describe('api client', () => {
  it('attaches the in-memory bearer token and sends credentials', async () => {
    let header: string | null = null
    let credentials: string | null = null
    server.use(
      http.get(`${base}/ping`, ({ request }) => {
        header = request.headers.get('authorization')
        credentials = request.credentials
        return HttpResponse.json({ ok: true })
      }),
    )
    setAccessToken('tok')
    await api.get('/ping')
    expect(header).toBe('Bearer tok')
    expect(credentials).toBe('include')
  })

  it('sends no Authorization header when logged out', async () => {
    let header: string | null = 'unset'
    server.use(
      http.get(`${base}/ping`, ({ request }) => {
        header = request.headers.get('authorization')
        return HttpResponse.json({ ok: true })
      }),
    )
    await api.get('/ping')
    expect(header).toBeNull()
  })

  it('refreshes with no body, the CSRF header and credentials; stores nothing token-like in web storage', async () => {
    let body: string | null = 'unset'
    let csrf: string | null = null
    let credentials: string | null = null
    server.use(
      http.post(`${base}/auth/refresh`, async ({ request }) => {
        body = await request.text()
        csrf = request.headers.get('x-requested-with')
        credentials = request.credentials
        return HttpResponse.json(newToken)
      }),
    )
    seedSession('old-access')
    const res = await api.get('/auth/me')
    expect(res.status).toBe(200)
    expect(body).toBe('')
    expect(csrf).toBe('FeedbackQR')
    expect(credentials).toBe('include')
    expect(getAccessToken()).toBe('new-access')
    // nothing secret in web storage: only the non-secret marker
    expect(Object.keys({ ...localStorage })).toEqual([SESSION_MARKER_KEY])
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/access|refresh|token/i)
  })

  it('refreshes once for concurrent 401s and retries both requests', async () => {
    seedSession('old-access')
    const [a, b] = await Promise.all([api.get('/auth/me'), api.get('/auth/me')])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(refreshCalls).toBe(1)
    expect(getAccessToken()).toBe('new-access')
  })

  it('shares one refresh across three simultaneous 401s and allows a later refresh', async () => {
    seedSession('old-access')
    await Promise.all([api.get('/auth/me'), api.get('/auth/me'), api.get('/auth/me')])
    expect(refreshCalls).toBe(1)

    // The in-flight promise is cleared afterwards, so a new expiry triggers a new refresh.
    setAccessToken('stale-again')
    await api.get('/auth/me')
    expect(refreshCalls).toBe(2)
  })

  it('refreshSession is single-flight when called directly', async () => {
    const [a, b] = await Promise.all([refreshSession(), refreshSession()])
    expect(a).toBe('new-access')
    expect(b).toBe('new-access')
    expect(refreshCalls).toBe(1)
    expect(hasSessionMarker()).toBe(true)
  })

  it('does not retry a request more than once (no refresh loop)', async () => {
    let calls = 0
    server.use(
      http.get(`${base}/always-401`, () => {
        calls += 1
        return new HttpResponse(null, { status: 401 })
      }),
    )
    seedSession('old-access')
    await expect(api.get('/always-401')).rejects.toMatchObject({ response: { status: 401 } })
    expect(calls).toBe(2) // original + exactly one retry
    expect(refreshCalls).toBe(1)
  })

  it('passes non-401 errors straight through without refreshing', async () => {
    server.use(http.get(`${base}/boom`, () => new HttpResponse(null, { status: 500 })))
    seedSession()
    await expect(api.get('/boom')).rejects.toMatchObject({ response: { status: 500 } })
    expect(refreshCalls).toBe(0)
  })

  it('clears the memory token and the marker (nothing else) when refresh is rejected', async () => {
    server.use(http.post(`${base}/auth/refresh`, () => new HttpResponse(null, { status: 401 })))
    stubLocation('/dashboard')
    seedSession('old-access')
    localStorage.setItem('theme', 'dark')
    await expect(api.get('/auth/me')).rejects.toBeDefined()
    expect(getAccessToken()).toBeNull()
    expect(hasSessionMarker()).toBe(false)
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  it('an invalid_token refresh answer ends the session and redirects', async () => {
    server.use(http.post(`${base}/auth/refresh`, () => HttpResponse.json(INVALID, { status: 401 })))
    const { assign } = stubLocation('/dashboard')
    seedSession('old-access')
    await expect(api.get('/auth/me')).rejects.toBeDefined()
    expect(hasSessionMarker()).toBe(false)
    expect(assign).toHaveBeenCalledExactlyOnceWith('/login')
  })
})

describe('redirect on failed refresh', () => {
  async function failRefreshFrom(pathname: string) {
    server.use(http.post(`${base}/auth/refresh`, () => new HttpResponse(null, { status: 401 })))
    const { assign } = stubLocation(pathname)
    seedSession('old-access')
    await expect(api.get('/auth/me')).rejects.toBeDefined()
    return assign
  }

  it('redirects to /login from a protected path', async () => {
    const assign = await failRefreshFrom('/forms/7/edit')
    expect(assign).toHaveBeenCalledExactlyOnceWith('/login')
  })

  it.each(['/f/my-slug', '/login', '/register', '/auth/callback'])(
    'does NOT redirect from the public path %s',
    async (path) => {
      const assign = await failRefreshFrom(path)
      expect(assign).not.toHaveBeenCalled()
      // the stale session is still gone
      expect(getAccessToken()).toBeNull()
      expect(hasSessionMarker()).toBe(false)
    },
  )
})

describe('refresh robustness', () => {
  describe('transient refresh failures do not log the user out', () => {
    it.each([
      ['a network error', () => HttpResponse.error()],
      ['a 500', () => new HttpResponse(null, { status: 500 })],
      ['a 503', () => new HttpResponse(null, { status: 503 })],
      ['a 403 csrf_failed', () => HttpResponse.json({ error: { code: 'csrf_failed', message: 'x' } }, { status: 403 })],
    ])('keeps the session, does not redirect, and rejects the original request on %s', async (_name, respond) => {
      server.use(http.post(`${base}/auth/refresh`, respond))
      const { assign } = stubLocation('/dashboard')
      seedSession('old-access')
      await expect(api.get('/auth/me')).rejects.toMatchObject({ response: { status: 401 } })
      expect(getAccessToken()).toBe('old-access')
      expect(hasSessionMarker()).toBe(true)
      expect(assign).not.toHaveBeenCalled()
    })

    it('marks the rejected error as transient so callers can tell it apart', async () => {
      server.use(http.post(`${base}/auth/refresh`, () => new HttpResponse(null, { status: 502 })))
      seedSession('old-access')
      const err = await api.get('/auth/me').catch((e: unknown) => e)
      expect(isTransientAuthFailure(err)).toBe(true)
      expect(isTransientAuthFailure(new Error('x'))).toBe(false)
      expect(isTransientAuthFailure(null)).toBe(false)
    })

    it('a later request can still refresh once the server recovers', async () => {
      let up = false
      server.use(
        http.post(`${base}/auth/refresh`, () => {
          refreshCalls += 1
          return up ? HttpResponse.json(newToken) : new HttpResponse(null, { status: 503 })
        }),
      )
      stubLocation('/dashboard')
      seedSession('old-access')
      await expect(api.get('/auth/me')).rejects.toBeDefined()
      up = true
      const res = await api.get('/auth/me')
      expect(res.status).toBe(200)
      expect(getAccessToken()).toBe('new-access')
    })
  })

  describe('400/401 from refresh still ends the session', () => {
    it.each([400, 401])('clears the session and redirects on %i', async (status) => {
      server.use(http.post(`${base}/auth/refresh`, () => new HttpResponse(null, { status })))
      const { assign } = stubLocation('/dashboard')
      seedSession('old-access')
      await expect(api.get('/auth/me')).rejects.toBeDefined()
      expect(getAccessToken()).toBeNull()
      expect(hasSessionMarker()).toBe(false)
      expect(assign).toHaveBeenCalledExactlyOnceWith('/login')
    })
  })

  describe('refresh_token_rotated (another tab/request just rotated the cookie)', () => {
    it('waits ~300 ms, retries the refresh ONCE, and keeps the session when the retry works', async () => {
      const times: number[] = []
      server.use(
        http.post(`${base}/auth/refresh`, () => {
          times.push(Date.now())
          if (times.length === 1) return HttpResponse.json(ROTATED, { status: 401 })
          return HttpResponse.json(newToken)
        }),
      )
      const { assign } = stubLocation('/dashboard')
      seedSession('old-access')
      const res = await api.get('/auth/me')
      expect(res.status).toBe(200)
      expect(times).toHaveLength(2)
      expect(times[1] - times[0]).toBeGreaterThanOrEqual(250)
      expect(hasSessionMarker()).toBe(true)
      expect(assign).not.toHaveBeenCalled()
    })

    it('gives up after a single retry: a second rotated answer ends the session (no loop)', async () => {
      let calls = 0
      server.use(
        http.post(`${base}/auth/refresh`, () => {
          calls += 1
          return HttpResponse.json(ROTATED, { status: 401 })
        }),
      )
      const { assign } = stubLocation('/dashboard')
      seedSession('old-access')
      await expect(api.get('/auth/me')).rejects.toBeDefined()
      expect(calls).toBe(2)
      expect(hasSessionMarker()).toBe(false)
      expect(assign).toHaveBeenCalledExactlyOnceWith('/login')
    })

    it('an invalid_token on the retry ends the session', async () => {
      let calls = 0
      server.use(
        http.post(`${base}/auth/refresh`, () => {
          calls += 1
          return calls === 1
            ? HttpResponse.json(ROTATED, { status: 401 })
            : HttpResponse.json(INVALID, { status: 401 })
        }),
      )
      stubLocation('/dashboard')
      seedSession('old-access')
      await expect(api.get('/auth/me')).rejects.toBeDefined()
      expect(calls).toBe(2)
      expect(getAccessToken()).toBeNull()
    })

    it('a transient failure on the retry keeps the session', async () => {
      let calls = 0
      server.use(
        http.post(`${base}/auth/refresh`, () => {
          calls += 1
          return calls === 1
            ? HttpResponse.json(ROTATED, { status: 401 })
            : new HttpResponse(null, { status: 503 })
        }),
      )
      const { assign } = stubLocation('/dashboard')
      seedSession('old-access')
      await expect(api.get('/auth/me')).rejects.toBeDefined()
      expect(calls).toBe(2)
      expect(hasSessionMarker()).toBe(true)
      expect(getAccessToken()).toBe('old-access')
      expect(assign).not.toHaveBeenCalled()
    })

    it('keeps the single-flight: concurrent 401s share one refresh even when it needs the rotation retry', async () => {
      let calls = 0
      server.use(
        http.post(`${base}/auth/refresh`, () => {
          calls += 1
          return calls === 1 ? HttpResponse.json(ROTATED, { status: 401 }) : HttpResponse.json(newToken)
        }),
      )
      stubLocation('/dashboard')
      seedSession('old-access')
      const [a, b, c] = await Promise.all([api.get('/auth/me'), api.get('/auth/me'), api.get('/auth/me')])
      expect([a.status, b.status, c.status]).toEqual([200, 200, 200])
      expect(calls).toBe(2) // one refresh shared by all three + its single rotation retry
    })
  })

  it('retries with the already-replaced in-memory token (no extra refresh) when the 401 comes from a stale token', async () => {
    const seen: (string | null)[] = []
    server.use(
      http.get(`${base}/swap`, ({ request }) => {
        const auth = request.headers.get('authorization')
        seen.push(auth)
        if (auth === 'Bearer old-access') {
          // another request/tab refreshed while this one was in flight
          setAccessToken('fresh-access')
          return new HttpResponse(null, { status: 401 })
        }
        return HttpResponse.json({ ok: true })
      }),
    )
    seedSession('old-access')
    const res = await api.get('/swap')
    expect(res.status).toBe(200)
    expect(seen).toEqual(['Bearer old-access', 'Bearer fresh-access'])
    expect(refreshCalls).toBe(0)
  })
})
