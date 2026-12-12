import type { PublicQuestion } from '@/types/reviews'

export const MAX_TEXT_LENGTH = 2000

export type AnswerState = Record<number, string | number | undefined>
export type ErrorState = Record<number, string | undefined>

export function isAnswered(v: string | number | undefined): boolean {
  if (v === undefined) return false
  if (typeof v === 'string') return v.trim().length > 0
  return true
}

export function validateAnswers(questions: PublicQuestion[], answers: AnswerState): ErrorState {
  const errors: ErrorState = {}
  for (const q of questions) {
    const v = answers[q.id]
    if (q.required && !isAnswered(v)) {
      errors[q.id] = q.type === 'text' ? 'Please write a response.' : 'Please choose an answer.'
    } else if (q.type === 'text' && typeof v === 'string' && v.length > MAX_TEXT_LENGTH) {
      errors[q.id] = `Please keep this under ${MAX_TEXT_LENGTH} characters.`
    }
  }
  return errors
}

