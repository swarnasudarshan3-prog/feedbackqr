import type { ReactNode } from 'react'
import { GlassCard } from '@/components/ui/GlassCard'
import { cn } from '@/lib/utils'

interface AnalyticsCardProps {
  title?: string
  description?: string
  children: ReactNode
  className?: string
}

/** GlassCard tuned for the light app background. */
export function AnalyticsCard({ title, description, children, className }: AnalyticsCardProps) {
  return (
    <GlassCard
      className={cn(
        'min-w-0 border-slate-200 bg-white/80 p-4 text-slate-900 shadow-md sm:p-6',
        className,
      )}
    >
      {title ? <h2 className="text-base font-semibold text-slate-900">{title}</h2> : null}
      {description ? <p className="mt-1 text-sm text-slate-600">{description}</p> : null}
      <div className={title ? 'mt-4' : undefined}>{children}</div>
    </GlassCard>
  )
}
