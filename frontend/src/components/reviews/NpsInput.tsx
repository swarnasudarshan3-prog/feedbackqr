import { useId } from 'react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

interface NpsInputProps {
  labelledBy: string
  value: number | null
  onChange: (value: number) => void
  invalid?: boolean
  describedBy?: string
}

/** 0-10 "how likely to recommend" scale rendered as native radios. */
export function NpsInput({ labelledBy, value, onChange, invalid, describedBy }: NpsInputProps) {
  const name = useId()
  return (
    <div>
      <div
        role="radiogroup"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="grid grid-cols-6 gap-2 sm:grid-cols-11"
      >
        {Array.from({ length: 11 }, (_, n) => (
          <motion.label
            key={n}
            whileHover={{ scale: 1.06, y: -2 }}
            whileTap={{ scale: 0.94 }}
            className="relative cursor-pointer"
          >
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => onChange(n)}
              aria-label={`${n} out of 10`}
              className="peer sr-only"
            />
            <span
              className={cn(
                'flex min-h-12 items-center justify-center rounded-xl border-2 text-base font-semibold transition-colors',
                value === n
                  ? 'border-transparent bg-linear-to-r from-purple-500 to-pink-500 text-white'
                  : 'border-gray-200 bg-white/70 text-gray-700 hover:border-purple-300',
                'peer-focus-visible:ring-2 peer-focus-visible:ring-purple-500 peer-focus-visible:ring-offset-2',
              )}
            >
              {n}
            </span>
          </motion.label>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-gray-500" aria-hidden="true">
        <span>Not at all likely</span>
        <span>Extremely likely</span>
      </div>
    </div>
  )
}
