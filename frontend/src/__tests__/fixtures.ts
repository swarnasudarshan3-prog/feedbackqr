import { markSessionStarted, setAccessToken } from '@/lib/tokenStore'
import type { User } from '@/types/auth'
import type { FormOut, QuestionOut } from '@/types/forms'
import type { AnswerOut, ResponseOut, SentimentOut } from '@/types/reviews'
import type { FormAnalytics, Overview } from '@/types/analytics'

/* ------------------------------------------------------------------ fixtures */

export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    email: 'ada@example.com',
    full_name: 'Ada Lovelace',
    is_active: true,
    is_verified: true,
    role: 'user',
    avatar_url: null,
    created_at: '2024-03-05T10:00:00Z',
    ...overrides,
  }
}

export function makeQuestion(overrides: Partial<QuestionOut> = {}): QuestionOut {
  return {
    id: 1,
    type: 'rating',
    label: 'How was it?',
    required: true,
    options: null,
    position: 0,
    ...overrides,
  }
}

export function makeForm(overrides: Partial<FormOut> = {}): FormOut {
  return {
    id: 7,
    title: 'Table service',
    description: null,
    slug: 'table-service-ab12',
    status: 'draft',
    ai_analysis_enabled: true,
    questions: [makeQuestion()],
    response_count: 0,
    created_at: '2024-05-01T12:00:00Z',
    updated_at: null,
    ...overrides,
  }
}

export function makeSentiment(overrides: Partial<SentimentOut> = {}): SentimentOut {
  return {
    label: 'positive',
    score: 0.8,
    summary: 'Happy guest',
    themes: ['service'],
    analyzed_at: '2024-05-02T09:00:00Z',
    ...overrides,
  }
}

export function makeAnswer(overrides: Partial<AnswerOut> = {}): AnswerOut {
  return {
    question_id: 1,
    question_label: 'How was it?',
    question_type: 'rating',
    value: 5,
    ...overrides,
  }
}

export function makeResponse(overrides: Partial<ResponseOut> = {}): ResponseOut {
  return {
    id: 100,
    form_id: 7,
    submitted_at: '2024-05-02T08:00:00Z',
    answers: [makeAnswer()],
    sentiment: null,
    ...overrides,
  }
}

export function makeOverview(overrides: Partial<Overview> = {}): Overview {
  return {
    total_forms: 3,
    total_responses: 42,
    avg_rating: 4.25,
    sentiment: { positive: 6, neutral: 2, negative: 2, unanalyzed: 4 },
    responses_last_30_days: [
      { date: '2024-05-01', count: 2 },
      { date: '2024-05-02', count: 5 },
    ],
    ...overrides,
  }
}

export function makeFormAnalytics(overrides: Partial<FormAnalytics> = {}): FormAnalytics {
  return {
    form_id: 7,
    total_responses: 12,
    avg_rating: 3.5,
    sentiment_distribution: { positive: 3, neutral: 1, negative: 1, unanalyzed: 7 },
    volume: [
      { date: '2024-05-01', count: 4 },
      { date: '2024-05-02', count: 8 },
    ],
    sentiment_trend: [
      { date: '2024-05-01', positive: 1, neutral: 0, negative: 1 },
      { date: '2024-05-02', positive: 2, neutral: 1, negative: 0 },
    ],
    questions: [
      { question_id: 1, label: 'How was it?', type: 'rating', avg: 3.5, distribution: { '3': 2, '4': 2 } },
      { question_id: 2, label: 'Pick one', type: 'choice', avg: null, distribution: { Soup: 3, Pasta: 1 } },
      { question_id: 3, label: 'Tell us more', type: 'text', avg: null, distribution: {} },
    ],
    top_themes: [
      { theme: 'slow service', count: 4 },
      { theme: 'friendly staff', count: 2 },
    ],
    recent_negative: [
      makeResponse({
        id: 55,
        answers: [
          makeAnswer({ question_id: 3, question_label: 'Tell us more', question_type: 'text', value: 'Waited an hour' }),
        ],
        sentiment: makeSentiment({ label: 'negative', score: -0.7, summary: 'Long wait', themes: ['wait time'] }),
      }),
    ],
    ...overrides,
  }
}

/* ------------------------------------------------------------------ misc helpers */

/** A signed-in browser: in-memory access token plus the non-secret session marker. */
export function seedSession(access = 'access-1'): void {
  setAccessToken(access)
  markSessionStarted()
}

/** Replaces window.location with a stub (jsdom cannot navigate). Restored by vi.unstubAllGlobals. */
export function stubLocation(pathname: string): { assign: ReturnType<typeof vi.fn> } {
  const assign = vi.fn()
  vi.stubGlobal('location', {
    ...window.location,
    pathname,
    origin: 'http://localhost:3000',
    assign,
  })
  return { assign }
}

/** Fails when anything token-like is sitting in localStorage / sessionStorage. */
export function expectNoSecretsInWebStorage(): void {
  for (const store of [localStorage, sessionStorage]) {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i) ?? ''
      expect('' + key + '=' + (store.getItem(key) ?? '')).not.toMatch(/token|acc-|ref-|jwt|bearer/i)
    }
  }
}