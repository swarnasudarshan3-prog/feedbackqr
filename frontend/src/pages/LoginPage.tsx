import { Navigate, useLocation } from 'react-router-dom'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { TextReveal } from '@/components/ui/TextReveal'
import { LoginForm } from '@/components/auth/LoginForm'
import { useAuth } from '@/hooks/useAuth'
import type { LocationFromState } from '@/types/auth'

export default function LoginPage() {
  const { user, isLoading } = useAuth()
  const location = useLocation()
  const from = (location.state as LocationFromState | null)?.from

  if (!isLoading && user) {
    const target = from ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}` : '/dashboard'
    return <Navigate to={target} replace />
  }

  return (
    <PageWrapper className="flex items-center justify-center px-4 py-10">
      <MeshBackground />
      <main className="w-full max-w-md">
        <TextReveal text="Welcome back" className="mb-2 justify-center text-4xl font-bold text-gray-900" />
        <p className="mb-6 text-center text-gray-600">Sign in to manage your feedback forms.</p>
        <GlassCard className="bg-white/60">
          <LoginForm />
        </GlassCard>
      </main>
    </PageWrapper>
  )
}
