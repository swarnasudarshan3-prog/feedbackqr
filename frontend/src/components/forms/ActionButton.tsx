import type { ComponentProps } from 'react'
import { motion } from 'framer-motion'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

type Tone = 'neutral' | 'danger' | 'primary'

const toneClasses: Record<Tone, string> = {
  neutral: 'border-gray-300 bg-white/70 text-gray-800 hover:bg-white',
  danger: 'border-red-300 bg-white/70 text-red-700 hover:bg-red-50',
  primary: 'border-purple-300 bg-purple-50 text-purple-800 hover:bg-purple-100',
}

const base =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50'

const hover = { scale: 1.04, y: -1 }
const tap = { scale: 0.96 }

interface ToneProps {
  tone?: Tone
}

type ActionButtonProps = ComponentProps<typeof motion.button> & ToneProps

export function ActionButton({ tone = 'neutral', className, ...props }: ActionButtonProps) {
  return (
    <motion.button
      type="button"
      whileHover={props.disabled ? undefined : hover}
      whileTap={props.disabled ? undefined : tap}
      className={cn(base, toneClasses[tone], className)}
      {...props}
    />
  )
}

const MotionLink = motion.create(Link)

type ActionLinkProps = ComponentProps<typeof MotionLink> & ToneProps

export function ActionLink({ tone = 'neutral', className, ...props }: ActionLinkProps) {
  return (
    <MotionLink
      whileHover={hover}
      whileTap={tap}
      className={cn(base, toneClasses[tone], className)}
      {...props}
    />
  )
}

/** Link styled and animated like GradientButton (primary navigation CTA). */
export function GradientLink({ className, ...props }: ComponentProps<typeof MotionLink>) {
  return (
    <MotionLink
      whileHover={{ scale: 1.02, y: -2 }}
      whileTap={{ scale: 0.98 }}
      className={cn(
        'inline-block rounded-full bg-linear-to-r from-purple-500 to-pink-500 px-6 py-3 font-semibold text-white outline-none hover:shadow-lg focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2',
        className,
      )}
      {...props}
    />
  )
}
