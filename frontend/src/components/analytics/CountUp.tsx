import { useEffect, useRef } from 'react'
import { animate, useReducedMotion } from 'framer-motion'

interface CountUpProps {
  value: number
  decimals?: number
  suffix?: string
  className?: string
}

function format(v: number, decimals: number, suffix: string): string {
  return `${v.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}${suffix}`
}

/** Animated number. Renders the final value statically under prefers-reduced-motion. */
export function CountUp({ value, decimals = 0, suffix = '', className }: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const reduce = useReducedMotion()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (reduce) {
      el.textContent = format(value, decimals, suffix)
      return
    }
    const controls = animate(0, value, {
      duration: 0.9,
      ease: 'easeOut',
      onUpdate: (v) => {
        el.textContent = format(v, decimals, suffix)
      },
      onComplete: () => {
        el.textContent = format(value, decimals, suffix)
      },
    })
    return () => controls.stop()
  }, [value, decimals, suffix, reduce])

  return (
    <span ref={ref} className={className}>
      {format(value, decimals, suffix)}
    </span>
  )
}
