import { isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { loadedRehype, useMdPlugins } from '@/data/md-plugins'
import { Icon } from '@/components/icons'
import { openMessageMenu } from '@/data/phone-touch'
import { openInFiles, resolvePath } from '@/data/open-file'
import { LocalImage } from '@/components/Attachments'
import { prepareMath } from '@/data/markdown'
import { taskHref } from '@/data/task-links'
import { TaskLink } from '@/components/TaskCalls'
import { OrchLink } from '@/components/JarvisCalls'
import { orchHref } from '@/data/jarvis'
import { chatHref, isChatId, linkChatIds } from '@/data/chat-refs'
import { ChatChip } from '@/components/ChatChip'
import { linkPostIds, postHref } from '@/data/post-refs'
import { useKbIndex } from '@/data/notes'
import { showPost } from '@/data/find-post'
import { FileRefCode } from '@/components/FileRefLink'
import { useFileRefScope, type FileRefScope } from '@/data/file-ref-scope'

function PostLink({ id, children }: { id: string; children: ReactNode }) {
  const index = useKbIndex()
  const post = index.value?.posts.find((p) => p.id === id)
  if (!post) return <>{children}</>
  return (
    <a
      href={`#/notes/${id}`}
      className="task-link post-link"
      title={`${post.title}\n\nOpen this post in Research › Tracks`}
      onClick={(e) => {
        e.preventDefault()
        showPost(id)
      }}
    >
      {children}
    </a>
  )
}

export function ShareButton({ getText }: { getText: () => Promise<string> }) {
  const [failed, setFailed] = useState(false)
  if (typeof navigator.share !== 'function') return null
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm copy-icon"
      aria-label="Share message"
      data-state={failed ? 'failed' : 'idle'}
      title={failed ? 'Could not share. Copy the message instead.' : 'Share message'}
      onClick={() => {
        setFailed(false)
        void getText()
          .then((text) => navigator.share({ text }))
          .catch((e: unknown) => setFailed(!(e instanceof DOMException && e.name === 'AbortError')))
      }}
    >
      <Icon name={failed ? 'alert' : 'share'} size={13} />
    </button>
  )
}

export function MessageActionsButton() {
  return (
    <button type="button" className="btn btn-ghost btn-sm copy-icon t-more" aria-label="Message actions" aria-haspopup="menu" title="Reply, copy, forward… (or hold the message)" onClick={(e) => openMessageMenu(e.currentTarget)}>
      <Icon name="more" size={16} />
    </button>
  )
}

export function CopyButton({ text = '', getText, label = 'Copy message', icon = false }: { text?: string; getText?: () => Promise<string>; label?: string; icon?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      className={`btn btn-ghost btn-sm copy-text${icon ? ' copy-icon' : ''}`}
      aria-label={label}
      data-state={state}
      title={state === 'failed' ? 'Could not copy. Select the text and copy it manually.' : state === 'copied' ? 'Copied' : label}
      onClick={() => {
        clearTimeout(timer.current)
        ;(getText ? getText() : Promise.resolve(text)).then((t) => navigator.clipboard.writeText(t)).then(
          () => { setState('copied'); timer.current = setTimeout(() => setState('idle'), 2000) },
          () => setState('failed')
        )
      }}
    >
      {icon ? (
        <>
          <Icon key={state} name={state === 'copied' ? 'check' : state === 'failed' ? 'alert' : 'copy'} size={13} />
          <span className="sr-only" aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : ''}</span>
        </>
      ) : (
        <span key={state} className={timer.current ? 'swap-in' : undefined} aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}</span>
      )}
    </button>
  )
}

interface HastNode {
  type: string
  value?: string
  tagName?: string
  properties?: { className?: unknown }
  children?: HastNode[]
}

const textOf = (n: HastNode | undefined): string => (!n ? '' : n.type === 'text' ? (n.value ?? '') : (n.children ?? []).map(textOf).join(''))

function CodeBlock({ children, node }: { children?: ReactNode; node?: HastNode }) {
  const code = isValidElement<{ children?: ReactNode; className?: string }>(children) ? children : null
  const text = textOf(node?.children?.find((c) => c.tagName === 'code') ?? node).replace(/\n$/, '')
  const language = code?.props.className
    ?.split(' ')
    .find((c) => c.startsWith('language-'))
    ?.replace('language-', '')
  return (
    <div className="message-code" data-language={language || undefined} title={language || undefined}>
      <pre>{children}</pre>
      <CopyButton text={text} label="Copy code" icon />
    </div>
  )
}

function fileLink(href: string, cwd?: string): string | null {
  if (!href || /^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) return null
  try { return resolvePath(decodeURIComponent(href).replace(/(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/, ''), cwd) } catch { return null }
}

const SMOOTH_MS = 200
const SMOOTH_STEP_MS = 33

export function SmoothMessage({ text, cwd }: { text: string; cwd?: string }) {
  const [shown, setShown] = useState(text)
  const at = useRef(text)
  useEffect(() => {
    const show = (t: string) => {
      at.current = t
      setShown(t)
    }
    if (!text.startsWith(at.current) || matchMedia('(prefers-reduced-motion: reduce)').matches) return show(text)
    if (at.current.length >= text.length) return
    const per = Math.max(1, Math.ceil((text.length - at.current.length) / Math.round(SMOOTH_MS / SMOOTH_STEP_MS)))
    let stepped = performance.now()
    let frame = 0
    const step = (t: number) => {
      if (t - stepped >= SMOOTH_STEP_MS) {
        stepped = t
        show(text.slice(0, Math.min(text.length, at.current.length + per)))
      }
      if (at.current.length < text.length) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [text])
  return <MessageContent text={shown} cwd={cwd} streaming />
}

export const MessageContent = memo(function MessageContent({
  text,
  cwd,
  streaming = false,
  thread,
  base
}: {
  text: string
  cwd?: string
  base?: string
  streaming?: boolean
  thread?: (id: string, label: ReactNode) => ReactNode
}) {
  const prepared = useMemo(() => prepareMath(linkPostIds(linkChatIds(text)), streaming), [text, streaming])
  const plugins = useMdPlugins(prepared)
  const drawn = useMemo(() => {
    const draw = () => Markdown({ remarkPlugins: [remarkGfm, remarkMath], rehypePlugins: loadedRehype() as never, components: markdownParts(cwd, base, thread), children: prepared })
    if (streaming || thread) return draw()
    const key = `${plugins}\0${cwd ?? ''}\0${base ?? ''}\0${prepared}`
    const hit = DRAWN.get(key)
    if (hit) {
      DRAWN.delete(key)
      DRAWN.set(key, hit)
      return hit
    }
    const out = draw()
    DRAWN.set(key, out)
    if (DRAWN.size > DRAWN_MAX) DRAWN.delete(DRAWN.keys().next().value!)
    return out
  }, [prepared, cwd, base, thread, streaming, plugins])
  return <div className="message-content">{drawn}</div>
})

const DRAWN_MAX = 400
const DRAWN = new Map<string, ReactNode>()

function InlineCode({ text, cwd, base, children }: { text: string; cwd?: string; base?: string; children?: ReactNode }) {
  const outer = useFileRefScope()
  const bases = [cwd, base].filter((d, i, all): d is string => !!d && all.indexOf(d) === i)
  const key = bases.join('\u0001')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scope = useMemo<FileRefScope>(() => ({ bases, where: outer?.where ?? 'files' }), [key, outer?.where])
  return <FileRefCode text={text} scope={scope}>{children}</FileRefCode>
}

function markdownParts(cwd: string | undefined, base: string | undefined, thread: ((id: string, label: ReactNode) => ReactNode) | undefined): Components {
  return {
          code: ({ children, className, node }) => {
            const text = textOf(node as HastNode | undefined)
            if (className || text.includes('\n')) return <code className={className}>{children}</code>
            return <InlineCode text={text} cwd={cwd} base={base}>{children}</InlineCode>
          },
          pre: CodeBlock as never,
          table: ({ children }) => <div className="message-table" tabIndex={0} aria-label="Message table"><table>{children}</table></div>,
          a: ({ href, children, node }) => {
            const root = /^#(cmsg_\w+)$/.exec(href ?? '')?.[1]
            if (root && thread) return thread(root, children)
            const orch = orchHref(href)
            if (orch) return <OrchLink id={orch}>{children}</OrchLink>
            const chat = chatHref(href)
            if (chat) return <ChatChip id={chat.id} code={chat.code} />
            const post = postHref(href)
            if (post) return <PostLink id={post}>{children}</PostLink>
            const task = taskHref(href)
            const label = textOf(node as HastNode | undefined)
            if (task && isChatId(label)) return <ChatChip id={label} fallback={<TaskLink id={task.id} item={task.item}>{children}</TaskLink>} />
            if (task) return <TaskLink id={task.id} item={task.item}>{children}</TaskLink>
            const path = fileLink(href ?? '', cwd)
            if (path) return <a href="#/files" onClick={(e) => {
              e.preventDefault()
              openInFiles(path, base)
            }}>{children}</a>
            return href && /^(https?:|mailto:)/i.test(href)
              ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
              : <span>{children}</span>
          },
          img: ({ alt, src }) => {
            const local = typeof src === 'string' ? fileLink(src, cwd) : null
            if (local) return <LocalImage path={local} alt={alt ?? ''} />
            return <span className="message-image">{alt || 'Image'}{src && /^https?:/i.test(src) && <> · <a href={src} target="_blank" rel="noreferrer">Open image</a></>}</span>
          }
  }
}
