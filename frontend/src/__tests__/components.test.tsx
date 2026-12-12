import { createRef } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { AnimatedList } from '@/components/ui/AnimatedList'
import { GlassCard } from '@/components/ui/GlassCard'
import { GradientButton } from '@/components/ui/GradientButton'
import { TextReveal } from '@/components/ui/TextReveal'
import { ActionButton, ActionLink, GradientLink } from '@/components/forms/ActionButton'
import { FormPreview } from '@/components/forms/FormPreview'
import { StatusBadge } from '@/components/forms/StatusBadge'
import { useUnsavedGuard } from '@/components/forms/useUnsavedGuard'
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog'
import { Link, useNavigate } from 'react-router-dom'
import { renderWithProviders } from './test-utils'
import { PlaceholderPage } from '@/components/layout/PlaceholderPage'
import { emptyQuestion } from '@/components/forms/formSchema'

describe('GlassCard', () => {
  it('renders children and merges a custom className over the defaults', () => {
    render(
      <GlassCard className="p-2 bg-red-500" data-testid="x">
        <p>inside</p>
      </GlassCard>,
    )
    expect(screen.getByText('inside')).toBeInTheDocument()
    const card = screen.getByText('inside').parentElement as HTMLElement
    expect(card.className).toContain('backdrop-blur-lg')
    // tailwind-merge: the caller's p-2 / bg-red-500 replace the default p-6 / bg-white/10
    expect(card.className).toContain('p-2')
    expect(card.className).not.toContain('p-6')
    expect(card.className).toContain('bg-red-500')
  })
})

describe('GradientButton', () => {
  it('defaults to type="button" so it never submits a surrounding form by accident', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    const user = userEvent.setup()
    render(
      <form onSubmit={onSubmit}>
        <GradientButton>Plain</GradientButton>
      </form>,
    )
    await user.click(screen.getByRole('button', { name: 'Plain' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits a form when explicitly type="submit"', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    const user = userEvent.setup()
    render(
      <form onSubmit={onSubmit}>
        <GradientButton type="submit">Send</GradientButton>
      </form>,
    )
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('fires onClick by mouse and by keyboard (Enter and Space)', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    render(<GradientButton onClick={onClick}>Go</GradientButton>)
    await user.click(screen.getByRole('button', { name: 'Go' }))
    expect(screen.getByRole('button', { name: 'Go' })).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onClick).toHaveBeenCalledTimes(3)
  })

  it('does not fire onClick when disabled, and is skipped by tab order', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    render(<GradientButton onClick={onClick} disabled>Nope</GradientButton>)
    await user.click(screen.getByRole('button', { name: 'Nope' }))
    await user.tab()
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Nope' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Nope' })).not.toHaveFocus()
  })

  it('passes aria attributes and merges classes', () => {
    render(<GradientButton aria-busy="true" className="w-full">x</GradientButton>)
    const b = screen.getByRole('button')
    expect(b).toHaveAttribute('aria-busy', 'true')
    expect(b.className).toContain('w-full')
    expect(b.className).toContain('from-purple-500')
  })
})

describe('AnimatedInput', () => {
  it('associates the label with the input (click-to-focus, getByLabelText)', async () => {
    const user = userEvent.setup()
    render(<AnimatedInput label="Email" />)
    await user.click(screen.getByText('Email'))
    expect(screen.getByLabelText('Email')).toHaveFocus()
  })

  it('uses a caller-provided id for the label association', () => {
    render(<AnimatedInput label="Name" id="custom-id" />)
    expect(screen.getByLabelText('Name')).toHaveAttribute('id', 'custom-id')
  })

  it('generates unique ids for multiple inputs', () => {
    render(
      <>
        <AnimatedInput label="A" />
        <AnimatedInput label="B" />
      </>,
    )
    expect(screen.getByLabelText('A').id).not.toBe(screen.getByLabelText('B').id)
  })

  it('without an error: no aria-invalid / aria-describedby and no alert', () => {
    render(<AnimatedInput label="Email" />)
    const input = screen.getByLabelText('Email')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('with an error: marks the input invalid and describes it with the alert message', () => {
    render(<AnimatedInput label="Email" error="Email is required" />)
    const input = screen.getByLabelText('Email')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Email is required')
    expect(input).toHaveAttribute('aria-describedby', alert.id)
    expect(input).toHaveAccessibleDescription('Email is required')
    expect(input.className).toContain('border-red-500')
  })

  it('forwards refs and native props, and accepts typing', async () => {
    const ref = createRef<HTMLInputElement>()
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<AnimatedInput ref={ref} label="Name" placeholder="Ada" onChange={onChange} />)
    await user.type(screen.getByPlaceholderText('Ada'), 'hi')
    expect(ref.current).toBe(screen.getByLabelText('Name'))
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(ref.current?.value).toBe('hi')
  })

  it('renders without a label when none is given', () => {
    render(<AnimatedInput aria-label="Search" />)
    expect(screen.getByRole('textbox', { name: 'Search' })).toBeInTheDocument()
    expect(document.querySelector('label')).toBeNull()
  })
})

describe('AnimatedList', () => {
  it('wraps each child separately, in order, and drops null/false children', () => {
    render(
      <AnimatedList className="grid">
        {null}
        <p>one</p>
        {false}
        {['two', 'three']}
      </AnimatedList>,
    )
    const container = screen.getByText('one').parentElement?.parentElement as HTMLElement
    expect(container.className).toContain('grid')
    expect(Array.from(container.children).map((c) => c.textContent)).toEqual(['one', 'two', 'three'])
  })

  it('renders an empty container for no children', () => {
    const { container } = render(<AnimatedList>{null}</AnimatedList>)
    expect(container.firstElementChild?.children).toHaveLength(0)
  })
})

describe('TextReveal', () => {
  it('exposes the full text once via aria-label and hides the split words from assistive tech', () => {
    render(<TextReveal text="Hello brave world" />)
    const heading = screen.getByRole('heading', { level: 1, name: 'Hello brave world' })
    const words = heading.querySelectorAll('span[aria-hidden="true"]')
    expect(words).toHaveLength(3)
    expect(Array.from(words).map((w) => w.textContent)).toEqual(['Hello', 'brave', 'world'])
  })

  it.each(['h1', 'h2', 'h3'] as const)('renders as %s when requested', (tag) => {
    render(<TextReveal text="Hi" as={tag} />)
    expect(screen.getByRole('heading', { level: Number(tag[1]) })).toBeInTheDocument()
  })

  it('renders a paragraph variant', () => {
    const { container } = render(<TextReveal text="Hi there" as="p" />)
    expect(container.querySelector('p')).toHaveAttribute('aria-label', 'Hi there')
  })

  it('collapses repeated whitespace instead of creating empty word spans', () => {
    render(<TextReveal text="  a   b  " />)
    expect(screen.getByRole('heading').querySelectorAll('span[aria-hidden="true"]')).toHaveLength(2)
  })
})

describe('form components', () => {
  it('ActionButton defaults to type="button" and does not fire when disabled', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(<ActionButton onClick={onClick}>Act</ActionButton>)
    expect(screen.getByRole('button', { name: 'Act' })).toHaveAttribute('type', 'button')
    await user.click(screen.getByRole('button', { name: 'Act' }))
    expect(onClick).toHaveBeenCalledOnce()
    rerender(<ActionButton onClick={onClick} disabled>Act</ActionButton>)
    await user.click(screen.getByRole('button', { name: 'Act' }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it.each([
    ['danger', 'text-red-700'],
    ['primary', 'text-purple-800'],
    ['neutral', 'text-gray-800'],
  ] as const)('ActionButton tone %s applies its style', (tone, cls) => {
    render(<ActionButton tone={tone}>t</ActionButton>)
    expect(screen.getByRole('button').className).toContain(cls)
  })

  it('ActionLink and GradientLink render real links', () => {
    render(
      <MemoryRouter>
        <ActionLink to="/a">A</ActionLink>
        <GradientLink to="/b">B</GradientLink>
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'A' })).toHaveAttribute('href', '/a')
    expect(screen.getByRole('link', { name: 'B' })).toHaveAttribute('href', '/b')
  })

  it.each([
    ['draft', 'Draft'],
    ['published', 'Published'],
    ['closed', 'Closed'],
  ] as const)('StatusBadge shows the %s label', (status, label) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('PlaceholderPage shows its title and optional description', () => {
    render(<PlaceholderPage title="Soon" description="Coming up" />)
    expect(screen.getByRole('heading', { name: 'Soon' })).toBeInTheDocument()
    expect(screen.getByText('Coming up')).toBeInTheDocument()
  })

  describe('FormPreview', () => {
    it('shows placeholders for an untitled, empty form', () => {
      render(<FormPreview title="  " description="" questions={[]} />)
      expect(screen.getByRole('heading', { name: 'Untitled form' })).toBeInTheDocument()
      expect(screen.getByText('Questions you add will appear here.')).toBeInTheDocument()
    })

    it('renders every question type, marks required ones, and only non-blank choice options', () => {
      render(
        <FormPreview
          title="Survey"
          description="Desc"
          questions={[
            { ...emptyQuestion('rating'), label: 'Stars', required: true },
            { ...emptyQuestion('nps'), label: 'Recommend', required: false },
            { ...emptyQuestion('text'), label: '', required: false },
            { ...emptyQuestion('choice'), label: 'Pick', required: false, options: [{ value: ' Red ' }, { value: '' }, { value: 'Blue' }] },
          ]}
        />,
      )
      expect(screen.getByText('Desc')).toBeInTheDocument()
      expect(screen.getByText(/1\. Stars/)).toBeInTheDocument()
      expect(screen.getAllByLabelText('required')).toHaveLength(1)
      expect(screen.getByText(/3\. Untitled question/)).toBeInTheDocument()
      expect(screen.getByText('Your answer...')).toBeInTheDocument()
      expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Red', 'Blue'])
    })
  })
})

describe('useUnsavedGuard (data router + useBlocker)', () => {
  function Harness({ dirty }: { dirty: boolean }) {
    const { blocker, allowNextNavigation } = useUnsavedGuard(dirty)
    const navigate = useNavigate()
    return (
      <div>
        <p>editor page</p>
        <Link to="/elsewhere">go elsewhere</Link>
        <Link to="/editor?tab=2">same page, new query</Link>
        <button
          type="button"
          onClick={() => {
            allowNextNavigation()
            navigate('/elsewhere')
          }}
        >
          save and leave
        </button>
        <UnsavedChangesDialog blocker={blocker} />
      </div>
    )
  }

  const routes = [{ path: '/elsewhere', element: <p>elsewhere page</p> }]
  const options = { route: '/editor', path: '/editor', extraRoutes: routes, history: ['/before'] }

  it('does nothing while the form is clean', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness dirty={false} />, options)
    await user.click(screen.getByRole('link', { name: 'go elsewhere' }))
    expect(await screen.findByText('elsewhere page')).toBeInTheDocument()
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)
  })

  it('asks before an in-app link; "Stay" keeps the page and "Leave" navigates', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness dirty />, options)
    await user.click(screen.getByRole('link', { name: 'go elsewhere' }))
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    expect(screen.getByText('editor page')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Stay on this page' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('location')).toHaveTextContent('/editor')

    await user.click(screen.getByRole('link', { name: 'go elsewhere' }))
    await user.click(await screen.findByRole('button', { name: 'Leave page' }))
    expect(await screen.findByText('elsewhere page')).toBeInTheDocument()
  })

  it('also blocks browser Back (POP) and lets it through after confirmation', async () => {
    const user = userEvent.setup()
    const { router } = renderWithProviders(<Harness dirty />, {
      ...options,
      extraRoutes: [...routes, { path: '/before', element: <p>previous page</p> }],
    })
    await act(async () => {
      await router.navigate(-1)
    })
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/editor')
    await user.click(screen.getByRole('button', { name: 'Leave page' }))
    expect(await screen.findByText('previous page')).toBeInTheDocument()
  })

  it('treats a query-only change as a different URL (guarded)', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness dirty />, options)
    await user.click(screen.getByRole('link', { name: 'same page, new query' }))
    // a query-only change is still a different URL, so it IS guarded
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('allowNextNavigation lets one app-initiated navigation through without a prompt', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness dirty />, options)
    await user.click(screen.getByRole('button', { name: 'save and leave' }))
    expect(await screen.findByText('elsewhere page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('blocks tab close / reload with beforeunload only while dirty, and cleans up', () => {
    const { unmount } = renderWithProviders(<Harness dirty />, options)
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    unmount()
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })
})
