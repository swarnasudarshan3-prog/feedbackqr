// Forms module types. Mirrors PRPs/api-contract.md (Forms + shared shapes). No `any`.

export type QuestionType = 'rating' | 'text' | 'choice' | 'nps'

export type FormStatus = 'draft' | 'published' | 'closed'

export type FormStatusFilter = FormStatus | 'all'

export interface QuestionOut {
  id: number
  type: QuestionType
  label: string
  required: boolean
  options: string[] | null
  position: number
}

export interface QuestionIn {
  id?: number
  type: QuestionType
  label: string
  required: boolean
  /** Required (>= 2 items) when type is "choice". */
  options?: string[]
  position?: number
}

export interface FormOut {
  id: number
  title: string
  description: string | null
  slug: string
  status: FormStatus
  /** When false the server never sends written answers to an AI model. Defaults to true. */
  ai_analysis_enabled: boolean
  questions: QuestionOut[]
  response_count: number
  created_at: string
  updated_at: string | null
}

export interface FormIn {
  title: string
  description?: string | null
  ai_analysis_enabled?: boolean
  questions: QuestionIn[]
}

export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export type QrFormat = 'png' | 'svg'

export interface ListFormsParams {
  page: number
  pageSize: number
  status?: FormStatus
}
