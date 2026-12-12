import { motion } from 'framer-motion'
import { DAY_OPTIONS } from '@/components/analytics/utils'
import { cn } from '@/lib/utils'
import type { AnalyticsDays } from '@/types/analytics'

interface DateRangeSelectProps {
  value: AnalyticsDays
  onChange: (days: AnalyticsDays) => void
}

export function DateRangeSelect({ value, onChange }: DateRangeSelectProps) {
  return (
    <div role="group" aria-label="Date range" className="inline-flex rounded-full border border-slate-300 bg-white p-1">
      {DAY_OPTIONS.map((d) => (
        <motion.button
          key={d}
          type="button"
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.97 }}
          aria-pressed={d === value}
          onClick={() => onChange(d)}
          className={cn(
            'rounded-full px-3 py-1.5 text-sm font-medium transition-colors',
            d === value ? 'bg-violet-700 text-white' : 'text-slate-700 hover:bg-slate-100',
          )}
        >
          {d} days
        </motion.button>
      ))}
    </div>
  )
}
