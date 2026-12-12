import { Link, useNavigate } from 'react-router-dom'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { TextReveal } from '@/components/ui/TextReveal'
import { GradientButton } from '@/components/ui/GradientButton'
import { AnalyticsCard } from '@/components/analytics/AnalyticsCard'
import { StatCard } from '@/components/analytics/StatCard'
import { SentimentDonut } from '@/components/analytics/SentimentDonut'
import { ResponsesLineChart } from '@/components/analytics/ResponsesLineChart'
import { ErrorState, LoadingGrid } from '@/components/analytics/QueryStates'
import { getErrorMessage } from '@/components/analytics/utils'
import { useOverview } from '@/hooks/useAnalytics'
import type { Overview } from '@/types/analytics'

function percentPositive(o: Overview): { value: number | null; analyzed: number } {
  const { positive, neutral, negative } = o.sentiment
  const analyzed = positive + neutral + negative
  return { value: analyzed === 0 ? null : (positive / analyzed) * 100, analyzed }
}

export default function DashboardPage() {
  const navigate = useNavigate()
  const { data, isPending, isError, error, refetch } = useOverview()

  return (
    <PageWrapper className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <TextReveal text="Dashboard" className="text-3xl font-bold text-slate-900" />
        <GradientButton onClick={() => navigate('/forms/new')}>Create form</GradientButton>
      </header>

      {isPending ? (
        <LoadingGrid />
      ) : isError ? (
        <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />
      ) : data.total_forms === 0 ? (
        <AnalyticsCard className="text-center">
          <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-6">
            <TextReveal
              as="h2"
              text="Welcome to FeedbackQR"
              className="justify-center text-2xl font-bold text-slate-900"
            />
            <p className="text-slate-700">
              You have no forms yet. Create your first feedback form, share its QR code and watch
              the insights roll in.
            </p>
            <GradientButton onClick={() => navigate('/forms/new')}>
              Create your first form
            </GradientButton>
          </div>
        </AnalyticsCard>
      ) : (
        <OverviewContent data={data} />
      )}
    </PageWrapper>
  )
}

function OverviewContent({ data }: { data: Overview }) {
  const pos = percentPositive(data)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total forms" value={data.total_forms} />
        <StatCard label="Total responses" value={data.total_responses} />
        <StatCard
          label="Average rating"
          value={data.avg_rating}
          decimals={1}
          hint={data.avg_rating === null ? 'No rating answers yet' : 'out of 5'}
        />
        <StatCard
          label="Positive"
          value={pos.value}
          decimals={0}
          suffix="%"
          hint={pos.analyzed === 0 ? 'No analyzed responses yet' : `of ${pos.analyzed} analyzed`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <AnalyticsCard title="Sentiment" className="lg:col-span-1">
          <SentimentDonut counts={data.sentiment} />
        </AnalyticsCard>
        <AnalyticsCard title="Responses, last 30 days" className="lg:col-span-2">
          <ResponsesLineChart data={data.responses_last_30_days} periodLabel="last 30 days" />
        </AnalyticsCard>
      </div>

      <AnalyticsCard title="Quick links">
        <nav aria-label="Quick links" className="flex flex-wrap gap-4 text-sm font-medium">
          <Link
            to="/forms/new"
            className="text-violet-700 underline underline-offset-2 hover:text-violet-900"
          >
            Create a form
          </Link>
          <Link
            to="/forms"
            className="text-violet-700 underline underline-offset-2 hover:text-violet-900"
          >
            View all forms
          </Link>
        </nav>
      </AnalyticsCard>
    </div>
  )
}
