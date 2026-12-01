import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/components/icons'
import { formatBytes, typeLabel, type Attachment } from '../../../shared/attachments'
import { openInFiles } from '@/data/open-file'
import type { Provider } from '../../../shared/sessions'
import { plainError } from '@/data/floating-chat'
import { useMotionOn } from '@/data/motion'

export interface AttachmentSource {
  provider: Provider
  id: string
}

const cache = new Map<string, Promise<string | null>>()
const resolved = new Map<string, string>()
const RESOLVED_MAX_CHARS = 24 * 1024 * 1024
let resolvedChars = 0
function remember(key: string, v: string): void {
  const was = resolved.get(key)
  if (was !== undefined) resolvedChars -= was.length
  resolved.delete(key)
  resolved.set(key, v)
  resolvedChars += v.length
  for (const [k, old] of resolved) {
    if (resolvedChars <= RESOLVED_MAX_CHARS || k === key) break
    resolved.delete(k)
    cache.delete(k)
    resolvedChars -= old.length
  }
}
function recall(key: string): string | undefined {
  const v = resolved.get(key)
  if (v !== undefined) {
    resolved.delete(key)
    resolved.set(key, v)
  }
  return v
}
const sizes = new Map<string, { width: number; height: number }>()
const sizeKeys = (a: Attachment) => [a.id, `${a.name}:${a.size}`]
const knownSize = (a: Attachment) => (a.width && a.height ? { width: a.width, height: a.height } : sizeKeys(a).map((k) => sizes.get(k)).find(Boolean))

type ImageData = { mediaType: string; data: string; width?: number; height?: number }
const localImages = new Map<string, Promise<ImageData>>()
const readAway = (path: string): Promise<ImageData> => window.neurath.call<ImageData>('files.away', 'image', [path])
const readLocalImage = (path: string): Promise<ImageData> => {
  let p = localImages.get(path)
  if (!p) {
    p = window.neurath.files.image(path).catch((e: Error) => {
      if (!/ENOENT|no such file|not found/i.test(e.message)) throw e
      return readAway(path)
        .catch(() => new Promise<ImageData>((ok, no) => setTimeout(() => readAway(path).then(ok, no), 1500)))
        .catch((away: Error) => Promise.reject(new Error(/not found|ENOENT/i.test(plainError(away)) ? 'not found here or on devbox' : `not here; devbox: ${plainError(away)}`)))
    })
    localImages.set(path, p)
    p.catch(() => localImages.delete(path))
  }
  return p
}

function load(a: Attachment, source?: AttachmentSource): Promise<string | null> {
  const key = `${a.id}:${a.kind}`
  let p = cache.get(key)
  if (!p) {
    const read = a.id.startsWith('file:') ? readLocalImage(a.id.slice(5)) : window.neurath.attachments.read(a.id)
    p = read
      .then((d) => d ?? (source ? window.neurath.sessions.attachment(source.provider, source.id, a.id) : null))
      .then((d) => {
        if (!d) return null
        if (a.kind === 'text') return new TextDecoder().decode(Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0)))
        return `data:${d.mediaType};base64,${d.data}`
      })
      .catch(() => null)
    p.then((v) => (v === null ? cache.delete(key) : remember(key, v)))
    cache.set(key, p)
  }
  return p
}

const describe = (a: Attachment) => `${typeLabel(a)} · ${formatBytes(a.size)}${a.width ? ` · ${a.width}×${a.height}` : ''}`

function useLoaded(a: Attachment, source: AttachmentSource | undefined, enabled: boolean): string | null | undefined {
  const [value, setValue] = useState<string | null | undefined>(() => (enabled ? recall(`${a.id}:${a.kind}`) : undefined))
  useEffect(() => {
    if (!enabled) return
    const hit = recall(`${a.id}:${a.kind}`)
    if (hit !== undefined) return setValue(hit)
    let alive = true
    load(a, source).then((v) => alive && setValue(v))
    return () => {
      alive = false
    }
  }, [a.id, enabled])
  return value
}

export function AttachmentChip({ attachment: a, source, onRemove }: { attachment: Attachment; source?: AttachmentSource; onRemove?: () => void }) {
  const thumb = useLoaded(a, source, a.kind === 'image')
  const label = describe(a)
  const ref = useRef<HTMLDivElement>(null)
  useMotionOn(ref, a.id, 'pop', { onMount: !!onRemove })
  return (
    <div ref={ref} className="att-chip" data-kind={a.kind} data-id={a.id}>
      <button
        type="button"
        className="att-open"
        onClick={(e) => setPreview({ attachment: a, source, opener: e.currentTarget })}
        aria-label={`Preview ${a.name}`}
        title={`Preview ${a.name}`}
      >
        <span className="att-thumb" aria-hidden>
          {a.kind === 'image' && thumb ? <img src={thumb} alt="" /> : <Icon name={a.kind === 'image' ? 'image' : 'file'} size={16} />}
        </span>
        <span className="att-text">
          <span className="att-name">{a.name}</span>
          <span className="att-meta">{a.kind === 'image' && thumb === null ? `${label} · preview unavailable` : label}</span>
        </span>
      </button>
      {onRemove && (
        <button type="button" className="att-remove" onClick={onRemove} aria-label={`Remove ${a.name}`} title={`Remove ${a.name}`}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  )
}

export function PendingChip({ name, error, onRemove }: { name: string; error?: string; onRemove: () => void }) {
  return (
    <div className={`att-chip att-pending${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>
      <span className="att-open">
        <span className="att-thumb" aria-hidden>
          {error ? <Icon name="alert" size={16} /> : <span className="att-spin" />}
        </span>
        <span className="att-text">
          <span className="att-name">{name}</span>
          <span className="att-meta">{error ?? 'Checking…'}</span>
        </span>
      </span>
      <button type="button" className="att-remove" onClick={onRemove} aria-label={`${error ? 'Dismiss' : 'Cancel'} ${name}`} title={error ? 'Dismiss' : 'Cancel'}>
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}

interface PreviewRequest {
  attachment: Attachment
  source?: AttachmentSource
  opener: HTMLElement | null
}

let current: PreviewRequest | null = null
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
function setPreview(next: PreviewRequest | null): void {
  current = next
  for (const fn of listeners) fn()
}

export function PreviewHost() {
  const req = useSyncExternalStore(subscribe, () => current)
  useEffect(() => {
    const root = document.getElementById('root')
    if (!req || !root) return
    root.inert = true
    return () => {
      root.inert = false
      if (req.opener?.isConnected) return req.opener.focus()
      const shown = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((el) => el.getClientRects().length > 0)
      const target = shown('.hxl-composer textarea') ?? shown('.app .screen')
      if (target && target.tabIndex < 0 && !target.matches('textarea')) target.tabIndex = -1
      target?.focus()
    }
  }, [req])
  if (!req) return null
  return createPortal(<AttachmentPreview key={req.attachment.id} attachment={req.attachment} source={req.source} onClose={() => setPreview(null)} />, document.body)
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])'

function AttachmentPreview({ attachment: a, source, onClose }: { attachment: Attachment; source?: AttachmentSource; onClose: () => void }) {
  const content = useLoaded(a, source, a.kind !== 'pdf')
  const dialog = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      } else if (e.key === 'Tab' && dialog.current) {
        const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
        if (!items.length) return
        const i = items.indexOf(document.activeElement as HTMLElement)
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1
        e.preventDefault()
        items[next].focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const ref = { id: a.id, name: a.name }
  const file = a.id.startsWith('file:') ? a.id.slice(5) : null
  const act = (run: () => Promise<string | null>, done: (path: string) => string) =>
    run().then(
      (path) => path && setNote({ ok: true, text: done(path) }),
      (e: Error) => setNote({ ok: false, text: plainError(e) })
    )
  return (
    <div className="att-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="att-dialog" role="dialog" aria-modal="true" aria-label={`Preview of ${a.name}`}>
        <div className="att-dialog-head">
          <span className="att-name">{a.name}</span>
          <span className="att-meta">{describe(a)}</span>
          <span className="conv-head-spacer" />
          {file && (
            <>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(() => window.neurath.files.openImage(file), () => 'Opened in the system viewer')}>
                Open in system viewer
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  onClose()
                  openInFiles(file)
                }}
              >
                Show in File explorer
              </button>
            </>
          )}
          {!file && a.kind === 'pdf' && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(() => window.neurath.attachments.previewPdf(ref, source), () => 'Opened in a PDF viewer window')}>
              Open PDF viewer
            </button>
          )}
          {!file && a.kind !== 'text' && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(() => window.neurath.attachments.open(ref, source), () => 'Opened in the system viewer')} title="Open a copy in the app your system uses for this kind of file">
              Open in system viewer
            </button>
          )}
          {!file && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(() => window.neurath.attachments.save(ref, source), (path) => `Saved to ${path}`)}>
              Save a copy…
            </button>
          )}
          <button ref={close} type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close preview" title="Close (Esc)">
            <Icon name="close" size={14} />
          </button>
        </div>
        {note && (
          <p className={`att-note${note.ok ? '' : ' is-error'}`} role={note.ok ? 'status' : 'alert'}>
            {note.text}
          </p>
        )}
        <div className="att-dialog-body">
          {content === undefined && a.kind !== 'pdf' && <p className="muted">Loading…</p>}
          {content === null && <p className="muted">This file isn’t in Neurath’s attachment store or the session log any more, so it can’t be shown.</p>}
          {a.kind === 'image' && content && <img src={content} alt={a.name} />}
          {a.kind === 'text' && content && <pre className="att-textview">{content}</pre>}
          {a.kind === 'pdf' && (
            <p className="muted">
              Claude receives the whole PDF ({formatBytes(a.size)}) and reads its text and pages. To read it yourself, open it in the PDF viewer, which runs sandboxed in its own window, or save a copy.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

const IMAGE_HEIGHT = 240

function AttachmentImage({ attachment: a, source }: { attachment: Attachment; source?: AttachmentSource }) {
  const url = useLoaded(a, source, true)
  if (url === null) return <AttachmentChip attachment={a} source={source} />
  const meta = describe(a)
  const size = knownSize(a)
  const frame = size ? { aspectRatio: `${size.width} / ${size.height}`, width: (Math.min(IMAGE_HEIGHT, size.height) * size.width) / size.height } : undefined
  const remember = (img: HTMLImageElement) => img.naturalWidth && sizeKeys(a).forEach((k) => sizes.set(k, { width: img.naturalWidth, height: img.naturalHeight }))
  return (
    <button type="button" className="att-image" data-id={a.id} onClick={(e) => setPreview({ attachment: a, source, opener: e.currentTarget })} aria-label={`Preview ${a.name}`} title={`${a.name} · ${meta}`}>
      <span className="att-image-frame" style={frame}>
        {url && <img src={url} alt={a.name} onLoad={(e) => remember(e.currentTarget)} />}
      </span>
      <span className="att-image-meta">
        <span className="att-image-name">{a.name}</span> · {meta}
      </span>
    </button>
  )
}

export function AttachmentImages({ attachments, source }: { attachments: Attachment[]; source?: AttachmentSource }) {
  const images = attachments.filter((a) => a.kind === 'image')
  if (!images.length) return null
  return (
    <div className="att-images">
      {images.map((a, i) => (
        <AttachmentImage key={`${a.id}:${i}`} attachment={a} source={source} />
      ))}
    </div>
  )
}

export function AttachmentThumbs({ attachments }: { attachments: Attachment[] }) {
  if (!attachments.length) return null
  return (
    <span className="att-thumbs">
      {attachments.map((a, i) => (
        <AttachmentThumb key={`${a.id}:${i}`} attachment={a} />
      ))}
    </span>
  )
}

function AttachmentThumb({ attachment: a }: { attachment: Attachment }) {
  const url = useLoaded(a, undefined, true)
  return (
    <button type="button" className="att-mini" data-id={a.id} onClick={(e) => setPreview({ attachment: a, opener: e.currentTarget })} aria-label={`Preview ${a.name}`} title={url === null ? `${a.name} · preview unavailable` : a.name}>
      {url ? <img src={url} alt="" /> : <Icon name="image" size={12} />}
    </button>
  )
}

export function AttachmentList({ attachments, source, onRemove }: { attachments: Attachment[]; source?: AttachmentSource; onRemove?: (id: string) => void }) {
  if (!attachments.length) return null
  return (
    <div className="att-list">
      {attachments.map((a, i) => (
        <AttachmentChip key={`${a.id}:${i}`} attachment={a} source={source} onRemove={onRemove && (() => onRemove(a.id))} />
      ))}
    </div>
  )
}

export function LocalImage({ path, alt }: { path: string; alt: string }) {
  const [state, setState] = useState<{ url: string; meta: Attachment } | { error: string } | null>(null)
  useEffect(() => {
    let alive = true
    readLocalImage(path).then(
      (d) =>
        alive &&
        setState({
          url: `data:${d.mediaType};base64,${d.data}`,
          meta: { id: `file:${path}`, name: path.split('/').pop() || path, kind: 'image', mediaType: d.mediaType, size: Math.floor((d.data.length * 3) / 4), width: d.width, height: d.height }
        }),
      (e: Error) => alive && setState({ error: plainError(e) })
    )
    return () => {
      alive = false
    }
  }, [path])
  if (!state) return <span className="message-image muted">Loading {alt || 'image'}…</span>
  if ('error' in state)
    return (
      <span className="message-image" title={path}>
        {alt || 'Image'} · can’t show {path.split('/').pop()}: {state.error}
      </span>
    )
  return (
    <button type="button" className="message-local-image" onClick={(e) => setPreview({ attachment: state.meta, opener: e.currentTarget })} aria-label={`Preview ${alt || state.meta.name}`} title={path}>
      <img src={state.url} alt={alt || state.meta.name} />
    </button>
  )
}
