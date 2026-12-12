import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { LoginForm } from '@/components/auth/LoginForm'
import { RegisterForm } from '@/components/auth/RegisterForm'
import { GoogleLoginButton } from '@/components/auth/GoogleLoginButton'
import { OAUTH_PKCE_KEY, computeCodeChallenge } from '@/lib/pkce'
import { getAccessToken, hasSessionMarker } from '@/lib/tokenStore'
import { API, server } from './server'
import { makeUser, stubLocation } from './fixtures'
import { renderWithProviders } from './test-utils'

const tokens = { access_token: 'acc-new', token_type: 'bearer' }

describe('LoginForm', () => {
  it('shows validation messages for empty fields and does not call the API', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<LoginForm />)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Email is required')).toBeInTheDocument()
    expect(screen.getByText('Password is required')).toBeInTheDocument()
    expect(authValue?.login).not.toHaveBeenCalled()
  })

  it('rejects a malformed email', async () => {
    const user = userEvent.setup()
    renderWithProviders(<LoginForm />)
    await user.type(screen.getByLabelText('Email'), 'not-an-email')
    await user.type(screen.getByLabelText('Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument()
  })

  it('does NOT enforce a password minimum on login (short legacy passwords still sign in)', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<LoginForm />)
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'abc')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(authValue?.login).toHaveBeenCalledWith('ada@example.com', 'abc'))
    expect(screen.queryByText(/at least/i)).not.toBeInTheDocument()
  })

  it('links field errors to inputs for assistive tech (aria-invalid + aria-describedby)', async () => {
    const user = userEvent.setup()
    renderWithProviders(<LoginForm />)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const email = screen.getByLabelText('Email')
    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'))
    const describedBy = email.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy as string)).toHaveTextContent('Email is required')
  })

  it('submits credentials and signs in against the real provider', async () => {
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json(tokens)),
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
    )
    const user = userEvent.setup()
    renderWithProviders(<LoginForm />, { auth: 'real' })
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(getAccessToken()).toBe('acc-new'))
    expect(hasSessionMarker()).toBe(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the friendly 401 message (mentions Google) for bad credentials', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ error: { code: 'unauthorized', message: 'Bad credentials' } }, { status: 401 }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<LoginForm />, { auth: 'real' })
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/incorrect email or password/i)
    expect(screen.getByRole('alert')).toHaveTextContent(/google/i)
    expect(getAccessToken()).toBeNull()
  })

  it('shows the server message for other errors, and a connectivity message when offline', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ error: { code: 'server', message: 'Database is down' } }, { status: 500 }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<LoginForm />, { auth: 'real' })
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Database is down')

    server.use(http.post(`${API}/auth/login`, () => HttpResponse.error()))
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/cannot reach the server/i))
  })

  it('disables the submit button and announces busy state while signing in', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const user = userEvent.setup()
    const login = vi.fn(() => gate)
    renderWithProviders(<LoginForm />, { auth: { login } })
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const busy = await screen.findByRole('button', { name: 'Signing in...' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-busy', 'true')
    release()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled())
  })

  it('can be completed with the keyboard only (Enter submits)', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<LoginForm />)
    await user.tab()
    expect(screen.getByLabelText('Email')).toHaveFocus()
    await user.keyboard('ada@example.com')
    await user.tab()
    expect(screen.getByLabelText('Password')).toHaveFocus()
    await user.keyboard('password123{Enter}')
    await waitFor(() => expect(authValue?.login).toHaveBeenCalledWith('ada@example.com', 'password123'))
  })

  it('links to the register page', () => {
    renderWithProviders(<LoginForm />)
    expect(screen.getByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/register')
  })
})

describe('RegisterForm', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, opts: { name?: string; email?: string; pw?: string; confirm?: string }) {
    if (opts.name) await user.type(screen.getByLabelText('Full name (optional)'), opts.name)
    if (opts.email) await user.type(screen.getByLabelText('Email'), opts.email)
    if (opts.pw) await user.type(screen.getByLabelText('Password'), opts.pw)
    if (opts.confirm) await user.type(screen.getByLabelText('Confirm password'), opts.confirm)
  }

  it('shows required-field messages on an empty submit', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<RegisterForm />)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Email is required')).toBeInTheDocument()
    expect(screen.getByText('Use at least 15 characters.')).toBeInTheDocument()
    expect(screen.getByText('Please confirm your password')).toBeInTheDocument()
    expect(authValue?.register).not.toHaveBeenCalled()
  })

  it('shows the passphrase helper text and links it to the password input', () => {
    renderWithProviders(<RegisterForm />)
    const hint = screen.getByText('At least 15 characters. A passphrase of a few words works well.')
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-describedby', hint.id)
  })

  describe('password length (15 to 128, no composition rules)', () => {
    async function submitWith(password: string) {
      const user = userEvent.setup()
      const view = renderWithProviders(<RegisterForm />)
      await user.type(screen.getByLabelText('Email'), 'new@example.com')
      await user.click(screen.getByLabelText('Password'))
      await user.paste(password)
      await user.click(screen.getByLabelText('Confirm password'))
      await user.paste(password)
      await user.click(screen.getByRole('button', { name: 'Create account' }))
      return view
    }

    it('rejects 14 characters with the exact message', async () => {
      const { authValue } = await submitWith('a'.repeat(14))
      expect(await screen.findByText('Use at least 15 characters.')).toBeInTheDocument()
      expect(authValue?.register).not.toHaveBeenCalled()
    })

    it('accepts exactly 15 characters, even all lowercase letters', async () => {
      const { authValue } = await submitWith('a'.repeat(15))
      await waitFor(() => expect(authValue?.register).toHaveBeenCalled())
      expect(screen.queryByText('Use at least 15 characters.')).not.toBeInTheDocument()
    })

    it('accepts a plain passphrase with spaces and no digits or symbols', async () => {
      const { authValue } = await submitWith('correct horse battery staple')
      await waitFor(() =>
        expect(authValue?.register).toHaveBeenCalledWith({
          email: 'new@example.com',
          password: 'correct horse battery staple',
        }),
      )
    })

    it('accepts 128 characters', async () => {
      const { authValue } = await submitWith('a'.repeat(128))
      await waitFor(() => expect(authValue?.register).toHaveBeenCalled())
    })

    it('rejects 129 characters', async () => {
      const { authValue } = await submitWith('a'.repeat(129))
      expect(await screen.findByText('Use at most 128 characters.')).toBeInTheDocument()
      expect(authValue?.register).not.toHaveBeenCalled()
    })
  })

  it('shows a server 422 about the password under the password field (not as a banner)', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json(
          { detail: [{ loc: ['body', 'password'], msg: 'Password is too common.', type: 'value_error' }] },
          { status: 422 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<RegisterForm />, { auth: 'real' })
    await fill(user, { email: 'new@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    const msg = await screen.findByText('Password is too common.')
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Password').getAttribute('aria-describedby')).toContain(msg.id)
    expect(screen.getAllByRole('alert')).toHaveLength(1) // only the field error, no top banner
  })
  it('flags a confirmation mismatch on the confirm field', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<RegisterForm />)
    await fill(user, { email: 'new@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-2' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    const msg = await screen.findByText('Passwords do not match')
    expect(screen.getByLabelText('Confirm password')).toHaveAttribute('aria-describedby', msg.id)
    expect(authValue?.register).not.toHaveBeenCalled()
  })

  it('rejects names over 100 characters', async () => {
    const user = userEvent.setup()
    renderWithProviders(<RegisterForm />)
    await user.click(screen.getByLabelText('Full name (optional)'))
    await user.paste('x'.repeat(101))
    await fill(user, { email: 'new@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Name must be 100 characters or fewer')).toBeInTheDocument()
  })

  it('submits email, password and trimmed full_name (confirm_password is never sent)', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<RegisterForm />)
    await fill(user, { name: '  Ada L  ', email: 'new@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() =>
      expect(authValue?.register).toHaveBeenCalledWith({
        email: 'new@example.com',
        password: 'a-long-passphrase-1',
        full_name: 'Ada L',
      }),
    )
  })

  it('omits full_name entirely when left blank', async () => {
    const user = userEvent.setup()
    const { authValue } = renderWithProviders(<RegisterForm />)
    await fill(user, { email: 'new@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() => expect(authValue?.register).toHaveBeenCalled())
    expect(vi.mocked(authValue!.register).mock.calls[0][0]).toEqual({
      email: 'new@example.com',
      password: 'a-long-passphrase-1',
    })
  })

  it('creates the account then logs in (full flow against msw)', async () => {
    server.use(
      http.post(`${API}/auth/register`, () => HttpResponse.json(makeUser(), { status: 201 })),
      http.post(`${API}/auth/login`, () => HttpResponse.json(tokens)),
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
    )
    const user = userEvent.setup()
    renderWithProviders(<RegisterForm />, { auth: 'real' })
    await fill(user, { email: 'new@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() => expect(getAccessToken()).toBe('acc-new'))
  })

  it('shows the friendly message for a 409 duplicate email', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json({ error: { code: 'conflict', message: 'Email already registered' } }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<RegisterForm />, { auth: 'real' })
    await fill(user, { email: 'dup@example.com', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/already exists/i)
    expect(getAccessToken()).toBeNull()
  })

  it('shows FastAPI validation detail for a 422', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json({ detail: [{ msg: 'value is not a valid email address' }] }, { status: 422 }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<RegisterForm />, { auth: 'real' })
    await fill(user, { email: 'x@y.zz', pw: 'a-long-passphrase-1', confirm: 'a-long-passphrase-1' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('value is not a valid email address')
  })

  it('shows the Google sign-up button and a link to sign in', () => {
    renderWithProviders(<RegisterForm />)
    expect(screen.getByRole('button', { name: 'Sign up with Google' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })
})

describe('GoogleLoginButton', () => {
  const GOOGLE_URL = 'https://accounts.google.com/o/oauth2?state=abc'

  it('stores {nonce, code_verifier} BEFORE requesting the URL, sends nonce + code_challenge, then assigns window.location', async () => {
    const { assign } = stubLocation('/login')
    let query: URLSearchParams | null = null
    let storedAtRequestTime: string | null = null
    server.use(
      http.get(`${API}/auth/google`, ({ request }) => {
        query = new URL(request.url).searchParams
        storedAtRequestTime = sessionStorage.getItem(OAUTH_PKCE_KEY)
        return HttpResponse.json({ url: GOOGLE_URL })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<GoogleLoginButton />)
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(GOOGLE_URL))

    const stored = JSON.parse(storedAtRequestTime ?? 'null') as { nonce: string; code_verifier: string }
    const q = query as URLSearchParams | null
    expect(stored.nonce).toHaveLength(43)
    expect(stored.code_verifier).toHaveLength(43)
    expect(q?.get('nonce')).toBe(stored.nonce)
    expect(q?.get('code_challenge')).toBe(await computeCodeChallenge(stored.code_verifier))
    // the verifier itself never goes over the wire at this step
    expect(q?.get('code_verifier')).toBeNull()
    // and it is still there for the callback page after navigation
    expect(JSON.parse(sessionStorage.getItem(OAUTH_PKCE_KEY) ?? 'null')).toEqual(stored)
    // stays disabled/busy while the browser navigates away
    expect(screen.getByRole('button', { name: 'Redirecting to Google...' })).toBeDisabled()
  })

  it('uses fresh PKCE values for every click', async () => {
    stubLocation('/login')
    const nonces: string[] = []
    server.use(
      http.get(`${API}/auth/google`, ({ request }) => {
        nonces.push(new URL(request.url).searchParams.get('nonce') ?? '')
        return HttpResponse.json({ url: GOOGLE_URL })
      }),
    )
    const user = userEvent.setup()
    const first = renderWithProviders(<GoogleLoginButton />)
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(nonces).toHaveLength(1))
    first.unmount()
    renderWithProviders(<GoogleLoginButton />)
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(nonces).toHaveLength(2))
    expect(nonces[0]).not.toBe(nonces[1])
  })

  it('shows an alert, re-enables the button and discards the stored values when the request fails', async () => {
    const { assign } = stubLocation('/login')
    server.use(http.get(`${API}/auth/google`, () => new HttpResponse(null, { status: 500 })))
    const user = userEvent.setup()
    renderWithProviders(<GoogleLoginButton label="Sign up with Google" />)
    await user.click(screen.getByRole('button', { name: 'Sign up with Google' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/google sign-in is unavailable/i)
    expect(screen.getByRole('button', { name: 'Sign up with Google' })).toBeEnabled()
    expect(assign).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull()
  })

  it('is not a submit button (cannot accidentally submit the surrounding form)', () => {
    renderWithProviders(<GoogleLoginButton />)
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveAttribute('type', 'button')
  })
})
