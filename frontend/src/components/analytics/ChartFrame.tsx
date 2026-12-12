import type { ReactNode } from 'react'

interface ChartFrameProps {
  /** Short summary announced by screen readers. */
  summary: string
  /** Visually hidden accessible data table. */
  table: { caption: string; headers: string[]; rows: (string | number)[][] }
  heightClass?: string
  children: ReactNode
}

/** Wraps a chart with an aria summary and a visually hidden data table. */
export function ChartFrame({ summary, table, heightClass = 'h-64', children }: ChartFrameProps) {
  return (
    <figure className="m-0">
      <div role="img" aria-label={summary} className={`w-full min-w-0 ${heightClass}`}>
        {children}
      </div>
      <table className="sr-only">
        <caption>{table.caption}</caption>
        <thead>
          <tr>
            {table.headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

export function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-32 items-center justify-center rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm text-slate-600">
      {message}
    </div>
  )
}
