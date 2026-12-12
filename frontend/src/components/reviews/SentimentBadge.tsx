import { useId, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Smile, Meh, Frown, CircleDashed } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { SentimentOut } from '@/types/reviews'
import { SENTIMENT_STYLES } from './sentiment'

const ICONS = { positive: Smile, neutral: Meh, negative: Frown } as const

interface SentimentBadgeProps {
  sentiment: SentimentOut | null
}

/** Badge showing label + score; expandable to show summary and themes. */
export function SentimentBadge({ sentiment }: SentimentBadgeProps) {
  const [open, setOpen] = useState(false)
  const panelId = useId()

  if (!sentiment) {
    return (
      <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-dashed border-gray-300 px-3 text-xs font-medium text-gray-500">
        <CircleDashed aria-hidden="true" className="size-3.5" />
        Not analyzed
      </span>
    )
  }

  const style = SENTIMENT_STYLES[sentiment.label]
  const Icon = ICONS[sentiment.label]
  const hasDetails = Boolean(sentiment.summary) || sentiment.themes.length > 0
  const score = `${sentiment.score >= 0 ? '+' : ''}${sentiment.score.toFixed(2)}`

  return (
    <div className="flex flex-col items-start gap-2">
      <motion.button
        type="button"
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.96 }}
        onClick={() => setOpen((o) => !o)}
        disabled={!hasDetails}
        aria-expanded={hasDetails ? open : undefined}
        aria-controls={hasDetails ? panelId : undefined}
        title={sentiment.summary ?? undefined}
        className={cn(
          'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:cursor-default',
          style.className,
        )}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        <span>{style.label}</span>
        <span className="font-mono opacity-75" aria-label={`score ${score}`}>
          {score}
        </span>
        {hasDetails && (
          <ChevronDown
            aria-hidden="true"
            className={cn('size-3.5 transition-transform', open && 'rotate-180')}
          />
        )}
      </motion.button>
      <AnimatePresence initial={false}>
        {open && hasDetails && (
          <motion.div
            id={panelId}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden text-sm text-gray-700"
          >
            {sentiment.summary && <p className="mb-2">{sentiment.summary}</p>}
            {sentiment.themes.length > 0 && (
              <ul aria-label="Themes" className="flex flex-wrap gap-1.5">
                {sentiment.themes.map((t) => (
                  <li key={t} className="rounded-full bg-purple-100 px-2.5 py-0.5 text-xs text-purple-800">
                    {t}
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
