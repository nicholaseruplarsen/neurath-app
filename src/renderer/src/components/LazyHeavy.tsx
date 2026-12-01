import { lazy, Suspense, type ComponentProps } from 'react'

const PdfViewChunk = lazy(() => import('@/components/PdfView').then((m) => ({ default: m.PdfView })))
const CodeEditorChunk = lazy(() => import('@/components/CodeEditor').then((m) => ({ default: m.CodeEditor })))

export function PdfView(props: ComponentProps<typeof PdfViewChunk>) {
  return (
    <Suspense fallback={<div className="lazy-loading" aria-busy="true" />}>
      <PdfViewChunk {...props} />
    </Suspense>
  )
}

export function CodeEditor(props: ComponentProps<typeof CodeEditorChunk>) {
  return (
    <Suspense
      fallback={
        <pre className="code-text lf-text lazy-source" aria-busy="true">
          {props.doc}
        </pre>
      }
    >
      <CodeEditorChunk {...props} />
    </Suspense>
  )
}
