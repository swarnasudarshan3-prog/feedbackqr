import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowLeft, ChevronLeft, ChevronRight, Inbox, Loader2, Sparkles, X } from 'lucide-react'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { GlassCard } from '@/components/ui/GlassCard'
import { GradientButton } from '@/components/ui/GradientButton'
import { AnimatedList } from '@/components/ui/AnimatedList'
import { TextReveal } from '@/components/ui/TextReveal'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ResponseCard } from '@/components/reviews/ResponseCard'
import {
  useAnalysisPolling,
  useAnalyzePending,
  useAnalyzeResponse,
  useDeleteResponse,
  useResponses,
} from '@/hooks/useResponses'
import { useFormDetail } from '@/hooks/useForms'
import { getErrorCode } from '@/services/authService'
import type { AnalysisPollOutcome, ResponseOut, SentimentFilter } from '@/types/reviews'

type TabValue = 'all' | SentimentFilter

const TABS: { value: TabValue; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'positive', label: 'Positive' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'negative', label: 'Negative' },
  { value: 'unanalyzed', label: 'Unanalyzed' },
]

function isTabValue(v: unknown): v is TabValue {
  return TABS.some((t) => t.value === v)
}

interface Notice {
  kind: 'success' | 'error'
  text: string
}

function messageOf(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const data = (err as { response?: { data?: { error?: { message?: unknown } } } }).response?.data
    if (typeof data?.error?.message === 'string') return data.error.message
  }
  return fallback
}

const AI_DISABLED_CODE = 'ai_analysis_disabled'
const AI_OFF_MESSAGE =
  'AI analysis is turned off for this form. Turn it on in the form settings to analyze written answers.'
const AI_OFF_NOTE =
  'AI analysis is turned off for this form. Written answers are skipped; ratings and NPS are still analyzed. Turn it on in the form settings to analyze written answers.'

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function outcomeNotice(kind: AnalysisPollOutcome, unanalyzed: number): Notice {
  if (kind === 'complete') {
    return {
      kind: 'success',
      text:
        unanalyzed === 0
          ? 'Analysis complete. All responses are analyzed.'
          : `Analysis complete. ${plural(unanalyzed, 'response')} still unanalyzed.`,
    }
  }
  const tail = `${plural(unanalyzed, 'response')} still unanalyzed. Click "Analyze pending" to continue.`
  return {
    kind: 'success',
    text:
      kind === 'stalled'
        ? `Analysis has paused. ${tail}`
        : `Analysis is taking longer than expected. ${tail}`,
  }
}

export default function ResponsesPage() {
  const params = useParams<{ id: string }>()
  const formId = Number(params.id)
  const validId = Number.isInteger(formId) && formId > 0
  const [tab, setTab] = useState<TabValue>('all')
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [toDelete, setToDelete] = useState<ResponseOut | null>(null)
  // Set when the server answers 409 ai_analysis_disabled, even if the cached form still says "on".
  const [aiDisabledByServer, setAiDisabledByServer] = useState(false)

  const formQuery = useFormDetail(validId ? formId : undefined)
  const aiOff = formQuery.data?.ai_analysis_enabled === false || aiDisabledByServer

  const sentiment = tab === 'all' ? undefined : tab
  const analyzeAll = useAnalyzePending(formId)
  const analysis = useAnalysisPolling(formId)
  const query = useResponses(formId, page, sentiment, analysis.polling)
  const analyzeOne = useAnalyzeResponse(formId)
  const deleteOne = useDeleteResponse(formId)

  const { outcome } = analysis
  useEffect(() => {
    if (outcome) setNotice(outcomeNotice(outcome.kind, outcome.unanalyzed))
  }, [outcome])

  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.page_size)) : 1

  function changeTab(value: unknown) {
    if (!isTabValue(value)) return
    setTab(value)
    setPage(1)
  }

  function handleAnalyze(id: number) {
    analyzeOne.mutate(id, {
      onSuccess: () => setNotice({ kind: 'success', text: `Response ${id} analyzed.` }),
      onError: (e) => {
        if (getErrorCode(e) === AI_DISABLED_CODE) {
          setAiDisabledByServer(true)
          setNotice({ kind: 'error', text: AI_OFF_MESSAGE })
          return
        }
        setNotice({ kind: 'error', text: messageOf(e, `Could not analyze response ${id}.`) })
      },
    })
  }

  function handleAnalyzePending() {
    analyzeAll.mutate(undefined, {
      onSuccess: (r) => {
        if (r.queued === 0) {
          setNotice({
            kind: 'success',
            text: aiOff ? 'Nothing to analyze. Written answers are skipped while AI analysis is off.' : 'Nothing to analyze.',
          })
          return
        }
        setNotice({ kind: 'success', text: `Analysis started for ${plural(r.queued, 'response')}...` })
        analysis.start(r)
      },
      onError: (e) => {
        const code = getErrorCode(e)
        if (code === AI_DISABLED_CODE) setAiDisabledByServer(true)
        const text =
          code === AI_DISABLED_CODE
            ? AI_OFF_MESSAGE
            : code === 'analysis_in_progress'
              ? 'An analysis is already running for this form.'
              : code === 'sentiment_unavailable'
                ? messageOf(e, 'Sentiment analysis is currently unavailable. Please try again later.')
                : messageOf(e, 'Could not analyze pending responses.')
        setNotice({ kind: 'error', text })
      },
    })
  }

  function confirmDelete() {
    if (!toDelete) return
    const target = toDelete
    deleteOne.mutate(target.id, {
      onSuccess: () => {
        setToDelete(null)
        if (page > 1 && query.data?.items.length === 1) setPage(page - 1)
        setNotice({ kind: 'success', text: `Response ${target.id} deleted.` })
      },
      onError: (e) => {
        setToDelete(null)
        setNotice({ kind: 'error', text: messageOf(e, `Could not delete response ${target.id}.`) })
      },
    })
  }

  const busyAnalyzing = analyzeAll.isPending || analysis.polling
  const analyzingId = analyzeOne.isPending ? analyzeOne.variables : null

  return (
    <PageWrapper className="px-4 py-8 sm:px-8">
      <MeshBackground />
      <div className="mx-auto w-full max-w-4xl">
        <Link
          to="/forms"
          className="mb-4 inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-medium text-purple-700 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-purple-500"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to forms
        </Link>

        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <TextReveal text="Responses" className="text-3xl font-bold text-gray-900" />
            <p className="mt-1 text-sm text-gray-600">
              {query.data ? `${query.data.total} total in this view` : 'Customer feedback and AI sentiment'}
            </p>
          </div>
          <GradientButton
            onClick={handleAnalyzePending}
            disabled={busyAnalyzing}
            aria-busy={busyAnalyzing}
            aria-describedby={aiOff ? 'ai-off-note' : undefined}
            className="flex min-h-11 items-center gap-2"
          >
            {busyAnalyzing ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <Sparkles aria-hidden="true" className="size-4" />
            )}
            {busyAnalyzing ? 'Analyzing...' : 'Analyze pending'}
          </GradientButton>
        </div>

        {aiOff && (
          <p id="ai-off-note" className="mb-4 text-sm text-gray-700">
            {AI_OFF_NOTE}
          </p>
        )}

        <div aria-live="polite" className="mb-4 min-h-0">
          {notice && (
            <div
              role={notice.kind === 'error' ? 'alert' : 'status'}
              className={
                notice.kind === 'error'
                  ? 'flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800'
                  : 'flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800'
              }
            >
              <span>{notice.text}</span>
              <motion.button
                type="button"
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.9 }}
                onClick={() => setNotice(null)}
                aria-label="Dismiss message"
                className="-m-2 flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
              >
                <X aria-hidden="true" className="size-4" />
              </motion.button>
            </div>
          )}
        </div>

        <div className="mb-6 overflow-x-auto pb-1">
          <Tabs value={tab} onValueChange={changeTab}>
            <TabsList aria-label="Filter by sentiment" className="h-auto min-h-11 gap-1 p-1">
              {TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value} className="min-h-10 px-3 sm:px-4">
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        {!validId && (
          <GlassCard className="bg-white/60 text-center">
            <p role="alert" className="text-red-700">
              Invalid form id. This form could not be found.
            </p>
            <Link to="/forms" className="mt-3 inline-block text-sm font-medium text-purple-700 hover:underline">
              View all forms
            </Link>
          </GlassCard>
        )}

        {validId && query.isPending && (
          <GlassCard className="flex flex-col items-center gap-3 bg-white/60">
            <Loader2 aria-hidden="true" className="size-8 animate-spin text-purple-500" />
            <p role="status" className="text-gray-600">
              Loading responses...
            </p>
          </GlassCard>
        )}

        {validId && query.isError && (
          <GlassCard className="bg-white/60 text-center">
            <p role="alert" className="text-red-700">
              {messageOf(query.error, 'Could not load responses.')}
            </p>
            <GradientButton onClick={() => void query.refetch()} className="mt-4 min-h-11">
              Retry
            </GradientButton>
          </GlassCard>
        )}

        {validId && query.data && query.data.items.length === 0 && (
          <GlassCard className="flex flex-col items-center gap-2 bg-white/60 text-center">
            <Inbox aria-hidden="true" className="size-10 text-purple-400" />
            <h2 className="text-lg font-semibold text-gray-900">No responses here yet</h2>
            <p className="text-sm text-gray-600">
              {tab === 'all'
                ? 'Share your form link or QR code to start collecting feedback.'
                : 'No responses match this filter.'}
            </p>
          </GlassCard>
        )}

        {query.data && query.data.items.length > 0 && (
          <>
            <AnimatedList key={`${tab}-${query.data.page}`} className="flex flex-col gap-4">
              {query.data.items.map((r) => (
                <ResponseCard
                  key={r.id}
                  response={r}
                  analyzing={analyzingId === r.id}
                  onAnalyze={handleAnalyze}
                  onDelete={setToDelete}
                />
              ))}
            </AnimatedList>

            <nav aria-label="Pagination" className="mt-6 flex items-center justify-center gap-4">
              <motion.button
                type="button"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || query.isFetching}
                aria-label="Previous page"
                className="flex size-11 items-center justify-center rounded-full border border-purple-300 bg-white/70 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-40"
              >
                <ChevronLeft aria-hidden="true" className="size-5" />
              </motion.button>
              <span aria-live="polite" className="text-sm text-gray-700">
                Page {query.data.page} of {totalPages}
              </span>
              <motion.button
                type="button"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages || query.isFetching}
                aria-label="Next page"
                className="flex size-11 items-center justify-center rounded-full border border-purple-300 bg-white/70 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-40"
              >
                <ChevronRight aria-hidden="true" className="size-5" />
              </motion.button>
            </nav>
          </>
        )}
      </div>

      <Dialog open={toDelete !== null} onOpenChange={(open) => !open && !deleteOne.isPending && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this response?</DialogTitle>
            <DialogDescription>
              This permanently removes the response and its sentiment analysis. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <motion.button
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => setToDelete(null)}
              disabled={deleteOne.isPending}
              className="min-h-11 rounded-full border border-gray-300 bg-white px-5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            >
              Cancel
            </motion.button>
            <motion.button
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={confirmDelete}
              disabled={deleteOne.isPending}
              className="flex min-h-11 items-center justify-center gap-2 rounded-full bg-red-600 px-5 text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-red-400 disabled:opacity-60"
            >
              {deleteOne.isPending && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
              Delete
            </motion.button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageWrapper>
  )
}
