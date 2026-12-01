import { chatHref } from '@/data/chat-open'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import { PaneResizer } from '@/components/PaneResizer'
import { CodeEditor } from '@/components/LazyHeavy'
import { NotesFileSlot, PostBody, PostByline, type PostCtx } from '@/components/NotesPost'
import { EvidenceHost } from '@/components/Evidence'
import { TrackBar } from '@/components/TrackBar'
import { TrackTracker } from '@/components/TrackTracker'
import { usePersistentState } from '@/data/persist'
import { usePhoneLayout } from '@/data/phone'
import { useScrollMemory } from '@/data/scroll'
import { askConfirm, askName, menuError, type MenuItem } from '@/data/menu'
import {
  ago, buildTree, childrenOf,
  kbDiff, kbImport, kbRemove, kbRevert, kbSearch, kbWrite,
  NOTES_EXPANDED_KEY,
  NOTES_FOLDED_KEY,
  NOTES_OPEN_KEY,
  NOTES_QUERY_KEY,
  NOTES_TOC_WIDTH_KEY,
  NOTES_TREE_WIDTH_KEY,
  NOTES_VIEW_KEY,
  postAnchor,
  prefetchKbFolder,
  tocOf,
  useKbHistory,
  useKbIndex,
  useKbPost,
  visibleRows,
  type NotesView,
  type TocItem,
  warmKbRow
} from '@/data/notes'
import { usePostFromHash, useRememberPost } from '@/data/find-post'
import { shownSummary, type KbHit, type KbPostInfo } from '../../../shared/kb'
import '@/styles/notes.css'
import { AnnotatedPost, CommentsToggle } from '@/components/NotesComments'
import { usePostComments } from '@/data/kb-comments'
import { FindingBadge } from '@/components/FindingBadge'

const FIND_KEY = navigator.platform.startsWith('Mac') ? '⌘L' : 'Ctrl+L'

const hashPost = (): string | null => {
  const m = /^#\/notes\/(.+)$/.exec(window.location.hash)
  return m ? decodeURIComponent(m[1]) : null
}

export function Notes() {
  const phone = usePhoneLayout()
  const index = useKbIndex()
  const posts = index.value?.posts ?? []
  const [open, setOpen] = usePersistentState<string | null>(NOTES_OPEN_KEY, null)
  const [view, setView] = usePersistentState<NotesView>(NOTES_VIEW_KEY, 'read')
  const [folded, setFolded] = usePersistentState<string[]>(NOTES_FOLDED_KEY, ['external/reading', 'external/notes'])
  const [expanded, setExpanded] = usePersistentState<string[]>(NOTES_EXPANDED_KEY, [])
  const [treeW, setTreeW] = usePersistentState<number | null>(NOTES_TREE_WIDTH_KEY, null)
  const [tocW, setTocW] = usePersistentState<number | null>(NOTES_TOC_WIDTH_KEY, null)
  const [tocShown, setTocShown] = usePersistentState<boolean>('notes.tocShown', true)
  const [phoneReading, setPhoneReading] = useState(false)
  const tree = useMemo(() => buildTree(posts), [posts])
  const current = open && posts.some((p) => p.id === open) ? open : (tree[0]?.post.id ?? null)

  usePostFromHash(hashPost, setOpen, setFolded)
  useRememberPost(current)
  useEffect(() => prefetchKbFolder(posts, current), [posts, current])
  useEffect(() => {
    if (current && window.location.hash.startsWith('#/notes') && hashPost() !== current) history.replaceState(null, '', `#/notes/${current}`)
  }, [current])

  const openPost = useCallback(
    (id: string) => {
      setOpen(id)
      setView((v) => (v === 'edit' ? 'read' : v))
      setPhoneReading(true)
      setFolded((f) => f.filter((x) => !id.startsWith(`${x}/`)))
    },
    [setOpen, setView, setFolded]
  )
  const expandedSet = useMemo(() => new Set(expanded), [expanded])
  const ctx: PostCtx = useMemo(
    () => ({
      posts,
      open: openPost,
      expanded: expandedSet,
      toggle: (id, to) => setExpanded((e) => ((to ?? !e.includes(id)) ? [...new Set([...e, id])] : e.filter((x) => x !== id)))
    }),
    [posts, openPost, expandedSet, setExpanded]
  )

  if (index.value?.error) return <NotesShell><p className="notes-empty">Can’t open the knowledge base at {index.value.root}: {index.value.error} <button type="button" className="btn btn-sm" onClick={() => void index.reload()}>Retry</button></p></NotesShell>
  if (!index.value) return <NotesShell><p className="notes-empty muted">{index.error ? <>Can’t reach the knowledge base: {index.error} <button type="button" className="btn btn-sm" onClick={() => void index.reload()}>Retry</button></> : 'Opening the knowledge base…'}</p></NotesShell>
  if (!posts.length) return <NotesShell><EmptyNotes root={index.value.root} reload={index.reload} /></NotesShell>

  const list = <PostList tree={tree} posts={posts} current={current} open={openPost} folded={folded} setFolded={setFolded} setView={setView} reload={index.reload} />
  const article = current ? <EvidenceHost><Article key={current} id={current} posts={posts} ctx={ctx} view={view} setView={setView} tocShown={tocShown && !phone} setTocShown={setTocShown} phoneBack={phone ? () => setPhoneReading(false) : undefined} reload={index.reload} /></EvidenceHost> : null

  if (phone)
    return (
      <div className="screen notes is-phone">
        {phoneReading && article ? <NotesFileSlot phone fallback={article} /> :<div className="notes-tree is-phone">{list}</div>}
      </div>
    )
  return (
    <div className="screen notes" style={{ '--notes-tree': treeW ? `${treeW}px` : undefined, '--notes-toc': tocW ? `${tocW}px` : undefined } as CSSProperties}>
      <aside className="notes-tree">
        {list}
        <PaneResizer setWidth={setTreeW} label="Resize the post list" flip min={200} keep={480} />
      </aside>
      {article}
      {tocShown && view === 'read' && current && (
        <aside className="notes-toc">
          <PaneResizer setWidth={setTocW} label="Resize the contents" min={180} keep={480} />
          <Toc id={current} posts={posts} ctx={ctx} />
        </aside>
      )}
      <NotesFileSlot />
    </div>
  )
}

function NotesShell({ children }: { children: React.ReactNode }) {
  return <div className="screen notes is-message">{children}</div>
}

function EmptyNotes({ root, reload }: { root: string; reload: () => Promise<void> }) {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  return (
    <div className="notes-empty">
      <h2>No notes yet</h2>
      <p className="muted">The knowledge base lives in its own git repo at {root}. Agents write each project’s main post with their kb_write tool after a milestone; you can start it with your Frontier Notes posts.</p>
      <button
        type="button"
        className="btn"
        disabled={state.busy}
        title={state.busy ? 'Importing…' : 'Copy ~/notes into External'}
        onClick={() => {
          setState({ busy: true, error: null })
          kbImport().then(
            () => void reload().then(() => setState({ busy: false, error: null })),
            (e: Error) => setState({ busy: false, error: e.message })
          )
        }}
      >
        {state.busy ? 'Importing…' : 'Import Frontier Notes'}
      </button>
      {state.error && <p className="nb-error">Import failed: {state.error}</p>}
    </div>
  )
}

function PostList({ tree, posts, current, open, folded, setFolded, setView, reload }: { tree: ReturnType<typeof buildTree>; posts: KbPostInfo[]; current: string | null; open: (id: string) => void; folded: string[]; setFolded: (f: (v: string[]) => string[]) => void; setView: (v: NotesView) => void; reload: () => Promise<void> }) {
  const [query, setQuery] = usePersistentState<string>(NOTES_QUERY_KEY, '')
  const [hits, setHits] = useState<{ q: string; hits: KbHit[]; error: string | null } | null>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; id: string } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const foldedSet = useMemo(() => new Set(folded), [folded])
  const rows = useMemo(() => visibleRows(tree, foldedSet), [tree, foldedSet])
  const q = query.trim()
  useEffect(() => {
    if (!q) return setHits(null)
    const t = setTimeout(() => {
      kbSearch(q).then(
        (h) => setHits({ q, hits: h, error: null }),
        (e: Error) => setHits({ q, hits: [], error: e.message })
      )
    }, 160)
    return () => clearTimeout(t)
  }, [q])
  const ids = q ? (hits?.hits ?? []).map((h) => h.id) : rows.map((r) => r.node.post.id)
  useEffect(() => {
    listRef.current?.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' })
  }, [current])
  const fold = (id: string, to: boolean) => setFolded((f) => (to ? [...new Set([...f, id])] : f.filter((x) => x !== id)))
  const key = (e: KeyboardEvent) => {
    const i = current ? ids.indexOf(current) : -1
    const move = (j: number) => {
      const id = ids[Math.max(0, Math.min(ids.length - 1, j))]
      if (id) open(id)
    }
    if (e.key === 'ArrowDown') move(i + 1)
    else if (e.key === 'ArrowUp') move(i - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(ids.length - 1)
    else if (!q && e.key === 'ArrowLeft' && current) {
      const p = posts.find((x) => x.id === current)
      if (childrenOf(posts, current).length && !foldedSet.has(current)) fold(current, true)
      else if (p?.parent) open(p.parent)
    } else if (!q && e.key === 'ArrowRight' && current && foldedSet.has(current)) fold(current, false)
    else if (e.key === 'Escape' && q) {
      setQuery('')
    } else return
    e.preventDefault()
  }
  const menuItems = (id: string): MenuItem[] => {
    const p = posts.find((x) => x.id === id)
    const kids = childrenOf(posts, id).length > 0
    return [
      { label: 'Open', key: 'o', run: () => { open(id); setView('read') } },
      { label: 'History', key: 'h', run: () => { open(id); setView('history') } },
      { label: 'Edit', key: 'e', run: () => { open(id); setView('edit') } },
      { label: foldedSet.has(id) ? 'Unfold' : 'Fold', key: 'f', run: () => fold(id, !foldedSet.has(id)), disabled: kids ? undefined : 'It has no deeper posts', separator: true },
      { label: 'Rename…', key: 'r', run: () => p && renamePost(p, reload) },
      { label: 'Copy Post ID', key: 'c', run: () => navigator.clipboard.writeText(id) },
      { label: 'Delete…', danger: true, separator: true, run: () => deletePost(id, p?.title ?? id, kids, reload) }
    ]
  }
  const onMenu = (e: MouseEvent, id: string) => {
    e.preventDefault()
    open(id)
    setMenu({ at: { x: e.clientX, y: e.clientY }, id })
  }
  return (
    <>
      <div className="notes-search">
        <Icon name="search" size={14} />
        <input
          className="input-bare"
          ref={searchRef}
          type="search"
          value={query}
          placeholder={`Search notes · ${FIND_KEY} finds any post`}
          aria-label="Search notes"
          aria-keyshortcuts="Meta+L"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              setQuery('')
              listRef.current?.focus()
            } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault()
              const first = ids[0]
              if (first) open(first)
              listRef.current?.focus()
            }
          }}
        />
      </div>
      <div ref={listRef} className="notes-list" role="listbox" tabIndex={0} aria-label={q ? 'Search results' : 'Posts'} aria-activedescendant={current ? `nrow-${current}` : undefined} onKeyDown={key}>
        {q ? (
          !hits || hits.q !== q ? (
            <p className="notes-list-note muted">Searching…</p>
          ) : hits.error ? (
            <p className="notes-list-note nb-error">Search failed: {hits.error}</p>
          ) : !hits.hits.length ? (
            <p className="notes-list-note muted">Nothing matches “{q}”. Try fewer words, or /a regex/.</p>
          ) : (
            hits.hits.map((h) => (
              <div key={h.id} id={`nrow-${h.id}`} role="option" aria-selected={h.id === current} className={`notes-hit${h.id === current ? ' is-current' : ''}`} onClick={() => open(h.id)} onContextMenu={(e) => onMenu(e, h.id)} title={h.id}>
                <span className="notes-hit-title">{h.title}</span>
                <span className="notes-hit-path muted">{h.id}</span>
                <span className="notes-hit-snippet muted">{h.snippet}</span>
              </div>
            ))
          )
        ) : (
          rows.map(({ node, depth }) => {
            const id = node.post.id
            const kids = node.children.length > 0
            const isFolded = foldedSet.has(id)
            return (
              <div key={id} id={`nrow-${id}`} role="option" aria-selected={id === current} aria-level={depth + 1} aria-expanded={kids ? !isFolded : undefined} className={`notes-row${id === current ? ' is-current' : ''}${depth === 0 ? ' is-top' : ''}`} style={{ '--depth': depth } as CSSProperties} onClick={() => open(id)} onPointerEnter={() => warmKbRow(id)} onContextMenu={(e) => onMenu(e, id)} title={node.post.summary || node.post.title}>
                {kids ? (
                  <button type="button" tabIndex={-1} className={`notes-fold${isFolded ? '' : ' is-open'}`} aria-label={isFolded ? 'Unfold' : 'Fold'} onClick={(e) => { e.stopPropagation(); fold(id, !isFolded) }}>
                    <Icon name="chevronRight" size={12} />
                  </button>
                ) : (
                  <span className="notes-fold-space" />
                )}
                <span className="notes-row-title">{node.post.title}</span>
                {node.post.kind === 'finding' && <FindingBadge p={node.post} />}
                {kids && isFolded && <span className="notes-row-count muted">{node.children.length}</span>}
              </div>
            )
          })
        )}
      </div>
      <ContextMenu at={menu?.at ?? null} items={menu ? menuItems(menu.id) : []} onClose={() => setMenu(null)} label="Post menu" />
    </>
  )
}

function setTitle(raw: string, title: string): string {
  const line = `title: ${JSON.stringify(title)}`
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)
  if (!m) return `---\n${line}\n---\n\n${raw}`
  const front = /^title:.*$/m.test(m[1]) ? m[1].replace(/^title:.*$/m, line) : `${line}\n${m[1]}`
  return `---\n${front}\n---${raw.slice(m[0].length)}`
}

function renamePost(p: KbPostInfo, reload: () => Promise<void>) {
  askName({
    title: 'Rename post',
    value: p.title,
    note: 'Changes its title; its id and address stay the same.',
    save: async (name) => {
      const t = name.trim()
      if (!t || t === p.title) return
      const post = await window.neurath.call<{ raw: string }>('kb.read', p.id)
      await kbWrite(p.id, setTitle(post.raw, t), `Rename “${p.title}” to “${t}”`)
      await reload()
    }
  })
}

function deletePost(id: string, title: string, kids: boolean, reload: () => Promise<void>) {
  askConfirm({
    title: `Delete “${title}”?`,
    note: `${kids ? 'Its deeper posts go with it. ' : ''}Its history keeps every version: History › Restore brings it back.`,
    action: 'Delete',
    run: async () => {
      await kbRemove(id, 'Deleted from the Notes screen')
      await reload()
    }
  })
}

function Article({ id, posts, ctx, view, setView, tocShown, setTocShown, phoneBack, reload }: { id: string; posts: KbPostInfo[]; ctx: PostCtx; view: NotesView; setView: (v: NotesView) => void; tocShown: boolean; setTocShown: (v: boolean) => void; phoneBack?: () => void; reload: () => Promise<void> }) {
  const post = useKbPost(id)
  const info = posts.find((p) => p.id === id) ?? null
  const crumbs = useMemo(() => {
    const out: KbPostInfo[] = []
    let p = info?.parent ? posts.find((x) => x.id === info.parent) : undefined
    while (p) {
      out.unshift(p)
      p = p.parent ? posts.find((x) => x.id === p!.parent) : undefined
    }
    return out
  }, [info, posts])
  const scroll = useScrollMemory(`notes.${id}`, !!post.value && view === 'read')
  const track = !!info && !info.parent
  const { comments, commentsShown, setCommentsShown } = usePostComments(id)
  const tabs: [NotesView, string][] = [['read', 'Read'], ...(track ? [['tracker', 'Tracker'] as [NotesView, string]] : []), ['history', 'History'], ['edit', 'Edit']]
  return (
    <article className="notes-article">
      <header className="notes-head">
        {phoneBack && (
          <button type="button" className="icon-btn" aria-label="Back to the posts" onClick={phoneBack}>
            <Icon name="chevronLeft" size={20} />
          </button>
        )}
        <nav className="notes-crumbs" aria-label="Where this post sits">
          {crumbs.map((c) => (
            <span key={c.id}>
              <a href={`#/notes/${c.id}`} onClick={(e) => { e.preventDefault(); ctx.open(c.id) }}>{c.title}</a>
              <span className="muted"> / </span>
            </span>
          ))}
        </nav>
        <div className="notes-tabs" role="tablist" aria-label="Post view">
          {tabs.map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v || (v === 'read' && view === 'tracker' && !track)} className={`notes-tab${view === v || (v === 'read' && view === 'tracker' && !track) ? ' is-on' : ''}`} onClick={() => setView(v)}>
              {label}
            </button>
          ))}
          {view === 'read' && <CommentsToggle comments={comments} shown={commentsShown} setShown={setCommentsShown} />}
          {!phoneBack && view === 'read' && (
            <button type="button" className={`icon-btn notes-toc-toggle${tocShown ? ' is-on' : ''}`} aria-pressed={tocShown} title={tocShown ? 'Hide contents' : 'Show contents'} onClick={() => setTocShown(!tocShown)}>
              <Icon name="list" size={15} />
            </button>
          )}
        </div>
      </header>
      {!post.value ? (
        <p className={post.error ? 'notes-empty nb-error' : 'notes-empty muted'}>
          {post.error ? <>Can’t read {id}: {post.error} <button type="button" className="btn btn-sm" onClick={() => void post.reload()}>Retry</button></> : 'Loading…'}
        </p>
      ) : view === 'tracker' && track ? (
        <div className="notes-scroll"><TrackTracker id={id} posts={posts} openPost={ctx.open} /></div>
      ) : view === 'history' ? (
        <History id={id} reload={async () => { await Promise.all([post.reload(), reload()]) }} />
      ) : view === 'edit' ? (
        <FreshEditor id={id} done={async () => { await Promise.all([post.reload(), reload()]); setView('read') }} />
      ) : (
        <div className="notes-scroll" ref={scroll.ref} onScroll={scroll.onScroll}>
          <AnnotatedPost id={id} info={info} shown={commentsShown} comments={comments} openPost={ctx.open}>
            <h1 className="notes-title">{post.value.title}</h1>
            {shownSummary(post.value) && <p className="notes-summary">{shownSummary(post.value)}</p>}
            <PostByline post={info ? { ...post.value, ...info } : post.value} onHistory={() => setView('history')} />
            {track && <TrackBar id={id} />}
            <PostBody id={id} body={post.value.body} ctx={ctx} />
          </AnnotatedPost>
        </div>
      )}
    </article>
  )
}

function Toc({ id, posts, ctx }: { id: string; posts: KbPostInfo[]; ctx: PostCtx }) {
  const post = useKbPost(id)
  const items = useMemo<(TocItem & { post?: string })[]>(() => {
    if (!post.value) return []
    const out: (TocItem & { post?: string })[] = tocOf(post.value.body, id)
    const add = (pid: string, depth: number) => {
      for (const c of childrenOf(posts, pid)) {
        out.push({ id: postAnchor(c.id), text: c.title, depth, post: c.id })
        if (ctx.expanded.has(c.id) && depth < 4) add(c.id, depth + 1)
      }
    }
    add(id, 1)
    return out
  }, [post.value, id, posts, ctx.expanded])
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    const scroller = document.querySelector('.notes-scroll')
    if (!scroller) return
    const on = () => {
      const top = scroller.getBoundingClientRect().top + 80
      let at: string | null = null
      for (const it of items) {
        const el = document.getElementById(it.id)
        if (el && el.getBoundingClientRect().top <= top) at = it.id
      }
      setActive(at)
    }
    on()
    scroller.addEventListener('scroll', on, { passive: true })
    return () => scroller.removeEventListener('scroll', on)
  }, [items])
  if (!items.length) return <p className="notes-toc-empty muted">No headings or deeper posts.</p>
  const minDepth = Math.min(...items.map((i) => i.depth))
  return (
    <nav className="notes-toc-list" aria-label="Contents">
      <p className="notes-toc-head">Contents</p>
      {items.map((it) => (
        <a
          key={it.id}
          href={`#${it.id}`}
          className={`notes-toc-item${it.post ? ' is-post' : ''}${active === it.id ? ' is-active' : ''}`}
          style={{ '--depth': it.depth - minDepth } as CSSProperties}
          title={it.text}
          onClick={(e) => {
            e.preventDefault()
            const go = () => document.getElementById(it.id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
            if (it.post && !document.getElementById(it.id)) {
              let p = posts.find((x) => x.id === it.post)?.parent
              while (p && p !== id) {
                ctx.toggle(p, true)
                p = posts.find((x) => x.id === p)?.parent
              }
              requestAnimationFrame(() => requestAnimationFrame(go))
            } else go()
          }}
        >
          {it.text}
        </a>
      ))}
    </nav>
  )
}

function History({ id, reload }: { id: string; reload: () => Promise<void> }) {
  const log = useKbHistory(id)
  const commits = log.value ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const sha = picked && commits.some((c) => c.sha === picked) ? picked : (commits[0]?.sha ?? null)
  const [diff, setDiff] = useState<{ sha: string; text: string | null; error: string | null } | null>(null)
  useEffect(() => {
    if (!sha) return
    let live = true
    setDiff((d) => (d?.sha === sha ? d : { sha, text: null, error: null }))
    kbDiff(sha, id).then(
      (text) => live && setDiff({ sha, text, error: null }),
      (e: Error) => live && setDiff({ sha, text: null, error: e.message })
    )
    return () => {
      live = false
    }
  }, [sha, id])
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' })
  }, [sha])
  if (!log.value) return <p className="notes-empty muted">{log.error ? `Can’t read the history: ${log.error}` : 'Loading the history…'}</p>
  if (!commits.length) return <p className="notes-empty muted">No commits touch this post yet.</p>
  const c = commits.find((x) => x.sha === sha)
  const key = (e: KeyboardEvent) => {
    const i = commits.findIndex((x) => x.sha === sha)
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? commits.length - 1 : null
    if (to === null) return
    e.preventDefault()
    setPicked(commits[Math.max(0, Math.min(commits.length - 1, to))].sha)
  }
  const restore = (posts: string[]) => {
    const target = posts.includes(id) ? id : (posts.find((p) => p.startsWith(`${id}/`)) ?? id)
    askConfirm({
      title: `Restore ${target} as of ${new Date(c!.at).toLocaleString()}?`,
      note: 'It becomes the current version, as a new commit; the version it replaces stays in the history.',
      action: 'Restore',
      run: async () => {
        await kbRevert(target, c!.sha)
        await Promise.all([log.reload(), reload()])
      }
    })
  }
  return (
    <div className="notes-history">
      <div ref={listRef} className="notes-commits" role="listbox" tabIndex={0} aria-label="Commits" aria-activedescendant={sha ? `ncommit-${sha}` : undefined} onKeyDown={key}>
        {commits.map((x) => (
          <div key={x.sha} id={`ncommit-${x.sha}`} role="option" aria-selected={x.sha === sha} className={`notes-commit${x.sha === sha ? ' is-current' : ''}`} onClick={() => setPicked(x.sha)} title={x.reason}>
            <span className="notes-commit-reason">{x.reason.split('\n')[0]}</span>
            <span className="notes-commit-meta muted">
              {x.author} · {ago(x.at)} · <code>{x.sha.slice(0, 7)}</code>
            </span>
          </div>
        ))}
      </div>
      <div className="notes-diff-pane">
        {c && (
          <div className="notes-diff-head">
            <div>
              <p className="notes-diff-reason">{c.reason}</p>
              <p className="muted">
                {c.chat ? <a href={chatHref(c.chat)} title={`Open the chat where ${c.author} made this commit`}>{c.author}</a> : c.author} · {new Date(c.at).toLocaleString()} · {c.posts.length} post{c.posts.length === 1 ? '' : 's'}
              </p>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => restore(c.posts)} title="Put this post back as it was right after this commit">
              Restore this version
            </button>
          </div>
        )}
        {!diff || diff.sha !== sha || (!diff.text && !diff.error) ? <p className="muted">Loading the diff…</p> : diff.error ? <p className="nb-error">Can’t show the diff: {diff.error}</p> : <Diff text={diff.text!} />}
      </div>
    </div>
  )
}

function Diff({ text }: { text: string }) {
  const lines = text.split('\n')
  const shown = lines.slice(0, 4000)
  return (
    <pre className="notes-diff" tabIndex={0} aria-label="Diff">
      {shown.map((l, i) => (
        <span key={i} className={l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'is-file' : l.startsWith('@@') ? 'is-hunk' : l.startsWith('+') ? 'is-add' : l.startsWith('-') ? 'is-del' : undefined}>
          {l || ' '}
          {'\n'}
        </span>
      ))}
      {lines.length > shown.length && <span className="muted">… {lines.length - shown.length} more lines</span>}
    </pre>
  )
}

function FreshEditor({ id, done }: { id: string; done: () => Promise<void> }) {
  const [raw, setRaw] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.neurath.call<{ raw: string }>('kb.read', id).then((p) => live && setRaw(p.raw), (e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [id])
  if (raw !== null) return <Editor id={id} raw={raw} done={done} />
  return <p className={error ? 'notes-empty nb-error' : 'notes-empty muted'}>{error ? `Can’t read ${id}: ${error}` : 'Loading…'}</p>
}

function Editor({ id, raw, done }: { id: string; raw: string; done: () => Promise<void> }) {
  const [text, setText] = useState(raw)
  const [error, setError] = useState<string | null>(null)
  const dirty = text !== raw
  const save = () => {
    if (!dirty) return
    askName({
      title: 'Why this change?',
      value: '',
      note: 'The commit message, kept in the post’s history.',
      save: async (why) => {
        if (!why.trim()) throw new Error('Say why, in a few words')
        setError(null)
        try {
          await kbWrite(id, text, why.trim())
          await done()
        } catch (e) {
          setError((e as Error).message)
          menuError(e)
        }
      }
    })
  }
  return (
    <div className="notes-editor">
      <div className="notes-editor-bar">
        <span className="muted">posts/{id}/index.md · ⌘S saves</span>
        {error && <span className="nb-error">{error}</span>}
        <button type="button" className="btn btn-sm" disabled={!dirty} title={dirty ? 'Discard your changes' : 'Nothing changed'} onClick={() => setText(raw)}>Discard</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={!dirty} title={dirty ? 'Commit this version (⌘S)' : 'Nothing changed'} onClick={save}>Save…</button>
      </div>
      <CodeEditor path={`${id}/index.md`} doc={raw} version={0} label={`Edit ${id}`} memoryKey={`notes.edit.${id}`} onChange={setText} onSave={save} />
    </div>
  )
}
