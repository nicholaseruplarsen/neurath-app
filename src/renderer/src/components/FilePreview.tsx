import { useEffect, useMemo, useState } from 'react'
import { isImage } from '@/data/files'
import { PdfView } from '@/components/LazyHeavy'
import type { fileSource } from '@/data/file-refs'

type Source = ReturnType<typeof fileSource>

const errText = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const isPdf = (path: string) => /\.pdf$/i.test(path)


function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function FilePreview({ path, src, size, onMac = true }: { path: string; src: Source; size: number; onMac?: boolean }) {
  if (isImage(path)) return <Picture path={path} src={src} />
  if (isPdf(path)) return <Pdf path={path} src={src} machine={onMac ? undefined : 'devbox'} />
  return (
    <div className="lf-empty muted">
      A binary file ({formatSize(size)}); Neurath can’t show this type.{' '}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        data-action="local"
        disabled={!onMac}
        title={onMac ? 'Open Finder with this file selected; open it from there' : 'This file is only on devbox, not synced to this Mac'}
        onClick={() => void Promise.resolve(window.neurath.call('files.reveal', path)).catch(() => undefined)}
      >
        Show in Finder
      </button>
    </div>
  )
}

function Picture({ path, src }: { path: string; src: Source }) {
  const [img, setImg] = useState<{ url: string; width?: number; height?: number } | { error: string } | null>(null)
  useEffect(() => {
    let alive = true
    setImg(null)
    src.image(path).then(
      (d) => alive && setImg({ url: `data:${d.mediaType};base64,${d.data}`, width: d.width, height: d.height }),
      (e: Error) => alive && setImg({ error: errText(e) })
    )
    return () => {
      alive = false
    }
  }, [path, src])
  if (!img) return <p className="lf-empty muted">Reading…</p>
  if ('error' in img) return <p className="lf-empty lf-error">Can’t show {path.split('/').pop()} as an image: {img.error}</p>
  return (
    <div className="lf-image">
      <img src={img.url} alt={path.split('/').pop()} width={img.width} height={img.height} draggable={false} />
      {img.width && img.height && (
        <p className="muted small">
          {img.width} × {img.height}
        </p>
      )}
    </div>
  )
}

function Pdf({ path, src, machine }: { path: string; src: Source; machine?: 'devbox' }) {
  const notes = useMemo(() => (path.startsWith('/') ? { path, machine } : undefined), [path, machine])
  const [doc, setDoc] = useState<{ data: Uint8Array } | { error: string } | null>(null)
  useEffect(() => {
    let alive = true
    setDoc(null)
    src.document(path).then(
      (d) => alive && setDoc({ data: Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0)) }),
      (e: Error) => alive && setDoc({ error: errText(e) })
    )
    return () => {
      alive = false
    }
  }, [path, src])
  if (!doc) return <p className="lf-empty muted">Reading the PDF…</p>
  if ('error' in doc) return <p className="lf-empty lf-error">Can’t show the PDF: {doc.error}</p>
  return <PdfView data={doc.data} name={path.split('/').pop() ?? path} memoryKey={path} notes={notes} />
}
