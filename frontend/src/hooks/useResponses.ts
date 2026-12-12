import { useCallback, useEffect, useRef, useState } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  analyzePending,
  analyzeResponse,
  countUnanalyzed,
  deleteResponse,
  listResponses,
} from '@/services/responsesService'
import { ANALYSIS_POLL_INTERVAL_MS, ANALYSIS_POLL_MAX_MS } from '@/lib/analysisPolling'
import type { AnalysisPollOutcome, AnalyzePendingQueued, SentimentFilter } from '@/types/reviews'

export const PAGE_SIZE = 20

export const responsesKey = (formId: number) => ['responses', formId] as const

export function useResponses(
  formId: number,
  page: number,
  sentiment: SentimentFilter | undefined,
  /** While true the list refetches on an interval so freshly analyzed rows appear. */
  polling = false,
) {
  return useQuery({
    queryKey: [...responsesKey(formId), { page, sentiment: sentiment ?? 'all' }],
    queryFn: () => listResponses(formId, { page, pageSize: PAGE_SIZE, sentiment }),
    enabled: Number.isFinite(formId) && formId > 0,
    placeholderData: keepPreviousData,
    refetchInterval: polling ? ANALYSIS_POLL_INTERVAL_MS : false,
  })
}

/** Sentiment changes affect analytics, so those caches are invalidated too. */
function useInvalidate(formId: number) {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: responsesKey(formId) }),
      qc.invalidateQueries({ queryKey: ['analytics'] }),
    ])
}

export function useAnalyzeResponse(formId: number) {
  const invalidate = useInvalidate(formId)
  return useMutation({ mutationFn: analyzeResponse, onSuccess: invalidate })
}

export function useDeleteResponse(formId: number) {
  const invalidate = useInvalidate(formId)
  return useMutation({ mutationFn: deleteResponse, onSuccess: invalidate })
}

/** Queues the batch (202). Use `useAnalysisPolling` to follow its progress. */
export function useAnalyzePending(formId: number) {
  return useMutation({ mutationFn: () => analyzePending(formId) })
}

export interface AnalysisPolling {
  /** True from a successful start until a stop condition is met. */
  polling: boolean
  /** Begin watching the unanalyzed count after a 202. */
  start: (queued: AnalyzePendingQueued) => void
  /** Set once polling stops; cleared by the next `start`. */
  outcome: { kind: AnalysisPollOutcome; unanalyzed: number } | null
}

/**
 * Polls the unanalyzed count every ANALYSIS_POLL_INTERVAL_MS, for at most ANALYSIS_POLL_MAX_MS.
 * Stops when the count reaches the server's `remaining`, or stops decreasing between two polls.
 */
export function useAnalysisPolling(formId: number): AnalysisPolling {
  const qc = useQueryClient()
  const [target, setTarget] = useState<number | null>(null)
  const [outcome, setOutcome] = useState<AnalysisPolling['outcome']>(null)
  const startedAt = useRef(0)
  const previous = useRef<number | null>(null)
  const polling = target !== null

  const stop = useCallback(
    (kind: AnalysisPollOutcome, unanalyzed: number) => {
      setTarget(null)
      setOutcome({ kind, unanalyzed })
      void qc.invalidateQueries({ queryKey: responsesKey(formId) })
      void qc.invalidateQueries({ queryKey: ['analytics'] })
    },
    [qc, formId],
  )

  const count = useQuery({
    queryKey: [...responsesKey(formId), 'unanalyzed-count'],
    queryFn: () => countUnanalyzed(formId),
    enabled: polling,
    refetchInterval: polling ? ANALYSIS_POLL_INTERVAL_MS : false,
    gcTime: 0,
  })

  // Evaluate every fresh poll result.
  const { data, dataUpdatedAt } = count
  useEffect(() => {
    // Ignore a cached value left over from an earlier run.
    if (target === null || data === undefined || dataUpdatedAt < startedAt.current) return
    const last = previous.current
    previous.current = data
    if (data <= target) stop('complete', data)
    else if (last !== null && data >= last) stop('stalled', data)
    else if (Date.now() - startedAt.current >= ANALYSIS_POLL_MAX_MS) stop('timeout', data)
    // dataUpdatedAt makes an unchanged count still count as a new poll.
  }, [dataUpdatedAt, data, target, stop])

  // Hard cap, even if polls are slow or failing.
  useEffect(() => {
    if (target === null) return
    const id = setTimeout(() => {
      stop('timeout', previous.current ?? target)
    }, ANALYSIS_POLL_MAX_MS)
    return () => clearTimeout(id)
  }, [target, stop])

  const start = useCallback(
    (queued: AnalyzePendingQueued) => {
      startedAt.current = Date.now()
      previous.current = null
      setOutcome(null)
      setTarget(queued.remaining)
    },
    [],
  )

  return { polling, start, outcome }
}
