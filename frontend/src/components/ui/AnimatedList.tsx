import { Children, type ReactNode } from 'react'
import { motion, type Variants } from 'framer-motion'
import { cn } from '@/lib/utils'

interface AnimatedListProps {
  children: ReactNode
  className?: string
}

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.1 } },
}

const item: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0 },
}

export function AnimatedList({ children, className }: AnimatedListProps) {
  const items = Children.toArray(children)
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={container}
      className={cn(className)}
    >
      {items.map((child, i) => (
        <motion.div key={i} variants={item}>
          {child}
        </motion.div>
      ))}
    </motion.div>
  )
}
