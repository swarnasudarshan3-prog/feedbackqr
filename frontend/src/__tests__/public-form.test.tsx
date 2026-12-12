import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import PublicFormPage from '@/pages/PublicFormPage'
import { MAX_TEXT_LENGTH, isAnswered, validateAnswers } from '@/components/reviews/validation'
import { toPublicError, PublicApiError } from '@/services/publicService'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import type { PublicForm, PublicQuestion, SubmitRequest } from '@/types/reviews'
import { API, server } from './server'
import { seedSession, stubLocation } from './fixtures'
import { getAccessToken } from '@/lib/tokenStore'
import { renderWithProviders } from './test-utils'

function q(overrides: Partial<PublicQuestion> & Pick<PublicQuestion, 'id' | 'type'>): PublicQuestion {
  return { label: `Question ${overrides.id}`, required: false, options: null, position: overrides.id, ...overrides }
}

const fullForm: PublicForm = {
  title: 'Dinner feedback',
  description: 'Tell us about tonight',
  slug: 'dinner',
  ai_analysis_enabled: true,
  questions: [
    q({ id: 1, type: 'rating', label: 'Rate the food', required: true }),
    q({ id: 2, type: 'nps', label: 'Would you recommend us?', required: true }),
    q({ id: 3, type: 'choice', label: 'Favourite course', options: ['Starter', 'Main', 'Dessert'] }),
    q({ id: 4, type: 'text', label: 'Anything else?' }),
  ],
}

function serveForm(form: PublicForm = fullForm) {
  server.use(http.get(`${API}/public/forms/${form.slug}`, () => HttpResponse.json(form)))
}

function serveSubmit(status = 201) {
  const captured: { body: SubmitRequest | null; count: number; auth: string | null } = {
    body: null,
    count: 0,
    auth: null,
  }
  server.use(
    http.post(`${API}/public/forms/dinner/responses`, async ({ request }) => {
      captured.count += 1
      captured.auth = request.headers.get('authorization')
      captured.body = (await request.json()) as SubmitRequest
      if (status === 201) {
        return HttpResponse.json({ id: 5, message: 'Thank you for your feedback' }, { status: 201 })
      }
      return HttpResponse.json({ error: { code: 'x', message: 'server said no' } }, { status })
    }),
  )
  return captured
}

function renderPublic(slug = 'dinner') {
  return renderWithProviders(<PublicFormPage />, { route: `/f/${slug}`, path: '/f/:slug' })
}

async function answerRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('radio', { name: '4 of 5 stars, Good' }))
  await user.click(screen.getByRole('radio', { name: '9 out of 10' }))
}

describe('PublicFormPage - loading and errors', () => {
  it('shows a loading status, then the form title and description', async () => {
    server.use(
      http.get(`${API}/public/forms/dinner`, async () => {
        await delay(30)
        return HttpResponse.json(fullForm)
      }),
    )
    renderPublic()
    expect(screen.getByRole('status')).toHaveTextContent('Loading form...')
    expect(await screen.findByRole('heading', { name: 'Dinner feedback' })).toBeInTheDocument()
    expect(screen.getByText('Tell us about tonight')).toBeInTheDocument()
  })

  it('shows "Form not found" for a 404', async () => {
    server.use(
      http.get(`${API}/public/forms/nope`, () =>
        HttpResponse.json({ error: { code: 'not_found', message: 'Form not found' } }, { status: 404 }),
      ),
    )
    renderPublic('nope')
    expect(await screen.findByRole('heading', { name: 'Form not found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('shows "Form closed" for a 410', async () => {
    server.use(
      http.get(`${API}/public/forms/old`, () =>
        HttpResponse.json({ error: { code: 'form_closed', message: 'closed' } }, { status: 410 }),
      ),
    )
    renderPublic('old')
    expect(await screen.findByRole('heading', { name: 'Form closed' })).toBeInTheDocument()
    expect(screen.getByText('This form is no longer accepting responses.')).toBeInTheDocument()
  })

  it('shows the server message with a working retry for other errors', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/public/forms/dinner`, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json({ error: { code: 'x', message: 'Oven exploded' } }, { status: 500 })
          : HttpResponse.json(fullForm)
      }),
    )
    const user = userEvent.setup()
    renderPublic()
    expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(screen.getByText('Oven exploded')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Dinner feedback' })).toBeInTheDocument()
  })

  it('retries network failures twice, then explains the connection problem', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/public/forms/dinner`, () => {
        calls += 1
        return HttpResponse.error()
      }),
    )
    renderPublic()
    expect(await screen.findByText(/could not reach the server/i)).toBeInTheDocument()
    expect(calls).toBe(3) // initial + 2 retries
  })
})

describe('PublicFormPage - question inputs', () => {
  it('renders every question type with an accessible control', async () => {
    serveForm()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })

    const rating = screen.getByRole('radiogroup', { name: /Rate the food/ })
    expect(within(rating).getAllByRole('radio')).toHaveLength(5)
    expect(within(rating).getByRole('radio', { name: '1 of 5 stars, Terrible' })).toBeInTheDocument()
    expect(within(rating).getByRole('radio', { name: '5 of 5 stars, Excellent' })).toBeInTheDocument()

    const nps = screen.getByRole('radiogroup', { name: /Would you recommend us/ })
    expect(within(nps).getAllByRole('radio')).toHaveLength(11)
    expect(within(nps).getByRole('radio', { name: '0 out of 10' })).toBeInTheDocument()
    expect(within(nps).getByRole('radio', { name: '10 out of 10' })).toBeInTheDocument()

    const choice = screen.getByRole('radiogroup', { name: /Favourite course/ })
    expect(within(choice).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual([
      'Starter',
      'Main',
      'Dessert',
    ])

    const text = screen.getByRole('textbox', { name: /Anything else/ })
    expect(text).toHaveAttribute('maxlength', String(MAX_TEXT_LENGTH))
  })

  it('marks required questions for sighted and screen-reader users, and optional ones as (optional)', async () => {
    serveForm()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    expect(screen.getAllByText('(required)')).toHaveLength(2) // sr-only text on both required questions
    expect(screen.getAllByText('(optional)')).toHaveLength(2)
  })

  it('selecting a rating shows its word and selecting choice/nps updates checked state', async () => {
    serveForm()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await user.click(screen.getByRole('radio', { name: '4 of 5 stars, Good' }))
    expect(screen.getByRole('radio', { name: '4 of 5 stars, Good' })).toBeChecked()
    expect(screen.getByText('Good')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Main' }))
    expect(screen.getByRole('radio', { name: 'Main' })).toBeChecked()
    await user.click(screen.getByRole('radio', { name: 'Dessert' }))
    expect(screen.getByRole('radio', { name: 'Main' })).not.toBeChecked()
  })

  it('radio groups are keyboard operable with arrow keys', async () => {
    serveForm()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await user.click(screen.getByRole('radio', { name: 'Starter' }))
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('radio', { name: 'Main' })).toBeChecked()
  })

  it('shows a live character counter for text answers', async () => {
    serveForm()
    const user = userEvent.setup()
    renderPublic()
    await user.type(await screen.findByRole('textbox', { name: /Anything else/ }), 'hello')
    expect(screen.getByText(`5/${MAX_TEXT_LENGTH}`)).toBeInTheDocument()
  })

  it('orders questions by position, not by array order', async () => {
    serveForm({
      ...fullForm,
      questions: [q({ id: 1, type: 'text', label: 'Second', position: 2 }), q({ id: 2, type: 'text', label: 'First', position: 1 })],
    })
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    const boxes = screen.getAllByRole('textbox').map((b) => b.getAttribute('aria-labelledby'))
    expect(boxes).toEqual(['q-2-label', 'q-1-label'])
  })
})

describe('PublicFormPage - honeypot', () => {
  it('has a honeypot field that is hidden from users and assistive tech and not tabbable', async () => {
    serveForm()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    const honeypot = document.querySelector<HTMLInputElement>('input[name="website"]')
    expect(honeypot).not.toBeNull()
    expect(honeypot).toHaveAttribute('tabindex', '-1')
    expect(honeypot).toHaveAttribute('autocomplete', 'off')
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Website' })).not.toBeInTheDocument()
  })

  it('is empty on a human submission, and forwarded as-is when a bot fills it', async () => {
    serveForm()
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    await screen.findByRole('heading', { name: 'Thank you!' })
    expect(captured.body?.website).toBe('')
  })

  it('sends the bot-filled value so the server can silently drop it', async () => {
    serveForm()
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    const honeypot = document.querySelector<HTMLInputElement>('input[name="website"]') as HTMLInputElement
    await user.type(honeypot, 'http://spam.example')
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    await screen.findByRole('heading', { name: 'Thank you!' })
    expect(captured.body?.website).toBe('http://spam.example')
  })
})

describe('PublicFormPage - validation', () => {
  it('blocks submit, reports each missing required answer, and sends nothing', async () => {
    serveForm()
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))

    expect(await screen.findByText('2 questions need your attention.')).toBeInTheDocument()
    const alerts = screen.getAllByRole('alert')
    expect(alerts.map((a) => a.textContent)).toEqual(['Please choose an answer.', 'Please choose an answer.'])
    expect(captured.count).toBe(0)

    // error is wired to the group via aria-describedby / aria-invalid
    const group = screen.getByRole('radiogroup', { name: /Rate the food/ })
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(group).toHaveAttribute('aria-describedby', 'q-1-error')
    expect(document.getElementById('q-1-error')).toHaveTextContent('Please choose an answer.')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('clears the error for a question as soon as it is answered, and the summary count updates', async () => {
    serveForm()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    await screen.findByText('2 questions need your attention.')
    await user.click(screen.getByRole('radio', { name: '3 of 5 stars, Okay' }))
    expect(await screen.findByText('1 question needs your attention.')).toBeInTheDocument()
  })

  it('treats a required text question that is only whitespace as unanswered', async () => {
    serveForm({ ...fullForm, questions: [q({ id: 4, type: 'text', label: 'Why?', required: true })] })
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await user.type(await screen.findByRole('textbox', { name: /Why\?/ }), '    ')
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    expect(await screen.findByText('Please write a response.')).toBeInTheDocument()
    expect(captured.count).toBe(0)
  })

  it('lets a form with only optional questions be submitted empty', async () => {
    serveForm({ ...fullForm, questions: [q({ id: 4, type: 'text', label: 'Optional note' })] })
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    await screen.findByRole('heading', { name: 'Thank you!' })
    expect(captured.body).toEqual({ answers: [], website: '' })
  })
})

describe('PublicFormPage - submission', () => {
  it('posts typed answers (numbers for rating/nps, trimmed strings for text/choice) and omits unanswered optionals', async () => {
    serveForm()
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await user.click(screen.getByRole('radio', { name: '5 of 5 stars, Excellent' }))
    await user.click(screen.getByRole('radio', { name: '0 out of 10' })) // 0 is a real answer, not "empty"
    await user.click(screen.getByRole('radio', { name: 'Main' }))
    await user.type(screen.getByRole('textbox', { name: /Anything else/ }), '  Great evening  ')
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))

    expect(await screen.findByRole('heading', { name: 'Thank you!' })).toBeInTheDocument()
    expect(captured.body).toEqual({
      answers: [
        { question_id: 1, value: 5 },
        { question_id: 2, value: 0 },
        { question_id: 3, value: 'Main' },
        { question_id: 4, value: 'Great evening' },
      ],
      website: '',
    })
  })

  it('omits optional questions the visitor skipped', async () => {
    serveForm()
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    await screen.findByRole('heading', { name: 'Thank you!' })
    expect(captured.body?.answers.map((a) => a.question_id)).toEqual([1, 2])
  })

  it('shows the success screen with the server message and removes the form', async () => {
    serveForm()
    serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    expect(await screen.findByText('Thank you for your feedback')).toBeInTheDocument()
    expect(screen.getByText(/response has been recorded/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Submit feedback' })).not.toBeInTheDocument()
  })

  it('a double click sends exactly ONE request (submit guard) and disables the button while sending', async () => {
    serveForm()
    const captured = { count: 0 }
    // Held open until released, so the "Sending" state cannot expire before it is asserted.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post(`${API}/public/forms/dinner/responses`, async () => {
        captured.count += 1
        await gate
        return HttpResponse.json({ id: 5, message: 'Thank you for your feedback' }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    const submit = screen.getByRole('button', { name: 'Submit feedback' })
    await user.dblClick(submit)
    expect(await screen.findByRole('button', { name: /Sending/ })).toBeDisabled()
    release()
    await screen.findByRole('heading', { name: 'Thank you!' })
    expect(captured.count).toBe(1)
  })

  it('shows the rate-limit message for a 429 and allows trying again', async () => {
    serveForm()
    let attempts = 0
    server.use(
      http.post(`${API}/public/forms/dinner/responses`, () => {
        attempts += 1
        return attempts === 1
          ? HttpResponse.json({ error: { code: 'rate_limited', message: 'raw server text' } }, { status: 429 })
          : HttpResponse.json({ id: 9, message: 'Thank you for your feedback' }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    expect(await screen.findByText('Too many submissions. Please wait a minute and try again.')).toBeInTheDocument()
    // answers are kept and the guard is released so the visitor can retry
    expect(screen.getByRole('radio', { name: '4 of 5 stars, Good' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    expect(await screen.findByRole('heading', { name: 'Thank you!' })).toBeInTheDocument()
    expect(attempts).toBe(2)
  })

  it('shows the validation message for a 422 from the server', async () => {
    serveForm()
    server.use(
      http.post(`${API}/public/forms/dinner/responses`, () =>
        HttpResponse.json({ error: { code: 'validation', message: 'Value not in options' } }, { status: 422 }),
      ),
    )
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    expect(await screen.findByText('Value not in options')).toBeInTheDocument()
  })
})

describe('PublicFormPage - AI analysis notice', () => {
  const NOTICE =
    'Your written answers may be analyzed by an AI service to summarize sentiment. Your answers are not used to identify you.'

  it('shows the AI notice by the submit button when the form has AI analysis on', async () => {
    serveForm({ ...fullForm, ai_analysis_enabled: true })
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    const notice = screen.getByText(NOTICE)
    const submit = screen.getByRole('button', { name: 'Submit feedback' })
    // associated with the submit area for assistive tech, and it comes right before the button
    expect(submit).toHaveAttribute('aria-describedby', notice.id)
    expect(notice.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no AI notice when AI analysis is off', async () => {
    serveForm({ ...fullForm, ai_analysis_enabled: false })
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    expect(screen.queryByText(/analyzed by an AI service/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Submit feedback' })).not.toHaveAttribute('aria-describedby')
  })

  it('still discloses when an older server omits the flag', async () => {
    const legacy: Partial<PublicForm> = { ...fullForm }
    delete legacy.ai_analysis_enabled
    serveForm(legacy as PublicForm)
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
  })
})

describe('PublicFormPage - uses the public axios instance (never the authed one)', () => {
  it('sends no Authorization header even if a stale token is in storage', async () => {
    seedSession('stale-access')
    let header: string | null = 'unset'
    server.use(
      http.get(`${API}/public/forms/dinner`, ({ request }) => {
        header = request.headers.get('authorization')
        return HttpResponse.json(fullForm)
      }),
    )
    const captured = serveSubmit()
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    expect(header).toBeNull()
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    await screen.findByRole('heading', { name: 'Thank you!' })
    expect(captured.auth).toBeNull()
  })

  it('a 401 never triggers a token refresh, a logout, or a redirect to /login', async () => {
    seedSession('stale-access')
    const { assign } = stubLocation('/f/dinner')
    let refreshes = 0
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshes += 1
        return HttpResponse.json({ access_token: 'a', token_type: 'bearer' })
      }),
      http.get(`${API}/public/forms/dinner`, () => new HttpResponse(null, { status: 401 })),
    )
    renderPublic()
    expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(refreshes).toBe(0)
    expect(assign).not.toHaveBeenCalled()
    expect(getAccessToken()).toBe('stale-access') // session untouched
  })

  it('a 401 on submit is reported as an error, not a redirect', async () => {
    seedSession('stale-access')
    const { assign } = stubLocation('/f/dinner')
    serveForm()
    serveSubmit(401)
    const user = userEvent.setup()
    renderPublic()
    await screen.findByRole('heading', { name: 'Dinner feedback' })
    await answerRequired(user)
    await user.click(screen.getByRole('button', { name: 'Submit feedback' }))
    expect(await screen.findByText('server said no')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('reviews validation helpers', () => {
  const questions = [
    q({ id: 1, type: 'rating', required: true }),
    q({ id: 2, type: 'text', required: true }),
    q({ id: 3, type: 'text' }),
  ]

  it('isAnswered: undefined and blank strings are unanswered, zero is answered', () => {
    expect(isAnswered(undefined)).toBe(false)
    expect(isAnswered('')).toBe(false)
    expect(isAnswered('   ')).toBe(false)
    expect(isAnswered('x')).toBe(true)
    expect(isAnswered(0)).toBe(true)
  })

  it('validateAnswers flags missing required answers with type-specific messages', () => {
    expect(validateAnswers(questions, {})).toEqual({
      1: 'Please choose an answer.',
      2: 'Please write a response.',
    })
  })

  it('validateAnswers passes complete answers and ignores optional blanks', () => {
    expect(validateAnswers(questions, { 1: 3, 2: 'ok' })).toEqual({})
  })

  it('validateAnswers enforces the max text length', () => {
    const errors = validateAnswers(questions, { 1: 3, 2: 'x'.repeat(MAX_TEXT_LENGTH + 1) })
    expect(errors[2]).toBe(`Please keep this under ${MAX_TEXT_LENGTH} characters.`)
    expect(validateAnswers(questions, { 1: 3, 2: 'x'.repeat(MAX_TEXT_LENGTH) })).toEqual({})
  })
})

describe('toPublicError', () => {
  function err(status: number, data: unknown = {}): AxiosError {
    const config = { headers: {} } as InternalAxiosRequestConfig
    const response: AxiosResponse = { status, data, statusText: '', headers: {}, config }
    return new AxiosError('x', 'ERR', config, undefined, response)
  }

  it.each([
    [404, 'not_found'],
    [410, 'closed'],
    [429, 'rate_limited'],
    [422, 'validation'],
    [500, 'unknown'],
  ] as const)('maps HTTP %i to kind %s', (status, kind) => {
    expect(toPublicError(err(status)).kind).toBe(kind)
  })

  it('maps a missing response to "network"', () => {
    expect(toPublicError(new AxiosError('Network Error')).kind).toBe('network')
  })

  it('prefers the server message (error.message, then detail string)', () => {
    expect(toPublicError(err(500, { error: { message: 'from error' } })).message).toBe('from error')
    expect(toPublicError(err(500, { detail: 'from detail' })).message).toBe('from detail')
  })

  it('returns PublicApiError instances unchanged and wraps unknown errors', () => {
    const own = new PublicApiError('closed', 'x')
    expect(toPublicError(own)).toBe(own)
    expect(toPublicError(new Error('boom')).kind).toBe('unknown')
  })
})

describe('PublicFormPage - missing slug', () => {
  it('does not fire a request when the route has no slug (query disabled, stays in loading state)', async () => {
    // onUnhandledFrame: 'error' would fail the test if any request escaped.
    renderWithProviders(<PublicFormPage />, { route: '/f', path: '/f' })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading form...'))
  })
})
