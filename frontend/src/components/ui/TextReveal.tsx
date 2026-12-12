import { motion, type Variants } from 'framer-motion'
import { cn } from '@/lib/utils'

interface TextRevealProps {
  text: string
  className?: string
  as?: 'h1' | 'h2' | 'h3' | 'p'
  /** Delay between words in seconds. */
  stagger?: number
}

export function TextReveal({ text, className, as = 'h1', stagger = 0.08 }: TextRevealProps) {
  const words = text.split(' ').filter(Boolean)
  const container: Variants = {
    hidden: {},
    visible: { transition: { staggerChildren: stagger } },
  }
  const word: Variants = {
    hidden: { opacity: 0, y: '100%' },
    visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: 'easeOut' } },
  }
  const Tag = motion[as]
  return (
    <Tag
      aria-label={text}
      initial="hidden"
      animate="visible"
      variants={container}
      className={cn('flex flex-wrap gap-x-[0.3em]', className)}
    >
      {words.map((w, i) => (
        <span key={`${w}-${i}`} aria-hidden="true" className="inline-block overflow-hidden">
          <motion.span variants={word} className="inline-block">
            {w}
          </motion.span>
        </span>
      ))}
    </Tag>
  )
}
