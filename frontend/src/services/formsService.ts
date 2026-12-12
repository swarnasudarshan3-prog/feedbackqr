import axios from 'axios'
import api from '@/services/api'
import type {
  FormIn,
  FormOut,
  FormStatus,
  ListFormsParams,
  Paginated,
  QrFormat,
} from '@/types/forms'

export async function listForms(params: ListFormsParams): Promise<Paginated<FormOut>> {
  const { data } = await api.get<Paginated<FormOut>>('/forms', {
    params: { page: params.page, page_size: params.pageSize, status: params.status },
  })
  return data
}

export async function getForm(id: number): Promise<FormOut> {
  const { data } = await api.get<FormOut>(`/forms/${id}`)
  return data
}

export async function createForm(payload: FormIn): Promise<FormOut> {
  const { data } = await api.post<FormOut>('/forms', payload)
  return data
}

export async function updateForm(id: number, payload: FormIn): Promise<FormOut> {
  const { data } = await api.put<FormOut>(`/forms/${id}`, payload)
  return data
}

export async function deleteForm(id: number): Promise<void> {
  await api.delete(`/forms/${id}`)
}

export async function updateFormStatus(id: number, status: FormStatus): Promise<FormOut> {
  const { data } = await api.patch<FormOut>(`/forms/${id}/status`, { status })
  return data
}

/** The QR endpoint needs the auth header, so fetch it as a blob instead of using an <img src>. */
export async function fetchFormQr(id: number, format: QrFormat, size: number): Promise<Blob> {
  try {
    const { data } = await api.get<Blob>(`/forms/${id}/qr`, {
      params: { format, size },
      responseType: 'blob',
    })
    return data
  } catch (err) {
    throw await parseBlobError(err)
  }
}

/** With responseType 'blob' an error body is a Blob; turn it back into the JSON error envelope. */
async function parseBlobError(err: unknown): Promise<unknown> {
  if (!axios.isAxiosError(err) || !(err.response?.data instanceof Blob)) return err
  try {
    const parsed: unknown = JSON.parse(await err.response.data.text())
    err.response.data = parsed
  } catch {
    // Not JSON (or unreadable): keep the original error and let the helper use its fallback.
  }
  return err
}

export function publicFormUrl(slug: string): string {
  return `${window.location.origin}/f/${slug}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Extracts a human message from {"error":{"code","message"}} (or FastAPI 422 detail). */
export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (axios.isAxiosError(err)) {
    const data: unknown = err.response?.data
    if (isRecord(data)) {
      const apiError = data.error
      if (isRecord(apiError) && typeof apiError.message === 'string') return apiError.message
      const detail = data.detail
      if (typeof detail === 'string') return detail
      if (Array.isArray(detail)) {
        const messages = detail
          .map((d: unknown) => (isRecord(d) && typeof d.msg === 'string' ? d.msg : null))
          .filter((m): m is string => m !== null)
        if (messages.length > 0) return messages.join('; ')
      }
    }
    if (!err.response) return 'Cannot reach the server. Check your connection.'
    return fallback
  }
  return err instanceof Error ? err.message : fallback
}
