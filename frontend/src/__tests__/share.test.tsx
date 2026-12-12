import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import SharePage from '@/pages/SharePage'
import type { FormOut } from '@/types/forms'
import { API, server } from './server'
import { makeForm, seedSession } from './fixtures'
import { renderWithProviders } from './test-utils'

interface QrCall {
  auth: string | null
  format: string | null
  size: string | null
}

/** Serves GET /forms/7 and the QR endpoint, recording every QR request. */
function serve(form: FormOut = makeForm({ id: 7, status: 'published', slug: 'cafe-xy9' })) {
  const qrCalls: QrCall[] = []
  server.use(
    http.get(`${API}/forms/7`, () => HttpResponse.json(form)),
    http.get(`${API}/forms/7/qr`, ({ request }) => {
      const url = new URL(request.url)
      qrCalls.push({
        auth: request.headers.get('authorization'),
        format: url.searchParams.get('format'),
        size: url.searchParams.get('size'),
      })
      const svg = url.searchParams.get('format') === 'svg'
      return new HttpResponse(svg ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : new Uint8Array([137, 80, 78, 71]), {
        headers: { 'Content-Type': svg ? 'image/svg+xml' : 'image/png' },
      })
    }),
  )
  return qrCalls
}

function renderShare(route = '/forms/7/share') {
  return renderWithProviders(<SharePage />, { route, path: '/forms/:id/share' })
}

describe('SharePage - QR code', () => {
  it('fetches the QR as a blob WITH the auth header (an <img src> could not) and shows it', async () => {
    seedSession('my-access-token')
    const calls = serve()
    renderShare()
    const img = await screen.findByRole('img', { name: /QR code linking to the feedback form "Table service"/ })
    expect(img).toHaveAttribute('src', expect.stringMatching(/^blob:mock\//))
    expect(calls).toEqual([{ auth: 'Bearer my-access-token', format: 'png', size: '512' }])
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(vi.mocked(URL.createObjectURL).mock.calls[0][0]).toBeInstanceOf(Blob)
  })

  it('shows a loading placeholder while the QR is downloading', async () => {
    server.use(
      http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, status: 'published' }))),
      http.get(`${API}/forms/7/qr`, async () => {
        await delay(40)
        return new HttpResponse(new Uint8Array([1]), { headers: { 'Content-Type': 'image/png' } })
      }),
    )
    renderShare()
    expect(await screen.findByRole('status', { name: 'Loading QR code' })).toBeInTheDocument()
    await screen.findByRole('img', { name: /QR code/ })
    expect(screen.queryByRole('status', { name: 'Loading QR code' })).not.toBeInTheDocument()
  })

  it('revokes the object URL on unmount (no leaked blobs)', async () => {
    serve()
    const { unmount } = renderShare()
    const img = await screen.findByRole('img', { name: /QR code/ })
    const url = img.getAttribute('src')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(url)
  })

  it('refetches with the chosen format and size, and revokes the superseded URL', async () => {
    const calls = serve()
    const user = userEvent.setup()
    renderShare()
    const first = (await screen.findByRole('img', { name: /QR code/ })).getAttribute('src')

    await user.click(screen.getByRole('button', { name: 'SVG' }))
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ format: 'svg', size: '512' }))
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith(first))
    expect(screen.getByRole('button', { name: 'SVG' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'PNG' })).toHaveAttribute('aria-pressed', 'false')

    await user.selectOptions(screen.getByLabelText('Size'), '1024')
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ format: 'svg', size: '1024' }))
    expect(await screen.findByRole('button', { name: 'Download SVG' })).toBeInTheDocument()
  })

  function serveFailingQr() {
    server.use(
      http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, status: 'published' }))),
      http.get(`${API}/forms/7/qr`, () =>
        HttpResponse.json({ error: { code: 'x', message: 'QR service down' } }, { status: 500 }),
      ),
    )
  }

  it('shows an error and disables Download if the QR cannot be fetched', async () => {
    serveFailingQr()
    renderShare()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/QR service down/))
    expect(screen.getByRole('button', { name: 'Download PNG' })).toBeDisabled()
  })

  it('shows the server-provided message when the QR request fails (blob error body is parsed)', async () => {
    serveFailingQr()
    renderShare()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('QR service down'))
  })

  it('downloads the image under a slug-based file name', async () => {
    serve(makeForm({ id: 7, status: 'published', slug: 'cafe-xy9' }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('feedback-qr-cafe-xy9.png')
      expect(this.href).toMatch(/^blob:mock\//)
    })
    const user = userEvent.setup()
    renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    await user.click(screen.getByRole('button', { name: 'Download PNG' }))
    expect(click).toHaveBeenCalledOnce()
    click.mockRestore()
  })
})

describe('SharePage - link, copy and print', () => {
  it('shows the public link /f/{slug}, selectable and read-only', async () => {
    serve()
    renderShare()
    const input = await screen.findByLabelText('Public link')
    expect(input).toHaveValue(`${window.location.origin}/f/cafe-xy9`)
    expect(input).toHaveAttribute('readonly')
  })

  it('copies the link to the clipboard and confirms (then resets the label)', async () => {
    serve()
    const user = userEvent.setup()
    renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument()
    expect(screen.getByText('Link copied to clipboard.')).toBeInTheDocument()
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/f/cafe-xy9`)
  })

  it('clears the copy-confirmation timer on unmount', async () => {
    serve()
    const clear = vi.spyOn(window, 'clearTimeout')
    const user = userEvent.setup()
    const { unmount } = renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    await screen.findByRole('button', { name: 'Copied!' })
    clear.mockClear()
    unmount()
    expect(clear).toHaveBeenCalled()
    clear.mockRestore()
  })

  it('falls back to execCommand when the clipboard API is unavailable', async () => {
    serve()
    const exec = vi.fn(() => true)
    document.execCommand = exec
    const user = userEvent.setup()
    renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(await screen.findByText('Link copied to clipboard.')).toBeInTheDocument()
    expect(exec).toHaveBeenCalledWith('copy')
    expect(document.querySelector('textarea[readonly]')).toBeNull() // temp textarea cleaned up
  })

  it('tells the user to copy manually when every copy strategy fails', async () => {
    serve()
    document.execCommand = vi.fn(() => false)
    const user = userEvent.setup()
    renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(await screen.findByText(/Could not copy/)).toBeInTheDocument()
  })

  it('opens the print dialog from the print button', async () => {
    serve()
    const user = userEvent.setup()
    renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    await user.click(screen.getByRole('button', { name: 'Print table tent' }))
    expect(window.print).toHaveBeenCalledOnce()
  })
})

describe('SharePage - publish warning', () => {
  it('warns that a draft cannot be opened by customers, and publishes it on demand', async () => {
    serve(makeForm({ id: 7, status: 'draft' }))
    let patchBody: unknown = null
    server.use(
      http.patch(`${API}/forms/7/status`, async ({ request }) => {
        patchBody = await request.json()
        return HttpResponse.json(makeForm({ id: 7, status: 'published' }))
      }),
    )
    const user = userEvent.setup()
    renderShare()
    expect(await screen.findByText(/still a draft/i)).toBeInTheDocument()
    // after publishing the form query is invalidated; serve the published version next
    server.use(http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, status: 'published' }))))
    await user.click(screen.getByRole('button', { name: 'Publish now' }))
    await waitFor(() => expect(patchBody).toEqual({ status: 'published' }))
    await waitFor(() => expect(screen.queryByText(/still a draft/i)).not.toBeInTheDocument())
  })

  it('explains that a closed form will not accept feedback', async () => {
    serve(makeForm({ id: 7, status: 'closed' }))
    renderShare()
    expect(await screen.findByText(/This form is closed/)).toBeInTheDocument()
  })

  it('shows no warning for a published form', async () => {
    serve(makeForm({ id: 7, status: 'published' }))
    renderShare()
    await screen.findByRole('img', { name: /QR code/ })
    expect(screen.queryByRole('button', { name: 'Publish now' })).not.toBeInTheDocument()
  })

  it('shows the server error when publishing is rejected', async () => {
    serve(makeForm({ id: 7, status: 'draft', questions: [] }))
    server.use(
      http.patch(`${API}/forms/7/status`, () =>
        HttpResponse.json({ error: { code: 'conflict', message: 'Add a question first' } }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderShare()
    await user.click(await screen.findByRole('button', { name: 'Publish now' }))
    expect(await screen.findByText('Add a question first')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeEnabled()
  })
})

describe('SharePage - error states', () => {
  it('rejects a non-numeric id without any request', () => {
    renderShare('/forms/abc/share')
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid form id.')
  })

  it('shows the load error and retries', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/forms/7`, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json({ error: { code: 'nf', message: 'Form not found' } }, { status: 404 })
          : HttpResponse.json(makeForm({ id: 7, title: 'Back again', status: 'published' }))
      }),
      http.get(`${API}/forms/7/qr`, () => new HttpResponse(new Uint8Array([1]), { headers: { 'Content-Type': 'image/png' } })),
    )
    const user = userEvent.setup()
    renderShare()
    expect(await screen.findByRole('alert')).toHaveTextContent('Form not found')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Back again' })).toBeInTheDocument()
  })

  it('does not request a QR code until the form itself has loaded', async () => {
    let qr = 0
    server.use(
      http.get(`${API}/forms/7`, () => HttpResponse.json({ error: { code: 'nf', message: 'gone' } }, { status: 404 })),
      http.get(`${API}/forms/7/qr`, () => {
        qr += 1
        return new HttpResponse(null)
      }),
    )
    renderShare()
    await screen.findByRole('alert')
    expect(qr).toBe(0)
  })
})
