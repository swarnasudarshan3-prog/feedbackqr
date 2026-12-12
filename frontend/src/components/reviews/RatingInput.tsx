import { useId } from 'react'
import { motion } from 'framer-motion'
import { Star } from 'lucide-react'
import { cn } from '@/lib/utils'

const LABELS = ['Terrible', 'Poor', 'Okay', 'Good', 'Excellent'] as const

interface RatingInputProps {
  /** Id of the element labelling this group. */
  labelledBy: string
  value: number | null
  onChange: (value: number) => void
  invalid?: boolean
  describedBy?: string
}

/** Accessible 1-5 star radio group; arrow keys work via native radio semantics. */
export function RatingInput({ labelledBy, value, onChange, invalid, describedBy }: RatingInputProps) {
  const name = useId()
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      className="flex flex-wrap items-center gap-1"
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = value !== null && n <= value
        return (
          <motion.label
            key={n}
            whileHover={{ scale: 1.12 }}
            whileTap={{ scale: 0.92 }}
            className="relative flex min-h-12 min-w-12 cursor-pointer items-center justify-center rounded-xl"
          >
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => onChange(n)}
              aria-label={`${n} of 5 stars, ${LABELS[n - 1]}`}
              className="peer sr-only"
            />
            <Star
              aria-hidden="true"
              className={cn(
                'size-9 transition-colors',
                filled ? 'fill-amber-400 text-amber-400' : 'fill-transparent text-gray-300',
              )}
            />
            <span className="pointer-events-none absolute inset-0 rounded-xl ring-purple-500 peer-focus-visible:ring-2" />
          </motion.label>
        )
      })}
      {value !== null && (
        <span aria-live="polite" className="ml-2 text-sm font-medium text-gray-600">
          {LABELS[value - 1]}
        </span>
      )}
    </div>
  )
}
