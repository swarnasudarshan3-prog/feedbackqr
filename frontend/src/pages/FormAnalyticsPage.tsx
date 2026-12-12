import { Link, useParams, useSearchParams } from 'react-router-dom'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { TextReveal } from '@/components/ui/TextReveal'
import { AnalyticsCard } from '@/components/analytics/AnalyticsCard'
import { StatCard } from '@/components/analytics/StatCard'
import { SentimentDonut } from '@/components/analytics/SentimentDonut'
import { ResponsesLineChart } from '@/components/analytics/ResponsesLineChart'
import { SentimentTrendChart } from '@/components/analytics/SentimentTrendChart'
import { QuestionBreakdown } from '@/components/analytics/QuestionBreakdown'
import { ThemeList } from '@/components/analytics/ThemeList'
import { RecentNegativeList } from '@/components/analytics/RecentNegativeList'
import { DateRangeSelect } from '@/components/analytics/DateRangeSelect'
import { ErrorState, LoadingGrid } from '@/components/analytics/QueryStates'
import { getErrorMessage, parseDays } from '@/components/analytics/utils'
import { useFormAnalytics, useFormSummary } from '@/hooks/useAnalytics'
import type { AnalyticsDays, FormAnalytics } from '@/types/analytics'

export default function FormAnalyticsPage() {
  const params = useParams<{ id: string }>()
  const formId = Number(params.id)
  const validId = Number.isInteger(formId) && formId > 0
  const [searchParams, setSearchParams] = useSearchParams()
  const days = parseDays(searchParams.get('days'))

  const analytics = useFormAnalytics(formId, days)
  const summary = useFormSummary(formId)

  const setDays = (d: AnalyticsDays): void => {
    setSearchParams({ days: String(d) }, { replace: true })
  }
  const title = summary.data?.title ?? 'Form'

  return (
    <PageWrapper className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <Link
        to={validId ? `/forms/${formId}/edit` : '/forms'}
        className="text-sm font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900"
      >
        &larr; {validId ? 'Back to form' : 'Back to forms'}
      </Link>
      <header className="mb-6 mt-3 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <TextReveal text={`${title} analytics`} className="text-3xl font-bold text-slate-900" />
        </div>
        <DateRangeSelect value={days} onChange={setDays} />
      </header>

      {!Number.isInteger(formId) || formId <= 0 ? (
        <AnalyticsCard>
          <p className="text-slate-700">This form could not be found.</p>
        </AnalyticsCard>
      ) : analytics.isPending ? (
        <LoadingGrid cards={3} />
      ) : analytics.isError ? (
        <ErrorState
          message={getErrorMessage(analytics.error)}
          onRetry={() => void analytics.refetch()}
        />
      ) : (
        <Content data={analytics.data} formId={formId} days={days} />
      )}
    </PageWrapper>
  )
}

function Content({ data, formId, days }: { data: FormAnalytics; formId: number; days: AnalyticsDays }) {
  const { positive, neutral, negative } = data.sentiment_distribution
  const analyzed = positive + neutral + negative
  const period = `last ${days} days`

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Responses" value={data.total_responses} hint={period} />
        <StatCard
          label="Average rating"
          value={data.avg_rating}
          decimals={1}
          hint={data.avg_rating === null ? 'No rating answers yet' : 'out of 5'}
        />
        <StatCard
          label="Positive"
          value={analyzed === 0 ? null : (positive / analyzed) * 100}
          suffix="%"
          hint={analyzed === 0 ? 'No analyzed responses yet' : `of ${analyzed} analyzed`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <AnalyticsCard title="Response volume" className="lg:col-span-2">
          <ResponsesLineChart data={data.volume} periodLabel={period} />
        </AnalyticsCard>
        <AnalyticsCard title="Sentiment distribution">
          <SentimentDonut counts={data.sentiment_distribution} />
        </AnalyticsCard>
      </div>

      <AnalyticsCard title="Sentiment trend">
        <SentimentTrendChart data={data.sentiment_trend} />
      </AnalyticsCard>

      <section aria-labelledby="questions-heading" className="space-y-3">
        <h2 id="questions-heading" className="text-lg font-semibold text-slate-900">
          Question breakdown
        </h2>
        <QuestionBreakdown questions={data.questions} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <AnalyticsCard title="Top themes">
          <ThemeList themes={data.top_themes} />
        </AnalyticsCard>
        <AnalyticsCard title="Recent negative responses">
          <RecentNegativeList items={data.recent_negative} formId={formId} />
        </AnalyticsCard>
      </div>
    </div>
  )
}
