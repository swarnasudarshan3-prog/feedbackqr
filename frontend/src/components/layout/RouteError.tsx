import { Link, isRouteErrorResponse, useRouteError } from 'react-router-dom'

/** errorElement for every route: render/lazy-load failures and unexpected route errors. */
export function RouteError() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : 'The page could not be loaded. Check your connection and try again.'

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div role="alert" className="max-w-md space-y-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900">Something went wrong</h1>
        <p className="text-gray-700">{message}</p>
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-11 rounded-full bg-purple-600 px-5 text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
          >
            Reload
          </button>
          <Link
            to="/dashboard"
            className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-purple-700 underline outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    </main>
  )
}
