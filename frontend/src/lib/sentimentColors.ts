import type { SentimentKey } from '@/types/analytics'

/** Single source of truth for sentiment colors (all >= 4.5:1 on white). */
export const SENTIMENT_COLORS: Record<SentimentKey, string> = {
  positive: '#15803d',
  neutral: '#b45309',
  negative: '#b91c1c',
  unanalyzed: '#64748b',
}

export const SENTIMENT_LABELS: Record<SentimentKey, string> = {
  positive: 'Positive',
  neutral: 'Neutral',
  negative: 'Negative',
  unanalyzed: 'Unanalyzed',
}

/** Non-color cue: distinct dash pattern per series for line charts. */
export const SENTIMENT_DASH: Record<SentimentKey, string | undefined> = {
  positive: undefined,
  neutral: '6 4',
  negative: '2 3',
  unanalyzed: '10 3 2 3',
}

/** Non-color cue: marker glyph shown in legends and lists. */
export const SENTIMENT_GLYPH: Record<SentimentKey, string> = {
  positive: '+',
  neutral: '~',
  negative: '-',
  unanalyzed: '?',
}

export const SENTIMENT_KEYS: readonly SentimentKey[] = [
  'positive',
  'neutral',
  'negative',
  'unanalyzed',
]

export const BRAND_COLOR = '#7c3aed'
