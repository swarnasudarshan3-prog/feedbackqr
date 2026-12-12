import { z } from 'zod'
import type { FormIn, FormOut, FormStatus, QuestionType } from '@/types/forms'

export const STATUS_LABELS: Record<FormStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  closed: 'Closed',
}

export const QUESTION_TYPES: ReadonlyArray<{ value: QuestionType; label: string }> = [
  { value: 'rating', label: 'Rating (1-5 stars)' },
  { value: 'nps', label: 'NPS (0-10)' },
  { value: 'text', label: 'Free text' },
  { value: 'choice', label: 'Multiple choice' },
]

export const questionTypeSchema = z.enum(['rating', 'text', 'choice', 'nps'])

export const questionSchema = z.object({
  /** Server question id (named questionId: react-hook-form field arrays reserve `id`). */
  questionId: z.number().optional(),
  type: questionTypeSchema,
  label: z
    .string()
    .trim()
    .min(1, 'Question text is required')
    .max(300, 'Keep the question under 300 characters'),
  required: z.boolean(),
  options: z.array(z.object({ value: z.string() })),
})

export const formSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(200, 'Keep the title under 200 characters'),
    description: z.string().max(2000, 'Keep the description under 2000 characters'),
    ai_analysis_enabled: z.boolean(),
    questions: z.array(questionSchema),
  })
  .superRefine((values, ctx) => {
    values.questions.forEach((q, i) => {
      if (q.type !== 'choice') return
      const filled = q.options.map((o) => o.value.trim()).filter((v) => v.length > 0)
      if (filled.length < 2) {
        ctx.addIssue({
          code: 'custom',
          path: ['questions', i, 'options'],
          message: 'Add at least 2 options',
        })
      } else if (new Set(filled).size !== filled.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['questions', i, 'options'],
          message: 'Options must be different from each other',
        })
      }
    })
  })

export type FormValues = z.infer<typeof formSchema>
export type QuestionValues = z.infer<typeof questionSchema>

export function emptyQuestion(type: QuestionType = 'rating'): QuestionValues {
  return {
    type,
    label: '',
    required: true,
    options: type === 'choice' ? [{ value: '' }, { value: '' }] : [],
  }
}

export function toFormValues(form: FormOut | null): FormValues {
  if (!form) return { title: '', description: '', ai_analysis_enabled: true, questions: [] }
  return {
    title: form.title,
    description: form.description ?? '',
    ai_analysis_enabled: form.ai_analysis_enabled ?? true,
    questions: [...form.questions]
      .sort((a, b) => a.position - b.position)
      .map((q) => ({
        questionId: q.id,
        type: q.type,
        label: q.label,
        required: q.required,
        options: (q.options ?? []).map((value) => ({ value })),
      })),
  }
}

export function toFormIn(values: FormValues): FormIn {
  const description = values.description.trim()
  return {
    title: values.title.trim(),
    description: description.length > 0 ? description : null,
    ai_analysis_enabled: values.ai_analysis_enabled,
    questions: values.questions.map((q, position) => ({
      ...(q.questionId !== undefined ? { id: q.questionId } : {}),
      type: q.type,
      label: q.label.trim(),
      required: q.required,
      position,
      ...(q.type === 'choice'
        ? { options: q.options.map((o) => o.value.trim()).filter((v) => v.length > 0) }
        : {}),
    })),
  }
}
