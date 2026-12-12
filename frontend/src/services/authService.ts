import axios, { isAxiosError } from 'axios'
import api, { CSRF_HEADERS } from '@/services/api'
import { endLocalSession, markSessionStarted, setAccessToken } from '@/lib/tokenStore'
import type {
  ForgotPasswordPayload,
  ForgotPasswordResponse,
  GoogleAuthUrl,
  GoogleCallbackParams,
  RegisterPayload,
  ResetPasswordPayload,
  Token,
  User,
} from '@/types/auth'

import { API_BASE_URL } from '@/lib/apiBase'

/**
 * Client without the refresh/redirect interceptors, so a 401 from bad credentials
 * surfaces as the real error instead of triggering a token refresh attempt. It sends
 * credentials so the server can set / clear the httpOnly refresh cookie.
 */
const publicApi = axios.create({ baseURL: API_BASE_URL, withCredentials: true })

interface ApiErrorEnvelope {
  error?: { code?: string; message?: string }
  detail?: string | { msg: string }[]
}

/** Extracts a user-facing message from the backend error shape {"error": {"code","message"}}. */
export function getErrorMessage(err: unknown, fallback: string): string {
  if (isAxiosError<ApiErrorEnvelope>(err)) {
    if (!err.response) return 'Cannot reach the server. Check your connection and try again.'
    const data = err.response.data
    if (data?.error?.message) return data.error.message
    if (typeof data?.detail === 'string') return data.detail
    if (Array.isArray(data?.detail) && data.detail[0]?.msg) return data.detail[0].msg
  }
  return fallback
}

interface FieldIssue {
  loc?: (string | number)[]
  msg?: string
}

/**
 * Message the server attached to one body field of a 422 (FastAPI `detail` array with a `loc`
 * naming the field), or null when the error is not about that field.
 */
export function getFieldErrorMessage(err: unknown, field: string): string | null {
  if (!isAxiosError<{ detail?: unknown }>(err) || err.response?.status !== 422) return null
  const detail = err.response.data?.detail
  if (!Array.isArray(detail)) return null
  const issue = (detail as FieldIssue[]).find((d) => d.loc?.includes(field) && d.msg)
  return issue?.msg ?? null
}

export function getErrorStatus(err: unknown): number | null {
  return isAxiosError(err) && err.response ? err.response.status : null
}

export async function loginRequest(email: string, password: string): Promise<Token> {
  const form = new FormData()
  form.append('username', email)
  form.append('password', password)
  const { data } = await publicApi.post<Token>('/auth/login', form)
  return data
}

export async function registerRequest(payload: RegisterPayload): Promise<User> {
  const { data } = await publicApi.post<User>('/auth/register', payload)
  return data
}

/**
 * Always resolves on 202, whether or not the account exists. Uses `publicApi` (no refresh
 * interceptor, no Authorization header) so a 429 or any error surfaces as-is.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const payload: ForgotPasswordPayload = { email }
  await publicApi.post<ForgotPasswordResponse>('/auth/forgot-password', payload)
}

/** 204 on success. 400 `invalid_reset_token` when the token is invalid, expired or already used. */
export async function resetPassword(token: string, password: string): Promise<void> {
  const payload: ResetPasswordPayload = { token, password }
  await publicApi.post('/auth/reset-password', payload)
}

export async function fetchCurrentUser(): Promise<User> {
  const { data } = await api.get<User>('/auth/me')
  return data
}

export async function fetchGoogleAuthUrl(nonce: string, codeChallenge: string): Promise<string> {
  const { data } = await publicApi.get<GoogleAuthUrl>('/auth/google', {
    params: { nonce, code_challenge: codeChallenge },
  })
  return data.url
}

export async function exchangeGoogleCode(params: GoogleCallbackParams): Promise<Token> {
  const { data } = await publicApi.get<Token>('/auth/google/callback', { params })
  return data
}

/** Machine-readable error code from the backend envelope, or null. */
export function getErrorCode(err: unknown): string | null {
  if (isAxiosError<ApiErrorEnvelope>(err)) return err.response?.data?.error?.code ?? null
  return null
}

/**
 * Best-effort server-side revoke (no body: the httpOnly cookie identifies the session), then
 * always clears the in-memory token and the session marker.
 */
export async function logoutRequest(): Promise<void> {
  try {
    await publicApi.post('/auth/logout', undefined, { headers: CSRF_HEADERS })
  } catch {
    // Revocation is best effort; the user is logged out locally regardless.
  } finally {
    endLocalSession()
  }
}

/** Starts the local session for a successful login / Google callback response. */
export function startSession(token: Token): void {
  setAccessToken(token.access_token)
  markSessionStarted()
}
