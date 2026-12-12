import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import {
  fetchFormAnalytics,
  fetchFormSummary,
  fetchOverview,
} from '@/services/analyticsService'
import type { AnalyticsDays, FormAnalytics, FormSummary, Overview } from '@/types/analytics'

export function useOverview(): UseQueryResult<Overview> {
  return useQuery({ queryKey: ['analytics', 'overview'], queryFn: fetchOverview })
}

export function useFormAnalytics(
  formId: number,
  days: AnalyticsDays,
): UseQueryResult<FormAnalytics> {
  return useQuery({
    queryKey: ['analytics', 'form', formId, days],
    queryFn: () => fetchFormAnalytics(formId, days),
    enabled: Number.isInteger(formId) && formId > 0,
  })
}

export function useFormSummary(formId: number): UseQueryResult<FormSummary> {
  return useQuery({
    queryKey: ['forms', formId, 'summary'],
    queryFn: () => fetchFormSummary(formId),
    enabled: Number.isInteger(formId) && formId > 0,
  })
}
