import { useRef, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { GradientButton } from '@/components/ui/GradientButton'
import { AnimatedList } from '@/components/ui/AnimatedList'
import { cn } from '@/lib/utils'
import type { PublicForm, SubmitRequest } from '@/types/reviews'
import { RatingInput } from './RatingInput'
import { NpsInput } from './NpsInput'
import { ChoiceInput } from './ChoiceInput'
import {
  MAX_TEXT_LENGTH,
  isAnswered,
  validateAnswers,
  type AnswerState,
  type ErrorState,
} from './validation'

interface DynamicFormProps {
  form: PublicForm
  submitting: boolean
  /** Message from a failed submission (e.g. rate limit); rendered in a live region. */
  submitError?: string | null
  onSubmit: (body: SubmitRequest) => void
}

export function DynamicForm({ form, submitting, submitError, onSubmit }: DynamicFormProps) {
  const [answers, setAnswers] = useState<AnswerState>({})
  const [errors, setErrors] = useState<ErrorState>({})
  const honeypotRef = useRef<HTMLInputElement>(null)

  const questions = [...form.questions].sort((a, b) => a.position - b.position)

  function setAnswer(id: number, value: string | number) {
    setAnswers((prev) => ({ ...prev, [id]: value }))
    setErrors((prev) => (prev[id] ? { ...prev, [id]: undefined } : prev))
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (submitting) return
    const found = validateAnswers(questions, answers)
    setErrors(found)
    const firstBad = questions.find((q) => found[q.id])
    if (firstBad) {
      document.getElementById(`q-${firstBad.id}-label`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    const payload: SubmitRequest = {
      answers: questions.flatMap((q) => {
        const v = answers[q.id]
        if (!isAnswered(v) || v === undefined) return []
        return [{ question_id: q.id, value: typeof v === 'string' ? v.trim() : v }]
      }),
      website: honeypotRef.current?.value ?? '',
    }
    onSubmit(payload)
  }

  const errorCount = Object.values(errors).filter(Boolean).length
  // Disclose by default: only an explicit `false` from the server hides the notice.
  const showAiNotice = form.ai_analysis_enabled !== false

  return (
    <form onSubmit={handleSubmit} noValidate aria-label={form.title} className="flex flex-col gap-8">
      {/* Honeypot: bots fill it, humans never see it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>

      <AnimatedList className="flex flex-col gap-8">
        {questions.map((q, index) => {
          const labelId = `q-${q.id}-label`
          const errId = `q-${q.id}-error`
          const err = errors[q.id]
          const value = answers[q.id]
          return (
            <div key={q.id} className="flex flex-col gap-3">
              <p id={labelId} className="text-base font-semibold text-gray-900">
                <span className="mr-2 text-purple-500">{index + 1}.</span>
                {q.label}
                {q.required ? (
                  <span className="ml-1 text-red-500" aria-hidden="true">
                    *
                  </span>
                ) : (
                  <span className="ml-2 text-xs font-normal text-gray-500">(optional)</span>
                )}
                {q.required && <span className="sr-only"> (required)</span>}
              </p>
              {q.type === 'rating' && (
                <RatingInput
                  labelledBy={labelId}
                  value={typeof value === 'number' ? value : null}
                  onChange={(v) => setAnswer(q.id, v)}
                  invalid={Boolean(err)}
                  describedBy={err ? errId : undefined}
                />
              )}
              {q.type === 'nps' && (
                <NpsInput
                  labelledBy={labelId}
                  value={typeof value === 'number' ? value : null}
                  onChange={(v) => setAnswer(q.id, v)}
                  invalid={Boolean(err)}
                  describedBy={err ? errId : undefined}
                />
              )}
              {q.type === 'choice' && (
                <ChoiceInput
                  labelledBy={labelId}
                  options={q.options ?? []}
                  value={typeof value === 'string' ? value : null}
                  onChange={(v) => setAnswer(q.id, v)}
                  invalid={Boolean(err)}
                  describedBy={err ? errId : undefined}
                />
              )}
              {q.type === 'text' && (
                <div>
                  <textarea
                    aria-labelledby={labelId}
                    aria-describedby={err ? errId : undefined}
                    aria-invalid={err ? true : undefined}
                    aria-required={q.required || undefined}
                    maxLength={MAX_TEXT_LENGTH}
                    rows={4}
                    value={typeof value === 'string' ? value : ''}
                    onChange={(e) => setAnswer(q.id, e.target.value)}
                    placeholder="Type your answer here"
                    className={cn(
                      'min-h-28 w-full resize-y rounded-xl border-2 bg-white/80 px-4 py-3 text-base outline-none focus:border-purple-500 focus-visible:ring-2 focus-visible:ring-purple-300',
                      err ? 'border-red-500' : 'border-gray-200',
                    )}
                  />
                  <p className="mt-1 text-right text-xs text-gray-500" aria-live="polite">
                    {(typeof value === 'string' ? value.length : 0)}/{MAX_TEXT_LENGTH}
                  </p>
                </div>
              )}
              {err && (
                <p id={errId} role="alert" className="text-sm text-red-600">
                  {err}
                </p>
              )}
            </div>
          )
        })}
      </AnimatedList>

      <div aria-live="polite" className="min-h-5">
        {errorCount > 0 && (
          <p className="text-sm text-red-600">
            {errorCount === 1 ? '1 question needs your attention.' : `${errorCount} questions need your attention.`}
          </p>
        )}
        {submitError && (
          <p role="alert" className="mt-1 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {submitError}
          </p>
        )}
      </div>

      {showAiNotice && (
        <p id="ai-notice" className="-mt-2 text-sm text-gray-600">
          Your written answers may be analyzed by an AI service to summarize sentiment. Your answers
          are not used to identify you.
        </p>
      )}

      <GradientButton
        type="submit"
        disabled={submitting}
        aria-busy={submitting}
        aria-describedby={showAiNotice ? 'ai-notice' : undefined}
        className="flex min-h-12 w-full items-center justify-center gap-2 text-base"
      >
        {submitting ? (
          <>
            <Loader2 aria-hidden="true" className="size-5 animate-spin" />
            Sending...
          </>
        ) : (
          'Submit feedback'
        )}
      </GradientButton>
    </form>
  )
}
