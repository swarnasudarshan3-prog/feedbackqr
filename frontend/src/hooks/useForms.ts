import { useEffect, useState } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  createForm,
  deleteForm,
  fetchFormQr,
  getForm,
  listForms,
  updateForm,
  updateFormStatus,
} from '@/services/formsService'
import type {
  FormIn,
  FormOut,
  FormStatus,
  ListFormsParams,
  Paginated,
  QrFormat,
} from '@/types/forms'

const FORMS_KEY = ['forms'] as const

export function useFormsList(params: ListFormsParams): UseQueryResult<Paginated<FormOut>> {
  return useQuery({
    queryKey: [...FORMS_KEY, 'list', params.page, params.pageSize, params.status ?? 'all'],
    queryFn: () => listForms(params),
    placeholderData: keepPreviousData,
  })
}

export function useFormDetail(id: number | undefined): UseQueryResult<FormOut> {
  return useQuery({
    queryKey: [...FORMS_KEY, 'detail', id],
    queryFn: () => getForm(id as number),
    enabled: id !== undefined && Number.isFinite(id),
  })
}

export function useCreateForm(): UseMutationResult<FormOut, unknown, FormIn> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: FormIn) => createForm(payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: FORMS_KEY }),
  })
}

export function useUpdateForm(): UseMutationResult<
  FormOut,
  unknown,
  { id: number; payload: FormIn }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: FormIn }) => updateForm(id, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: FORMS_KEY }),
  })
}

export function useDeleteForm(): UseMutationResult<void, unknown, number> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => deleteForm(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: FORMS_KEY }),
  })
}

export function useUpdateFormStatus(): UseMutationResult<
  FormOut,
  unknown,
  { id: number; status: FormStatus }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: FormStatus }) =>
      updateFormStatus(id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: FORMS_KEY }),
  })
}

interface QrResult {
  key: string
  url: string | null
  error: unknown
}

interface QrImageState {
  url: string | null
  isLoading: boolean
  error: unknown
}

/**
 * Fetches the QR as a blob (auth header required) and exposes an object URL.
 * The URL is revoked on cleanup / when the parameters change.
 */
export function useQrImage(
  id: number | undefined,
  format: QrFormat,
  size: number,
  enabled = true,
): QrImageState {
  const [result, setResult] = useState<QrResult | null>(null)
  const key = `${id ?? ''}|${format}|${size}`
  const active = enabled && id !== undefined && Number.isFinite(id)

  useEffect(() => {
    if (!active || id === undefined) return
    let cancelled = false
    let objectUrl: string | null = null
    fetchFormQr(id, format, size)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setResult({ key, url: objectUrl, error: null })
      })
      .catch((error: unknown) => {
        if (!cancelled) setResult({ key, url: null, error })
      })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [active, id, format, size, key])

  const current = result?.key === key ? result : null
  return {
    url: active ? (current?.url ?? null) : null,
    isLoading: active && current === null,
    error: active ? (current?.error ?? null) : null,
  }
}
