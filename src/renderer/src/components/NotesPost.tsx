import { isValidElement, memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import { EvidenceLink } from '@/components/Evidence'
import { REF_RE, refOfMatch } from '../../../shared/tracks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { loadedRehype, useMdPlugins } from '@/data/md-plugins'
import { prepareMath } from '@/data/markdown'
import { ago, childrenOf, expandPostList, headingAnchors, kbAsset, postAnchor, splitPost, useKbPost } from '@/data/notes'
import { bylineNames, shownSummary, splitSummary, type KbPostInfo } from '../../../shared/kb'
import { nameHue } from '../../../shared/inbox'
import { AgentAvatar, MyAvatar } from '@/components/AgentAvatar'
import { chatHref, chatOpenProps } from '@/data/chat-open'
import { CopyButton } from '@/components/MessageContent'
import { ChartBlock, HtmlBlock, MoreBlock, PlotBlock, StepsBlock } from '@/components/NotesBlocks'
import { RunsBlock } from '@/components/TrackerRunsBlock'
import { FileRefCode, PostRefScope } from '@/components/FileRefLink'
import { useFileRefScope } from '@/data/file-ref-scope'
export { NotesFileSlot } from '@/components/NotesFilePane'

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

const MAX_DEPTH = 6
const BLOCKS = new Set(['chart', 'plot', 'steps', 'html', 'more', 'post', 'posts', 'runs'])

interface Hast {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Hast[]
}

const textOf = (n: Hast | undefined): string => (!n ? '' : n.type === 'text' ? (n.value ?? '') : (n.children ?? []).map(textOf).join(''))

const anchorHeadings = (postId: string | null, start = 0) => () => (tree: Hast) => {
  if (!postId) return
  let i = start
  const walk = (n: Hast) => {
    if (n.type === 'element' && /^h[1-4]$/.test(n.tagName ?? '')) n.properties = { ...n.properties, id: headingAnchors(postId, i++) }
    n.children?.forEach(walk)
  }
  walk(tree)
}

const SKIP = new Set(['a', 'code', 'pre', 'svg', 'math'])
const HAS_REF = new RegExp(REF_RE.source)
const linkRefs = () => (tree: Hast) => {
  const walk = (n: Hast) => {
    if (!n.children || (n.type === 'element' && SKIP.has(n.tagName ?? ''))) return
    const out: Hast[] = []
    for (const c of n.children) {
      if (c.type !== 'text' || !c.value || !HAS_REF.test(c.value)) {
        walk(c)
        out.push(c)
        continue
      }
      let last = 0
      for (const m of c.value.matchAll(REF_RE)) {
        const at = m.index ?? 0
        if (at > last) out.push({ type: 'text', value: c.value.slice(last, at) })
        out.push({ type: 'element', tagName: 'a', properties: { href: `ev:${refOfMatch(m)}` }, children: [{ type: 'text', value: m[0] }] })
        last = at + m[0].length
      }
      if (last < c.value.length) out.push({ type: 'text', value: c.value.slice(last) })
    }
    n.children = out
  }
  walk(tree)
}
const keepUrl = (u: string) => (/^(ev|post):/.test(u) ? u : defaultUrlTransform(u))

export interface PostCtx {
  posts: KbPostInfo[]
  open: (id: string) => void
  expanded: Set<string>
  toggle: (id: string, open?: boolean) => void
}

const Md = memo(function Md({ text, postId, ctx, chain, anchors, firstHeading = 0 }: { text: string; postId: string; ctx: PostCtx; chain: string[]; anchors: boolean; firstHeading?: number }) {
  const plugins = useMdPlugins(text)
  const rehype = useMemo(
    () => [linkRefs, ...loadedRehype(), ...(anchors ? [anchorHeadings(postId, firstHeading)] : [])],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [anchors, postId, firstHeading, plugins]
  )
  const nested = (md: string) => <Md text={md} postId={postId} ctx={ctx} chain={chain} anchors={false} />
  const refScope = useFileRefScope()
  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={rehype as never}
      urlTransform={keepUrl}
      components={{
        pre: ({ children, node }: { children?: ReactNode; node?: Hast }) => {
          const code = isValidElement<{ className?: string }>(children) ? children : null
          const lang = code?.props.className?.split(' ').find((c) => c.startsWith('language-'))?.replace('language-', '') ?? ''
          const src = textOf(node?.children?.find((c) => c.tagName === 'code') ?? node).replace(/\n$/, '')
          if (BLOCKS.has(lang)) return <Block lang={lang} src={src} postId={postId} ctx={ctx} chain={chain} render={nested} />
          return (
            <div className="message-code" data-language={lang || undefined} title={lang || undefined}>
              <pre>{children}</pre>
              <CopyButton text={src} label="Copy code" icon />
            </div>
          )
        },
        table: ({ children }) => <div className="message-table" tabIndex={0} aria-label="Table"><table>{children}</table></div>,
        a: ({ href, children }) => {
          if (href?.startsWith('ev:')) return <EvidenceLink refs={href.slice(3).split(',').map((r) => r.trim()).filter(Boolean)}>{children}</EvidenceLink>
          const target = postLink(href ?? '', postId, ctx.posts)
          if (target)
            return (
              <a href={`#/notes/${target}`} onClick={(e) => { e.preventDefault(); ctx.open(target) }}>
                {children}
              </a>
            )
          if (href?.startsWith('#')) return <a href={`#${postId.replace(/\//g, '--')}--${href.slice(1)}`} onClick={(e) => { e.preventDefault(); document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' }) }}>{children}</a>
          if (href && /^(https?:|mailto:)/i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>
          return <FileRefCode text={safeDecode(href ?? '')} scope={refScope} link>{children}</FileRefCode>
        },
        code: ({ children, className, node }: { children?: ReactNode; className?: string; node?: Hast }) => {
          const text = textOf(node)
          if (className || text.includes('\n')) return <code className={className}>{children}</code>
          return <FileRefCode text={text} scope={refScope}>{children}</FileRefCode>
        },
        img: ({ alt, src }) => <PostImage postId={postId} src={typeof src === 'string' ? src : ''} alt={alt ?? ''} />
      }}
    >
      {prepareMath(text)}
    </Markdown>
  )
})

const idle = (fn: () => void): (() => void) => {
  if (typeof requestIdleCallback === 'function') {
    const h = requestIdleCallback(fn, { timeout: 300 })
    return () => cancelIdleCallback(h)
  }
  const h = setTimeout(fn, 16)
  return () => clearTimeout(h)
}

function PiecedMd({ text, postId, ctx, chain }: { text: string; postId: string; ctx: PostCtx; chain: string[] }) {
  const pieces = useMemo(() => splitPost(text), [text])
  const [shown, setShown] = useState({ text, n: 1 })
  const n = shown.text === text ? shown.n : 1
  useEffect(() => {
    if (n >= pieces.length) return
    return idle(() => setShown({ text, n: n + 1 }))
  }, [n, pieces.length, text])
  return (
    <>
      {pieces.slice(0, n).map((p, i) => (
        <Md key={i} text={p.text} postId={postId} ctx={ctx} chain={chain} anchors firstHeading={p.firstHeading} />
      ))}
    </>
  )
}

function postLink(href: string, from: string, posts: KbPostInfo[]): string | null {
  const ids = new Set(posts.map((p) => p.id))
  const direct = /^(?:post:|#\/notes\/)(.+)$/.exec(href)?.[1]
  if (direct) return ids.has(direct) ? direct : null
  if (!href || /^[a-z]+:|^#|^\/\//i.test(href)) return null
  const parts = from.split('/')
  for (const seg of href.replace(/\/?(index\.md)?$/, '').split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  const id = parts.join('/')
  return ids.has(id) ? id : null
}

function PostImage({ postId, src, alt }: { postId: string; src: string; alt: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    if (/^https?:/i.test(src)) setUrl(null)
    else void kbAsset(postId, src).then((u) => live && setUrl(u))
    return () => {
      live = false
    }
  }, [postId, src])
  if (url) return <img className="nb-img" src={url} alt={alt} loading="lazy" />
  return (
    <span className="message-image">
      {alt || 'Image'}
      {url === null && /^https?:/i.test(src) ? <> · <a href={src} target="_blank" rel="noreferrer">Open image</a></> : url === null ? ' (missing)' : ''}
    </span>
  )
}

function Block({ lang, src, postId, ctx, chain, render }: { lang: string; src: string; postId: string; ctx: PostCtx; chain: string[]; render: (md: string) => ReactNode }) {
  if (lang === 'chart') return <ChartBlock source={src} />
  if (lang === 'plot') return <PlotBlock source={src} />
  if (lang === 'steps') return <StepsBlock source={src} render={render} />
  if (lang === 'html') return <HtmlBlock source={src} />
  if (lang === 'more') return <MoreBlock source={src} render={render} />
  if (lang === 'runs') return <RunsBlock source={src} />
  const ids = lang === 'post' ? [src.trim()] : expandPostList(src, ctx.posts)
  return (
    <div className="np-embeds">
      {ids.map((id) => (
        <Embed key={id} id={id} ctx={ctx} chain={[...chain, postId]} />
      ))}
    </div>
  )
}

function Embed({ id, ctx, chain }: { id: string; ctx: PostCtx; chain: string[] }) {
  const info = ctx.posts.find((p) => p.id === id)
  const open = ctx.expanded.has(id)
  if (!info) return <p className="nb-error">No post {id}</p>
  if (chain.includes(id) || chain.length >= MAX_DEPTH) return <a className="np-embed-link" href={`#/notes/${id}`} onClick={(e) => { e.preventDefault(); ctx.open(id) }}>{info.title} →</a>
  return (
    <section className={`np-embed${open ? ' is-open' : ''}`} id={postAnchor(id)} data-post={id}>
      <div className="np-embed-head">
        <button type="button" className="np-embed-toggle" aria-expanded={open} onClick={() => ctx.toggle(id)} title={open ? 'Fold this post' : 'Open this post here'}>
          <span className="nb-chev" aria-hidden>›</span>
          <span className="np-embed-title">{info.title}</span>
          {!open && info.summary && <span className="np-embed-summary">{shownSummary(info)}</span>}
        </button>
        <button type="button" className="btn btn-ghost btn-sm np-embed-go" title="Open as its own page" onClick={() => ctx.open(id)}>Open</button>
      </div>
      {open && <EmbedBody id={id} ctx={ctx} chain={chain} />}
    </section>
  )
}

function EmbedBody({ id, ctx, chain }: { id: string; ctx: PostCtx; chain: string[] }) {
  const post = useKbPost(id)
  if (!post.value) return <p className={post.error ? 'nb-error' : 'nb-loading'}>{post.error ? `Can’t read ${id}: ${post.error}` : 'Loading…'}</p>
  return (
    <div className="np-embed-body">
      <PostBody id={id} body={post.value.body} ctx={ctx} chain={chain} />
    </div>
  )
}

export const PostBody = memo(function PostBody({ id, body, ctx, chain = [] }: { id: string; body: string; ctx: PostCtx; chain?: string[] }) {
  const placed = useMemo(() => {
    const s = new Set<string>()
    const re = /^ {0,3}```(posts|post)[ \t]*\n([\s\S]*?)^ {0,3}```/gm
    for (const m of body.matchAll(re)) for (const p of m[1] === 'post' ? [m[2].trim()] : expandPostList(m[2], ctx.posts)) s.add(p)
    return s
  }, [body, ctx.posts])
  const rest = childrenOf(ctx.posts, id).filter((p) => !placed.has(p.id))
  return (
    <div className="np-body message-content">
      <PostRefScope id={id}>
        <PiecedMd text={body} postId={id} ctx={ctx} chain={chain} />
      </PostRefScope>
      {rest.length > 0 && (
        <div className="np-deeper">
          <h4 className="np-deeper-head">Deeper</h4>
          <div className="np-embeds">
            {rest.map((p) => (
              <Embed key={p.id} id={p.id} ctx={ctx} chain={[...chain, id]} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
})

const WPM = 230
const DAY = 86_400_000
const localDay = (d: string) => new Date(`${d}T00:00:00`)
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

function dayAgo(d: Date): string {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / DAY)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} d ago`
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function When({ iso, day, prefix = '', date = false }: { iso: string | null; day?: string | null; prefix?: string; date?: boolean }) {
  const at = iso ? new Date(iso) : day ? localDay(day) : null
  if (!at || Number.isNaN(at.getTime())) return null
  const precise = !!iso
  const full = precise ? at.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }) : at.toLocaleDateString(undefined, { dateStyle: 'long' })
  return (
    <time dateTime={precise ? iso! : day!} title={full}>
      {prefix}
      {date ? at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : precise ? ago(iso) : dayAgo(at)}
    </time>
  )
}

function Person({ name, chat, size, children }: { name: string; chat: string | null; size: number; children?: ReactNode }) {
  const me = name === 'Owner'
  const avatar = me ? (
    <MyAvatar size={size} fallback={<AgentAvatar agent={{ name, hue: nameHue(name), model: null }} size={size} />} />
  ) : (
    <AgentAvatar agent={{ name, hue: nameHue(name), model: null }} size={size} />
  )
  const body = (
    <>
      <span className="np-by-avatar">{avatar}</span>
      <span className="np-by-name">{name}</span>
      {children}
    </>
  )
  if (!chat) return <span className="np-by-person" title={me ? name : `${name}: no chat recorded for this commit`}>{body}</span>
  return (
    <a className="np-by-person is-link" href={chatHref(chat)} title={`Open the chat where ${name} wrote this`} {...chatOpenProps(chat)}>
      {body}
    </a>
  )
}

export function PostByline({ post, onHistory }: { post: KbPostInfo; onHistory?: () => void }) {
  const lead = splitSummary(post.summary, bylineNames(post))
  const author = post.createdBy ?? post.author
  const stated = post.date ?? lead.date
  const created = post.createdAt ? new Date(post.createdAt) : null
  const useCommit = !!created && (!stated || sameDay(created, localDay(stated)))
  const edited = !!post.updated && post.edits > 1
  const editor = edited && post.updatedBy && post.updatedBy !== author ? post.updatedBy : null
  const minutes = Math.max(1, Math.round(post.words / WPM))
  return (
    <div className="np-byline">
      {author ? (
        <Person name={author} chat={post.createdChat} size={32}>
          {post.createdRole && <span className="np-by-role">{post.createdRole}</span>}
        </Person>
      ) : null}
      <div className="np-by-meta">
        {post.createdAt || stated ? <When iso={useCommit ? post.createdAt : null} day={stated} prefix="Created " date /> : <span>Not committed yet</span>}
        {editor ? (
          <span className="np-by-edit">
            <When iso={post.updated} prefix="edited " /> by <Person name={editor} chat={post.updatedChat} size={16} />
          </span>
        ) : edited ? (
          <When iso={post.updated} prefix="edited " />
        ) : null}
        <span title={`${post.words.toLocaleString()} words`}>{minutes} min read</span>
        {edited && onHistory ? (
          <button type="button" className="np-by-history" onClick={onHistory} title="Show every commit of this post">
            {post.edits} revisions
          </button>
        ) : null}
        {post.source && <a href={post.source} target="_blank" rel="noreferrer">Source</a>}
      </div>
    </div>
  )
}
