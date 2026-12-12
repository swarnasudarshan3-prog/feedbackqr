import { Badge } from '@/components/ui/badge'
import { STATUS_LABELS } from '@/components/forms/formSchema'
import { cn } from '@/lib/utils'
import type { FormStatus } from '@/types/forms'

const styles: Record<FormStatus, string> = {
  draft: 'bg-gray-200 text-gray-800',
  published: 'bg-green-100 text-green-800',
  closed: 'bg-red-100 text-red-800',
}

export function StatusBadge({ status, className }: { status: FormStatus; className?: string }) {
  return (
    <Badge variant="secondary" className={cn('h-6 px-2.5', styles[status], className)}>
      {STATUS_LABELS[status]}
    </Badge>
  )
}
