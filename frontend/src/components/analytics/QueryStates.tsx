import { AnalyticsCard } from '@/components/analytics/AnalyticsCard'
import { GradientButton } from '@/components/ui/GradientButton'

export function SkeletonBlock({ className = 'h-24' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl bg-slate-200 ${className}`} />
}

export function LoadingGrid({ cards = 4 }: { cards?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading analytics</span>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: cards }, (_, i) => (
          <SkeletonBlock key={i} className="h-28" />
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <SkeletonBlock className="h-72" />
        <SkeletonBlock className="h-72" />
      </div>
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <AnalyticsCard>
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="font-semibold text-red-700">Something went wrong</p>
        <p className="text-sm text-slate-700">{message}</p>
        <GradientButton onClick={onRetry}>Retry</GradientButton>
      </div>
    </AnalyticsCard>
  )
}
