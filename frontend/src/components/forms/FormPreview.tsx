import { GlassCard } from '@/components/ui/GlassCard'
import type { QuestionValues } from '@/components/forms/formSchema'

interface FormPreviewProps {
  title: string
  description: string
  questions: QuestionValues[]
}

function PreviewQuestion({ q, index }: { q: QuestionValues; index: number }) {
  const label = q.label.trim() || 'Untitled question'
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-gray-900">
        {index + 1}. {label}
        {q.required && (
          <span className="text-red-500" aria-label="required">
            {' '}
            *
          </span>
        )}
      </legend>
      {q.type === 'rating' && (
        <div className="flex gap-1" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((n) => (
            <span key={n} className="text-2xl text-yellow-400">
              ★
            </span>
          ))}
        </div>
      )}
      {q.type === 'nps' && (
        <div className="flex flex-wrap gap-1" aria-hidden="true">
          {Array.from({ length: 11 }, (_, n) => (
            <span
              key={n}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-300 bg-white/70 text-xs"
            >
              {n}
            </span>
          ))}
        </div>
      )}
      {q.type === 'text' && (
        <div
          aria-hidden="true"
          className="h-16 rounded-lg border border-gray-300 bg-white/60 px-3 py-2 text-sm text-gray-400"
        >
          Your answer...
        </div>
      )}
      {q.type === 'choice' && (
        <ul className="space-y-1">
          {q.options
            .map((o) => o.value.trim())
            .filter((v) => v.length > 0)
            .map((v, i) => (
              <li key={`${v}-${i}`} className="flex items-center gap-2 text-sm text-gray-800">
                <span aria-hidden="true" className="h-4 w-4 rounded-full border border-gray-400" />
                {v}
              </li>
            ))}
        </ul>
      )}
    </fieldset>
  )
}

export function FormPreview({ title, description, questions }: FormPreviewProps) {
  return (
    <GlassCard className="space-y-5 p-5" >
      <p className="text-xs font-semibold tracking-wide text-purple-700 uppercase">
        Live preview
      </p>
      <div>
        <h2 className="text-xl font-bold break-words text-gray-900">{title.trim() || 'Untitled form'}</h2>
        {description.trim() && (
          <p className="mt-1 text-sm break-words text-gray-600">{description}</p>
        )}
      </div>
      {questions.length === 0 ? (
        <p className="text-sm text-gray-500">Questions you add will appear here.</p>
      ) : (
        questions.map((q, i) => <PreviewQuestion key={q.questionId ?? `new-${i}`} q={q} index={i} />)
      )}
      <div
        aria-hidden="true"
        className="rounded-full bg-linear-to-r from-purple-500 to-pink-500 px-6 py-2 text-center text-sm font-semibold text-white opacity-70"
      >
        Submit feedback
      </div>
    </GlassCard>
  )
}
