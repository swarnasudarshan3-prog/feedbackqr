import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { GradientButton } from '@/components/ui/GradientButton'
import {
  PASSWORD_HINT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MAX_MESSAGE,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MIN_MESSAGE,
} from '@/lib/passwordRules'
import {
  getErrorCode,
  getErrorMessage,
  getErrorStatus,
  getFieldErrorMessage,
  resetPassword,
} from '@/services/authService'
import type { ResetPasswordFormValues } from '@/types/auth'

const schema = z
  .object({
    password: z.string().min(PASSWORD_MIN_LENGTH, PASSWORD_MIN_MESSAGE).max(PASSWORD_MAX_LENGTH, PASSWORD_MAX_MESSAGE),
    confirm_password: z.string().min(1, 'Please confirm your password'),
  })
  .refine((v) => v.password === v.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  })

const INVALID_RESET_LINK_MESSAGE = 'This reset link is invalid or has expired.'
const RATE_LIMITED_MESSAGE = 'Too many attempts. Please wait a few minutes and try again.'

const linkClass = 'font-medium text-purple-600 underline-offset-2 hover:underline focus-visible:underline'

/** Reads `#token=...` from a location hash; null when absent or empty. */
function tokenFromHash(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token')
  return value ? value : null
}

type Phase = 'form' | 'success' | 'invalid'

export function ResetPasswordForm() {
  const location = useLocation()
  // The token lives only in this component's memory: never in storage, never in the URL.
  const [token, setToken] = useState<string | null>(() => tokenFromHash(location.hash))
  const [phase, setPhase] = useState<Phase>(() => (tokenFromHash(location.hash) ? 'form' : 'invalid'))
  const [serverError, setServerError] = useState<string | null>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormValues>({ resolver: zodResolver(schema), mode: 'onBlur' })

  // Drop the fragment from the address bar (and the history entry) as soon as it has been read.
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
  }, [])

  // Move focus to the outcome message so keyboard / screen-reader users land on the result.
  useEffect(() => {
    if (phase !== 'form') noticeRef.current?.focus()
  }, [phase])

  const onSubmit = async (values: ResetPasswordFormValues) => {
    if (!token) {
      setPhase('invalid')
      return
    }
    setServerError(null)
    try {
      await resetPassword(token, values.password)
      setToken(null)
      setPhase('success')
    } catch (err) {
      if (getErrorStatus(err) === 400 && getErrorCode(err) === 'invalid_reset_token') {
        setToken(null)
        setPhase('invalid')
        return
      }
      const passwordMessage = getFieldErrorMessage(err, 'password')
      if (passwordMessage) {
        setError('password', { message: passwordMessage })
        return
      }
      setServerError(
        getErrorStatus(err) === 429
          ? RATE_LIMITED_MESSAGE
          : getErrorMessage(err, 'Could not reset your password. Please try again.'),
      )
    }
  }

  if (phase === 'success') {
    return (
      <div className="space-y-5">
        <div
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          className="rounded-lg bg-green-50 px-3 py-3 text-sm text-green-800 outline-none"
        >
          Your password has been reset. You have been signed out everywhere, so log in with your new password.
        </div>
        <p className="text-center text-sm">
          <Link to="/login" className={linkClass}>
            Log in
          </Link>
        </p>
      </div>
    )
  }

  if (phase === 'invalid') {
    return (
      <div className="space-y-5">
        <div
          ref={noticeRef}
          tabIndex={-1}
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-3 text-sm text-red-700 outline-none"
        >
          {INVALID_RESET_LINK_MESSAGE}
        </div>
        <p className="text-center text-sm">
          <Link to="/forgot-password" className={linkClass}>
            Request a new reset link
          </Link>
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4" aria-label="Choose a new password">
        {serverError && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
            {serverError}
          </p>
        )}
        <AnimatedInput
          label="New password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 15 characters"
          hint={PASSWORD_HINT}
          error={errors.password?.message}
          {...register('password')}
        />
        <AnimatedInput
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          placeholder="Repeat your new password"
          error={errors.confirm_password?.message}
          {...register('confirm_password')}
        />
        <GradientButton type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className="w-full">
          {isSubmitting ? 'Resetting...' : 'Reset password'}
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
