import { useState } from 'react'
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { TextReveal } from '@/components/ui/TextReveal'
import { GlassCard } from '@/components/ui/GlassCard'
import { GradientButton } from '@/components/ui/GradientButton'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { Switch } from '@/components/ui/Switch'
import { ActionButton } from '@/components/forms/ActionButton'
import { QuestionEditor } from '@/components/forms/QuestionEditor'
import { FormPreview } from '@/components/forms/FormPreview'
import { StatusBadge } from '@/components/forms/StatusBadge'
import {
  emptyQuestion,
  formSchema,
  toFormIn,
  toFormValues,
  type FormValues,
} from '@/components/forms/formSchema'
import { useUnsavedGuard } from '@/components/forms/useUnsavedGuard'
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog'
import {
  useCreateForm,
  useFormDetail,
  useUpdateForm,
  useUpdateFormStatus,
} from '@/hooks/useForms'
import { getApiErrorMessage } from '@/services/formsService'
import type { FormOut } from '@/types/forms'

const MAX_QUESTIONS = 50

interface BuilderFormProps {
  initial: FormOut | null
}

function BuilderForm({ initial }: BuilderFormProps) {
  const navigate = useNavigate()
  const [saved, setSaved] = useState<FormOut | null>(initial)
  const [serverError, setServerError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')

  const createForm = useCreateForm()
  const updateForm = useUpdateForm()
  const setStatus = useUpdateFormStatus()

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(initial),
  })
  const questions = useFieldArray({ control, name: 'questions' })
  const watched = useWatch({ control })

  const { blocker, allowNextNavigation } = useUnsavedGuard(isDirty)

  const hasResponses = (saved?.response_count ?? 0) > 0
  const lockedIds = new Set(saved?.questions.map((q) => q.id) ?? [])
  const isExisting = (qid: number | undefined) => qid !== undefined && lockedIds.has(qid)
  const busy = createForm.isPending || updateForm.isPending || setStatus.isPending
  const isDraftLike = saved === null || saved.status === 'draft'

  // useWatch returns deeply-partial values; rebuild a complete shape for the preview.
  const previewQuestions = (watched.questions ?? []).map((q) => ({
    questionId: q?.questionId,
    type: q?.type ?? 'rating',
    label: q?.label ?? '',
    required: q?.required ?? false,
    options: (q?.options ?? []).map((o) => ({ value: o?.value ?? '' })),
  }))

  const save = (publish: boolean) =>
    handleSubmit(
      async (values) => {
        setServerError(null)
        setNotice(null)
        if (publish && values.questions.length === 0) {
          setServerError('Add at least one question before publishing.')
          return
        }
        const payload = toFormIn(values)
        let result: FormOut
        try {
          result = saved
            ? await updateForm.mutateAsync({ id: saved.id, payload })
            : await createForm.mutateAsync(payload)
        } catch (err) {
          setServerError(getApiErrorMessage(err, 'Could not save the form.'))
          return
        }
        setSaved(result)
        reset(toFormValues(result))

        if (publish) {
          try {
            result = await setStatus.mutateAsync({ id: result.id, status: 'published' })
            setSaved(result)
          } catch (err) {
            setServerError(
              `Saved as draft, but publishing failed: ${getApiErrorMessage(err, 'unknown error')}`,
            )
            return
          }
          allowNextNavigation()
          navigate(`/forms/${result.id}/share`)
          return
        }
        if (initial === null && saved === null) {
          allowNextNavigation()
          navigate('/forms')
          return
        }
        setNotice('Changes saved.')
      },
      () => setServerError('Please fix the highlighted fields.'),
    )()

  function move(from: number, to: number) {
    if (to < 0 || to >= questions.fields.length) return
    questions.move(from, to)
    setAnnounce(`Question moved to position ${to + 1} of ${questions.fields.length}.`)
  }

  function remove(index: number) {
    questions.remove(index)
    setAnnounce(`Question ${index + 1} removed.`)
  }

  return (
    <PageWrapper className="px-4 py-8 sm:px-8">
      <MeshBackground />
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="space-y-2">
          <Link to="/forms" className="text-sm text-purple-700 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:outline-none">
            Back to forms
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <TextReveal
              text={initial ? 'Edit form' : 'New form'}
              className="text-3xl font-bold text-gray-900"
            />
            {saved && <StatusBadge status={saved.status} />}
          </div>
        </header>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              void save(false)
            }}
            className="space-y-5"
            aria-label="Form builder"
          >
            <GlassCard className="space-y-4 hover:scale-100">
              <AnimatedInput
                label="Title"
                placeholder="e.g. Table service feedback"
                maxLength={200}
                error={errors.title?.message}
                {...register('title')}
              />
              <div>
                <label htmlFor="form-description" className="mb-1 block text-sm font-medium">
                  Description (optional)
                </label>
                <textarea
                  id="form-description"
                  rows={3}
                  maxLength={2000}
                  aria-invalid={errors.description ? true : undefined}
                  className="w-full rounded-xl border-2 border-gray-200 bg-white/80 px-4 py-3 outline-none focus:border-purple-500"
                  {...register('description')}
                />
                {errors.description && (
                  <p role="alert" className="mt-1 text-sm text-red-500">
                    {errors.description.message}
                  </p>
                )}
              </div>
            </GlassCard>

            <GlassCard className="hover:scale-100">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p id="ai-analysis-label" className="text-sm font-medium text-gray-900">
                    Analyze written answers with AI
                  </p>
                  <p id="ai-analysis-help" className="mt-1 text-sm text-gray-600">
                    When off, written answers are never sent to an AI service. Ratings and NPS are
                    still summarized.
                  </p>
                </div>
                <Controller
                  control={control}
                  name="ai_analysis_enabled"
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      onBlur={field.onBlur}
                      aria-labelledby="ai-analysis-label"
                      aria-describedby="ai-analysis-help"
                    />
                  )}
                />
              </div>
            </GlassCard>

            {hasResponses && (
              <p role="note" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                This form has {saved?.response_count} response{saved?.response_count === 1 ? '' : 's'}.
                Existing questions cannot be removed and their type cannot be changed, but you can edit
                their text, reorder them, and add new questions.
              </p>
            )}

            <section aria-labelledby="questions-heading" className="space-y-3">
              <h2 id="questions-heading" className="text-lg font-semibold text-gray-900">
                Questions ({questions.fields.length})
              </h2>
              {questions.fields.length === 0 && (
                <p className="rounded-xl border border-dashed border-gray-300 bg-white/50 px-4 py-6 text-center text-sm text-gray-600">
                  No questions yet. Add one below.
                </p>
              )}
              <ol className="space-y-3 p-0">
                <AnimatePresence initial={false}>
                  {questions.fields.map((field, index) => (
                    <QuestionEditor
                      key={field.id}
                      index={index}
                      total={questions.fields.length}
                      control={control}
                      register={register}
                      errors={errors}
                      locked={hasResponses && isExisting(watched.questions?.[index]?.questionId)}
                      onMove={move}
                      onRemove={remove}
                    />
                  ))}
                </AnimatePresence>
              </ol>
              <ActionButton
                tone="primary"
                onClick={() => {
                  questions.append(emptyQuestion())
                  setAnnounce(`Question ${questions.fields.length + 1} added.`)
                }}
                disabled={questions.fields.length >= MAX_QUESTIONS}
              >
                + Add question
              </ActionButton>
            </section>

            <div aria-live="polite" role="status" className="sr-only">
              {announce}
            </div>
            <div aria-live="assertive" className="min-h-6 text-sm">
              {serverError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
                  {serverError}
                </p>
              )}
              {notice && (
                <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-green-800">
                  {notice}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <ActionButton type="submit" tone="primary" disabled={busy} className="min-h-12 px-5">
                {busy ? 'Saving...' : isDraftLike ? 'Save draft' : 'Save changes'}
              </ActionButton>
              {saved?.status !== 'published' && (
                <GradientButton
                  disabled={busy}
                  onClick={() => void save(true)}
                >
                  Save &amp; publish
                </GradientButton>
              )}
              {saved && (
                <Link
                  to={`/forms/${saved.id}/share`}
                  className="inline-flex min-h-12 items-center px-2 text-sm text-purple-700 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:outline-none"
                >
                  Share
                </Link>
              )}
            </div>
            {isDirty && <p className="text-xs text-gray-600">You have unsaved changes.</p>}
          </form>

          <aside aria-label="Form preview" className="lg:sticky lg:top-6">
            <FormPreview
              title={watched.title ?? ''}
              description={watched.description ?? ''}
              questions={previewQuestions}
            />
          </aside>
        </div>
      </div>
      <UnsavedChangesDialog blocker={blocker} />
    </PageWrapper>
  )
}

export default function FormBuilderPage() {
  const { id } = useParams()
  const formId = id === undefined ? undefined : Number(id)
  const invalidId = formId !== undefined && !Number.isInteger(formId)
  const query = useFormDetail(invalidId ? undefined : formId)

  if (formId === undefined) return <BuilderForm key="new" initial={null} />

  if (invalidId || query.isError) {
    return (
      <PageWrapper className="px-4 py-8 sm:px-8">
        <MeshBackground />
        <div className="mx-auto max-w-xl">
          <GlassCard className="space-y-3 text-center">
            <p role="alert" className="text-red-600">
              {invalidId ? 'Invalid form id.' : getApiErrorMessage(query.error, 'Could not load the form.')}
            </p>
            <div className="flex justify-center gap-2">
              {!invalidId && (
                <ActionButton tone="primary" onClick={() => void query.refetch()}>
                  Try again
                </ActionButton>
              )}
              <Link to="/forms" className="inline-flex min-h-9 items-center px-3 text-sm text-purple-700 underline">
                Back to forms
              </Link>
            </div>
          </GlassCard>
        </div>
      </PageWrapper>
    )
  }

  if (query.isPending) {
    return (
      <PageWrapper className="px-4 py-8 sm:px-8">
        <MeshBackground />
        <div role="status" aria-label="Loading form" className="mx-auto max-w-6xl space-y-4">
          <div className="h-10 w-48 animate-pulse rounded-lg bg-white/50" />
          <div className="h-40 animate-pulse rounded-2xl bg-white/40" />
          <div className="h-64 animate-pulse rounded-2xl bg-white/40" />
        </div>
      </PageWrapper>
    )
  }

  return <BuilderForm key={query.data.id} initial={query.data} />
}
