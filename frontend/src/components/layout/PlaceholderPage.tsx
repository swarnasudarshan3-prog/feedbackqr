import { PageWrapper } from '@/components/layout/PageWrapper'
import { MeshBackground } from '@/components/layout/MeshBackground'
import { TextReveal } from '@/components/ui/TextReveal'

interface PlaceholderPageProps {
  title: string
  description?: string
}

/** Temporary scaffold used by Phase 1 pages. Phase 2 replaces each page body. */
export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <PageWrapper className="p-8">
      <MeshBackground />
      <TextReveal text={title} className="text-3xl font-bold" />
      {description && <p className="mt-2 text-gray-600">{description}</p>}
    </PageWrapper>
  )
}
