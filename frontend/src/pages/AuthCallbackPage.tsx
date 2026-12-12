import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { TextReveal } from '@/components/ui/TextReveal'
import { GradientButton } from '@/components/ui/GradientButton'
import { useAuth } from '@/hooks/useAuth'
import { exchangeGoogleCode, getErrorCode, getErrorMessage } from '@/services/authService'
import { takePkceSession } from '@/lib/pkce'

const UNSTARTED_SIGN_IN_ERROR = 'This sign-in was not started in this browser. Please try again.'

/** Removes the one-time OAuth values from the address bar (keeps the router's history state). */
function stripOAuthParams(): void {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('code') && !url.searchParams.has('state')) return
  url.searchParams.delete('code')
  url.searchParams.delete('state')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export default function AuthCallbackPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { loginWithToken } = useAuth()
  const [requestError, setRequestError] = useState<string | null>(null)
  // The code and the stored PKCE values are single-use; guard against StrictMode's double effect.
  const started = useRef(false)

  const code = params.get('code')
  const state = params.get('state')
  const paramError =
    code && state
      ? null
      : params.get('error')
        ? 'Google sign-in was cancelled or denied.'
        : 'The sign-in link is missing required information.'
  const error = paramError ?? requestError

  useEffect(() => {
    if (started.current) return
    started.current = true

    // Consume (read + remove) the values saved before the redirect, whatever happens next.
    const pkce = takePkceSession()
    stripOAuthParams()
    if (!code || !state) return
    if (!pkce) {
      // Opened in another browser/tab session: possible login CSRF. Never call the API.
      setRequestError(UNSTARTED_SIGN_IN_ERROR)
      return
    }

    exchangeGoogleCode({ code, state, nonce: pkce.nonce, code_verifier: pkce.code_verifier })
      .then((token) => loginWithToken(token))
      .then(() => navigate('/dashboard', { replace: true }))
      .catch((err: unknown) =>
        setRequestError(
          getErrorCode(err) === 'invalid_state'
            ? UNSTARTED_SIGN_IN_ERROR
            : getErrorMessage(err, 'Google sign-in failed. Please try again.'),
        ),
      )
  }, [code, state, navigate, loginWithToken])

  return (
    <PageWrapper className="flex items-center justify-center px-4 py-10">
      <MeshBackground />
      <main className="w-full max-w-md">
        <GlassCard className="bg-white/60 text-center">
          {error ? (
            <div role="alert" className="space-y-4">
              <TextReveal text="Sign-in failed" as="h1" className="justify-center text-3xl font-bold text-gray-900" />
              <p className="text-gray-700">{error}</p>
              <Link to="/login" className="inline-block focus-visible:outline-none">
                <GradientButton type="button" tabIndex={-1}>
                  Back to sign in
                </GradientButton>
              </Link>
            </div>
          ) : (
            <div role="status" aria-live="polite" className="space-y-4">
              <TextReveal text="Signing you in" as="h1" className="justify-center text-3xl font-bold text-gray-900" />
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-purple-500" aria-hidden="true" />
              <p className="text-gray-600">Completing Google sign-in...</p>
            </div>
          )}
        </GlassCard>
      </main>
    </PageWrapper>
  )
}
