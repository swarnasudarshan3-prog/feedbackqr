import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import ResponsesPage from '@/pages/ResponsesPage'
import { ResponseCard } from '@/components/reviews/ResponseCard'
import { SentimentBadge } from '@/components/reviews/SentimentBadge'
import type { ResponseOut } from '@/types/reviews'
import { API, server } from './server'
import { makeAnswer, makeForm, makeResponse, makeSentiment } from './fixtures'
import { renderWithProviders } from './test-utils'

// Real intervals are 3 s / 90 s; shrink them so the polling behaviour is testable in milliseconds.
// `max` is a getter-backed mutable so one test can shorten it further.
const polling = vi.hoisted(() => ({ interval: 20, max: 60_000 }))
vi.mock('@/lib/analysisPolling', () => ({
  get ANALYSIS_POLL_INTERVAL_MS() {
    return polling.interval
  },
  get ANALYSIS_POLL_MAX_MS() {
    return polling.max
  },
}))

beforeEach(() => {
  server.use(http.get(`/forms/7`, () => HttpResponse.json(makeForm({ id: 7 }))))
})

afterEach(() => {
  polling.max = 60_000
})

function paged(items: ResponseOut[], extra: { total?: number; page?: number } = {}) {
  return { items, total: extra.total ?? items.length, page: extra.page ?? 1, page_size: 20 }
}

function renderResponses() {
  return renderWithProviders(<ResponsesPage />, { route: '/forms/7/responses', path: '/forms/:id/responses' })
}

describe('ResponsesPage - listing', () => {
  it('shows a loading status, then every response with formatted answers', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, async () => {
        await delay(30)
        return HttpResponse.json(
          paged([
            makeResponse({
              id: 1,
              answers: [
                makeAnswer({ question_id: 1, question_label: 'Food', question_type: 'rating', value: 4 }),
                makeAnswer({ question_id: 2, question_label: 'Recommend', question_type: 'nps', value: 9 }),
                makeAnswer({ question_id: 3, question_label: 'Course', question_type: 'choice', value: 'Main' }),
                makeAnswer({ question_id: 4, question_label: 'Notes', question_type: 'text', value: 'Lovely' }),
                makeAnswer({ question_id: 5, question_label: 'Multi', question_type: 'choice', value: ['A', 'B'] }),
              ],
            }),
          ]),
        )
      }),
    )
    renderResponses()
    expect(screen.getByRole('status')).toHaveTextContent('Loading responses...')
    const card = await screen.findByRole('article', { name: 'Response 1' })
    expect(within(card).getByText('4 / 5')).toBeInTheDocument()
    expect(within(card).getByText('9 / 10')).toBeInTheDocument()
    expect(within(card).getByText('Main')).toBeInTheDocument()
    expect(within(card).getByText('Lovely')).toBeInTheDocument()
    expect(within(card).getByText('A, B')).toBeInTheDocument()
    expect(screen.getByText('1 total in this view')).toBeInTheDocument()
  })

  it('shows an empty state on the All tab and a filter-specific one elsewhere', async () => {
    server.use(http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([]))))
    const user = userEvent.setup()
    renderResponses()
    expect(await screen.findByText(/Share your form link or QR code/)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Negative' }))
    expect(await screen.findByText('No responses match this filter.')).toBeInTheDocument()
  })

  it('shows the server message with a working Retry on failure', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/forms/7/responses`, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json({ error: { code: 'x', message: 'Responses unavailable' } }, { status: 500 })
          : HttpResponse.json(paged([makeResponse({ id: 3 })]))
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    expect(await screen.findByRole('alert')).toHaveTextContent('Responses unavailable')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('article', { name: 'Response 3' })).toBeInTheDocument()
  })

  it('filter tabs send the sentiment query (incl. "unanalyzed") and omit it for All', async () => {
    const seen: Array<string | null> = []
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('sentiment'))
        return HttpResponse.json(paged([makeResponse()]))
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    for (const name of ['Positive', 'Neutral', 'Negative', 'Unanalyzed', 'All']) {
      await user.click(screen.getByRole('tab', { name }))
      await waitFor(() => expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true'))
    }
    await waitFor(() => expect(seen).toEqual([null, 'positive', 'neutral', 'negative', 'unanalyzed', null]))
  })

  it('paginates and shows page X of Y, resetting to page 1 when the filter changes', async () => {
    const calls: Array<{ page: string | null; sentiment: string | null }> = []
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        const params = new URL(request.url).searchParams
        calls.push({ page: params.get('page'), sentiment: params.get('sentiment') })
        const page = Number(params.get('page'))
        return HttpResponse.json(paged([makeResponse({ id: 100 + page })], { total: 45, page }))
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 101' })
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await screen.findByRole('article', { name: 'Response 102' })
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await screen.findByRole('article', { name: 'Response 103' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled())

    await user.click(screen.getByRole('tab', { name: 'Positive' }))
    await waitFor(() => expect(calls.at(-1)).toEqual({ page: '1', sentiment: 'positive' }))
  })
})

describe('ResponsesPage - analyze', () => {
  it('analyzes one response, announces success and shows the new sentiment', async () => {
    let analyzed = false
    server.use(
      http.get(`${API}/forms/7/responses`, () =>
        HttpResponse.json(
          paged([makeResponse({ id: 100, sentiment: analyzed ? makeSentiment({ label: 'negative', score: -0.5 }) : null })]),
        ),
      ),
      http.post(`${API}/responses/100/analyze`, () => {
        analyzed = true
        return HttpResponse.json(makeResponse({ id: 100, sentiment: makeSentiment() }))
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    expect(await screen.findByText('Not analyzed')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Analyze response 100' }))
    expect(await screen.findByText('Response 100 analyzed.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Re-analyze response 100' })).toBeInTheDocument()
    expect(screen.getByLabelText('score -0.50')).toBeInTheDocument()
  })

  it('shows the busy state on only the response being analyzed', async () => {
    // The request is held open until the test releases it, so the busy state cannot
    // expire before it is asserted (a fixed delay is racy when the machine is loaded).
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 1 }), makeResponse({ id: 2 })]))),
      http.post(`${API}/responses/1/analyze`, async () => {
        await gate
        return HttpResponse.json(makeResponse({ id: 1 }))
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Analyze response 1' }))
    expect(await screen.findByRole('button', { name: /Analyze response 1/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Analyze response 2' })).toBeEnabled()
    release()
    await screen.findByText('Response 1 analyzed.')
  })

  it('shows the server message when analysis fails', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.post(`${API}/responses/100/analyze`, () =>
        HttpResponse.json({ error: { code: 'x', message: 'Model overloaded' } }, { status: 503 }),
      ),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Analyze response 100' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Model overloaded')
  })

  it('analyze-pending 202: announces the queue, stays busy while polling, then reports completion and refreshes the list', async () => {
    const counts = [4, 3, 0]
    let countCalls = 0
    let release!: () => void
    const finalGate = new Promise<void>((resolve) => {
      release = resolve
    })
    let analyzed = false
    server.use(
      http.get(`${API}/forms/7/responses`, async ({ request }) => {
        if (new URL(request.url).searchParams.get('sentiment') === 'unanalyzed') {
          const i = countCalls
          countCalls += 1
          if (i >= 2) await finalGate // hold the last poll open until the test has looked at the busy state
          return HttpResponse.json(paged([], { total: counts[Math.min(i, counts.length - 1)] }))
        }
        return HttpResponse.json(paged([makeResponse({ sentiment: analyzed ? makeSentiment() : null })]))
      }),
      http.post(`${API}/forms/7/analyze-pending`, () => {
        analyzed = true
        return HttpResponse.json({ queued: 3, remaining: 0 }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByText('Analysis started for 3 responses...')).toBeInTheDocument()
    const busy = await screen.findByRole('button', { name: 'Analyzing...' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-busy', 'true')
    await waitFor(() => expect(countCalls).toBeGreaterThanOrEqual(3))
    expect(screen.getByRole('button', { name: 'Analyzing...' })).toBeDisabled()

    release()
    expect(await screen.findByText('Analysis complete. All responses are analyzed.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
    expect(await screen.findByRole('button', { name: 'Re-analyze response 100' })).toBeInTheDocument()
  })

  it('uses the singular for one queued response and treats `remaining` as the finish line', async () => {
    const counts = [5, 2]
    let i = 0
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get('sentiment') === 'unanalyzed'
            ? paged([], { total: counts[Math.min(i++, counts.length - 1)] })
            : paged([makeResponse()]),
        ),
      ),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ queued: 1, remaining: 2 }, { status: 202 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByText('Analysis complete. 2 responses still unanalyzed.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
  })

  it('analyze-pending with queued 0 says there is nothing to analyze and never polls', async () => {
    let countCalls = 0
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        if (new URL(request.url).searchParams.get('sentiment') === 'unanalyzed') countCalls += 1
        return HttpResponse.json(paged([makeResponse()]))
      }),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ queued: 0, remaining: 0 }, { status: 202 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByText('Nothing to analyze.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
    expect(countCalls).toBe(0)
  })

  it('stops polling when the unanalyzed count stops decreasing between two polls', async () => {
    let countCalls = 0
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        if (new URL(request.url).searchParams.get('sentiment') === 'unanalyzed') {
          countCalls += 1
          return HttpResponse.json(paged([], { total: 5 }))
        }
        return HttpResponse.json(paged([makeResponse()]))
      }),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ queued: 5, remaining: 0 }, { status: 202 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(
      await screen.findByText('Analysis has paused. 5 responses still unanalyzed. Click "Analyze pending" to continue.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
    // polling really stopped: no further count requests after the final message
    const stopped = countCalls
    await new Promise((resolve) => setTimeout(resolve, 120)) // several (mocked 20 ms) intervals
    expect(countCalls).toBe(stopped)
  })

  it('stops after the maximum duration even while the count keeps (slowly) decreasing', async () => {
    polling.max = 150
    let countCalls = 0
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        if (new URL(request.url).searchParams.get('sentiment') === 'unanalyzed') {
          countCalls += 1
          return HttpResponse.json(paged([], { total: 1000 - countCalls }))
        }
        return HttpResponse.json(paged([makeResponse()]))
      }),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ queued: 900, remaining: 0 }, { status: 202 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByText(/Analysis is taking longer than expected\. \d+ responses still unanalyzed\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
  })

  it.each([
    [409, 'analysis_in_progress', 'Analysis already running (server text)', 'An analysis is already running for this form.'],
    [429, 'analysis_quota_exceeded', 'Daily analysis limit reached. Try again tomorrow.', 'Daily analysis limit reached. Try again tomorrow.'],
    [503, 'sentiment_unavailable', 'Sentiment service is not configured.', 'Sentiment service is not configured.'],
  ])('analyze-pending %i %s shows the right message and does not poll', async (status, code, message, expected) => {
    let countCalls = 0
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        if (new URL(request.url).searchParams.get('sentiment') === 'unanalyzed') countCalls += 1
        return HttpResponse.json(paged([makeResponse()]))
      }),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ error: { code, message } }, { status })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(expected)
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
    expect(countCalls).toBe(0)
  })

  it('falls back to a generic unavailable message when a 503 has no body message', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse()]))),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ error: { code: 'sentiment_unavailable' } }, { status: 503 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/currently unavailable/i)
  })

  it('shows the daily-limit message when analyzing a single response hits the quota (429)', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.post(`${API}/responses/100/analyze`, () =>
        HttpResponse.json(
          { error: { code: 'analysis_quota_exceeded', message: 'Daily analysis limit reached. Try again tomorrow.' } },
          { status: 429 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Analyze response 100' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Daily analysis limit reached. Try again tomorrow.')
  })

  it('disables "Analyze pending" with a busy state while it runs and reports request errors', async () => {
    // Held open until released, so the busy state is observable regardless of machine load.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse()]))),
      http.post(`${API}/forms/7/analyze-pending`, async () => {
        await gate
        return HttpResponse.json({ error: { code: 'x', message: 'No API key configured' } }, { status: 500 })
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    const busy = await screen.findByRole('button', { name: 'Analyzing...' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-busy', 'true')
    release()
    expect(await screen.findByRole('alert')).toHaveTextContent('No API key configured')
  })

  it('lets the user dismiss a notice', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse()]))),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ queued: 0, remaining: 0 }, { status: 202 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(screen.getByRole('button', { name: 'Analyze pending' }))
    await screen.findByText('Nothing to analyze.')
    await user.click(screen.getByRole('button', { name: 'Dismiss message' }))
    expect(screen.queryByText('Nothing to analyze.')).not.toBeInTheDocument()
  })
})

describe('ResponsesPage - delete', () => {
  it('asks for confirmation, and Cancel keeps the response and sends nothing', async () => {
    let deletes = 0
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.delete(`${API}/responses/100`, () => {
        deletes += 1
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Delete response 100' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete this response?')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(deletes).toBe(0)
    expect(screen.getByRole('article', { name: 'Response 100' })).toBeInTheDocument()
  })

  it('confirming deletes, closes the dialog, refreshes the list and announces it', async () => {
    let items = [makeResponse({ id: 100 }), makeResponse({ id: 101 })]
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged(items))),
      http.delete(`${API}/responses/100`, () => {
        items = items.filter((r) => r.id !== 100)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Delete response 100' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Response 100 deleted.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Response 100' })).not.toBeInTheDocument())
    expect(screen.getByRole('article', { name: 'Response 101' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the dialog and shows the server error if the delete fails', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.delete(`${API}/responses/100`, () =>
        HttpResponse.json({ error: { code: 'x', message: 'Response is locked' } }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Delete response 100' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Response is locked')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('article', { name: 'Response 100' })).toBeInTheDocument()
  })

  it('steps back a page when the last response of a later page is deleted', async () => {
    const pagesRequested: string[] = []
    let deleted = false
    server.use(
      http.get(`${API}/forms/7/responses`, ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'))
        pagesRequested.push(String(page))
        if (page === 1) return HttpResponse.json(paged([makeResponse({ id: 1 })], { total: deleted ? 20 : 21, page: 1 }))
        return HttpResponse.json(paged(deleted ? [] : [makeResponse({ id: 21 })], { total: deleted ? 20 : 21, page: 2 }))
      }),
      http.delete(`${API}/responses/21`, () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 1' })
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await user.click(await screen.findByRole('button', { name: 'Delete response 21' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Response 21 deleted.')).toBeInTheDocument()
    expect(await screen.findByRole('article', { name: 'Response 1' })).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument()
  })
})

describe('ResponsesPage - invalid form id', () => {
  it('shows an error instead of an endless spinner for a non-numeric id', async () => {
    renderWithProviders(<ResponsesPage />, { route: '/forms/abc/responses', path: '/forms/:id/responses' })
    await waitFor(() => expect(screen.queryByText('Loading responses...')).not.toBeInTheDocument(), { timeout: 500 })
  })

  it('does not send any request for a non-numeric id', async () => {
    renderWithProviders(<ResponsesPage />, { route: '/forms/abc/responses', path: '/forms/:id/responses' })
    await new Promise((r) => setTimeout(r, 50)) // onUnhandledFrame:'error' fails the test if a request escapes
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid form id/i)
    expect(screen.getByRole('link', { name: 'View all forms' })).toHaveAttribute('href', '/forms')
  })
})

describe('SentimentBadge', () => {
  it('shows "Not analyzed" when there is no sentiment', () => {
    render(<SentimentBadge sentiment={null} />)
    expect(screen.getByText('Not analyzed')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each([
    ['positive', 0.8, 'Positive', '+0.80'],
    ['neutral', 0, 'Neutral', '+0.00'],
    ['negative', -0.456, 'Negative', '-0.46'],
  ] as const)('renders %s with a signed score', (label, score, text, formatted) => {
    render(<SentimentBadge sentiment={makeSentiment({ label, score, summary: null, themes: [] })} />)
    const button = screen.getByRole('button')
    expect(button).toHaveTextContent(text)
    expect(screen.getByLabelText(`score ${formatted}`)).toBeInTheDocument()
  })

  it('is disabled (not expandable) when it has no summary or themes', () => {
    render(<SentimentBadge sentiment={makeSentiment({ summary: null, themes: [] })} />)
    const button = screen.getByRole('button')
    expect(button).toBeDisabled()
    expect(button).not.toHaveAttribute('aria-expanded')
  })

  it('expands to reveal summary and themes, wired with aria-expanded / aria-controls, and collapses again', async () => {
    const user = userEvent.setup()
    render(<SentimentBadge sentiment={makeSentiment({ summary: 'Loved the pasta', themes: ['food', 'staff'] })} />)
    const button = screen.getByRole('button')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Loved the pasta')).not.toBeInTheDocument()

    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Loved the pasta')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Themes' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'food',
      'staff',
    ])
    expect(document.getElementById(button.getAttribute('aria-controls') as string)).toContainElement(
      screen.getByText('Loved the pasta'),
    )

    await user.click(button)
    await waitFor(() => expect(screen.queryByText('Loved the pasta')).not.toBeInTheDocument())
  })

  it('can be toggled from the keyboard', async () => {
    const user = userEvent.setup()
    render(<SentimentBadge sentiment={makeSentiment({ summary: 'x', themes: [] })} />)
    await user.tab()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('ResponseCard', () => {
  it('calls onAnalyze / onDelete with the right payload and labels re-analysis', async () => {
    const onAnalyze = vi.fn()
    const onDelete = vi.fn()
    const response = makeResponse({ id: 9, sentiment: makeSentiment() })
    const user = userEvent.setup()
    render(<ResponseCard response={response} analyzing={false} onAnalyze={onAnalyze} onDelete={onDelete} />)
    await user.click(screen.getByRole('button', { name: 'Re-analyze response 9' }))
    expect(onAnalyze).toHaveBeenCalledWith(9)
    await user.click(screen.getByRole('button', { name: 'Delete response 9' }))
    expect(onDelete).toHaveBeenCalledWith(response)
  })

  it('shows "No answers recorded." for an empty response and a busy label while analyzing', () => {
    render(<ResponseCard response={makeResponse({ answers: [] })} analyzing onAnalyze={vi.fn()} onDelete={vi.fn()} />)
    expect(screen.getByText('No answers recorded.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Analyze response/ })).toBeDisabled()
    expect(screen.getByText('Analyzing...')).toBeInTheDocument()
  })

  it('falls back to the raw string when the date is invalid', () => {
    render(
      <ResponseCard
        response={makeResponse({ submitted_at: 'garbage' })}
        analyzing={false}
        onAnalyze={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(screen.getByText('garbage')).toBeInTheDocument()
  })
})

describe('ResponsesPage - AI analysis turned off for the form', () => {
  it('lets "Analyze pending" run when AI is off and says text answers are skipped when nothing is queued', async () => {
    server.use(
      http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, ai_analysis_enabled: false }))),
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.post(`${API}/forms/7/analyze-pending`, () => HttpResponse.json({ queued: 0, remaining: 0 }, { status: 202 })),
    )
    const user = userEvent.setup()
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    await user.click(await screen.findByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Nothing to analyze. Written answers are skipped while AI analysis is off.',
    )
  })

  const OFF_TEXT =
    'AI analysis is turned off for this form. Turn it on in the form settings to analyze written answers.'

  const NOTE_TEXT = `${OFF_TEXT.split(' Turn it on')[0]} Written answers are skipped; ratings and NPS are still analyzed. Turn it on in the form settings to analyze written answers.`

  function serveOffForm() {
    server.use(http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, ai_analysis_enabled: false }))))
  }

  it('shows the explanation but keeps "Analyze pending" and per-response Analyze enabled', async () => {
    serveOffForm()
    server.use(http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))))
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    const note = await screen.findByText(NOTE_TEXT)
    const pending = screen.getByRole('button', { name: 'Analyze pending' })
    expect(pending).toBeEnabled()
    expect(pending).toHaveAttribute('aria-describedby', note.id)
    expect(screen.getByRole('button', { name: 'Analyze response 100' })).toBeEnabled()
  })

  it('shows no explanation and keeps "Analyze pending" enabled when AI analysis is on', async () => {
    server.use(http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))))
    renderResponses()
    await screen.findByRole('article', { name: 'Response 100' })
    expect(screen.queryByText(OFF_TEXT)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
  })

  it('maps a 409 ai_analysis_disabled on a single analyze to the friendly message (never a generic error)', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.post(`${API}/responses/100/analyze`, () =>
        HttpResponse.json(
          { error: { code: 'ai_analysis_disabled', message: 'AI analysis is turned off for this form.' } },
          { status: 409 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Analyze response 100' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(OFF_TEXT)
    expect(screen.queryByText(/could not analyze/i)).not.toBeInTheDocument()
    // the page now knows the form is off, even though the cached form still said "on"
    expect(await screen.findByText(NOTE_TEXT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyze pending' })).toBeEnabled()
  })

  it('maps a 409 ai_analysis_disabled on analyze-pending to the same message', async () => {
    server.use(
      http.get(`${API}/forms/7/responses`, () => HttpResponse.json(paged([makeResponse({ id: 100 })]))),
      http.post(`${API}/forms/7/analyze-pending`, () =>
        HttpResponse.json({ error: { code: 'ai_analysis_disabled', message: 'x' } }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderResponses()
    await user.click(await screen.findByRole('button', { name: 'Analyze pending' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(OFF_TEXT)
  })
})
