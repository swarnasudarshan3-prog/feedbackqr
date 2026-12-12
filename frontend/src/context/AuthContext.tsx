import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { refreshSession } from '@/services/api'
import {
  fetchCurrentUser,
  loginRequest,
  logoutRequest,
  registerRequest,
  startSession,
} from '@/services/authService'
import {
  SESSION_MARKER_KEY,
  clearAccessToken,
  endLocalSession,
  getAccessToken,
  hasSessionMarker,
  purgeLegacyTokens,
} from '@/lib/tokenStore'
import { AuthContext } from '@/hooks/useAuth'
import type { AuthContextValue, RegisterPayload, Token, User } from '@/types/auth'

/** Silent restore: get an access token from the httpOnly cookie when we have none, then load /me. */
async function restoreSession(): Promise<User> {
  if (getAccessToken() === null) await refreshSession()
  return fetchCurrentUser()
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  // Only "loading" when this browser has a session to restore. No marker means anonymous:
  // no /auth/refresh call (it would be a pointless 401).
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    purgeLegacyTokens() // tokens an older version left in localStorage must not linger
    return hasSessionMarker()
  })

  useEffect(() => {
    if (!hasSessionMarker()) return
    let active = true
    restoreSession()
      .then((u) => {
        if (active) setUser(u)
      })
      .catch(() => {
        // Refresh verdicts (400/401) already cleared the session; a network blip or 5xx keeps
        // the marker so a later attempt can still restore it. Either way we start anonymous.
        if (active) setUser(null)
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  // The marker lives in localStorage, shared by every tab: mirror a login/logout done elsewhere.
  // Token rotation never touches the marker, so it never lands here.
  const userRef = useRef(user)
  useEffect(() => {
    userRef.current = user
  }, [user])

  useEffect(() => {
    let active = true
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea !== null && e.storageArea !== localStorage) return
      if (e.key !== null && e.key !== SESSION_MARKER_KEY) return
      if (!hasSessionMarker()) {
        clearAccessToken()
        setUser(null)
        setIsLoading(false)
        return
      }
      if (userRef.current !== null) return // already signed in here
      restoreSession()
        .then((u) => {
          if (active) {
            setUser(u)
            setIsLoading(false)
          }
        })
        .catch(() => {
          // Leave the state alone; the next navigation / request settles it.
        })
    }
    window.addEventListener('storage', onStorage)
    return () => {
      active = false
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const loginWithToken = useCallback(async (token: Token) => {
    startSession(token)
    try {
      setUser(await fetchCurrentUser())
    } catch (err) {
      endLocalSession()
      throw err
    }
  }, [])

  const login = useCallback(
    async (email: string, password: string) => {
      const token = await loginRequest(email, password)
      await loginWithToken(token)
    },
    [loginWithToken],
  )

  const register = useCallback(
    async (payload: RegisterPayload) => {
      await registerRequest(payload)
      // Contract: register returns UserOut (no tokens), so log in right after.
      await login(payload.email, payload.password)
    },
    [login],
  )

  const logout = useCallback(async () => {
    await logoutRequest()
    setUser(null)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ user, isLoading, login, register, loginWithToken, logout }),
    [user, isLoading, login, register, loginWithToken, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
