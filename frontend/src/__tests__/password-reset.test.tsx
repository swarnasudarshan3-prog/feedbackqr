import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { LoginForm } from '@/components/auth/LoginForm'
import ForgotPasswordPage from '@/pages/ForgotPasswordPage'
import ResetPasswordPage from '@/pages/ResetPasswordPage'
import { API, server } from './server'
import { renderWithProviders } from './test-utils'

const CONFIRMATION = "If an account exists for that email, we've sent a reset link. It expires in 30 minutes."
const INVALID_LINK = 'This reset link is invalid or has expired.'
const TOKEN = 'tok_abc123-secret'
const GOOD_PASSWORD = 'a-long-passphrase-1'

describe('LoginForm forgot-password link', () => {
  it('links to /forgot-password', () => {
    renderWithProviders(<LoginForm />)
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password')
  })
})

describe('ForgotPasswordPage', () => {
  async function submit(email: string) {
    const user = userEvent.setup()
    renderWithProviders(<ForgotPasswordPage />, { route: '/forgot-password' })
    await user.type(screen.getByLabelText('Email'), email)
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
  }

  it('validates the email client-side and does not call the API', async () => {
    const user = userEvent.setup()
    let called = false
    server.use(
      http.post(`${API}/auth/forgot-password`, () => {
        called = true
        return HttpResponse.json({ message: 'ok' }, { status: 202 })
      }),
    )
    renderWithProviders(<ForgotPasswordPage />)
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(await screen.findByText('Email is required')).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('shows the same neutral confirmation for any email, with a link back to login', async () => {
    const seen: string[] = []
    server.use(
      http.post(`${API}/auth/forgot-password`, async ({ request }) => {
        const body = (await request.json()) as { email: string }
        seen.push(body.email)
        // The server answers identically whether or not the account exists.
        return HttpResponse.json({ message: 'whatever the server says' }, { status: 202 })
      }),
    )
    await submit('exists@example.com')
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(CONFIRMATION)
    expect(status).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
    expect(seen).toEqual(['exists@example.com'])
    // never echoes the address or the server's own wording
    expect(screen.queryByText(/exists@example\.com/)).not.toBeInTheDocument()
    expect(screen.queryByText(/whatever the server says/)).not.toBeInTheDocument()
  })

  it('renders identical confirmation markup for two different addresses (no leak)', async () => {
    server.use(http.post(`${API}/auth/forgot-password`, () => HttpResponse.json({ message: 'x' }, { status: 202 })))
    await submit('known@example.com')
    const first = (await screen.findByRole('status')).textContent
    document.body.innerHTML = ''
    await submit('unknown@example.com')
    const second = (await screen.findByRole('status')).textContent
    expect(second).toBe(first)
  })

  it('shows a friendly message on 429 and keeps the form usable', async () => {
    server.use(
      http.post(`${API}/auth/forgot-password`, () =>
        HttpResponse.json({ error: { code: 'rate_limited', message: 'Too many requests' } }, { status: 429 }),
      ),
    )
    await submit('a@example.com')
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests.*wait/i)
    expect(screen.queryByText(CONFIRMATION)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeEnabled()
  })

  it('does not trigger the refresh interceptor on errors (single request, no /auth/refresh)', async () => {
    let refreshCalls = 0
    let forgotCalls = 0
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls += 1
        return HttpResponse.json({}, { status: 401 })
      }),
      http.post(`${API}/auth/forgot-password`, () => {
        forgotCalls += 1
        return HttpResponse.json({ error: { code: 'unauthorized', message: 'no' } }, { status: 401 })
      }),
    )
    await submit('a@example.com')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(forgotCalls).toBe(1)
    expect(refreshCalls).toBe(0)
  })
})

describe('ResetPasswordPage', () => {
  function renderReset(hash: string) {
    window.history.replaceState(null, '', `/reset-password${hash}`)
    return renderWithProviders(<ResetPasswordPage />, { route: `/reset-password${hash}` })
  }

  async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, pw: string, confirm = pw) {
    await user.click(screen.getByLabelText('New password'))
    await user.paste(pw)
    await user.click(screen.getByLabelText('Confirm new password'))
    await user.paste(confirm)
    await user.click(screen.getByRole('button', { name: 'Reset password' }))
  }

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('reads the token from the fragment, clears it from the address bar, and posts it on success', async () => {
    let body: { token: string; password: string } | null = null
    let headers: Headers | null = null
    server.use(
      http.post(`${API}/auth/reset-password`, async ({ request }) => {
        body = (await request.json()) as { token: string; password: string }
        headers = request.headers
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    expect(window.location.hash).toBe('')
    expect(window.location.href).not.toContain(TOKEN)

    await fillAndSubmit(user, GOOD_PASSWORD)
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(/password has been reset/i)
    expect(status).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
    expect(body).toEqual({ token: TOKEN, password: GOOD_PASSWORD })
    expect((headers as Headers | null)?.get('authorization')).toBeNull()
    expect((headers as Headers | null)?.get('x-requested-with')).toBeNull()
    expect(window.location.hash).toBe('')
  })

  it('never writes the token to localStorage or sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    server.use(http.post(`${API}/auth/reset-password`, () => new HttpResponse(null, { status: 204 })))
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    await fillAndSubmit(user, GOOD_PASSWORD)
    await screen.findByRole('status')
    expect(setItem).not.toHaveBeenCalled()
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN)
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(TOKEN)
  })

  it('shows the invalid-link message with a request-new-link link on 400 invalid_reset_token', async () => {
    server.use(
      http.post(`${API}/auth/reset-password`, () =>
        HttpResponse.json({ error: { code: 'invalid_reset_token', message: 'bad' } }, { status: 400 }),
      ),
    )
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    await fillAndSubmit(user, GOOD_PASSWORD)
    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID_LINK)
    expect(screen.getByRole('link', { name: 'Request a new reset link' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  })

  it('shows the invalid-link message and no form when there is no token in the fragment', () => {
    renderReset('')
    expect(screen.getByRole('alert')).toHaveTextContent(INVALID_LINK)
    expect(screen.getByRole('link', { name: 'Request a new reset link' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  })

  it('ignores a token passed in the query string (fragment only)', () => {
    window.history.replaceState(null, '', `/reset-password?token=${TOKEN}`)
    renderWithProviders(<ResetPasswordPage />, { route: `/reset-password?token=${TOKEN}` })
    expect(screen.getByRole('alert')).toHaveTextContent(INVALID_LINK)
  })

  it('blocks a password shorter than 15 characters client-side', async () => {
    let called = false
    server.use(
      http.post(`${API}/auth/reset-password`, () => {
        called = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    await fillAndSubmit(user, 'a'.repeat(14))
    expect(await screen.findByText('Use at least 15 characters.')).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('blocks a password longer than 128 characters and a confirmation mismatch', async () => {
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    await fillAndSubmit(user, 'a'.repeat(129))
    expect(await screen.findByText('Use at most 128 characters.')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('New password'))
    await user.clear(screen.getByLabelText('Confirm new password'))
    await fillAndSubmit(user, GOOD_PASSWORD, `${GOOD_PASSWORD}-different`)
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument()
  })

  it('shows the same helper text as the register form, linked to the password input', () => {
    renderReset(`#token=${TOKEN}`)
    const hint = screen.getByText('At least 15 characters. A passphrase of a few words works well.')
    expect(screen.getByLabelText('New password')).toHaveAttribute('aria-describedby', hint.id)
  })

  it('shows a server 422 about the password under the field', async () => {
    server.use(
      http.post(`${API}/auth/reset-password`, () =>
        HttpResponse.json(
          { detail: [{ loc: ['body', 'password'], msg: 'Password is too common.', type: 'value_error' }] },
          { status: 422 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    await fillAndSubmit(user, GOOD_PASSWORD)
    const msg = await screen.findByText('Password is too common.')
    expect(screen.getByLabelText('New password').getAttribute('aria-describedby')).toContain(msg.id)
  })

  it('shows a friendly message on 429 and keeps the form', async () => {
    server.use(
      http.post(`${API}/auth/reset-password`, () =>
        HttpResponse.json({ error: { code: 'rate_limited', message: 'Too many requests' } }, { status: 429 }),
      ),
    )
    const user = userEvent.setup()
    renderReset(`#token=${TOKEN}`)
    await fillAndSubmit(user, GOOD_PASSWORD)
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many attempts/i)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset password' })).toBeEnabled())
  })
})
