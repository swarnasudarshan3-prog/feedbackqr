import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { TextReveal } from '@/components/ui/TextReveal'
import { GlassCard } from '@/components/ui/GlassCard'
import { GradientButton } from '@/components/ui/GradientButton'
import { ActionButton } from '@/components/forms/ActionButton'
import { StatusBadge } from '@/components/forms/StatusBadge'
import { useFormDetail, useQrImage, useUpdateFormStatus } from '@/hooks/useForms'
import { getApiErrorMessage, publicFormUrl } from '@/services/formsService'
import { cn } from '@/lib/utils'
import type { QrFormat } from '@/types/forms'

const SIZES = [256, 512, 768, 1024] as const

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fallback for insecure contexts / denied permission.
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    document.body.removeChild(el)
    return ok
  }
}

export default function SharePage() {
  const { id } = useParams()
  const formId = id === undefined ? undefined : Number(id)
  const validId = formId !== undefined && Number.isInteger(formId) ? formId : undefined

  const [format, setFormat] = useState<QrFormat>('png')
  const [size, setSize] = useState<number>(512)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copyTimer = useRef<number | undefined>(undefined)
  const [statusError, setStatusError] = useState<string | null>(null)

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const form = useFormDetail(validId)
  const qr = useQrImage(validId, format, size, form.isSuccess)
  const publish = useUpdateFormStatus()

  const link = form.data ? publicFormUrl(form.data.slug) : ''
  const published = form.data?.status === 'published'

  async function handleCopy() {
    const ok = await copyText(link)
    setCopyState(ok ? 'copied' : 'failed')
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 2500)
  }

  function handleDownload() {
    if (!qr.url || !form.data) return
    const a = document.createElement('a')
    a.href = qr.url
    a.download = `feedback-qr-${form.data.slug}.${format}`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  function handlePublish() {
    if (!form.data) return
    setStatusError(null)
    publish.mutate(
      { id: form.data.id, status: 'published' },
      { onError: (err) => setStatusError(getApiErrorMessage(err, 'Could not publish the form.')) },
    )
  }

  return (
    <PageWrapper className="px-4 py-8 sm:px-8 print:p-0">
      <div className="print:hidden">
        <MeshBackground />
      </div>
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="space-y-2 print:hidden">
          <Link to="/forms" className="text-sm text-purple-700 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:outline-none">
            Back to forms
          </Link>
          <TextReveal text="Share your form" className="text-3xl font-bold text-gray-900" />
        </header>

        {validId === undefined ? (
          <GlassCard>
            <p role="alert" className="text-red-600">
              Invalid form id.
            </p>
          </GlassCard>
        ) : form.isPending ? (
          <div role="status" aria-label="Loading form" className="h-80 animate-pulse rounded-2xl bg-white/40" />
        ) : form.isError ? (
          <GlassCard className="space-y-3 text-center">
            <p role="alert" className="text-red-600">
              {getApiErrorMessage(form.error, 'Could not load the form.')}
            </p>
            <ActionButton tone="primary" onClick={() => void form.refetch()}>
              Try again
            </ActionButton>
          </GlassCard>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 print:hidden">
              <h2 className="text-xl font-semibold break-words text-gray-900">{form.data.title}</h2>
              <StatusBadge status={form.data.status} />
            </div>

            {!published && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden"
              >
                <p>
                  {form.data.status === 'closed'
                    ? 'This form is closed, so scanning the QR code will not accept feedback.'
                    : 'This form is still a draft. Customers who scan the QR code will not be able to open it until you publish.'}
                </p>
                <GradientButton
                  onClick={handlePublish}
                  disabled={publish.isPending}
                  className="px-4 py-2 text-sm"
                >
                  {publish.isPending ? 'Publishing...' : 'Publish now'}
                </GradientButton>
              </div>
            )}
            <p aria-live="polite" className="min-h-5 text-sm text-red-600 print:hidden">
              {statusError}
            </p>

            <div className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] print:block">
              <GlassCard
                className="flex flex-col items-center gap-4 text-center hover:scale-100 print:border-0 print:bg-white print:shadow-none"
              >
                <p className="hidden text-3xl font-bold text-gray-900 print:block">
                  {form.data.title}
                </p>
                <p className="hidden text-xl text-gray-700 print:block">
                  Scan to share your feedback
                </p>
                <div
                  className="flex min-h-64 w-full max-w-sm items-center justify-center rounded-xl bg-white p-3 print:max-w-md"
                  aria-live="polite"
                >
                  {qr.isLoading ? (
                    <div role="status" aria-label="Loading QR code" className="h-56 w-56 animate-pulse rounded-lg bg-gray-200" />
                  ) : qr.error ? (
                    <p role="alert" className="text-sm text-red-600">
                      {getApiErrorMessage(qr.error, 'Could not load the QR code.')}
                    </p>
                  ) : qr.url ? (
                    <img
                      src={qr.url}
                      alt={`QR code linking to the feedback form "${form.data.title}"`}
                      className="h-auto w-full"
                    />
                  ) : null}
                </div>
                <p className="hidden text-lg break-all text-gray-700 print:block">{link}</p>
              </GlassCard>

              <GlassCard className="space-y-5 hover:scale-100 print:hidden">
                <fieldset>
                  <legend className="mb-2 text-sm font-medium text-gray-800">Format</legend>
                  <div className="flex gap-2">
                    {(['png', 'svg'] as const).map((f) => (
                      <ActionButton
                        key={f}
                        tone={format === f ? 'primary' : 'neutral'}
                        aria-pressed={format === f}
                        onClick={() => setFormat(f)}
                        className={cn(format === f && 'ring-2 ring-purple-400')}
                      >
                        {f.toUpperCase()}
                      </ActionButton>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label htmlFor="qr-size" className="mb-2 block text-sm font-medium text-gray-800">
                    Size
                  </label>
                  <select
                    id="qr-size"
                    value={size}
                    onChange={(e) => setSize(Number(e.target.value))}
                    className="min-h-10 w-full rounded-xl border-2 border-gray-200 bg-white/80 px-3 outline-none focus:border-purple-500"
                  >
                    {SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s} x {s} px
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="public-link" className="mb-2 block text-sm font-medium text-gray-800">
                    Public link
                  </label>
                  <input
                    id="public-link"
                    readOnly
                    value={link}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded-xl border-2 border-gray-200 bg-white/80 px-3 py-2 text-sm outline-none focus:border-purple-500"
                  />
                </div>

                <div className="flex flex-wrap gap-3">
                  <GradientButton onClick={handleDownload} disabled={!qr.url}>
                    Download {format.toUpperCase()}
                  </GradientButton>
                  <ActionButton onClick={() => void handleCopy()} className="min-h-12 px-4">
                    {copyState === 'copied' ? 'Copied!' : 'Copy link'}
                  </ActionButton>
                  <ActionButton onClick={() => window.print()} className="min-h-12 px-4">
                    Print table tent
                  </ActionButton>
                </div>
                <p role="status" aria-live="polite" className="min-h-5 text-sm">
                  {copyState === 'copied' && <span className="text-green-700">Link copied to clipboard.</span>}
                  {copyState === 'failed' && (
                    <span className="text-red-600">Could not copy. Select the link above and copy it manually.</span>
                  )}
                </p>
              </GlassCard>
            </div>
          </>
        )}
      </div>
    </PageWrapper>
  )
}
