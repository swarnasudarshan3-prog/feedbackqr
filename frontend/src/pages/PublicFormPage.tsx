import { useRef, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { CheckCircle2, Loader2, SearchX, Lock, WifiOff } from 'lucide-react'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { GradientButton } from '@/components/ui/GradientButton'
import { TextReveal } from '@/components/ui/TextReveal'
import { DynamicForm } from '@/components/reviews/DynamicForm'
import {
  fetchPublicForm,
  submitPublicResponse,
  toPublicError,
  PublicApiError,
} from '@/services/publicService'
import type { SubmitRequest } from '@/types/reviews'

function StatusCard({
  icon,
  title,
  message,
  action,
}: {
  icon: ReactNode
  title: string
  message: string
  action?: ReactNode
}) {
  return (
    <GlassCard className="bg-white/70 text-center">
      <div className="mb-4 flex justify-center" aria-hidden="true">
        {icon}
      </div>
      <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
      <p className="mt-2 text-gray-600">{message}</p>
      {action && <div className="mt-6 flex justify-center">{action}</div>}
    </GlassCard>
  )
}

export default function PublicFormPage() {
  const { slug = '' } = useParams<{ slug: string }>()
  const submittedRef = useRef(false)

  const formQuery = useQuery({
    queryKey: ['public-form', slug],
    queryFn: ({ signal }) => fetchPublicForm(slug, signal),
    enabled: slug.length > 0,
    retry: (count, err) => err instanceof PublicApiError && err.kind === 'network' && count < 2,
    refetchOnWindowFocus: false,
  })

  const submit = useMutation({
    mutationFn: (body: SubmitRequest) => submitPublicResponse(slug, body),
  })

  function handleSubmit(body: SubmitRequest) {
    if (submittedRef.current || submit.isPending || submit.isSuccess) return
    submittedRef.current = true
    submit.mutate(body, {
      onError: () => {
        submittedRef.current = false
      },
    })
  }

  let content: ReactNode
  if (formQuery.isPending) {
    content = (
      <GlassCard className="flex flex-col items-center gap-3 bg-white/70" >
        <Loader2 aria-hidden="true" className="size-8 animate-spin text-purple-500" />
        <p role="status" className="text-gray-600">
          Loading form...
        </p>
      </GlassCard>
    )
  } else if (formQuery.isError) {
    const err = toPublicError(formQuery.error)
    if (err.kind === 'not_found') {
      content = (
        <StatusCard
          icon={<SearchX className="size-12 text-purple-500" />}
          title="Form not found"
          message="We could not find this form. Please check the link or QR code and try again."
        />
      )
    } else if (err.kind === 'closed') {
      content = (
        <StatusCard
          icon={<Lock className="size-12 text-pink-500" />}
          title="Form closed"
          message="This form is no longer accepting responses."
        />
      )
    } else {
      content = (
        <StatusCard
          icon={<WifiOff className="size-12 text-red-500" />}
          title="Something went wrong"
          message={err.kind === 'network' ? 'We could not reach the server. Check your connection and try again.' : err.message}
          action={
            <GradientButton onClick={() => void formQuery.refetch()} className="min-h-12">
              Try again
            </GradientButton>
          }
        />
      )
    }
  } else if (submit.isSuccess) {
    content = (
      <GlassCard className="bg-white/70 text-center">
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          className="mb-4 flex justify-center"
          aria-hidden="true"
        >
          <CheckCircle2 className="size-16 text-emerald-500" />
        </motion.div>
        <div role="status" aria-live="polite">
          <h1 className="text-2xl font-bold text-gray-900">Thank you!</h1>
          <p className="mt-2 text-gray-600">{submit.data.message || 'Thank you for your feedback'}</p>
          <p className="mt-1 text-sm text-gray-500">Your response has been recorded. You can close this page.</p>
        </div>
      </GlassCard>
    )
  } else {
    const form = formQuery.data
    const submitError = submit.isError ? toPublicError(submit.error).message : null
    content = (
      <>
        <header className="mb-6 px-1">
          <TextReveal text={form.title} className="text-3xl font-bold text-gray-900" />
          {form.description && <p className="mt-2 text-gray-600">{form.description}</p>}
          <p className="mt-3 text-xs text-gray-500">
            Fields marked <span className="text-red-500">*</span> are required.
          </p>
        </header>
        <GlassCard className="bg-white/70 p-5 sm:p-8">
          <DynamicForm form={form} submitting={submit.isPending} submitError={submitError} onSubmit={handleSubmit} />
        </GlassCard>
      </>
    )
  }

  return (
    <PageWrapper>
      <MeshBackground />
      <main className="mx-auto w-full max-w-xl px-4 py-8 sm:py-12">{content}</main>
    </PageWrapper>
  )
}
