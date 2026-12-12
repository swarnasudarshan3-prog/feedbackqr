import { forwardRef, useId, type ComponentPropsWithoutRef } from 'react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

interface AnimatedInputProps
  extends Omit<
    ComponentPropsWithoutRef<typeof motion.input>,
    'children'
  > {
  label?: string
  error?: string
  /** Helper text shown under the field; linked to the input via aria-describedby. */
  hint?: string
}

export const AnimatedInput = forwardRef<HTMLInputElement, AnimatedInputProps>(
  ({ label, error, hint, className, id, ...props }, ref) => {
    const autoId = useId()
    const inputId = id ?? autoId
    const errorId = `${inputId}-error`
    const hintId = `${inputId}-hint`
    const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ')
    return (
      <div>
        {label && (
          <label htmlFor={inputId} className="mb-1 block text-sm font-medium">
            {label}
          </label>
        )}
        <motion.input
          ref={ref}
          id={inputId}
          whileFocus={{ scale: 1.01 }}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cn(
            'w-full rounded-xl border-2 px-4 py-3 outline-none focus:border-purple-500',
            error ? 'border-red-500' : 'border-gray-200',
            className,
          )}
          {...props}
        />
        {hint && (
          <p id={hintId} className="mt-1 text-sm text-gray-600">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="mt-1 text-sm text-red-500">
            {error}
          </p>
        )}
      </div>
    )
  },
)
AnimatedInput.displayName = 'AnimatedInput'
