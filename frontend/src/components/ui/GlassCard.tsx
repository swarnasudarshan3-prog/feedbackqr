import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

interface GlassCardProps {
  children: ReactNode
  className?: string
}

export function GlassCard({ children, className }: GlassCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ scale: 1.02, y: -5 }}
      className={cn(
        'rounded-2xl border border-white/20 bg-white/10 p-6 shadow-xl backdrop-blur-lg',
        className,
      )}
    >
      {children}
    </motion.div>
  )
}
