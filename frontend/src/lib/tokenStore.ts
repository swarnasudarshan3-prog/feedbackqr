/**
 * Session state kept out of web storage.
 *
 * - The access token lives ONLY in this module's memory (gone on reload, never readable from
 *   localStorage/sessionStorage by injected scripts).
 * - The refresh token is an httpOnly cookie managed by the server; JavaScript never sees it.
 * - A NON-SECRET marker in localStorage says "this browser has a session", so a fresh page load
 *   knows whether a silent refresh is worth trying, and other tabs can follow login/logout.
 */

export const SESSION_MARKER_KEY = 'fqr_session'

/** Keys the previous implementation used to store tokens in localStorage. */
export const LEGACY_TOKEN_KEYS: readonly string[] = ['access_token', 'refresh_token']

let accessToken: string | null = null

export function getAccessToken(): string | null {
  return accessToken
}

export function setAccessToken(token: string): void {
  accessToken = token
}

export function clearAccessToken(): void {
  accessToken = null
}

export function hasSessionMarker(): boolean {
  try {
    return localStorage.getItem(SESSION_MARKER_KEY) !== null
  } catch {
    return false
  }
}

/** Sets the marker only when absent so a plain token rotation never fires a `storage` event. */
export function ensureSessionMarker(): void {
  try {
    if (localStorage.getItem(SESSION_MARKER_KEY) === null) {
      localStorage.setItem(SESSION_MARKER_KEY, String(Date.now()))
    }
  } catch {
    // Storage unavailable (private mode): the session still works for this page load.
  }
}

/** A fresh login always rewrites the marker so other (anonymous) tabs notice the change. */
export function markSessionStarted(): void {
  try {
    localStorage.setItem(SESSION_MARKER_KEY, String(Date.now()))
  } catch {
    // see ensureSessionMarker
  }
}

export function clearSessionMarker(): void {
  try {
    localStorage.removeItem(SESSION_MARKER_KEY)
  } catch {
    // see ensureSessionMarker
  }
}

/** Ends the local session: forgets the in-memory token and the marker. Other keys are untouched. */
export function endLocalSession(): void {
  clearAccessToken()
  clearSessionMarker()
}

/** Deletes tokens a previous version of the app left in localStorage. */
export function purgeLegacyTokens(): void {
  try {
    for (const key of LEGACY_TOKEN_KEYS) localStorage.removeItem(key)
  } catch {
    // nothing to purge if storage is unavailable
  }
}
