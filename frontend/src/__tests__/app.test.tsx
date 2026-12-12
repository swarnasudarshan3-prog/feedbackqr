import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import App from '@/App'
import { API, server } from './server'
import { makeForm, makeOverview, makeUser, seedSession } from './fixtures'

function visit(path: string) {
  window.history.pushState({}, '', path)
  return render(<App />)
}

// Routes are lazy; load the page modules once up front so the first test is not measuring the
// cost of transforming them (that made the very first findBy flaky on a loaded machine).
beforeAll(async () => {
  await Promise.all([
    import('@/pages/LoginPage'),
    import('@/pages/DashboardPage'),
    import('@/pages/FormsListPage'),
    import('@/pages/PublicFormPage'),
  ])
}, 60_000)

afterEach(() => {
  window.history.pushState({}, '', '/')
})

describe('App routing (real router, real AuthProvider, msw backend)', () => {
  it('shows the login page at /login for an anonymous visitor', async () => {
    visit('/login')
    expect(await screen.findByRole('form', { name: 'Sign in' })).toBeInTheDocument()
  })

  it.each(['/dashboard', '/forms', '/forms/new', '/forms/7/edit', '/forms/7/share', '/forms/7/responses', '/forms/7/analytics', '/profile'])(
    'redirects anonymous visitors from protected route %s to /login',
    async (path) => {
      visit(path)
      expect(await screen.findByRole('form', { name: 'Sign in' })).toBeInTheDocument()
      expect(window.location.pathname).toBe('/login')
    },
  )

  it('unknown paths and "/" fall through to the dashboard (and then to login when logged out)', async () => {
    visit('/definitely/not/a/page')
    expect(await screen.findByRole('form', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('serves the public form route without any login', async () => {
    server.use(
      http.get(`${API}/public/forms/cafe`, () =>
        HttpResponse.json({ title: 'Cafe feedback', description: null, slug: 'cafe', questions: [] }),
      ),
    )
    visit('/f/cafe')
    expect(await screen.findByRole('heading', { name: 'Cafe feedback' })).toBeInTheDocument()
  })

  it('a logged-in user landing on "/" ends up on the dashboard', async () => {
    seedSession('good')
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
      http.get(`${API}/analytics/overview`, () => HttpResponse.json(makeOverview())),
    )
    visit('/')
    expect(await screen.findByText('Total forms')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/dashboard')
  })

  it('a logged-in user visiting /login is sent to the dashboard', async () => {
    seedSession('good')
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
      http.get(`${API}/analytics/overview`, () => HttpResponse.json(makeOverview())),
    )
    visit('/login')
    expect(await screen.findByText('Total forms')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/dashboard')
  })

  it('renders protected feature pages once authenticated', async () => {
    seedSession('good')
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(makeUser())),
      http.get(`${API}/forms`, () =>
        HttpResponse.json({ items: [makeForm({ title: 'My only form' })], total: 1, page: 1, page_size: 9 }),
      ),
    )
    visit('/forms')
    expect(await screen.findByRole('heading', { name: 'My only form' })).toBeInTheDocument()
  })
})
