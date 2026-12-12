import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { GradientButton } from '@/components/ui/GradientButton'
import { getErrorStatus, requestPasswordReset } from '@/services/authService'
import type { ForgotPasswordFormValues } from '@/types/auth'

const schema = z.object({
  email: z.string().min(1, 'Email is required').email('Enter a valid email address'),
})

/** Same text for every account, so the page never reveals whether an email is registered. */
const FORGOT_PASSWORD_CONFIRMATION =
  "If an account exists for that email, we've sent a reset link. It expires in 30 minutes."
const RATE_LIMITED_MESSAGE = 'Too many requests. Please wait a few minutes and try again.'
const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.'

const linkClass = 'font-medium text-purple-600 underline-offset-2 hover:underline focus-visible:underline'

export function ForgotPasswordForm() {
  const [serverError, setServerError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const confirmationRef = useRef<HTMLDivElement>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({ resolver: zodResolver(schema), mode: 'onBlur' })

  // Move focus to the confirmation so keyboard / screen-reader users land on the result.
  useEffect(() => {
    if (sent) confirmationRef.current?.focus()
  }, [sent])

  const onSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError(null)
    try {
      await requestPasswordReset(values.email)
      setSent(true)
    } catch (err) {
      // Only throttling and connectivity problems are shown; every answer that reached the
      // server's normal path is the same 202, so nothing here depends on the account existing.
      setServerError(getErrorStatus(err) === 429 ? RATE_LIMITED_MESSAGE : GENERIC_ERROR_MESSAGE)
    }
  }

  if (sent) {
    return (
      <div className="space-y-5">
        <div
          ref={confirmationRef}
          tabIndex={-1}
          role="status"
          className="rounded-lg bg-green-50 px-3 py-3 text-sm text-green-800 outline-none"
        >
          {FORGOT_PASSWORD_CONFIRMATION}
        </div>
        <p className="text-center text-sm text-gray-600">
          <Link to="/login" className={linkClass}>
            Back to sign in
          </Link>
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4" aria-label="Request a password reset">
        {serverError && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
            {serverError}
          </p>
        )}
        <AnimatedInput
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        <GradientButton type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className="w-full">
          {isSubmitting ? 'Sending...' : 'Send reset link'}
        </GradientButton>
      </form>
      <p className="text-center text-sm text-gray-600">
        <Link to="/login" className={linkClass}>
          Back to sign in
        </Link>
      </p>
    </div>
  )
}
