import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AnimatedList } from '@/components/ui/AnimatedList'
import { Badge } from '@/components/ui/badge'
import { AnalyticsCard } from '@/components/analytics/AnalyticsCard'
import { ChartFrame, EmptyChart } from '@/components/analytics/ChartFrame'
import { buildBuckets } from '@/components/analytics/utils'
import { BRAND_COLOR } from '@/lib/sentimentColors'
import type { QuestionStat } from '@/types/analytics'

function QuestionItem({ q }: { q: QuestionStat }) {
  const buckets = buildBuckets(q)
  const total = buckets.reduce((s, b) => s + b.count, 0)
  const avgText = q.avg === null ? 'no average yet' : `average ${q.avg.toFixed(1)}`

  return (
    <AnalyticsCard>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 break-words text-sm font-semibold text-slate-900">{q.label}</h3>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant="outline" className="border-slate-300 text-slate-700">
            {q.type}
          </Badge>
          {q.type === 'rating' || q.type === 'nps' ? (
            <span className="text-sm font-medium text-slate-800">
              Avg: {q.avg === null ? '\u2014' : q.avg.toFixed(1)}
            </span>
          ) : null}
        </div>
      </div>
      <div className="mt-3">
        {q.type === 'text' ? (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
            Text answers are summarized in Top themes and the response list.
          </p>
        ) : (
          <ChartFrame
            summary={`${q.label}: ${total} answers, ${avgText}.`}
            table={{
              caption: `Answer distribution for ${q.label}`,
              headers: ['Answer', 'Count'],
              rows: buckets.map((b) => [b.value, b.count]),
            }}
            heightClass="h-48"
          >
            {total === 0 ? (
              <EmptyChart message="No answers yet." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={buckets} margin={{ top: 16, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="value" tick={{ fill: '#475569', fontSize: 12 }} interval={0} />
                  <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Answers" fill={BRAND_COLOR} radius={[4, 4, 0, 0]} label={{ position: 'top', fill: '#334155', fontSize: 11 }} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartFrame>
        )}
      </div>
    </AnalyticsCard>
  )
}

export function QuestionBreakdown({ questions }: { questions: QuestionStat[] }) {
  if (questions.length === 0) {
    return (
      <AnalyticsCard>
        <p className="text-sm text-slate-600">This form has no questions yet.</p>
      </AnalyticsCard>
    )
  }
  return (
    <AnimatedList className="grid gap-4 lg:grid-cols-2">
      {questions.map((q) => (
        <QuestionItem key={q.question_id} q={q} />
      ))}
    </AnimatedList>
  )
}
