import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { GlassCard } from '@/components/ui/GlassCard'
import { GradientButton } from '@/components/ui/GradientButton'
import { TextReveal } from '@/components/ui/TextReveal'
import { useAuth } from '@/hooks/useAuth'

function getInitials(name: string | null, email: string): string {
  const source = name?.trim() || email
  const parts = source.split(/[\s@.]+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : source.slice(0, 2)
  return letters.toUpperCase()
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? '-'
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

export default function ProfilePage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [loggingOut, setLoggingOut] = useState(false)

  if (!user) return null

  const handleLogout = async () => {
    setLoggingOut(true)
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <PageWrapper className="px-4 py-10">
      <main className="mx-auto max-w-2xl">
        <TextReveal text="Your profile" className="mb-6 text-3xl font-bold text-gray-900" />
        <GlassCard className="bg-white/70">
          <div className="flex items-center gap-4">
            {user.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={`${user.full_name ?? user.email} avatar`}
                referrerPolicy="no-referrer"
                className="h-16 w-16 rounded-full object-cover"
              />
            ) : (
              <div
                role="img"
                aria-label="Avatar initials"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-linear-to-r from-purple-500 to-pink-500 text-xl font-semibold text-white"
              >
                {getInitials(user.full_name, user.email)}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-xl font-semibold text-gray-900">{user.full_name ?? 'Unnamed user'}</p>
              <p className="truncate text-gray-600">{user.email}</p>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-gray-500">Role</dt>
              <dd className="font-medium text-gray-900 capitalize">{user.role}</dd>
            </div>
            <div>
              <dt className="text-sm text-gray-500">Member since</dt>
              <dd className="font-medium text-gray-900">{formatDate(user.created_at)}</dd>
            </div>
          </dl>
          <div className="mt-6">
            <GradientButton type="button" onClick={handleLogout} disabled={loggingOut} aria-busy={loggingOut}>
              {loggingOut ? 'Logging out...' : 'Log out'}
            </GradientButton>
          </div>
        </GlassCard>
      </main>
    </PageWrapper>
  )
}
