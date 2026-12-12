import { Navigate } from 'react-router-dom'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { TextReveal } from '@/components/ui/TextReveal'
import { RegisterForm } from '@/components/auth/RegisterForm'
import { useAuth } from '@/hooks/useAuth'

export default function RegisterPage() {
  const { user, isLoading } = useAuth()

  if (!isLoading && user) return <Navigate to="/dashboard" replace />

  return (
    <PageWrapper className="flex items-center justify-center px-4 py-10">
      <MeshBackground />
      <main className="w-full max-w-md">
        <TextReveal text="Create your account" className="mb-2 justify-center text-4xl font-bold text-gray-900" />
        <p className="mb-6 text-center text-gray-600">Start collecting feedback in minutes.</p>
        <GlassCard className="bg-white/60">
          <RegisterForm />
        </GlassCard>
      </main>
    </PageWrapper>
  )
}
