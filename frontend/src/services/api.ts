import axios, {
  AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios'
import { API_BASE_URL } from '@/lib/apiBase'
import { endLocalSession, ensureSessionMarker, getAccessToken, setAccessToken } from '@/lib/tokenStore'
import type { Token } from '@/types'

/** The server requires this header on /auth/refresh and /auth/logout (CSRF defence for the cookie). */
export const CSRF_HEADER_NAME = 'X-Requested-With'
export const CSRF_HEADER_VALUE = 'FeedbackQR'
export const CSRF_HEADERS: Record<string, string> = { [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE }

type RetriableConfig = InternalAxiosRequestConfig & { _retry?: boolean; _tokenSwapped?: boolean }

// withCredentials: the refresh token is an httpOnly cookie. It is sent automatically on same-origin
// deployments and, for cross-origin dev (vite :5173 -> API :8000), only when this flag is set.
const api: AxiosInstance = axios.create({ baseURL: API_BASE_URL, withCredentials: true })

api.interceptors.request.use((config) => {
  const token = getAccessToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Single in-flight refresh shared by all concurrent 401s (and the startup restore).
let refreshPromise: Promise<string> | null = null

/** Pause before retrying when the backend says the cookie was *just* rotated by another request/tab. */
const ROTATION_SETTLE_MS = 300
const ROTATED_CODE = 'refresh_token_rotated'

/**
 * Failures of the refresh call that are NOT a verdict on the session (network error, 5xx,
 * timeouts, other statuses). The session is kept and the user is not logged out.
 */
const transientFailures = new WeakSet<object>()

export function isTransientAuthFailure(err: unknown): boolean {
  return typeof err === 'object' && err !== null && transientFailures.has(err)
}

interface RefreshErrorBody {
  error?: { code?: string }
}

/** The refresh cookie was refused by the server: only 400/401 count as a rejection. */
function rejectionOf(err: unknown): { code: string | null } | null {
  if (!axios.isAxiosError<RefreshErrorBody>(err)) return null
  const status = err.response?.status
  if (status !== 400 && status !== 401) return null
  return { code: err.response?.data?.error?.code ?? null }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function postRefresh(): Promise<string> {
  // A bare axios call so this request bypasses our interceptors (no loops). No body: the browser
  // attaches the httpOnly cookie.
  const { data } = await axios.post<Token>(`${API_BASE_URL}/auth/refresh`, undefined, {
    withCredentials: true,
    headers: CSRF_HEADERS,
  })
  setAccessToken(data.access_token)
  ensureSessionMarker()
  return data.access_token
}

async function refreshAccessToken(): Promise<string> {
  try {
    return await postRefresh()
  } catch (err) {
    const rejection = rejectionOf(err)
    if (!rejection) {
      transientFailures.add(err as object)
      throw err
    }
    // Another tab/request just rotated the cookie: the browser already holds the new one, so
    // wait a moment and retry exactly once.
    if (rejection.code === ROTATED_CODE) {
      await sleep(ROTATION_SETTLE_MS)
      try {
        return await postRefresh()
      } catch (retryErr) {
        if (rejectionOf(retryErr)) endLocalSession()
        else transientFailures.add(retryErr as object)
        throw retryErr
      }
    }
    endLocalSession()
    throw err
  }
}

/**
 * Exchanges the refresh cookie for a new access token (single-flight). On a 400/401 verdict the
 * local session (memory token + marker) is cleared; transient failures keep it.
 */
export function refreshSession(): Promise<string> {
  refreshPromise ??= refreshAccessToken().finally(() => {
    refreshPromise = null
  })
  return refreshPromise
}

// Pages that must never bounce the visitor to /login (customers on public form links,
// or the auth pages themselves).
const PUBLIC_PATH_PREFIXES = ['/login', '/register', '/forgot-password', '/reset-password', '/auth/callback', '/f/']

function redirectToLogin(): void {
  const path = window.location.pathname
  if (PUBLIC_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) return
  window.location.assign('/login')
}

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as RetriableConfig | undefined
    if (error.response?.status !== 401 || !original || original._retry) {
      return Promise.reject(error)
    }

    // The token this request carried is no longer the in-memory one: another request already
    // refreshed. Retry once with the current token instead of burning another refresh.
    const current = getAccessToken()
    if (current && !original._tokenSwapped && original.headers.Authorization !== `Bearer ${current}`) {
      original._tokenSwapped = true
      original.headers.Authorization = `Bearer ${current}`
      return api(original)
    }
    original._retry = true

    let newToken: string
    try {
      newToken = await refreshSession()
    } catch (refreshError) {
      // A network blip or 5xx says nothing about the session: keep it and just fail this
      // request. Only an explicit rejection (400/401) ends the session (already cleared).
      if (isTransientAuthFailure(refreshError)) {
        transientFailures.add(error)
        return Promise.reject(error)
      }
      redirectToLogin()
      return Promise.reject(refreshError)
    }
    original.headers.Authorization = `Bearer ${newToken}`
    return api(original)
  },
)

export default api
