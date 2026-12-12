// Types for review collection + sentiment. Mirrors PRPs/api-contract.md. No `any`.
import type { Paginated, QuestionType } from './forms'

export type ReviewQuestionType = QuestionType

export interface PublicQuestion {
  id: number
  type: ReviewQuestionType
  label: string
  required: boolean
  options: string[] | null
  position: number
}

export interface PublicForm {
  title: string
  description: string | null
  slug: string
  /** True: written answers may be analyzed by an AI service, so the form shows a notice. */
  ai_analysis_enabled: boolean
  questions: PublicQuestion[]
}

export type AnswerValue = string | number | string[]

export interface SubmitAnswer {
  question_id: number
  value: string | number
}

export interface SubmitRequest {
  answers: SubmitAnswer[]
  website?: string
}

export interface SubmitResponse {
  id: number
  message: string
}

export type SentimentLabel = 'positive' | 'neutral' | 'negative'

export type SentimentFilter = SentimentLabel | 'unanalyzed'

export interface SentimentOut {
  label: SentimentLabel
  score: number
  summary: string | null
  themes: string[]
  analyzed_at: string
}

export interface AnswerOut {
  question_id: number
  question_label: string
  question_type: ReviewQuestionType
  value: AnswerValue
}

export interface ResponseOut {
  id: number
  form_id: number
  submitted_at: string
  answers: AnswerOut[]
  sentiment: SentimentOut | null
}

export type { Paginated }

/** 202 body of POST /forms/{id}/analyze-pending (analysis runs in the background). */
export interface AnalyzePendingQueued {
  queued: number
  remaining: number
}

/** Error codes the analysis endpoints can answer with (ApiErrorBody.error.code). */
export type AnalysisErrorCode =
  | 'analysis_in_progress'
  | 'sentiment_unavailable'
  | 'analysis_quota_exceeded'
  | 'ai_analysis_disabled'

/** Progress polling of "Analyze pending". */
export type AnalysisPollOutcome = 'complete' | 'stalled' | 'timeout'

export interface ApiErrorBody {
  error?: { code?: string; message?: string }
}
