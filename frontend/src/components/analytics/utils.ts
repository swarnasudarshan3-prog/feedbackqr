import { isAxiosError } from 'axios'
import type { AnalyticsDays, QuestionStat } from '@/types/analytics'

export const DAY_OPTIONS: readonly AnalyticsDays[] = [7, 30, 90]

export function parseDays(raw: string | null): AnalyticsDays {
  const n = Number(raw)
  return n === 7 || n === 30 || n === 90 ? n : 30
}

export function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export interface Bucket {
  value: string
  count: number
}

/** Ordered buckets: rating 1..5 and nps 0..10 are zero-filled; choice sorted by count. */
export function buildBuckets(q: QuestionStat): Bucket[] {
  const dist = q.distribution
  if (q.type === 'rating' || q.type === 'nps') {
    const [lo, hi] = q.type === 'rating' ? [1, 5] : [0, 10]
    const out: Bucket[] = []
    for (let v = lo; v <= hi; v += 1) out.push({ value: String(v), count: dist[String(v)] ?? 0 })
    return out
  }
  return Object.entries(dist)
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count)
}

/** Pulls `{error: {message}}` from the API error body, else a generic message. */
export function getErrorMessage(err: unknown): string {
  if (isAxiosError<{ error?: { message?: string } }>(err)) {
    const msg = err.response?.data?.error?.message
    if (msg) return msg
    if (!err.response) return 'Could not reach the server. Check your connection and try again.'
  }
  return 'We could not load your analytics. Please try again.'
}
