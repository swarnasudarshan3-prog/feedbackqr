export function MeshBackground() {
  return (
    <div aria-hidden="true" className="fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-linear-to-br from-purple-50 via-white to-pink-50" />
      <div className="absolute top-0 left-1/4 h-96 w-96 animate-pulse rounded-full bg-purple-200 opacity-30 blur-3xl" />
      <div className="absolute right-1/4 bottom-0 h-96 w-96 animate-pulse rounded-full bg-pink-200 opacity-30 blur-3xl" />
    </div>
  )
}
