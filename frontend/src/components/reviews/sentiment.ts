import type { SentimentLabel } from '@/types/reviews'

// Local to the reviews module (Analytics keeps its own palette).
export const SENTIMENT_STYLES: Record<SentimentLabel, { label: string; className: string }> = {
  positive: { label: 'Positive', className: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  neutral: { label: 'Neutral', className: 'bg-slate-100 text-slate-700 border-slate-300' },
  negative: { label: 'Negative', className: 'bg-red-100 text-red-800 border-red-300' },
}
