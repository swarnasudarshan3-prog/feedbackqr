import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import DashboardPage from '@/pages/DashboardPage'
import FormAnalyticsPage from '@/pages/FormAnalyticsPage'
import { CountUp } from '@/components/analytics/CountUp'
import { DateRangeSelect } from '@/components/analytics/DateRangeSelect'
import { StatCard } from '@/components/analytics/StatCard'
import { ThemeList } from '@/components/analytics/ThemeList'
import { RecentNegativeList } from '@/components/analytics/RecentNegativeList'
import { QuestionBreakdown } from '@/components/analytics/QuestionBreakdown'
import { SentimentDonut } from '@/components/analytics/SentimentDonut'
import { SentimentTrendChart } from '@/components/analytics/SentimentTrendChart'
import { ResponsesLineChart } from '@/components/analytics/ResponsesLineChart'
import { buildBuckets, getErrorMessage, parseDays, shortDate } from '@/components/analytics/utils'
import { SENTIMENT_KEYS, SENTIMENT_COLORS, SENTIMENT_LABELS } from '@/lib/sentimentColors'
import type { QuestionStat } from '@/types/analytics'
import { API, server } from './server'
import { makeAnswer, makeForm, makeFormAnalytics, makeOverview, makeResponse, makeSentiment } from './fixtures'
import { renderWithProviders } from './test-utils'

/*
 * framer-motion is wrapped so tests can (a) flip prefers-reduced-motion deterministically
 * and (b) observe whether `animate` was used. By default we run with reduced motion ON so
 * stat numbers are final immediately; CountUp's own tests turn it off.
 */
const motion = vi.hoisted(() => ({ reduce: true }))
vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('framer-motion')>()
  return {
    ...actual,
    useReducedMotion: () => motion.reduce,
    animate: vi.fn(actual.animate),
  }
})

beforeEach(() => {
  motion.reduce = true
})

function renderDashboard() {
  return renderWithProviders(<DashboardPage />, {
    route: '/dashboard',
    path: '/dashboard',
    extraRoutes: [{ path: '/forms/new', element: <p>new form page</p> }],
  })
}

function renderFormAnalytics(route = '/forms/7/analytics') {
  return renderWithProviders(<FormAnalyticsPage />, { route, path: '/forms/:id/analytics' })
}

describe('DashboardPage', () => {
  it('shows an accessible loading state first', async () => {
    server.use(
      http.get(`${API}/analytics/overview`, async () => {
        await delay(30)
        return HttpResponse.json(makeOverview())
      }),
    )
    renderDashboard()
    expect(screen.getByRole('status')).toHaveTextContent('Loading analytics')
    await screen.findByText('Total forms')
    expect(screen.queryByText('Loading analytics')).not.toBeInTheDocument()
  })

  it('shows the headline stats from the API', async () => {
    server.use(http.get(`${API}/analytics/overview`, () => HttpResponse.json(makeOverview())))
    renderDashboard()
    const forms = (await screen.findByText('Total forms')).closest('div') as HTMLElement
    expect(within(forms).getByText('3')).toBeInTheDocument()
    expect(within(screen.getByText('Total responses').closest('div') as HTMLElement).getByText('42')).toBeInTheDocument()
    const rating = screen.getByText('Average rating').closest('div') as HTMLElement
    expect(within(rating).getByText('4.3')).toBeInTheDocument() // 4.25 -> 1 decimal
    expect(within(rating).getByText('out of 5')).toBeInTheDocument()
    // 6 positive of 10 analyzed (unanalyzed excluded) = 60%
    const positive = screen.getByText('Positive', { selector: 'p' }).closest('div') as HTMLElement
    expect(within(positive).getByText('60%')).toBeInTheDocument()
    expect(within(positive).getByText('of 10 analyzed')).toBeInTheDocument()
  })

  it('shows a welcome / new-user state when there are no forms, and the CTA goes to /forms/new', async () => {
    server.use(
      http.get(`${API}/analytics/overview`, () =>
        HttpResponse.json(
          makeOverview({
            total_forms: 0,
            total_responses: 0,
            avg_rating: null,
            sentiment: { positive: 0, neutral: 0, negative: 0, unanalyzed: 0 },
            responses_last_30_days: [],
          }),
        ),
      ),
    )
    const user = userEvent.setup()
    renderDashboard()
    expect(await screen.findByRole('heading', { name: 'Welcome to FeedbackQR' })).toBeInTheDocument()
    expect(screen.queryByText('Total forms')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create your first form' }))
    expect(await screen.findByText('new form page')).toBeInTheDocument()
  })

  it('the header "Create form" button navigates to /forms/new', async () => {
    server.use(http.get(`${API}/analytics/overview`, () => HttpResponse.json(makeOverview())))
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByText('Total forms')
    await user.click(screen.getByRole('button', { name: 'Create form' }))
    expect(await screen.findByText('new form page')).toBeInTheDocument()
  })

  it('handles zero-data forms gracefully: dashes, hints and empty charts instead of NaN or crashes', async () => {
    server.use(
      http.get(`${API}/analytics/overview`, () =>
        HttpResponse.json(
          makeOverview({
            total_forms: 2,
            total_responses: 0,
            avg_rating: null,
            sentiment: { positive: 0, neutral: 0, negative: 0, unanalyzed: 0 },
            responses_last_30_days: [
              { date: '2024-05-01', count: 0 },
              { date: '2024-05-02', count: 0 },
            ],
          }),
        ),
      ),
    )
    renderDashboard()
    await screen.findByText('Total forms')
    expect(screen.getAllByLabelText('No data')).toHaveLength(2) // avg rating + positive %
    expect(screen.getByText('No rating answers yet')).toBeInTheDocument()
    expect(screen.getByText('No analyzed responses yet')).toBeInTheDocument()
    expect(screen.getByText('No responses yet.')).toBeInTheDocument() // donut
    expect(screen.getByText('No responses in the last 30 days.')).toBeInTheDocument() // line chart
    expect(document.body.textContent).not.toContain('NaN')
  })

  it('shows the API error message with a Retry that reloads the data', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/analytics/overview`, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json({ error: { code: 'x', message: 'Analytics are warming up' } }, { status: 500 })
          : HttpResponse.json(makeOverview())
      }),
    )
    const user = userEvent.setup()
    renderDashboard()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Something went wrong')
    expect(alert).toHaveTextContent('Analytics are warming up')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Total forms')).toBeInTheDocument()
  })

  it('draws the sentiment donut and the 30-day line from the data, with accessible text alternatives', async () => {
    server.use(http.get(`${API}/analytics/overview`, () => HttpResponse.json(makeOverview())))
    const { container } = renderDashboard()
    await screen.findByText('Total forms')

    // accessible summaries + hidden data tables mirror the charts
    expect(
      screen.getByRole('img', { name: /Sentiment distribution of 14 responses: Positive 6 \(43%\), Neutral 2 \(14%\), Negative 2 \(14%\), Unanalyzed 4 \(29%\)/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Responses per day over the last 30 days: 7 in total, peak of 5/ })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Sentiment distribution' })).toBeInTheDocument()
    const lineTable = screen.getByRole('table', { name: 'Responses per day, last 30 days' })
    expect(within(lineTable).getAllByRole('row')).toHaveLength(3) // header + 2 days

    // the real recharts rendered SVG for both charts (ResponsiveContainer is mocked, see setup.ts)
    await waitFor(() => expect(container.querySelectorAll('.recharts-surface').length).toBe(2))
    await waitFor(() => expect(container.querySelector('.recharts-line-curve')).not.toBeNull())
    await waitFor(() => expect(container.querySelectorAll('.recharts-pie-sector').length).toBeGreaterThanOrEqual(3))
  })

  it('offers quick links', async () => {
    server.use(http.get(`${API}/analytics/overview`, () => HttpResponse.json(makeOverview())))
    renderDashboard()
    await screen.findByText('Total forms')
    const nav = screen.getByRole('navigation', { name: 'Quick links' })
    expect(within(nav).getByRole('link', { name: 'Create a form' })).toHaveAttribute('href', '/forms/new')
    expect(within(nav).getByRole('link', { name: 'View all forms' })).toHaveAttribute('href', '/forms')
  })
})

describe('FormAnalyticsPage', () => {
  function serve(analytics = makeFormAnalytics()) {
    const calls: Array<string | null> = []
    server.use(
      http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, title: 'Table service' }))),
      http.get(`${API}/forms/7/analytics`, ({ request }) => {
        calls.push(new URL(request.url).searchParams.get('days'))
        return HttpResponse.json(analytics)
      }),
    )
    return calls
  }

  it('loads analytics for the last 30 days by default and titles the page with the form name', async () => {
    const calls = serve()
    renderFormAnalytics()
    expect(await screen.findByRole('heading', { name: 'Table service analytics' })).toBeInTheDocument()
    await screen.findByText('Question breakdown')
    expect(calls).toEqual(['30'])
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('link', { name: /Back to form/ })).toHaveAttribute('href', '/forms/7/edit')
  })

  it('changing the range updates ?days= in the URL and refetches with that value', async () => {
    const calls = serve()
    const user = userEvent.setup()
    renderFormAnalytics()
    await screen.findByText('Question breakdown')
    await user.click(screen.getByRole('button', { name: '7 days' }))
    await waitFor(() => expect(calls).toEqual(['30', '7']))
    expect(screen.getByTestId('location')).toHaveTextContent('/forms/7/analytics?days=7')
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: '90 days' }))
    await waitFor(() => expect(calls).toEqual(['30', '7', '90']))
  })

  it('reads the initial range from the URL, and ignores unsupported values', async () => {
    const calls = serve()
    const { unmount } = renderFormAnalytics('/forms/7/analytics?days=90')
    await screen.findByText('Question breakdown')
    expect(calls).toEqual(['90'])
    unmount()

    const calls2 = serve()
    renderFormAnalytics('/forms/7/analytics?days=999')
    await screen.findByText('Question breakdown')
    expect(calls2).toEqual(['30'])
  })

  it('renders stats, charts, question breakdown, themes and recent negative responses from the data', async () => {
    serve()
    const { container } = renderFormAnalytics()
    await screen.findByText('Question breakdown')

    const responses = screen.getByText('Responses', { selector: 'p' }).closest('div') as HTMLElement
    expect(within(responses).getByText('12')).toBeInTheDocument()
    expect(within(responses).getByText('last 30 days')).toBeInTheDocument()
    // 3 positive of 5 analyzed
    expect(within(screen.getByText('Positive', { selector: 'p' }).closest('div') as HTMLElement).getByText('60%')).toBeInTheDocument()

    // charts received data
    expect(screen.getByRole('table', { name: 'Sentiment per day' })).toBeInTheDocument()
    await waitFor(() => expect(container.querySelectorAll('.recharts-line-curve').length).toBeGreaterThanOrEqual(4)) // volume + 3 trend lines

    // per-question cards
    expect(screen.getByRole('heading', { name: 'How was it?' })).toBeInTheDocument()
    expect(screen.getByText('Avg: 3.5')).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Answer distribution for How was it?' })).toBeInTheDocument()
    expect(screen.getByText(/Text answers are summarized/)).toBeInTheDocument()

    // themes
    expect(screen.getByText('slow service')).toBeInTheDocument()
    expect(screen.getByText('friendly staff')).toBeInTheDocument()

    // recent negative
    expect(screen.getByText('Long wait')).toBeInTheDocument()
    expect(screen.getByText(/Waited an hour/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View all responses' })).toHaveAttribute('href', '/forms/7/responses')
  })

  it('shows friendly empty states when the form has no data at all', async () => {
    serve(
      makeFormAnalytics({
        total_responses: 0,
        avg_rating: null,
        sentiment_distribution: { positive: 0, neutral: 0, negative: 0, unanalyzed: 0 },
        volume: [{ date: '2024-05-01', count: 0 }],
        sentiment_trend: [{ date: '2024-05-01', positive: 0, neutral: 0, negative: 0 }],
        questions: [],
        top_themes: [],
        recent_negative: [],
      }),
    )
    renderFormAnalytics()
    await screen.findByText('Question breakdown')
    expect(screen.getByText('No responses in the last 30 days.')).toBeInTheDocument()
    expect(screen.getByText('No responses yet.')).toBeInTheDocument()
    expect(screen.getByText('No analyzed responses in this period.')).toBeInTheDocument()
    expect(screen.getByText('This form has no questions yet.')).toBeInTheDocument()
    expect(screen.getByText('No themes detected yet.')).toBeInTheDocument()
    expect(screen.getByText('No negative responses in this period.')).toBeInTheDocument()
    expect(screen.getByText('No rating answers yet')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('NaN')
  })

  it('shows the error with a retry', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7 }))),
      http.get(`${API}/forms/7/analytics`, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json({ error: { code: 'nf', message: 'Form not found' } }, { status: 404 })
          : HttpResponse.json(makeFormAnalytics())
      }),
    )
    const user = userEvent.setup()
    renderFormAnalytics()
    expect(await screen.findByRole('alert')).toHaveTextContent('Form not found')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Question breakdown')).toBeInTheDocument()
  })

  it('does not request anything for a non-numeric id', () => {
    renderFormAnalytics('/forms/abc/analytics')
    expect(screen.getByText('This form could not be found.')).toBeInTheDocument()
  })

  it('does not link to /forms/NaN/edit for an invalid id', () => {
    renderFormAnalytics('/forms/abc/analytics')
    expect(screen.getByRole('link', { name: /Back to/ })).not.toHaveAttribute('href', expect.stringContaining('NaN'))
  })
})

describe('CountUp', () => {
  it('reduced motion: renders the final, locale-formatted value without animating', async () => {
    const { animate } = await import('framer-motion')
    motion.reduce = true
    render(<CountUp value={1234.5} decimals={1} suffix="%" />)
    expect(screen.getByText('1,234.5%')).toBeInTheDocument()
    expect(animate).not.toHaveBeenCalled()
  })

  it('animates from 0 to the value, then settles on the exact final text', async () => {
    const { animate } = await import('framer-motion')
    motion.reduce = false
    render(<CountUp value={80} suffix="%" />)
    expect(animate).toHaveBeenCalledOnce()
    await waitFor(() => expect(document.body).toHaveTextContent('80%'), { timeout: 2500 })
  })

  it('re-renders to the new value when the prop changes (reduced motion)', () => {
    motion.reduce = true
    const { rerender } = render(<CountUp value={5} />)
    rerender(<CountUp value={9} />)
    expect(screen.getByText('9')).toBeInTheDocument()
  })

  it('stops the running animation on unmount', async () => {
    const { animate } = await import('framer-motion')
    motion.reduce = false
    const stop = vi.fn()
    vi.mocked(animate).mockReturnValueOnce({ stop } as unknown as ReturnType<typeof animate>)
    const { unmount } = render(<CountUp value={10} />)
    unmount()
    expect(stop).toHaveBeenCalled()
  })
})

describe('StatCard', () => {
  it('shows a labelled em dash for null and a hint when given', () => {
    render(<StatCard label="Average rating" value={null} hint="No rating answers yet" />)
    expect(screen.getByLabelText('No data')).toHaveTextContent('—')
    expect(screen.getByText('No rating answers yet')).toBeInTheDocument()
  })

  it('formats numbers with decimals and suffix', () => {
    render(<StatCard label="Rate" value={4.256} decimals={2} suffix="x" />)
    expect(screen.getByText('4.26x')).toBeInTheDocument()
  })
})

describe('DateRangeSelect', () => {
  it('exposes three pressable options and reports the chosen value', async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<DateRangeSelect value={30} onChange={onChange} />)
    const group = screen.getByRole('group', { name: 'Date range' })
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['7 days', '30 days', '90 days'])
    await user.click(screen.getByRole('button', { name: '90 days' }))
    expect(onChange).toHaveBeenCalledWith(90)
  })

  it('is keyboard operable', async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<DateRangeSelect value={30} onChange={onChange} />)
    await user.tab()
    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledWith(7)
  })
})

describe('ThemeList / RecentNegativeList / QuestionBreakdown', () => {
  it('ThemeList ranks themes, shows counts, and scales the bars relative to the max', () => {
    const { container } = render(
      <ThemeList themes={[{ theme: 'wait', count: 10 }, { theme: 'price', count: 5 }, { theme: 'rare', count: 0 }]} />,
    )
    expect(screen.getByText('#1')).toBeInTheDocument()
    expect(screen.getByText('wait')).toBeInTheDocument()
    const widths = Array.from(container.querySelectorAll<HTMLElement>('[style*="width"]')).map((e) => e.style.width)
    expect(widths).toEqual(['100%', '50%', '4%']) // minimum visible width of 4%
  })

  it('RecentNegativeList lists items with summary, first text answer and themes', () => {
    render(
      <MemoryRouter>
        <RecentNegativeList
          formId={3}
          items={[
            makeResponse({
              id: 1,
              answers: [
                makeAnswer({ question_type: 'rating', value: 1 }),
                makeAnswer({ question_id: 2, question_type: 'text', value: '   ' }),
                makeAnswer({ question_id: 3, question_type: 'text', value: 'Cold food' }),
              ],
              sentiment: makeSentiment({ label: 'negative', summary: 'Food arrived cold', themes: ['temperature'] }),
            }),
          ]}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('Food arrived cold')).toBeInTheDocument()
    expect(screen.getByText(/Cold food/)).toBeInTheDocument()
    expect(screen.getByText('temperature')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View all responses' })).toHaveAttribute('href', '/forms/3/responses')
  })

  it('RecentNegativeList tolerates items without sentiment details or text answers', () => {
    render(
      <MemoryRouter>
        <RecentNegativeList formId={3} items={[makeResponse({ sentiment: null, submitted_at: 'bad-date' })]} />
      </MemoryRouter>,
    )
    expect(screen.getByText('bad-date')).toBeInTheDocument()
    expect(screen.getByText('Negative')).toBeInTheDocument()
  })

  it('QuestionBreakdown shows a rating chart with zero-filled 1-5 buckets', () => {
    const q: QuestionStat = { question_id: 1, label: 'Food', type: 'rating', avg: 4, distribution: { '5': 2 } }
    render(<QuestionBreakdown questions={[q]} />)
    const table = screen.getByRole('table', { name: 'Answer distribution for Food' })
    expect(within(table).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['10', '20', '30', '40', '52'])
  })

  it('QuestionBreakdown shows "No answers yet." for a question without answers, and a dash for a null average', () => {
    const q: QuestionStat = { question_id: 1, label: 'Food', type: 'nps', avg: null, distribution: {} }
    render(<QuestionBreakdown questions={[q]} />)
    expect(screen.getByText('No answers yet.')).toBeInTheDocument()
    expect(screen.getByText('Avg: —')).toBeInTheDocument()
  })
})

describe('chart components', () => {
  it('SentimentDonut legend shows glyph + label + count + percent (not colour alone)', () => {
    render(<SentimentDonut counts={{ positive: 1, neutral: 1, negative: 1, unanalyzed: 1 }} />)
    const legend = screen.getByRole('list')
    expect(within(legend).getAllByRole('listitem')).toHaveLength(4)
    expect(legend).toHaveTextContent('+')
    expect(legend).toHaveTextContent('Positive: 1 (25%)')
  })

  it('SentimentDonut handles an all-zero distribution without dividing by zero', () => {
    render(<SentimentDonut counts={{ positive: 0, neutral: 0, negative: 0, unanalyzed: 0 }} />)
    expect(screen.getByText('No responses yet.')).toBeInTheDocument()
    expect(screen.getByRole('list')).toHaveTextContent('Positive: 0 (0%)')
  })

  it('SentimentTrendChart renders one line per sentiment with a legend, from the data', async () => {
    const { container } = render(
      <SentimentTrendChart
        data={[
          { date: '2024-05-01', positive: 1, neutral: 0, negative: 2 },
          { date: '2024-05-02', positive: 3, neutral: 1, negative: 0 },
        ]}
      />,
    )
    expect(screen.getByRole('img', { name: /Totals: Positive 4, Neutral 1, Negative 2/ })).toBeInTheDocument()
    await waitFor(() => expect(container.querySelectorAll('.recharts-line-curve')).toHaveLength(3))
    expect(container.querySelector('.recharts-legend-wrapper')).not.toBeNull()
  })

  it('ResponsesLineChart reports the peak day in its summary', () => {
    render(
      <ResponsesLineChart
        periodLabel="last 7 days"
        data={[
          { date: '2024-05-01', count: 2 },
          { date: '2024-05-02', count: 9 },
        ]}
      />,
    )
    expect(screen.getByRole('img', { name: /11 in total, peak of 9 on / })).toBeInTheDocument()
  })

  it('sentiment palette covers every key with a colour and a label', () => {
    for (const key of SENTIMENT_KEYS) {
      expect(SENTIMENT_COLORS[key]).toMatch(/^#[0-9a-f]{6}$/i)
      expect(SENTIMENT_LABELS[key]).toBeTruthy()
    }
  })
})

describe('analytics utils', () => {
  it('parseDays only accepts 7, 30, 90 and defaults to 30', () => {
    expect(parseDays('7')).toBe(7)
    expect(parseDays('90')).toBe(90)
    expect(parseDays('30')).toBe(30)
    expect(parseDays('14')).toBe(30)
    expect(parseDays('abc')).toBe(30)
    expect(parseDays(null)).toBe(30)
  })

  it('shortDate formats ISO dates and returns invalid input unchanged', () => {
    expect(shortDate('2024-05-02')).toMatch(/May/)
    expect(shortDate('nonsense')).toBe('nonsense')
  })

  it('buildBuckets zero-fills rating (1-5) and nps (0-10), and sorts choice by count', () => {
    const rating = buildBuckets({ question_id: 1, label: '', type: 'rating', avg: null, distribution: { '2': 3 } })
    expect(rating.map((b) => b.value)).toEqual(['1', '2', '3', '4', '5'])
    expect(rating[1].count).toBe(3)
    const nps = buildBuckets({ question_id: 1, label: '', type: 'nps', avg: null, distribution: {} })
    expect(nps).toHaveLength(11)
    expect(nps[0].value).toBe('0')
    const choice = buildBuckets({ question_id: 1, label: '', type: 'choice', avg: null, distribution: { A: 1, B: 5, C: 3 } })
    expect(choice.map((b) => b.value)).toEqual(['B', 'C', 'A'])
  })

  it('getErrorMessage uses the API message, a network message, or a generic fallback', () => {
    const config = { headers: {} } as InternalAxiosRequestConfig
    const withBody = (data: unknown): AxiosError => {
      const response: AxiosResponse = { status: 500, data, statusText: '', headers: {}, config }
      return new AxiosError('x', 'ERR', config, undefined, response)
    }
    expect(getErrorMessage(withBody({ error: { message: 'Specific' } }))).toBe('Specific')
    expect(getErrorMessage(withBody({}))).toMatch(/could not load your analytics/i)
    expect(getErrorMessage(new AxiosError('Network Error'))).toMatch(/could not reach the server/i)
    expect(getErrorMessage(new Error('x'))).toMatch(/could not load your analytics/i)
  })
})
