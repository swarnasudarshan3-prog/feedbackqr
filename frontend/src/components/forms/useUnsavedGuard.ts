import { useCallback, useEffect, useRef } from 'react'
import { useBlocker, type Blocker } from 'react-router-dom'

export interface UnsavedGuard {
  /** `state === 'blocked'` while the leave-confirmation should be shown. */
  blocker: Blocker
  /** Call right before a navigation the app itself performs after saving. */
  allowNextNavigation: () => void
}

/**
 * Warns before leaving with unsaved changes. Needs a data router (createBrowserRouter):
 * `useBlocker` intercepts in-app links, programmatic navigation AND browser Back/Forward,
 * and the caller renders <UnsavedChangesDialog> from the returned blocker. Tab close/reload
 * is covered separately by `beforeunload`.
 */
export function useUnsavedGuard(isDirty: boolean): UnsavedGuard {
  const bypass = useRef(false)

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty &&
      !bypass.current &&
      (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  )

  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  const allowNextNavigation = useCallback(() => {
    bypass.current = true
    // The flag only covers the navigation that immediately follows.
    setTimeout(() => {
      bypass.current = false
    }, 0)
  }, [])

  return { blocker, allowNextNavigation }
}
