import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { GradientButton } from '@/components/ui/GradientButton'
import { useAuth } from '@/hooks/useAuth'
import {
  PASSWORD_HINT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MAX_MESSAGE,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MIN_MESSAGE,
} from '@/lib/passwordRules'
import { getErrorMessage, getErrorStatus, getFieldErrorMessage } from '@/services/authService'
import type { RegisterFormValues } from '@/types/auth'
import { GoogleLoginButton } from './GoogleLoginButton'


const registerSchema = z
  .object({
    full_name: z.string().trim().max(100, 'Name must be 100 characters or fewer'),
    email: z.string().min(1, 'Email is required').email('Enter a valid email address'),
    password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, PASSWORD_MIN_MESSAGE)
      .max(PASSWORD_MAX_LENGTH, PASSWORD_MAX_MESSAGE),
    confirm_password: z.string().min(1, 'Please confirm your password'),
  })
  .refine((v) => v.password === v.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  })

export function RegisterForm() {
  const { register: registerUser } = useAuth()
  const [serverError, setServerError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({ resolver: zodResolver(registerSchema), mode: 'onBlur' })

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null)
    try {
      await registerUser({
        email: values.email,
        password: values.password,
        ...(values.full_name ? { full_name: values.full_name } : {}),
      })
      // RegisterPage redirects once the user is set.
    } catch (err) {
      const passwordMessage = getFieldErrorMessage(err, 'password')
      if (passwordMessage) {
        setError('password', { message: passwordMessage })
        return
      }
      setServerError(
        getErrorStatus(err) === 409
          ? 'An account with this email already exists. Try signing in instead.'
          : getErrorMessage(err, 'Could not create your account. Please try again.'),
      )
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4" aria-label="Create account">
        {serverError && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
            {serverError}
          </p>
        )}
        <AnimatedInput
          label="Full name (optional)"
          type="text"
          autoComplete="name"
          placeholder="Ada Lovelace"
          error={errors.full_name?.message}
          {...register('full_name')}
        />
        <AnimatedInput
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        <AnimatedInput
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 15 characters"
          hint={PASSWORD_HINT}
          error={errors.password?.message}
          {...register('password')}
        />
        <AnimatedInput
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          placeholder="Repeat your password"
          error={errors.confirm_password?.message}
          {...register('confirm_password')}
        />
        <GradientButton type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className="w-full">
          {isSubmitting ? 'Creating account...' : 'Create account'}
        </GradientButton>
      </form>
      <div className="flex items-center gap-3 text-xs text-gray-500" aria-hidden="true">
        <span className="h-px flex-1 bg-gray-300" />
        or
        <span className="h-px flex-1 bg-gray-300" />
      </div>
      <GoogleLoginButton label="Sign up with Google" />
      <p className="text-center text-sm text-gray-600">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-purple-600 underline-offset-2 hover:underline focus-visible:underline">
          Sign in
        </Link>
      </p>
    </div>
  )
}
