import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { GradientButton } from '@/components/ui/GradientButton'
import { useAuth } from '@/hooks/useAuth'
import { getErrorMessage, getErrorStatus } from '@/services/authService'
import type { LoginFormValues } from '@/types/auth'
import { GoogleLoginButton } from './GoogleLoginButton'

const schema = z.object({
  email: z.string().min(1, 'Email is required').email('Enter a valid email address'),
  // No minimum here: accounts created under older, shorter rules must still be able to sign in.
  password: z.string().min(1, 'Password is required'),
})

export function LoginForm() {
  const { login } = useAuth()
  const [serverError, setServerError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({ resolver: zodResolver(schema), mode: 'onBlur' })

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null)
    try {
      await login(values.email, values.password)
      // LoginPage redirects once the user is set.
    } catch (err) {
      setServerError(
        getErrorStatus(err) === 401
          ? 'Incorrect email or password. If you signed up with Google, use the Google button.'
          : getErrorMessage(err, 'Could not sign in. Please try again.'),
      )
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4" aria-label="Sign in">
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
        <AnimatedInput
          label="Password"
          type="password"
          autoComplete="current-password"
          placeholder="Your password"
          error={errors.password?.message}
          {...register('password')}
        />
        <p className="text-right text-sm">
          <Link to="/forgot-password" className="font-medium text-purple-600 underline-offset-2 hover:underline focus-visible:underline">
            Forgot password?
          </Link>
        </p>
        <GradientButton type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className="w-full">
          {isSubmitting ? 'Signing in...' : 'Sign in'}
        </GradientButton>
      </form>
      <div className="flex items-center gap-3 text-xs text-gray-500" aria-hidden="true">
        <span className="h-px flex-1 bg-gray-300" />
        or
        <span className="h-px flex-1 bg-gray-300" />
      </div>
      <GoogleLoginButton />
      <p className="text-center text-sm text-gray-600">
        No account yet?{' '}
        <Link to="/register" className="font-medium text-purple-600 underline-offset-2 hover:underline focus-visible:underline">
          Create one
        </Link>
      </p>
    </div>
  )
}
