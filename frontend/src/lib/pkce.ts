/**
 * Browser-side helpers for the Google OAuth state binding + PKCE flow.
 * A random `nonce` and `code_verifier` are generated before redirecting; only the
 * SHA-256 `code_challenge` (and the nonce) go to the backend up front. The verifier
 * and nonce live in sessionStorage (this tab only) until the callback page consumes them once.
 */

export const OAUTH_PKCE_KEY = 'oauth_pkce'

export interface PkceSession {
  nonce: string
  code_verifier: string
}

export interface PkceChallenge extends PkceSession {
  code_challenge: string
}

/** RFC 4648 section 5 base64url, no padding. */
export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** `byteLength` cryptographically random bytes as base64url (32 bytes -> 43 characters). */
export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64UrlEncode(bytes)
}

/** code_challenge = base64url(SHA-256(code_verifier)) (RFC 7636, method S256). */
export async function computeCodeChallenge(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier))
  return base64UrlEncode(new Uint8Array(digest))
}

export async function createPkceChallenge(): Promise<PkceChallenge> {
  const nonce = randomBase64Url()
  const code_verifier = randomBase64Url()
  return { nonce, code_verifier, code_challenge: await computeCodeChallenge(code_verifier) }
}

export function storePkceSession(session: PkceSession): void {
  sessionStorage.setItem(
    OAUTH_PKCE_KEY,
    JSON.stringify({ nonce: session.nonce, code_verifier: session.code_verifier }),
  )
}

export function clearPkceSession(): void {
  sessionStorage.removeItem(OAUTH_PKCE_KEY)
}

function isPkceSession(value: unknown): value is PkceSession {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.nonce === 'string' && v.nonce !== '' && typeof v.code_verifier === 'string' && v.code_verifier !== ''
}

/** Reads AND removes the stored session (single use). Returns null if absent or malformed. */
export function takePkceSession(): PkceSession | null {
  const raw = sessionStorage.getItem(OAUTH_PKCE_KEY)
  clearPkceSession()
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return isPkceSession(parsed) ? { nonce: parsed.nonce, code_verifier: parsed.code_verifier } : null
  } catch {
    return null
  }
}
