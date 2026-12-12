import { useId } from 'react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

interface ChoiceInputProps {
  labelledBy: string
  options: string[]
  value: string | null
  onChange: (value: string) => void
  invalid?: boolean
  describedBy?: string
}

export function ChoiceInput({ labelledBy, options, value, onChange, invalid, describedBy }: ChoiceInputProps) {
  const name = useId()
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      className="flex flex-col gap-2"
    >
      {options.map((opt) => {
        const selected = value === opt
        return (
          <motion.label
            key={opt}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            className={cn(
              'relative flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-3 transition-colors',
              selected ? 'border-purple-500 bg-purple-50' : 'border-gray-200 bg-white/70 hover:border-purple-300',
              'has-focus-visible:ring-2 has-focus-visible:ring-purple-500 has-focus-visible:ring-offset-2',
            )}
          >
            <input
              type="radio"
              name={name}
              value={opt}
              checked={selected}
              onChange={() => onChange(opt)}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full border-2',
                selected ? 'border-purple-500' : 'border-gray-300',
              )}
            >
              {selected && <span className="size-2.5 rounded-full bg-purple-500" />}
            </span>
            <span className="text-base text-gray-800">{opt}</span>
          </motion.label>
        )
      })}
    </div>
  )
}
