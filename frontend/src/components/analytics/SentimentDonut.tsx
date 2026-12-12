import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { ChartFrame, EmptyChart } from '@/components/analytics/ChartFrame'
import {
  SENTIMENT_COLORS,
  SENTIMENT_GLYPH,
  SENTIMENT_KEYS,
  SENTIMENT_LABELS,
} from '@/lib/sentimentColors'
import type { SentimentCounts } from '@/types/analytics'

interface SentimentDonutProps {
  counts: SentimentCounts
}

export function SentimentDonut({ counts }: SentimentDonutProps) {
  const total = SENTIMENT_KEYS.reduce((sum, k) => sum + counts[k], 0)
  const data = SENTIMENT_KEYS.map((k) => ({ key: k, name: SENTIMENT_LABELS[k], value: counts[k] }))
  const pct = (n: number): string => (total === 0 ? '0%' : `${Math.round((n / total) * 100)}%`)

  const summary = `Sentiment distribution of ${total} responses: ${data
    .map((d) => `${d.name} ${d.value} (${pct(d.value)})`)
    .join(', ')}.`

  return (
    <div>
      <ChartFrame
        summary={summary}
        table={{
          caption: 'Sentiment distribution',
          headers: ['Sentiment', 'Responses', 'Share'],
          rows: data.map((d) => [d.name, d.value, pct(d.value)]),
        }}
        heightClass="h-52"
      >
        {total === 0 ? (
          <EmptyChart message="No responses yet." />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <defs>
                <pattern id="sd-neutral" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="6" height="6" fill={SENTIMENT_COLORS.neutral} />
                  <rect width="2" height="6" fill="#fff" fillOpacity="0.45" />
                </pattern>
                <pattern id="sd-negative" width="6" height="6" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" fill={SENTIMENT_COLORS.negative} />
                  <circle cx="3" cy="3" r="1.2" fill="#fff" fillOpacity="0.5" />
                </pattern>
                <pattern id="sd-unanalyzed" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                  <rect width="6" height="6" fill={SENTIMENT_COLORS.unanalyzed} />
                  <rect width="6" height="1.5" fill="#fff" fillOpacity="0.45" />
                </pattern>
              </defs>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius="55%"
                outerRadius="90%"
                paddingAngle={2}
                stroke="#fff"
              >
                {data.map((d) => (
                  <Cell
                    key={d.key}
                    fill={d.key === 'positive' ? SENTIMENT_COLORS.positive : `url(#sd-${d.key})`}
                  />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        )}
      </ChartFrame>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-slate-800">
        {data.map((d) => (
          <li key={d.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-xs font-bold text-white"
              style={{ backgroundColor: SENTIMENT_COLORS[d.key] }}
            >
              {SENTIMENT_GLYPH[d.key]}
            </span>
            <span>
              {d.name}: <strong>{d.value}</strong> ({pct(d.value)})
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
