import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import FormBuilderPage from '@/pages/FormBuilderPage'
import type { FormIn, FormOut } from '@/types/forms'
import { API, server } from './server'
import { makeForm, makeQuestion } from './fixtures'
import { renderWithProviders } from './test-utils'

type User = ReturnType<typeof userEvent.setup>

const routes = [
  { path: '/forms', element: <p>forms list page</p> },
  { path: '/forms/:id/share', element: <p>share page</p> },
]

function renderNew() {
  return renderWithProviders(<FormBuilderPage />, { route: '/forms/new', path: '/forms/new', extraRoutes: routes })
}

function renderEdit(id = 7) {
  return renderWithProviders(<FormBuilderPage />, {
    route: `/forms/${id}/edit`,
    path: '/forms/:id/edit',
    extraRoutes: routes,
  })
}

/** Captures the JSON body of POST /forms and answers with a created form. */
function captureCreate() {
  const captured: { body: FormIn | null } = { body: null }
  server.use(
    http.post(`${API}/forms`, async ({ request }) => {
      const body = (await request.json()) as FormIn
      captured.body = body
      return HttpResponse.json(makeForm({ id: 99, title: body.title, questions: [] }), { status: 201 })
    }),
  )
  return captured
}

async function addQuestion(user: User, label: string, type?: string) {
  await user.click(screen.getByRole('button', { name: '+ Add question' }))
  const labels = screen.getAllByLabelText('Question text')
  const input = labels[labels.length - 1]
  await user.type(input, label)
  if (type) {
    const selects = screen.getAllByLabelText('Type')
    await user.selectOptions(selects[selects.length - 1], type)
  }
}

describe('FormBuilderPage - new form', () => {
  it('starts empty with a helpful hint and a live preview placeholder', () => {
    renderNew()
    expect(screen.getByRole('heading', { name: /Questions \(0\)/ })).toBeInTheDocument()
    expect(screen.getByText('No questions yet. Add one below.')).toBeInTheDocument()
    expect(screen.getByText('Questions you add will appear here.')).toBeInTheDocument()
    expect(screen.getByText('Untitled form')).toBeInTheDocument()
  })

  it('requires a title and shows a form-level message', async () => {
    const user = userEvent.setup()
    renderNew()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('Title is required')).toBeInTheDocument()
    expect(screen.getByText('Please fix the highlighted fields.')).toBeInTheDocument()
  })

  it('creates a draft with the exact payload shape (null description, positions, no ids) and goes to /forms', async () => {
    const captured = captureCreate()
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), '  Cafe feedback  ')
    await addQuestion(user, 'How was the coffee?')
    await addQuestion(user, 'Would you recommend us?', 'nps')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText('forms list page')).toBeInTheDocument()
    expect(captured.body).toEqual({
      title: 'Cafe feedback',
      description: null,
      ai_analysis_enabled: true,
      questions: [
        { type: 'rating', label: 'How was the coffee?', required: true, position: 0 },
        { type: 'nps', label: 'Would you recommend us?', required: true, position: 1 },
      ],
    })
  })

  it('sends a trimmed description when provided and respects the Required toggle', async () => {
    const captured = captureCreate()
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'T')
    await user.type(screen.getByLabelText('Description (optional)'), '  About this form  ')
    await addQuestion(user, 'Optional one', 'text')
    await user.click(screen.getByRole('switch', { name: 'Required' }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('forms list page')
    expect(captured.body?.description).toBe('About this form')
    expect(captured.body?.questions[0]).toMatchObject({ type: 'text', required: false })
  })

  it('validates question text', async () => {
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'T')
    await user.click(screen.getByRole('button', { name: '+ Add question' }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    const msg = await screen.findByText('Question text is required')
    expect(screen.getByLabelText('Question text')).toHaveAttribute('aria-describedby', msg.id)
  })

  it('shows the 409 / server error message when saving fails and stays on the page', async () => {
    server.use(
      http.post(`${API}/forms`, () =>
        HttpResponse.json({ error: { code: 'conflict', message: 'Slug collision, try again' } }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'T')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('Slug collision, try again')).toBeInTheDocument()
    expect(screen.queryByText('forms list page')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled()
  })

  it('live preview mirrors the title, description and questions as you type', async () => {
    const user = userEvent.setup()
    renderNew()
    const preview = screen.getByRole('complementary', { name: 'Form preview' })
    await user.type(screen.getByLabelText('Title'), 'Spring survey')
    await user.type(screen.getByLabelText('Description (optional)'), 'Tell us')
    await addQuestion(user, 'Rate us')
    await waitFor(() => expect(within(preview).getByRole('heading', { name: 'Spring survey' })).toBeInTheDocument())
    expect(within(preview).getByText('Tell us')).toBeInTheDocument()
    expect(within(preview).getByText(/1\. Rate us/)).toBeInTheDocument()
  })

  it('shows an unsaved-changes hint once the form is dirty', async () => {
    const user = userEvent.setup()
    renderNew()
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Title'), 'x')
    expect(await screen.findByText('You have unsaved changes.')).toBeInTheDocument()
  })
})

describe('FormBuilderPage - AI analysis switch', () => {
  const AI_SWITCH = 'Analyze written answers with AI'

  it('is labelled, has its help text, and is ON by default for a new form', () => {
    renderNew()
    const toggle = screen.getByRole('switch', { name: AI_SWITCH })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    const help = screen.getByText(
      'When off, written answers are never sent to an AI service. Ratings and NPS are still summarized.',
    )
    expect(toggle).toHaveAttribute('aria-describedby', help.id)
  })

  it('is keyboard operable (Space toggles it)', async () => {
    const user = userEvent.setup()
    renderNew()
    const toggle = screen.getByRole('switch', { name: AI_SWITCH })
    toggle.focus()
    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })

  it('sends ai_analysis_enabled: false in the create payload when switched off', async () => {
    const captured = captureCreate()
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'Private survey')
    await user.click(screen.getByRole('switch', { name: AI_SWITCH }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('forms list page')
    expect(captured.body?.ai_analysis_enabled).toBe(false)
  })

  it('counts toward the unsaved-changes hint and the leave guard', async () => {
    const user = userEvent.setup()
    renderNew()
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('switch', { name: AI_SWITCH }))
    expect(await screen.findByText('You have unsaved changes.')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Back to forms' }))
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stay on this page' }))
    // flipping it back restores the clean state
    await user.click(screen.getByRole('switch', { name: AI_SWITCH }))
    await waitFor(() => expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument())
  })

  it('loads the saved value when editing (off stays off) and PUTs a change', async () => {
    const off = makeForm({ id: 7, title: 'Quiet form', ai_analysis_enabled: false, questions: [] })
    server.use(http.get(`${API}/forms/7`, () => HttpResponse.json(off)))
    let body: FormIn | null = null
    server.use(
      http.put(`${API}/forms/7`, async ({ request }) => {
        body = (await request.json()) as FormIn
        return HttpResponse.json({ ...off, ai_analysis_enabled: true })
      }),
    )
    const user = userEvent.setup()
    renderEdit()
    await screen.findByDisplayValue('Quiet form')
    const toggle = screen.getByRole('switch', { name: AI_SWITCH })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument()
    expect((body as FormIn | null)?.ai_analysis_enabled).toBe(true)
    expect(screen.getByRole('switch', { name: AI_SWITCH })).toHaveAttribute('aria-checked', 'true')
  })

  it('loads an enabled form as on', async () => {
    server.use(http.get(`${API}/forms/7`, () => HttpResponse.json(makeForm({ id: 7, title: 'Loud form' }))))
    renderEdit()
    await screen.findByDisplayValue('Loud form')
    expect(screen.getByRole('switch', { name: AI_SWITCH })).toHaveAttribute('aria-checked', 'true')
  })
})

describe('FormBuilderPage - unsaved changes guard (useBlocker)', () => {
  it('prompts before the "Back to forms" link when dirty; Stay keeps the draft, Leave goes to /forms', async () => {
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'Draft title')
    await user.click(screen.getByRole('link', { name: 'Back to forms' }))
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Stay on this page' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Title')).toHaveValue('Draft title')

    await user.click(screen.getByRole('link', { name: 'Back to forms' }))
    await user.click(await screen.findByRole('button', { name: 'Leave page' }))
    expect(await screen.findByText('forms list page')).toBeInTheDocument()
  })

  it('also prompts on browser Back while dirty', async () => {
    const user = userEvent.setup()
    const { router } = renderWithProviders(<FormBuilderPage />, {
      route: '/forms/new',
      path: '/forms/new',
      extraRoutes: routes,
      history: ['/forms'],
    })
    await user.type(screen.getByLabelText('Title'), 'Draft title')
    await act(async () => {
      await router.navigate(-1)
    })
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/forms/new')
  })

  it('does not prompt when nothing was edited', async () => {
    const user = userEvent.setup()
    renderNew()
    await user.click(screen.getByRole('link', { name: 'Back to forms' }))
    expect(await screen.findByText('forms list page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not prompt for the navigation that follows a successful save', async () => {
    captureCreate()
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'Saved title')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('forms list page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('FormBuilderPage - question editing', () => {
  it('removes a question and announces it', async () => {
    const user = userEvent.setup()
    renderNew()
    await addQuestion(user, 'First')
    await addQuestion(user, 'Second')
    await user.click(screen.getByRole('button', { name: 'Remove question 1' }))
    await waitFor(() => expect(screen.getAllByLabelText('Question text')).toHaveLength(1))
    expect(screen.getByLabelText('Question text')).toHaveValue('Second')
    expect(screen.getByText('Question 1 removed.')).toBeInTheDocument()
  })

  it('reorders questions: first has no Up, last has no Down, and moving changes the saved positions', async () => {
    const captured = captureCreate()
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'T')
    await addQuestion(user, 'First')
    await addQuestion(user, 'Second')

    expect(screen.getByRole('button', { name: 'Move question 1 up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move question 2 down' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Move question 1 down' }))
    expect(await screen.findByText('Question moved to position 2 of 2.')).toBeInTheDocument()
    expect(screen.getAllByLabelText('Question text').map((i) => (i as HTMLInputElement).value)).toEqual([
      'Second',
      'First',
    ])

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('forms list page')
    expect(captured.body?.questions.map((q) => [q.label, q.position])).toEqual([
      ['Second', 0],
      ['First', 1],
    ])
  })

  it('moves a question up with the keyboard-accessible Up button', async () => {
    const user = userEvent.setup()
    renderNew()
    await addQuestion(user, 'A')
    await addQuestion(user, 'B')
    const up = screen.getByRole('button', { name: 'Move question 2 up' })
    up.focus()
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(screen.getAllByLabelText('Question text').map((i) => (i as HTMLInputElement).value)).toEqual(['B', 'A']),
    )
  })

  describe('choice questions', () => {
    it('starts with two empty options, and cannot go below two', async () => {
      const user = userEvent.setup()
      renderNew()
      await addQuestion(user, 'Pick one', 'choice')
      expect(screen.getByLabelText('Question 1 option 1')).toBeInTheDocument()
      expect(screen.getByLabelText('Question 1 option 2')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Remove option 1 from question 1' })).toBeDisabled()
      await user.click(screen.getByRole('button', { name: '+ Add option' }))
      expect(screen.getByLabelText('Question 1 option 3')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Remove option 3 from question 1' })).toBeEnabled()
      await user.click(screen.getByRole('button', { name: 'Remove option 3 from question 1' }))
      expect(screen.queryByLabelText('Question 1 option 3')).not.toBeInTheDocument()
    })

    it('caps options at 10', async () => {
      const user = userEvent.setup()
      renderNew()
      await addQuestion(user, 'Pick one', 'choice')
      for (let i = 0; i < 8; i += 1) await user.click(screen.getByRole('button', { name: '+ Add option' }))
      expect(screen.getByLabelText('Question 1 option 10')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '+ Add option' })).toBeDisabled()
    })

    it('blocks saving with fewer than 2 filled options and does not call the API', async () => {
      let posts = 0
      server.use(
        http.post(`${API}/forms`, () => {
          posts += 1
          return HttpResponse.json(makeForm())
        }),
      )
      const user = userEvent.setup()
      renderNew()
      await user.type(screen.getByLabelText('Title'), 'T')
      await addQuestion(user, 'Pick one', 'choice')
      await user.type(screen.getByLabelText('Question 1 option 1'), 'Only one')
      await user.click(screen.getByRole('button', { name: 'Save draft' }))
      expect(await screen.findByText('Add at least 2 options')).toBeInTheDocument()
      expect(posts).toBe(0)
    })

    it('flags duplicate options', async () => {
      const user = userEvent.setup()
      renderNew()
      await user.type(screen.getByLabelText('Title'), 'T')
      await addQuestion(user, 'Pick one', 'choice')
      await user.type(screen.getByLabelText('Question 1 option 1'), 'Same')
      await user.type(screen.getByLabelText('Question 1 option 2'), 'Same')
      await user.click(screen.getByRole('button', { name: 'Save draft' }))
      expect(await screen.findByText('Options must be different from each other')).toBeInTheDocument()
    })

    it('sends trimmed options in the payload', async () => {
      const captured = captureCreate()
      const user = userEvent.setup()
      renderNew()
      await user.type(screen.getByLabelText('Title'), 'T')
      await addQuestion(user, 'Pick one', 'choice')
      await user.type(screen.getByLabelText('Question 1 option 1'), '  Soup ')
      await user.type(screen.getByLabelText('Question 1 option 2'), 'Salad')
      await user.click(screen.getByRole('button', { name: 'Save draft' }))
      await screen.findByText('forms list page')
      expect(captured.body?.questions[0]).toEqual({
        type: 'choice',
        label: 'Pick one',
        required: true,
        position: 0,
        options: ['Soup', 'Salad'],
      })
    })

    it('hides the options editor when the type changes away from choice', async () => {
      const user = userEvent.setup()
      renderNew()
      await addQuestion(user, 'Pick one', 'choice')
      expect(screen.getByText('Options (at least 2)')).toBeInTheDocument()
      await user.selectOptions(screen.getByLabelText('Type'), 'rating')
      expect(screen.queryByText('Options (at least 2)')).not.toBeInTheDocument()
    })
  })
})

describe('FormBuilderPage - publish', () => {
  it('Save & publish with no questions is blocked client-side', async () => {
    let posts = 0
    server.use(
      http.post(`${API}/forms`, () => {
        posts += 1
        return HttpResponse.json(makeForm())
      }),
    )
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'T')
    await user.click(screen.getByRole('button', { name: /Save & publish/ }))
    expect(await screen.findByText('Add at least one question before publishing.')).toBeInTheDocument()
    expect(posts).toBe(0)
  })

  it('creates, publishes via PATCH status, then goes to the share page', async () => {
    const captured = captureCreate()
    let statusBody: unknown = null
    server.use(
      http.patch(`${API}/forms/99/status`, async ({ request }) => {
        statusBody = await request.json()
        return HttpResponse.json(makeForm({ id: 99, status: 'published' }))
      }),
    )
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'Launch')
    await addQuestion(user, 'Q1')
    await user.click(screen.getByRole('button', { name: /Save & publish/ }))
    expect(await screen.findByText('share page')).toBeInTheDocument()
    expect(captured.body?.title).toBe('Launch')
    expect(statusBody).toEqual({ status: 'published' })
    expect(screen.getByTestId('location')).toHaveTextContent('/forms/99/share')
  })

  it('tells the user it was saved as a draft when publishing fails afterwards', async () => {
    captureCreate()
    server.use(
      http.patch(`${API}/forms/99/status`, () =>
        HttpResponse.json({ error: { code: 'conflict', message: 'Needs a question' } }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderNew()
    await user.type(screen.getByLabelText('Title'), 'Launch')
    await addQuestion(user, 'Q1')
    await user.click(screen.getByRole('button', { name: /Save & publish/ }))
    expect(await screen.findByText('Saved as draft, but publishing failed: Needs a question')).toBeInTheDocument()
    expect(screen.queryByText('share page')).not.toBeInTheDocument()
  })
})

describe('FormBuilderPage - edit existing', () => {
  const existing: FormOut = makeForm({
    id: 7,
    title: 'Existing form',
    description: 'Has a description',
    status: 'draft',
    questions: [
      makeQuestion({ id: 21, label: 'Second by position', position: 1, type: 'nps' }),
      makeQuestion({ id: 20, label: 'First by position', position: 0 }),
      makeQuestion({ id: 22, label: 'Pick', position: 2, type: 'choice', options: ['Red', 'Blue'] }),
    ],
  })

  function serveExisting(form: FormOut = existing) {
    server.use(http.get(`${API}/forms/${form.id}`, () => HttpResponse.json(form)))
  }

  it('shows a loading state, then loads the form into the fields in position order', async () => {
    serveExisting()
    renderEdit()
    expect(screen.getByRole('status', { name: 'Loading form' })).toBeInTheDocument()
    expect(await screen.findByDisplayValue('Existing form')).toBeInTheDocument()
    expect(screen.getByLabelText('Description (optional)')).toHaveValue('Has a description')
    expect(screen.getAllByLabelText('Question text').map((i) => (i as HTMLInputElement).value)).toEqual([
      'First by position',
      'Second by position',
      'Pick',
    ])
    expect(screen.getByLabelText('Question 3 option 1')).toHaveValue('Red')
    expect(screen.getByText('Draft')).toBeInTheDocument() // status badge
  })

  it('PUTs the update with ids, positions, and null for a cleared description, then confirms in place', async () => {
    serveExisting()
    let body: FormIn | null = null
    server.use(
      http.put(`${API}/forms/7`, async ({ request }) => {
        body = (await request.json()) as FormIn
        return HttpResponse.json({ ...existing, description: null, title: 'Renamed' })
      }),
    )
    const user = userEvent.setup()
    renderEdit()
    const title = await screen.findByDisplayValue('Existing form')
    await user.clear(title)
    await user.type(title, 'Renamed')
    await user.clear(screen.getByLabelText('Description (optional)'))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText('Changes saved.')).toBeInTheDocument()
    expect(screen.queryByText('forms list page')).not.toBeInTheDocument()
    expect(body).toEqual({
      title: 'Renamed',
      description: null,
      ai_analysis_enabled: true,
      questions: [
        { id: 20, type: 'rating', label: 'First by position', required: true, position: 0 },
        { id: 21, type: 'nps', label: 'Second by position', required: true, position: 1 },
        { id: 22, type: 'choice', label: 'Pick', required: true, position: 2, options: ['Red', 'Blue'] },
      ],
    })
    // Not dirty any more after saving.
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument()
  })

  it('a new question added to an existing form is sent without an id', async () => {
    serveExisting()
    let body: FormIn | null = null
    server.use(
      http.put(`${API}/forms/7`, async ({ request }) => {
        body = (await request.json()) as FormIn
        return HttpResponse.json(existing)
      }),
    )
    const user = userEvent.setup()
    renderEdit()
    await screen.findByDisplayValue('Existing form')
    await addQuestion(user, 'Brand new')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('Changes saved.')
    const last = (body as FormIn | null)?.questions.at(-1)
    expect(last).toMatchObject({ label: 'Brand new', position: 3 })
    expect(last && 'id' in last).toBe(false)
  })

  it('surfaces a 409 from the update (e.g. deleting an answered question)', async () => {
    serveExisting()
    server.use(
      http.put(`${API}/forms/7`, () =>
        HttpResponse.json(
          { error: { code: 'conflict', message: 'Cannot delete a question that has responses' } },
          { status: 409 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderEdit()
    await screen.findByDisplayValue('Existing form')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('Cannot delete a question that has responses')).toBeInTheDocument()
    expect(screen.queryByText('Changes saved.')).not.toBeInTheDocument()
  })

  it('locks removal and type changes of existing questions once the form has responses', async () => {
    serveExisting({ ...existing, response_count: 4 })
    const user = userEvent.setup()
    renderEdit()
    await screen.findByDisplayValue('Existing form')
    expect(screen.getByRole('note')).toHaveTextContent('This form has 4 responses')

    // every existing question: Remove and Type are disabled, and the reason is linked via aria-describedby
    const removeButtons = [1, 2, 3].map((n) => screen.getByRole('button', { name: `Remove question ${n}` }))
    removeButtons.forEach((b) => {
      expect(b).toBeDisabled()
      const hintId = b.getAttribute('aria-describedby')
      expect(hintId).toBeTruthy()
      expect(document.getElementById(hintId as string)).toHaveTextContent(/cannot be removed/i)
    })
    screen.getAllByLabelText('Type').forEach((s) => expect(s).toBeDisabled())

    // text and order stay editable
    expect(screen.getAllByLabelText('Question text')[0]).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Move question 1 down' })).toBeEnabled()

    // a brand new question is NOT locked
    await addQuestion(user, 'Fresh')
    expect(screen.getByRole('button', { name: 'Remove question 4' })).toBeEnabled()
    expect(screen.getAllByLabelText('Type')[3]).toBeEnabled()
  })

  it('does not lock anything when the form has no responses', async () => {
    serveExisting()
    renderEdit()
    await screen.findByDisplayValue('Existing form')
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove question 1' })).toBeEnabled()
  })

  it('a published form shows "Save changes", no publish button, and a Share link', async () => {
    serveExisting({ ...existing, status: 'published' })
    renderEdit()
    await screen.findByDisplayValue('Existing form')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save & publish/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Share' })).toHaveAttribute('href', '/forms/7/share')
  })

  it('shows the server error with a retry when the form cannot be loaded', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/forms/7`, () => {
        calls += 1
        if (calls === 1) {
          return HttpResponse.json({ error: { code: 'not_found', message: 'Form not found' } }, { status: 404 })
        }
        return HttpResponse.json(existing)
      }),
    )
    const user = userEvent.setup()
    renderEdit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Form not found')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByDisplayValue('Existing form')).toBeInTheDocument()
  })

  it('rejects a non-numeric id without calling the API', () => {
    renderWithProviders(<FormBuilderPage />, { route: '/forms/abc/edit', path: '/forms/:id/edit', extraRoutes: routes })
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid form id.')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})
