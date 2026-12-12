import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ChartFrame, EmptyChart } from '@/components/analytics/ChartFrame'
import { shortDate } from '@/components/analytics/utils'
import { BRAND_COLOR } from '@/lib/sentimentColors'
import type { DayCount } from '@/types/analytics'

interface ResponsesLineChartProps {
  data: DayCount[]
  /** Used in the accessible summary, e.g. "last 30 days". */
  periodLabel: string
}

export function ResponsesLineChart({ data, periodLabel }: ResponsesLineChartProps) {
  const total = data.reduce((s, d) => s + d.count, 0)
  const peak = data.reduce<DayCount | null>((best, d) => (best === null || d.count > best.count ? d : best), null)
  const summary =
    total === 0
      ? `No responses in the ${periodLabel}.`
      : `Responses per day over the ${periodLabel}: ${total} in total, peak of ${peak?.count ?? 0} on ${peak ? shortDate(peak.date) : ''}.`

  return (
    <ChartFrame
      summary={summary}
      table={{
        caption: `Responses per day, ${periodLabel}`,
        headers: ['Date', 'Responses'],
        rows: data.map((d) => [d.date, d.count]),
      }}
    >
      {total === 0 ? (
        <EmptyChart message={`No responses in the ${periodLabel}.`} />
      ) : (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: '#475569', fontSize: 12 }} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 12 }} />
            <Tooltip labelFormatter={(l) => shortDate(String(l))} />
            <Line
              type="monotone"
              dataKey="count"
              name="Responses"
              stroke={BRAND_COLOR}
              strokeWidth={2.5}
              dot={{ r: 2.5 }}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartFrame>
  )
}
