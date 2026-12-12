import axios, { AxiosError, type AxiosInstance } from 'axios'
import type { PublicForm, SubmitRequest, SubmitResponse } from '@/types/reviews'
import { API_BASE_URL } from '@/lib/apiBase'

// Plain axios instance: no auth header and no token-refresh/redirect interceptors,
// so a 401 can never bounce a customer to the login page.
const publicApi: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
})

export type PublicErrorKind = 'not_found' | 'closed' | 'rate_limited' | 'validation' | 'network' | 'unknown'

export class PublicApiError extends Error {
  readonly kind: PublicErrorKind
  constructor(kind: PublicErrorKind, message: string) {
    super(message)
    this.name = 'PublicApiError'
    this.kind = kind
  }
}

function detailMessage(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const body = data as { error?: { message?: unknown }; detail?: unknown }
  if (typeof body.error?.message === 'string') return body.error.message
  if (typeof body.detail === 'string') return body.detail
  return null
}

export function toPublicError(err: unknown): PublicApiError {
  if (err instanceof PublicApiError) return err
  if (err instanceof AxiosError) {
    const status = err.response?.status
    const msg = detailMessage(err.response?.data)
    if (!err.response) return new PublicApiError('network', 'Could not reach the server.')
    if (status === 404) return new PublicApiError('not_found', msg ?? 'Form not found')
    if (status === 410) return new PublicApiError('closed', msg ?? 'This form is no longer accepting responses')
    if (status === 429) return new PublicApiError('rate_limited', 'Too many submissions. Please wait a minute and try again.')
    if (status === 422) return new PublicApiError('validation', msg ?? 'Please check your answers and try again.')
    return new PublicApiError('unknown', msg ?? 'Something went wrong. Please try again.')
  }
  return new PublicApiError('unknown', 'Something went wrong. Please try again.')
}

export async function fetchPublicForm(slug: string, signal?: AbortSignal): Promise<PublicForm> {
  try {
    const { data } = await publicApi.get<PublicForm>(`/public/forms/${encodeURIComponent(slug)}`, { signal })
    return data
  } catch (err) {
    throw toPublicError(err)
  }
}

export async function submitPublicResponse(slug: string, body: SubmitRequest): Promise<SubmitResponse> {
  try {
    const { data } = await publicApi.post<SubmitResponse>(
      `/public/forms/${encodeURIComponent(slug)}/responses`,
      body,
    )
    return data
  } catch (err) {
    throw toPublicError(err)
  }
}
