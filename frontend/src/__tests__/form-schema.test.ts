import {
  STATUS_LABELS,
  emptyQuestion,
  formSchema,
  toFormIn,
  toFormValues,
  type FormValues,
} from '@/components/forms/formSchema'
import { getApiErrorMessage, publicFormUrl } from '@/services/formsService'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { makeForm, makeQuestion } from './fixtures'

function values(overrides: Partial<FormValues> = {}): FormValues {
  return { title: 'T', description: '', ai_analysis_enabled: true, questions: [], ...overrides }
}

describe('formSchema', () => {
  it('accepts a minimal valid form', () => {
    expect(formSchema.safeParse(values()).success).toBe(true)
  })

  it('requires a non-blank title (trimmed) and caps it at 200 characters', () => {
    const blank = formSchema.safeParse(values({ title: '   ' }))
    expect(blank.success).toBe(false)
    expect(blank.error?.issues[0].message).toBe('Title is required')
    expect(formSchema.safeParse(values({ title: 'x'.repeat(200) })).success).toBe(true)
    expect(formSchema.safeParse(values({ title: 'x'.repeat(201) })).success).toBe(false)
  })

  it('caps the description at 2000 characters', () => {
    expect(formSchema.safeParse(values({ description: 'x'.repeat(2000) })).success).toBe(true)
    expect(formSchema.safeParse(values({ description: 'x'.repeat(2001) })).success).toBe(false)
  })

  it('requires question text and caps it at 300 characters', () => {
    const q = emptyQuestion()
    expect(formSchema.safeParse(values({ questions: [{ ...q, label: '' }] })).success).toBe(false)
    expect(formSchema.safeParse(values({ questions: [{ ...q, label: 'x'.repeat(300) }] })).success).toBe(true)
    expect(formSchema.safeParse(values({ questions: [{ ...q, label: 'x'.repeat(301) }] })).success).toBe(false)
  })

  it('choice questions need at least 2 non-empty options', () => {
    const base = { ...emptyQuestion('choice'), label: 'Pick' }
    const one = formSchema.safeParse(values({ questions: [{ ...base, options: [{ value: 'A' }, { value: '  ' }] }] }))
    expect(one.success).toBe(false)
    expect(one.error?.issues[0].path).toEqual(['questions', 0, 'options'])
    expect(one.error?.issues[0].message).toBe('Add at least 2 options')
    expect(
      formSchema.safeParse(values({ questions: [{ ...base, options: [{ value: 'A' }, { value: 'B' }] }] })).success,
    ).toBe(true)
  })

  it('rejects duplicate options (after trimming)', () => {
    const base = { ...emptyQuestion('choice'), label: 'Pick' }
    const dup = formSchema.safeParse(values({ questions: [{ ...base, options: [{ value: 'A' }, { value: ' A ' }] }] }))
    expect(dup.success).toBe(false)
    expect(dup.error?.issues[0].message).toBe('Options must be different from each other')
  })

  it('does not require options for non-choice types', () => {
    const q = { ...emptyQuestion('nps'), label: 'Recommend?' }
    expect(formSchema.safeParse(values({ questions: [q] })).success).toBe(true)
  })
})

describe('emptyQuestion', () => {
  it('defaults to a required rating question with no options', () => {
    expect(emptyQuestion()).toEqual({ type: 'rating', label: '', required: true, options: [] })
  })

  it('pre-creates two blank options for choice questions', () => {
    expect(emptyQuestion('choice').options).toEqual([{ value: '' }, { value: '' }])
  })
})

describe('toFormValues', () => {
  it('returns an empty form for null', () => {
    expect(toFormValues(null)).toEqual({ title: '', description: '', ai_analysis_enabled: true, questions: [] })
  })

  it('maps a server form, sorting questions by position and null description to empty string', () => {
    const form = makeForm({
      description: null,
      questions: [
        makeQuestion({ id: 2, label: 'second', position: 1, type: 'choice', options: ['A', 'B'] }),
        makeQuestion({ id: 1, label: 'first', position: 0 }),
      ],
    })
    const v = toFormValues(form)
    expect(v.description).toBe('')
    expect(v.questions.map((q) => q.label)).toEqual(['first', 'second'])
    expect(v.questions[0]).toMatchObject({ questionId: 1, options: [] })
    expect(v.questions[1].options).toEqual([{ value: 'A' }, { value: 'B' }])
  })

  it('maps ai_analysis_enabled from the server form (false stays false)', () => {
    expect(toFormValues(makeForm({ ai_analysis_enabled: false })).ai_analysis_enabled).toBe(false)
    expect(toFormValues(makeForm({ ai_analysis_enabled: true })).ai_analysis_enabled).toBe(true)
  })

  it('treats a missing flag as on (older server)', () => {
    const legacy = { ...makeForm() } as Partial<ReturnType<typeof makeForm>>
    delete legacy.ai_analysis_enabled
    expect(toFormValues(legacy as ReturnType<typeof makeForm>).ai_analysis_enabled).toBe(true)
  })

  it('does not mutate the original question order', () => {
    const form = makeForm({
      questions: [makeQuestion({ id: 2, position: 1 }), makeQuestion({ id: 1, position: 0 })],
    })
    toFormValues(form)
    expect(form.questions.map((q) => q.id)).toEqual([2, 1])
  })
})

describe('toFormIn', () => {
  it('sends a null description when blank/whitespace and trims the title', () => {
    expect(toFormIn(values({ title: '  Hi  ', description: '   ' }))).toEqual({
      title: 'Hi',
      description: null,
      ai_analysis_enabled: true,
      questions: [],
    })
  })

  it('sends the AI switch as chosen', () => {
    expect(toFormIn(values({ ai_analysis_enabled: false })).ai_analysis_enabled).toBe(false)
    expect(toFormIn(values({ ai_analysis_enabled: true })).ai_analysis_enabled).toBe(true)
  })

  it('keeps a non-blank description trimmed', () => {
    expect(toFormIn(values({ description: '  about us ' })).description).toBe('about us')
  })

  it('assigns positions from array order, includes ids only for existing questions', () => {
    const payload = toFormIn(
      values({
        questions: [
          { questionId: 9, type: 'rating', label: ' Existing ', required: true, options: [] },
          { type: 'text', label: 'Brand new', required: false, options: [] },
        ],
      }),
    )
    expect(payload.questions).toEqual([
      { id: 9, type: 'rating', label: 'Existing', required: true, position: 0 },
      { type: 'text', label: 'Brand new', required: false, position: 1 },
    ])
    expect('id' in payload.questions[1]).toBe(false)
  })

  it('includes trimmed non-empty options only for choice questions', () => {
    const payload = toFormIn(
      values({
        questions: [
          { type: 'choice', label: 'Pick', required: true, options: [{ value: ' A ' }, { value: '' }, { value: 'B' }] },
          // stale options left over after switching the type away from choice must not be sent
          { type: 'text', label: 'Why', required: false, options: [{ value: 'stale' }] },
        ],
      }),
    )
    expect(payload.questions[0].options).toEqual(['A', 'B'])
    expect('options' in payload.questions[1]).toBe(false)
  })
})

describe('STATUS_LABELS', () => {
  it('labels every status', () => {
    expect(STATUS_LABELS).toEqual({ draft: 'Draft', published: 'Published', closed: 'Closed' })
  })
})

describe('formsService helpers', () => {
  function axiosErr(data: unknown, withResponse = true): AxiosError {
    const config = { headers: {} } as InternalAxiosRequestConfig
    const response: AxiosResponse = { status: 400, data, statusText: '', headers: {}, config }
    return new AxiosError('x', 'ERR', config, undefined, withResponse ? response : undefined)
  }

  it('getApiErrorMessage prefers {error.message}, then detail string, then detail[] msgs', () => {
    expect(getApiErrorMessage(axiosErr({ error: { message: 'Nope' } }))).toBe('Nope')
    expect(getApiErrorMessage(axiosErr({ detail: 'plain' }))).toBe('plain')
    expect(getApiErrorMessage(axiosErr({ detail: [{ msg: 'a' }, { msg: 'b' }, { other: 1 }] }))).toBe('a; b')
  })

  it('falls back sensibly: network error, unknown body, plain Error, unknown value', () => {
    expect(getApiErrorMessage(axiosErr(undefined, false))).toMatch(/cannot reach the server/i)
    expect(getApiErrorMessage(axiosErr({}), 'fallback')).toBe('fallback')
    expect(getApiErrorMessage(axiosErr({ detail: [] }), 'fallback')).toBe('fallback')
    expect(getApiErrorMessage(new Error('plain'))).toBe('plain')
    expect(getApiErrorMessage(42, 'fb')).toBe('fb')
    expect(getApiErrorMessage(undefined)).toBe('Something went wrong.')
  })

  it('publicFormUrl builds {origin}/f/{slug}', () => {
    expect(publicFormUrl('abc-123')).toBe(`${window.location.origin}/f/abc-123`)
  })
})
