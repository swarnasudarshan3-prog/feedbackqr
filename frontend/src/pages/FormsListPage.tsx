import { useState } from 'react'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { TextReveal } from '@/components/ui/TextReveal'
import { GlassCard } from '@/components/ui/GlassCard'
import { AnimatedList } from '@/components/ui/AnimatedList'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ActionButton, GradientLink } from '@/components/forms/ActionButton'
import { FormCard } from '@/components/forms/FormCard'
import { DeleteFormDialog } from '@/components/forms/DeleteFormDialog'
import { useDeleteForm, useFormsList, useUpdateFormStatus } from '@/hooks/useForms'
import { getApiErrorMessage } from '@/services/formsService'
import type { FormOut, FormStatus, FormStatusFilter } from '@/types/forms'

const PAGE_SIZE = 9

const FILTERS: ReadonlyArray<{ value: FormStatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'closed', label: 'Closed' },
]

function isFilter(value: unknown): value is FormStatusFilter {
  return FILTERS.some((f) => f.value === value)
}

export default function FormsListPage() {
  const [filter, setFilter] = useState<FormStatusFilter>('all')
  const [page, setPage] = useState(1)
  const [toDelete, setToDelete] = useState<FormOut | null>(null)
  const [notice, setNotice] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)

  const query = useFormsList({
    page,
    pageSize: PAGE_SIZE,
    status: filter === 'all' ? undefined : filter,
  })
  const remove = useDeleteForm()
  const changeStatus = useUpdateFormStatus()

  const data = query.data
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1

  function handleFilter(value: unknown) {
    if (!isFilter(value)) return
    setFilter(value)
    setPage(1)
    setNotice(null)
  }

  function handleStatusChange(form: FormOut, status: FormStatus) {
    setNotice(null)
    changeStatus.mutate(
      { id: form.id, status },
      {
        onSuccess: () => setNotice({ kind: 'ok', text: `"${form.title}" is now ${status}.` }),
        onError: (err) =>
          setNotice({
            kind: 'error',
            text: getApiErrorMessage(err, 'Could not change the status.'),
          }),
      },
    )
  }

  function confirmDelete() {
    if (!toDelete) return
    const target = toDelete
    remove.mutate(target.id, {
      onSuccess: () => {
        setToDelete(null)
        setNotice({ kind: 'ok', text: `"${target.title}" was deleted.` })
        if (data && data.items.length === 1 && page > 1) setPage(page - 1)
      },
    })
  }

  return (
    <PageWrapper className="px-4 py-8 sm:px-8">
      <MeshBackground />
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <TextReveal text="My Forms" className="text-3xl font-bold text-gray-900" />
            <p className="mt-1 text-gray-600">Create, share and manage your feedback forms.</p>
          </div>
          <GradientLink to="/forms/new">New form</GradientLink>
        </header>

        <Tabs value={filter} onValueChange={handleFilter}>
          <TabsList aria-label="Filter forms by status" className="max-w-full overflow-x-auto">
            {FILTERS.map((f) => (
              <TabsTrigger key={f.value} value={f.value}>
                {f.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <div aria-live="polite" role="status" className="min-h-6 text-sm">
          {notice && (
            <p className={notice.kind === 'error' ? 'text-red-600' : 'text-green-700'} role={notice.kind === 'error' ? 'alert' : undefined}>
              {notice.text}
            </p>
          )}
        </div>

        {query.isPending || (!data && !query.isError) ? (
          <div role="status" aria-label="Loading forms" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((n) => (
              <div key={n} className="h-44 animate-pulse rounded-2xl border border-white/20 bg-white/40" />
            ))}
          </div>
        ) : query.isError || !data ? (
          <GlassCard className="space-y-3 text-center">
            <p role="alert" className="text-red-600">
              {getApiErrorMessage(query.error, 'Could not load your forms.')}
            </p>
            <ActionButton tone="primary" onClick={() => void query.refetch()}>
              Try again
            </ActionButton>
          </GlassCard>
        ) : data.items.length === 0 ? (
          <GlassCard className="space-y-4 py-12 text-center">
            <h2 className="text-xl font-semibold text-gray-900">
              {filter === 'all' ? 'No forms yet' : `No ${filter} forms`}
            </h2>
            <p className="text-gray-600">
              {filter === 'all'
                ? 'Create your first feedback form and share it with a QR code.'
                : 'Try a different filter, or create a new form.'}
            </p>
            <GradientLink to="/forms/new">Create your first form</GradientLink>
          </GlassCard>
        ) : (
          <>
            <AnimatedList className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.items.map((form) => (
                <FormCard
                  key={form.id}
                  form={form}
                  statusPending={changeStatus.isPending && changeStatus.variables?.id === form.id}
                  onStatusChange={handleStatusChange}
                  onDelete={(f) => {
                    remove.reset()
                    setToDelete(f)
                  }}
                />
              ))}
            </AnimatedList>
            <nav aria-label="Pagination" className="flex items-center justify-center gap-3">
              <ActionButton onClick={() => setPage(page - 1)} disabled={page <= 1}>
                Previous
              </ActionButton>
              <span className="text-sm text-gray-700">
                Page {data.page} of {totalPages}
              </span>
              <ActionButton onClick={() => setPage(page + 1)} disabled={page >= totalPages}>
                Next
              </ActionButton>
            </nav>
          </>
        )}
      </div>

      <DeleteFormDialog
        form={toDelete}
        pending={remove.isPending}
        error={remove.isError ? getApiErrorMessage(remove.error, 'Could not delete the form.') : null}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </PageWrapper>
  )
}
