import type { ReactNode } from 'react'
import { AnalyticsCard } from '@/components/analytics/AnalyticsCard'
import { CountUp } from '@/components/analytics/CountUp'

interface StatCardProps {
  label: string
  /** null renders an em dash (no data). */
  value: number | null
  decimals?: number
  suffix?: string
  hint?: ReactNode
}

export function StatCard({ label, value, decimals = 0, suffix = '', hint }: StatCardProps) {
  return (
    <AnalyticsCard>
      <p className="text-sm font-medium text-slate-600">{label}</p>
      <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
        {value === null ? (
          <span aria-label="No data">&mdash;</span>
        ) : (
          <CountUp value={value} decimals={decimals} suffix={suffix} />
        )}
      </p>
      {hint ? <p className="mt-1 text-xs text-slate-600">{hint}</p> : null}
    </AnalyticsCard>
  )
}
