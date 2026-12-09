import { Suspense } from 'react'
import ProblemClient from './ProblemClient'

export function generateStaticParams() {
  return [
    { slug: 'two-sum' },
    { slug: 'demo' }
  ]
}

export default function Page() {
  // ProblemClient reads ?contestId= via useSearchParams(), which Next.js
  // requires to be wrapped in a Suspense boundary for statically
  // prerendered routes (generateStaticParams above).
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-400 mx-auto mb-4"></div>
        </div>
      }
    >
      <ProblemClient />
    </Suspense>
  )
}
