import { AnimatedList } from '@/components/ui/AnimatedList'
import type { ThemeCount } from '@/types/analytics'

export function ThemeList({ themes }: { themes: ThemeCount[] }) {
  if (themes.length === 0) {
    return <p className="text-sm text-slate-600">No themes detected yet.</p>
  }
  const max = Math.max(...themes.map((t) => t.count), 1)
  return (
    <AnimatedList className="space-y-3">
      {themes.map((t, i) => (
        <div key={t.theme} className="text-sm text-slate-800">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 break-words font-medium">
              <span className="mr-2 text-slate-600">#{i + 1}</span>
              {t.theme}
            </span>
            <span className="shrink-0 font-semibold">
              {t.count}
              <span className="sr-only"> mentions</span>
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div
              className="h-full rounded-full bg-violet-600"
              style={{ width: `${Math.max(4, (t.count / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </AnimatedList>
  )
}
