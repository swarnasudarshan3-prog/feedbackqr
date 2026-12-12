import type { ComponentProps } from 'react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

type GradientButtonProps = ComponentProps<typeof motion.button>

export function GradientButton({ children, className, ...props }: GradientButtonProps) {
  return (
    <motion.button
      type="button"
      whileHover={{ scale: 1.02, y: -2 }}
      whileTap={{ scale: 0.98 }}
      className={cn(
        'rounded-full bg-linear-to-r from-purple-500 to-pink-500 px-6 py-3 font-semibold text-white hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </motion.button>
  )
}
