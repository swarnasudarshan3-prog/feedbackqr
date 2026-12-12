import { useState } from 'react'
import { GradientButton } from '@/components/ui/GradientButton'
import { fetchGoogleAuthUrl, getErrorMessage } from '@/services/authService'
import { clearPkceSession, createPkceChallenge, storePkceSession } from '@/lib/pkce'

export function GoogleLoginButton({ label = 'Continue with Google' }: { label?: string }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleClick = async () => {
    setLoading(true)
    setError(null)
    try {
      const { nonce, code_verifier, code_challenge } = await createPkceChallenge()
      // Stored BEFORE navigating away; the callback page consumes it exactly once.
      storePkceSession({ nonce, code_verifier })
      const url = await fetchGoogleAuthUrl(nonce, code_challenge)
      window.location.assign(url)
    } catch (err) {
      clearPkceSession()
      setError(getErrorMessage(err, 'Google sign-in is unavailable right now.'))
      setLoading(false)
    }
  }

  return (
    <div>
      <GradientButton
        type="button"
        onClick={handleClick}
        disabled={loading}
        aria-busy={loading}
        className="w-full border border-gray-300 bg-none bg-white text-gray-800 focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:outline-none"
      >
        {loading ? 'Redirecting to Google...' : label}
      </GradientButton>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-500">
          {error}
        </p>
      )}
    </div>
  )
}
