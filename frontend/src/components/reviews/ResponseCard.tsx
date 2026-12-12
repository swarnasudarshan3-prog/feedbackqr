import { motion } from 'framer-motion'
import { Loader2, Sparkles, Trash2 } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import type { AnswerOut, ResponseOut } from '@/types/reviews'
import { SentimentBadge } from './SentimentBadge'

function formatAnswer(a: AnswerOut): string {
  if (Array.isArray(a.value)) return a.value.join(', ')
  if (a.question_type === 'rating') return `${a.value} / 5`
  if (a.question_type === 'nps') return `${a.value} / 10`
  return String(a.value)
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
}

interface ResponseCardProps {
  response: ResponseOut
  analyzing: boolean
  onAnalyze: (id: number) => void
  onDelete: (response: ResponseOut) => void
}

export function ResponseCard({ response, analyzing, onAnalyze, onDelete }: ResponseCardProps) {
  return (
    <GlassCard className="bg-white/60 p-4 hover:shadow-2xl sm:p-6">
      <article aria-label={`Response ${response.id}`}>
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-gray-500">Submitted</p>
            <time dateTime={response.submitted_at} className="text-sm font-medium text-gray-800">
              {formatDate(response.submitted_at)}
            </time>
          </div>
          <SentimentBadge sentiment={response.sentiment} />
        </header>

        <dl className="flex flex-col gap-3">
          {response.answers.map((a) => (
            <div key={a.question_id}>
              <dt className="text-xs font-medium text-gray-500">{a.question_label}</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-gray-900">{formatAnswer(a)}</dd>
            </div>
          ))}
          {response.answers.length === 0 && <p className="text-sm text-gray-500">No answers recorded.</p>}
        </dl>

        <footer className="mt-4 flex flex-wrap gap-2 border-t border-white/40 pt-3">
          <motion.button
            type="button"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => onAnalyze(response.id)}
            disabled={analyzing}
            aria-label={`${response.sentiment ? 'Re-analyze' : 'Analyze'} response ${response.id}`}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-purple-300 bg-white/70 px-4 text-sm font-medium text-purple-700 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-60"
          >
            {analyzing ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <Sparkles aria-hidden="true" className="size-4" />
            )}
            {analyzing ? 'Analyzing...' : response.sentiment ? 'Re-analyze' : 'Analyze'}
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => onDelete(response)}
            aria-label={`Delete response ${response.id}`}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-red-300 bg-white/70 px-4 text-sm font-medium text-red-700 outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Delete
          </motion.button>
        </footer>
      </article>
    </GlassCard>
  )
}
