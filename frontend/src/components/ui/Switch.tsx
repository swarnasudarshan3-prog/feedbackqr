import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/utils'

interface SwitchProps
  extends Omit<ComponentPropsWithoutRef<'button'>, 'role' | 'onClick' | 'type' | 'children'> {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}

/**
 * Small accessible on/off switch: a native button (so Space and Enter work for free) with
 * role="switch". Give it an accessible name with `aria-labelledby` or a `<label htmlFor>`.
 */
export function Switch({ checked, onCheckedChange, disabled, className, ...props }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent outline-none transition-colors focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-purple-600' : 'bg-gray-300',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none block size-5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0.5',
        )}
      />
    </button>
  )
}
