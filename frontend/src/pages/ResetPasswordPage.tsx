import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { TextReveal } from '@/components/ui/TextReveal'
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm'

export default function ResetPasswordPage() {
  return (
    <PageWrapper className="flex items-center justify-center px-4 py-10">
      <MeshBackground />
      <main className="w-full max-w-md">
        <TextReveal text="Choose a new password" className="mb-2 justify-center text-4xl font-bold text-gray-900" />
        <p className="mb-6 text-center text-gray-600">You will be signed out everywhere once it is changed.</p>
        <GlassCard className="bg-white/60">
          <ResetPasswordForm />
        </GlassCard>
      </main>
    </PageWrapper>
  )
}
