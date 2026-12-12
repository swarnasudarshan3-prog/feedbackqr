import api from '@/services/api'
import type { AnalyticsDays, FormAnalytics, FormSummary, Overview } from '@/types/analytics'

export async function fetchOverview(): Promise<Overview> {
  const { data } = await api.get<Overview>('/analytics/overview')
  return data
}

export async function fetchFormAnalytics(
  formId: number,
  days: AnalyticsDays,
): Promise<FormAnalytics> {
  const { data } = await api.get<FormAnalytics>(`/forms/${formId}/analytics`, {
    params: { days },
  })
  return data
}

/** Reads the form (Forms module endpoint) for its title only. */
export async function fetchFormSummary(formId: number): Promise<FormSummary> {
  const { data } = await api.get<FormSummary>(`/forms/${formId}`)
  return { id: data.id, title: data.title }
}
