import { GlassCard } from '@/components/ui/GlassCard'
import { ActionButton, ActionLink } from '@/components/forms/ActionButton'
import { StatusBadge } from '@/components/forms/StatusBadge'
import { STATUS_LABELS } from '@/components/forms/formSchema'
import type { FormOut, FormStatus } from '@/types/forms'

const STATUSES: FormStatus[] = ['draft', 'published', 'closed']

function isFormStatus(value: string): value is FormStatus {
  return value === 'draft' || value === 'published' || value === 'closed'
}

interface FormCardProps {
  form: FormOut
  statusPending: boolean
  onStatusChange: (form: FormOut, status: FormStatus) => void
  onDelete: (form: FormOut) => void
}

export function FormCard({ form, statusPending, onStatusChange, onDelete }: FormCardProps) {
  const created = new Date(form.created_at).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
  const selectId = `status-${form.id}`
  return (
    <GlassCard className="flex h-full flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 break-words text-lg font-semibold text-gray-900">{form.title}</h2>
        <StatusBadge status={form.status} />
      </div>
      <p className="text-sm text-gray-600">
        {form.response_count} {form.response_count === 1 ? 'response' : 'responses'} ·{' '}
        {form.questions.length} {form.questions.length === 1 ? 'question' : 'questions'} · Created{' '}
        {created}
      </p>
      <div className="flex flex-wrap gap-2">
        <ActionLink to={`/forms/${form.id}/edit`} aria-label={`Edit ${form.title}`}>
          Edit
        </ActionLink>
        <ActionLink to={`/forms/${form.id}/share`} aria-label={`Share ${form.title}`}>
          Share
        </ActionLink>
        <ActionLink to={`/forms/${form.id}/responses`} aria-label={`Responses for ${form.title}`}>
          Responses
        </ActionLink>
        <ActionLink to={`/forms/${form.id}/analytics`} aria-label={`Analytics for ${form.title}`}>
          Analytics
        </ActionLink>
        <ActionButton tone="danger" onClick={() => onDelete(form)} aria-label={`Delete ${form.title}`}>
          Delete
        </ActionButton>
      </div>
      <div className="mt-auto flex items-center gap-2">
        <label htmlFor={selectId} className="text-sm text-gray-700">
          Status
        </label>
        <select
          id={selectId}
          value={form.status}
          disabled={statusPending}
          onChange={(e) => {
            const next = e.target.value
            if (isFormStatus(next) && next !== form.status) onStatusChange(form, next)
          }}
          className="min-h-9 rounded-lg border border-gray-300 bg-white/80 px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-50"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
    </GlassCard>
  )
}
