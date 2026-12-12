import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ActionButton } from '@/components/forms/ActionButton'
import type { FormOut } from '@/types/forms'

interface DeleteFormDialogProps {
  form: FormOut | null
  pending: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}

export function DeleteFormDialog({ form, pending, error, onConfirm, onCancel }: DeleteFormDialogProps) {
  return (
    <Dialog open={form !== null} onOpenChange={(open) => !open && !pending && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this form?</DialogTitle>
          <DialogDescription>
            {form
              ? `"${form.title}" and its ${form.response_count} ${form.response_count === 1 ? 'response' : 'responses'} will be permanently deleted. This cannot be undone.`
              : ''}
          </DialogDescription>
        </DialogHeader>
        <p role="alert" aria-live="assertive" className="min-h-5 text-sm text-red-600">
          {error}
        </p>
        <DialogFooter>
          <ActionButton onClick={onCancel} disabled={pending}>
            Cancel
          </ActionButton>
          <ActionButton tone="danger" onClick={onConfirm} disabled={pending}>
            {pending ? 'Deleting...' : 'Delete form'}
          </ActionButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
