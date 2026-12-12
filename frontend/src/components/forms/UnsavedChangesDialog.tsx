import type { Blocker } from 'react-router-dom'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/** Confirmation shown when a navigation was blocked by useUnsavedGuard. */
export function UnsavedChangesDialog({ blocker }: { blocker: Blocker }) {
  const open = blocker.state === 'blocked'
  return (
    <Dialog open={open} onOpenChange={(next) => !next && blocker.state === 'blocked' && blocker.reset()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Leave without saving?</DialogTitle>
          <DialogDescription>You have unsaved changes. If you leave now they will be lost.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button
            type="button"
            onClick={() => blocker.state === 'blocked' && blocker.reset()}
            className="min-h-11 rounded-full border border-gray-300 bg-white px-5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
          >
            Stay on this page
          </button>
          <button
            type="button"
            onClick={() => blocker.state === 'blocked' && blocker.proceed()}
            className="min-h-11 rounded-full bg-red-600 px-5 text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          >
            Leave page
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
