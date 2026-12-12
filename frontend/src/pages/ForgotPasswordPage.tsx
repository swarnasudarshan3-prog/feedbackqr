import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { TextReveal } from '@/components/ui/TextReveal'
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm'

export default function ForgotPasswordPage() {
  return (
    <PageWrapper className="flex items-center justify-center px-4 py-10">
      <MeshBackground />
      <main className="w-full max-w-md">
        <TextReveal text="Forgot your password?" className="mb-2 justify-center text-4xl font-bold text-gray-900" />
        <p className="mb-6 text-center text-gray-600">Enter your email and we will send you a link to reset it.</p>
        <GlassCard className="bg-white/60">
          <ForgotPasswordForm />
        </GlassCard>
      </main>
    </PageWrapper>
  )
}
