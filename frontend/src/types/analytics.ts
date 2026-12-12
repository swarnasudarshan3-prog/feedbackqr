// Analytics types. Mirror PRPs/api-contract.md (Analytics section). No `any`.
import type { QuestionType } from './forms'
import type { SentimentLabel } from './reviews'

export type { SentimentLabel }
export type SentimentKey = SentimentLabel | 'unanalyzed'

export interface SentimentCounts {
  positive: number
  neutral: number
  negative: number
  unanalyzed: number
}

export interface DayCount {
  /** YYYY-MM-DD */
  date: string
  count: number
}

export interface SentimentTrendPoint {
  date: string
  positive: number
  neutral: number
  negative: number
}

export type AnalyticsQuestionType = QuestionType

export interface QuestionStat {
  question_id: number
  label: string
  type: AnalyticsQuestionType
  avg: number | null
  /** Keys are answer values as strings, e.g. "4" or an option label. */
  distribution: Record<string, number>
}

export interface ThemeCount {
  theme: string
  count: number
}

// Minimal local copy of the contract's ResponseOut (owned by the Reviews module).
export interface RecentAnswer {
  question_id: number
  question_label: string
  question_type: AnalyticsQuestionType
  value: string | number | string[]
}

export interface RecentSentiment {
  label: SentimentLabel
  score: number
  summary: string | null
  themes: string[]
  analyzed_at: string
}

export interface RecentResponse {
  id: number
  form_id: number
  submitted_at: string
  answers: RecentAnswer[]
  sentiment: RecentSentiment | null
}

export interface Overview {
  total_forms: number
  total_responses: number
  avg_rating: number | null
  sentiment: SentimentCounts
  responses_last_30_days: DayCount[]
}

export interface FormAnalytics {
  form_id: number
  total_responses: number
  avg_rating: number | null
  sentiment_distribution: SentimentCounts
  volume: DayCount[]
  sentiment_trend: SentimentTrendPoint[]
  questions: QuestionStat[]
  top_themes: ThemeCount[]
  recent_negative: RecentResponse[]
}

/** Minimal slice of the contract's FormOut, used only for the page title. */
export interface FormSummary {
  id: number
  title: string
}

export type AnalyticsDays = 7 | 30 | 90
