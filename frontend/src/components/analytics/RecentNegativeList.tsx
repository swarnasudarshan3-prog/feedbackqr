import { Link } from 'react-router-dom'
import { AnimatedList } from '@/components/ui/AnimatedList'
import { SENTIMENT_COLORS, SENTIMENT_GLYPH } from '@/lib/sentimentColors'
import type { RecentResponse } from '@/types/analytics'

function firstText(r: RecentResponse): string | null {
  const a = r.answers.find((x) => x.question_type === 'text' && typeof x.value === 'string' && x.value.trim() !== '')
  return a && typeof a.value === 'string' ? a.value : null
}

function fmt(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function RecentNegativeList({ items, formId }: { items: RecentResponse[]; formId: number }) {
  return (
    <div>
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">No negative responses in this period.</p>
      ) : (
        <AnimatedList className="space-y-3">
          {items.map((r) => {
            const text = firstText(r)
            return (
              <article key={r.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-5 items-center justify-center rounded text-xs font-bold text-white"
                    style={{ backgroundColor: SENTIMENT_COLORS.negative }}
                  >
                    {SENTIMENT_GLYPH.negative}
                  </span>
                  <span className="font-semibold text-slate-900">Negative</span>
                  <time dateTime={r.submitted_at} className="text-xs text-slate-600">
                    {fmt(r.submitted_at)}
                  </time>
                </div>
                {r.sentiment?.summary ? (
                  <p className="mt-2 break-words text-slate-800">{r.sentiment.summary}</p>
                ) : null}
                {text ? <p className="mt-1 break-words italic text-slate-700">&ldquo;{text}&rdquo;</p> : null}
                {r.sentiment && r.sentiment.themes.length > 0 ? (
                  <ul className="mt-2 flex flex-wrap gap-1">
                    {r.sentiment.themes.map((t) => (
                      <li key={t} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                        {t}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </article>
            )
          })}
        </AnimatedList>
      )}
      <Link
        to={`/forms/${formId}/responses`}
        className="mt-4 inline-block text-sm font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900"
      >
        View all responses
      </Link>
    </div>
  )
}
