import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ChartFrame, EmptyChart } from '@/components/analytics/ChartFrame'
import { shortDate } from '@/components/analytics/utils'
import {
  SENTIMENT_COLORS,
  SENTIMENT_DASH,
  SENTIMENT_LABELS,
} from '@/lib/sentimentColors'
import type { SentimentLabel, SentimentTrendPoint } from '@/types/analytics'

const SERIES: readonly SentimentLabel[] = ['positive', 'neutral', 'negative']

interface SentimentTrendChartProps {
  data: SentimentTrendPoint[]
}

export function SentimentTrendChart({ data }: SentimentTrendChartProps) {
  const totals = SERIES.map((k) => ({ k, n: data.reduce((s, p) => s + p[k], 0) }))
  const any = totals.some((t) => t.n > 0)
  const summary = any
    ? `Sentiment trend by day. Totals: ${totals.map((t) => `${SENTIMENT_LABELS[t.k]} ${t.n}`).join(', ')}.`
    : 'No analyzed responses in this period.'

  return (
    <ChartFrame
      summary={summary}
      table={{
        caption: 'Sentiment per day',
        headers: ['Date', 'Positive', 'Neutral', 'Negative'],
        rows: data.map((p) => [p.date, p.positive, p.neutral, p.negative]),
      }}
    >
      {!any ? (
        <EmptyChart message="No analyzed responses in this period." />
      ) : (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: '#475569', fontSize: 12 }} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 12 }} />
            <Tooltip labelFormatter={(l) => shortDate(String(l))} />
            <Legend />
            {SERIES.map((k) => (
              <Line
                key={k}
                type="monotone"
                dataKey={k}
                name={SENTIMENT_LABELS[k]}
                stroke={SENTIMENT_COLORS[k]}
                strokeDasharray={SENTIMENT_DASH[k]}
                strokeWidth={2.5}
                dot={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartFrame>
  )
}
