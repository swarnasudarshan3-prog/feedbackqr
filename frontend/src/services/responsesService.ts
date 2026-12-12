import api from '@/services/api'
import type {
  AnalyzePendingQueued,
  Paginated,
  ResponseOut,
  SentimentFilter,
} from '@/types/reviews'

export interface ListResponsesParams {
  page: number
  pageSize: number
  sentiment?: SentimentFilter
}

export async function listResponses(
  formId: number,
  { page, pageSize, sentiment }: ListResponsesParams,
): Promise<Paginated<ResponseOut>> {
  const { data } = await api.get<Paginated<ResponseOut>>(`/forms/${formId}/responses`, {
    params: { page, page_size: pageSize, ...(sentiment ? { sentiment } : {}) },
  })
  return data
}

export async function deleteResponse(responseId: number): Promise<void> {
  await api.delete(`/responses/${responseId}`)
}

export async function analyzeResponse(responseId: number): Promise<ResponseOut> {
  const { data } = await api.post<ResponseOut>(`/responses/${responseId}/analyze`)
  return data
}

export async function analyzePending(formId: number): Promise<AnalyzePendingQueued> {
  const { data } = await api.post<AnalyzePendingQueued>(`/forms/${formId}/analyze-pending`)
  return data
}

/** Number of responses of this form that have no sentiment yet (cheap: one-item page, reads `total`). */
export async function countUnanalyzed(formId: number): Promise<number> {
  const page = await listResponses(formId, { page: 1, pageSize: 1, sentiment: 'unanalyzed' })
  return page.total
}
