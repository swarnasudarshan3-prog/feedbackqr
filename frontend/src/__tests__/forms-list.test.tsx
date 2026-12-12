import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import FormsListPage from '@/pages/FormsListPage'
import type { FormOut } from '@/types/forms'
import { API, server } from './server'
import { makeForm, makeQuestion } from './fixtures'
import { renderWithProviders } from './test-utils'

function page(items: FormOut[], overrides: { total?: number; page?: number; page_size?: number } = {}) {
  return { items, total: items.length, page: 1, page_size: 9, ...overrides }
}

function renderList() {
  return renderWithProviders(<FormsListPage />, { route: '/forms', path: '/forms' })
}

describe('FormsListPage', () => {
  it('shows a loading placeholder, then the forms', async () => {
    server.use(
      http.get(`${API}/forms`, async () => {
        await delay(30)
        return HttpResponse.json(page([makeForm({ id: 1, title: 'Lunch survey' })]))
      }),
    )
    renderList()
    expect(screen.getByRole('status', { name: 'Loading forms' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Lunch survey' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading forms' })).not.toBeInTheDocument()
  })

  it('shows the first-run empty state with a call to action', async () => {
    server.use(http.get(`${API}/forms`, () => HttpResponse.json(page([]))))
    renderList()
    expect(await screen.findByRole('heading', { name: 'No forms yet' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create your first form' })).toHaveAttribute('href', '/forms/new')
  })

  it('renders each form with status, counts, and per-form action links', async () => {
    server.use(
      http.get(`${API}/forms`, () =>
        HttpResponse.json(
          page([
            makeForm({ id: 1, title: 'Alpha', status: 'published', response_count: 1, questions: [makeQuestion()] }),
            makeForm({
              id: 2,
              title: 'Beta',
              status: 'draft',
              response_count: 5,
              questions: [makeQuestion({ id: 1 }), makeQuestion({ id: 2 })],
            }),
          ]),
        ),
      ),
    )
    renderList()
    expect(await screen.findByRole('heading', { name: 'Alpha' })).toBeInTheDocument()
    expect(screen.getByText(/1 response ·/)).toBeInTheDocument() // singular
    expect(screen.getByText(/5 responses · 2 questions/)).toBeInTheDocument() // plural
    expect(screen.getByRole('link', { name: 'Edit Alpha' })).toHaveAttribute('href', '/forms/1/edit')
    expect(screen.getByRole('link', { name: 'Share Alpha' })).toHaveAttribute('href', '/forms/1/share')
    expect(screen.getByRole('link', { name: 'Responses for Beta' })).toHaveAttribute('href', '/forms/2/responses')
    expect(screen.getByRole('link', { name: 'Analytics for Beta' })).toHaveAttribute('href', '/forms/2/analytics')
  })

  it('filter tabs refetch with the status param and reset to page 1', async () => {
    const seen: Array<{ status: string | null; page: string | null }> = []
    server.use(
      http.get(`${API}/forms`, ({ request }) => {
        const url = new URL(request.url)
        seen.push({ status: url.searchParams.get('status'), page: url.searchParams.get('page') })
        const status = url.searchParams.get('status')
        return HttpResponse.json(
          page(status ? [] : [makeForm({ id: 1, title: 'Any form' })]),
        )
      }),
    )
    const user = userEvent.setup()
    renderList()
    await screen.findByRole('heading', { name: 'Any form' })
    expect(seen[0]).toEqual({ status: null, page: '1' })

    await user.click(screen.getByRole('tab', { name: 'Published' }))
    expect(await screen.findByRole('heading', { name: 'No published forms' })).toBeInTheDocument()
    expect(seen.at(-1)).toEqual({ status: 'published', page: '1' })
    expect(screen.getByRole('tab', { name: 'Published' })).toHaveAttribute('aria-selected', 'true')

    await user.click(screen.getByRole('tab', { name: 'All' }))
    expect(await screen.findByRole('heading', { name: 'Any form' })).toBeInTheDocument()
  })

  it('paginates with Next/Previous and disables them at the edges', async () => {
    const pages: string[] = []
    server.use(
      http.get(`${API}/forms`, ({ request }) => {
        const p = Number(new URL(request.url).searchParams.get('page'))
        pages.push(String(p))
        return HttpResponse.json({
          items: [makeForm({ id: p, title: `Form on page ${p}` })],
          total: 20,
          page: p,
          page_size: 9,
        })
      }),
    )
    const user = userEvent.setup()
    renderList()
    await screen.findByRole('heading', { name: 'Form on page 1' })
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByRole('heading', { name: 'Form on page 2' })
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByRole('heading', { name: 'Form on page 3' })
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Previous' }))
    await screen.findByRole('heading', { name: 'Form on page 2' })
    expect(pages).toEqual(['1', '2', '3', '2'])
  })

  it('shows an error with a working Try again button', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/forms`, () => {
        calls += 1
        if (calls === 1) {
          return HttpResponse.json({ error: { code: 'x', message: 'Database offline' } }, { status: 500 })
        }
        return HttpResponse.json(page([makeForm({ title: 'Recovered' })]))
      }),
    )
    const user = userEvent.setup()
    renderList()
    expect(await screen.findByRole('alert')).toHaveTextContent('Database offline')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Recovered' })).toBeInTheDocument()
  })

  describe('delete', () => {
    const forms = page([makeForm({ id: 4, title: 'Doomed', response_count: 3 })])

    it('asks for confirmation naming the form and its response count, and Cancel deletes nothing', async () => {
      let deletes = 0
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(forms)),
        http.delete(`${API}/forms/4`, () => {
          deletes += 1
          return new HttpResponse(null, { status: 204 })
        }),
      )
      const user = userEvent.setup()
      renderList()
      await user.click(await screen.findByRole('button', { name: 'Delete Doomed' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText(/"Doomed" and its 3 responses will be permanently deleted/)).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(deletes).toBe(0)
    })

    it('Escape closes the dialog without deleting', async () => {
      server.use(http.get(`${API}/forms`, () => HttpResponse.json(forms)))
      const user = userEvent.setup()
      renderList()
      await user.click(await screen.findByRole('button', { name: 'Delete Doomed' }))
      await screen.findByRole('dialog')
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('confirming sends DELETE, closes the dialog, refreshes the list and announces success', async () => {
      let items = forms.items
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(page(items))),
        http.delete(`${API}/forms/4`, () => {
          items = []
          return new HttpResponse(null, { status: 204 })
        }),
      )
      const user = userEvent.setup()
      renderList()
      await user.click(await screen.findByRole('button', { name: 'Delete Doomed' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete form' }))
      expect(await screen.findByText('"Doomed" was deleted.')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(await screen.findByRole('heading', { name: 'No forms yet' })).toBeInTheDocument()
    })

    it('keeps the dialog open and shows the server message when the delete fails', async () => {
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(forms)),
        http.delete(`${API}/forms/4`, () =>
          HttpResponse.json({ error: { code: 'nope', message: 'Cannot delete right now' } }, { status: 500 }),
        ),
      )
      const user = userEvent.setup()
      renderList()
      await user.click(await screen.findByRole('button', { name: 'Delete Doomed' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete form' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Cannot delete right now')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('uses the singular "response" for a form with exactly one', async () => {
      server.use(http.get(`${API}/forms`, () => HttpResponse.json(page([makeForm({ id: 4, title: 'One', response_count: 1 })]))))
      const user = userEvent.setup()
      renderList()
      await user.click(await screen.findByRole('button', { name: 'Delete One' }))
      expect(await screen.findByText(/and its 1 response will be permanently/)).toBeInTheDocument()
    })
  })

  describe('status change', () => {
    it('PATCHes the new status and confirms it', async () => {
      let body: unknown = null
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(page([makeForm({ id: 4, title: 'Survey', status: 'draft' })]))),
        http.patch(`${API}/forms/4/status`, async ({ request }) => {
          body = await request.json()
          return HttpResponse.json(makeForm({ id: 4, title: 'Survey', status: 'published' }))
        }),
      )
      const user = userEvent.setup()
      renderList()
      const select = await screen.findByLabelText('Status')
      await user.selectOptions(select, 'published')
      expect(await screen.findByText('"Survey" is now published.')).toBeInTheDocument()
      expect(body).toEqual({ status: 'published' })
    })

    it('shows the server message when the status change is rejected (e.g. publishing with no questions)', async () => {
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(page([makeForm({ id: 4, title: 'Empty', status: 'draft', questions: [] })]))),
        http.patch(`${API}/forms/4/status`, () =>
          HttpResponse.json(
            { error: { code: 'conflict', message: 'A form needs at least one question to be published' } },
            { status: 409 },
          ),
        ),
      )
      const user = userEvent.setup()
      renderList()
      await user.selectOptions(await screen.findByLabelText('Status'), 'published')
      expect(await screen.findByRole('alert')).toHaveTextContent('A form needs at least one question to be published')
    })

    it('does not send a request when re-selecting the current status', async () => {
      let patches = 0
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(page([makeForm({ id: 4, status: 'draft' })]))),
        http.patch(`${API}/forms/4/status`, () => {
          patches += 1
          return HttpResponse.json(makeForm())
        }),
      )
      const user = userEvent.setup()
      renderList()
      await user.selectOptions(await screen.findByLabelText('Status'), 'draft')
      expect(patches).toBe(0)
    })

    it('falls back to a generic message when the error has no body', async () => {
      server.use(
        http.get(`${API}/forms`, () => HttpResponse.json(page([makeForm({ id: 4 })]))),
        http.patch(`${API}/forms/4/status`, () => new HttpResponse(null, { status: 500 })),
      )
      const user = userEvent.setup()
      renderList()
      await user.selectOptions(await screen.findByLabelText('Status'), 'closed')
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not change the status.')
    })
  })
})
