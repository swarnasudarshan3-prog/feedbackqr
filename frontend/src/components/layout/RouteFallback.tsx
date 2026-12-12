import { Loader2 } from 'lucide-react'

/** Shown while a lazily loaded route chunk is being fetched on first load. */
export function RouteFallback() {
  return (
    <div role="status" aria-live="polite" className="flex min-h-screen items-center justify-center">
      <Loader2 className="h-8 w-8 animate-spin text-purple-500" aria-hidden="true" />
      <span className="sr-only">Loading page</span>
    </div>
  )
}
