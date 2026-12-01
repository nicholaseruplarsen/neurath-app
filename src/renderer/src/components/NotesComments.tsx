import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { DraftCard, Thread } from '@/components/NotesThread'
import { Icon } from '@/components/icons'
import { usePersistentState } from '@/data/persist'
import { menuError } from '@/data/menu'
import { addComment, anchorOfSpan, deleteComment, NOTES_COMMENT_DRAFT_KEY, NOTES_SHOW_RESOLVED_KEY, paint, posAtPoint, rangeOfSpan, recipientsFor, restoreComment, spanOfRange, textMap, type CommentDraft as Draft, type CommentUndo as Undo, type TextMap } from '@/data/kb-comments'
import type { Polled } from '@/data/polled'
import { findAnchor, type KbAnchor, type KbComment } from '../../../shared/kb-comments'
import type { KbPostInfo } from '../../../shared/kb'
import '@/styles/notes-comments.css'

const GAP = 8
const MARGIN_MIN = 740

type Span = { start: number; end: number }
type Pop =
  | { kind: 'select'; x: number; y: number; anchor: KbAnchor; span: Span }
  | { kind: 'embed'; x: number; y: number; post: string; title: string }
  | { kind: 'mark'; x: number; y: number; comment: KbComment }
const clearSelection = () => window.getSelection()?.removeAllRanges()

export function AnnotatedPost({ id, info, shown, comments, openPost, children }: { id: string; info: KbPostInfo | null; shown: boolean; comments: Polled<KbComment[]>; openPost: (id: string) => void; children: ReactNode }) {
  const [showResolved, setShowResolved] = usePersistentState<boolean>(NOTES_SHOW_RESOLVED_KEY, false)
  const [draftAll, setDraftAll] = usePersistentState<Draft | null>(NOTES_COMMENT_DRAFT_KEY, null)
  const draft = draftAll?.post === id ? draftAll : null
  const paperRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const marginRef = useRef<HTMLElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<TextMap | null>(null)
  const [version, setVersion] = useState(0)
  const [active, setActive] = useState<string | null>(null)
  const [pop, setPop] = useState<Pop | null>(null)
  const [undo, setUndo] = useState<Undo | null>(null)
  const [busy, setBusy] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [spans, setSpans] = useState<Record<string, Span | null>>({})
  const [tops, setTops] = useState<Record<string, number>>({})
  const heights = useRef(new Map<string, number>())
  const [, setHv] = useState(0)
  const [peek, setPeek] = useState<{ id: string; x: number; y: number } | null>(null)
  const peekTimer = useRef(0)
  const recips = useMemo(() => recipientsFor(info), [info])

  const all = useMemo(() => comments.value ?? [], [comments.value])
  const visible = useMemo(() => all.filter((c) => showResolved || !c.resolved), [all, showResolved])
  const resolvedCount = all.filter((c) => c.resolved).length
  const threads = visible.filter((c) => c.kind === 'comment' || spans[c.id] === null)
  const marginOn = shown && (threads.length > 0 || !!draft || resolvedCount > 0 || !!comments.error)

  const body = useCallback(() => pageRef.current?.querySelector<HTMLElement>('.np-body') ?? null, [])
  const reload = comments.reload

  useEffect(() => {
    const page = pageRef.current
    const paper = paperRef.current
    if (!page || !paper) return
    let raf = 0
    const bump = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setVersion((v) => v + 1))
    }
    const mo = new MutationObserver(bump)
    mo.observe(page, { subtree: true, childList: true, characterData: true })
    const ro = new ResizeObserver(() => {
      setNarrow(paper.clientWidth < MARGIN_MIN)
      bump()
    })
    ro.observe(page)
    ro.observe(paper)
    void document.fonts?.ready.then(bump)
    return () => {
      cancelAnimationFrame(raf)
      mo.disconnect()
      ro.disconnect()
    }
  }, [])

  useLayoutEffect(() => {
    const root = body()
    if (!root) return
    const m = textMap(root)
    mapRef.current = m
    const nextSpans: Record<string, Span | null> = {}
    for (const c of visible) nextSpans[c.id] = findAnchor(m.text, c.anchor)
    if (draft) nextSpans['draft'] = findAnchor(m.text, draft.anchor)
    const ranges = (pick: (c: KbComment) => boolean) => visible.filter(pick).map((c) => (nextSpans[c.id] ? rangeOfSpan(m, nextSpans[c.id]!.start, nextSpans[c.id]!.end) : null)).filter((r): r is Range => !!r)
    if (shown) {
      paint('np-hl', ranges((c) => c.kind === 'highlight' && !c.resolved))
      paint('np-cm', ranges((c) => c.kind === 'comment' && !c.resolved))
      paint('np-cm-resolved', ranges((c) => !!c.resolved))
      paint('np-cm-active', [...ranges((c) => c.id === active), ...(active === 'draft' || (draft && !active) ? [nextSpans['draft'] ? rangeOfSpan(m, nextSpans['draft'].start, nextSpans['draft'].end) : null].filter((r): r is Range => !!r) : [])])
    } else for (const n of ['np-hl', 'np-cm', 'np-cm-resolved', 'np-cm-active']) paint(n, [])
    const margin = marginRef.current
    const nextTops: Record<string, number> = {}
    if (margin) {
      const base = margin.getBoundingClientRect().top
      for (const [k, s] of Object.entries(nextSpans)) {
        const r = s ? rangeOfSpan(m, s.start, s.end) : null
        const rect = r?.getClientRects()[0]
        if (rect) nextTops[k] = rect.top - base
      }
    }
    setSpans((old) => (JSON.stringify(old) === JSON.stringify(nextSpans) ? old : nextSpans))
    setTops((old) => (JSON.stringify(old) === JSON.stringify(nextTops) ? old : nextTops))
  }, [version, visible, draft, active, shown, marginOn, narrow, body])

  useEffect(() => () => {
    for (const n of ['np-hl', 'np-cm', 'np-cm-resolved', 'np-cm-active']) paint(n, [])
  }, [])

  useEffect(() => {
    if (!shown) return
    let down = false
    let timer = 0
    const evaluate = () => {
      const root = body()
      const paper = paperRef.current
      const sel = window.getSelection()
      const drop = () => setPop((p) => (p && p.kind !== 'mark' ? null : p))
      if (!root || !paper || !sel || !sel.rangeCount || sel.isCollapsed) return drop()
      const r = sel.getRangeAt(0)
      if (!root.contains(r.commonAncestorContainer)) return drop()
      const rect = r.getBoundingClientRect()
      const pr = paper.getBoundingClientRect()
      const at = { x: rect.left + rect.width / 2 - pr.left, y: rect.top - pr.top }
      const node = r.commonAncestorContainer
      const embed = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.np-embed[data-post]')
      if (embed && root.contains(embed)) {
        const post = embed.dataset.post ?? ''
        return setPop({ kind: 'embed', ...at, post, title: embed.querySelector('.np-embed-title')?.textContent ?? post })
      }
      const m = mapRef.current ?? textMap(root)
      const span = spanOfRange(m, r)
      if (!span) return drop()
      setPop({ kind: 'select', ...at, span, anchor: anchorOfSpan(m, span.start, span.end) })
    }
    const onDown = (e: PointerEvent) => {
      if (popRef.current?.contains(e.target as Node)) return
      down = !!pageRef.current?.contains(e.target as Node)
      if (down) setPop(null)
    }
    const onUp = () => {
      if (!down) return
      down = false
      window.setTimeout(evaluate, 0)
    }
    const onSel = () => {
      if (down) return
      window.clearTimeout(timer)
      timer = window.setTimeout(evaluate, 180)
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('selectionchange', onSel)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('selectionchange', onSel)
    }
  }, [shown, body])

  useEffect(() => {
    if (!undo) return
    const t = window.setTimeout(() => setUndo(null), 10_000)
    return () => window.clearTimeout(t)
  }, [undo])

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await f()
      await reload()
    } catch (e) {
      menuError(e)
    } finally {
      setBusy(false)
    }
  }

  const startDraft = (anchor: KbAnchor) => {
    setDraftAll({ post: id, anchor, text: draft && draft.anchor.quote === anchor.quote ? draft.text : '', to: draft?.to ?? [] })
    setActive('draft')
    setPop(null)
    clearSelection()
  }
  const highlight = (anchor: KbAnchor) => {
    setPop(null)
    clearSelection()
    void act(() => addComment(id, anchor, '', 'highlight', []))
  }
  const removeThread = (c: KbComment) => {
    setPop(null)
    void act(async () => {
      await deleteComment(id, c.id)
      setUndo({ label: c.kind === 'highlight' ? 'Highlight removed' : 'Comment deleted', run: () => restoreComment(id, c.id) })
    })
  }

  useEffect(() => {
    if (!pop) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (e.key === 'Escape') setPop(null)
      else if (pop.kind === 'select' && k === 'h') highlight(pop.anchor)
      else if (pop.kind === 'select' && k === 'c') startDraft(pop.anchor)
      else if (pop.kind === 'mark' && k === 'c') startDraft(pop.comment.anchor)
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const onPageClick = (e: ReactMouseEvent) => {
    if (!shown) return
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed) return
    if ((e.target as HTMLElement).closest('a, button, input, textarea, summary')) return
    const m = mapRef.current
    const pos = m ? posAtPoint(m, e.clientX, e.clientY) : null
    if (pos === null) return setActive(null)
    const inside = (c: KbComment) => !!spans[c.id] && spans[c.id]!.start <= pos && pos < spans[c.id]!.end
    const hit = visible.filter(inside).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'comment' ? -1 : 1))[0]
    if (!hit) return setActive(null)
    if (hit.kind === 'comment') {
      setActive(hit.id)
      if (narrow) marginRef.current?.querySelector(`[data-thread="${hit.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      return
    }
    const pr = paperRef.current!.getBoundingClientRect()
    setPop({ kind: 'mark', x: e.clientX - pr.left, y: e.clientY - pr.top - 8, comment: hit })
  }

  const holdPeek = () => window.clearTimeout(peekTimer.current)
  const dropPeek = () => {
    holdPeek()
    peekTimer.current = window.setTimeout(() => setPeek(null), 250)
  }
  useEffect(() => () => window.clearTimeout(peekTimer.current), [])
  useEffect(() => {
    if (!narrow || !shown) setPeek(null)
  }, [narrow, shown])
  const onPageMove = (e: ReactMouseEvent) => {
    if (!shown || !narrow || e.buttons) return
    const m = mapRef.current
    const pos = m ? posAtPoint(m, e.clientX, e.clientY) : null
    const hit = pos === null ? undefined : visible.find((c) => c.kind === 'comment' && !!spans[c.id] && spans[c.id]!.start <= pos && pos < spans[c.id]!.end)
    if (!hit) return peek && dropPeek()
    holdPeek()
    if (peek?.id === hit.id) return
    const pr = paperRef.current!.getBoundingClientRect()
    setPeek({ id: hit.id, x: Math.min(Math.max(8, e.clientX - pr.left - 40), Math.max(8, pr.width - 368)), y: e.clientY - pr.top + 18 })
  }

  const order = useMemo(() => {
    const ids = threads.map((c) => c.id)
    if (draft) ids.push('draft')
    const key = (k: string) => (spans[k] ? spans[k]!.start : Number.MAX_SAFE_INTEGER)
    return ids.sort((a, b) => key(a) - key(b))
  }, [threads, draft, spans])

  const HEAD = 36
  const ys = useMemo(() => {
    const out: Record<string, number> = {}
    if (narrow) return out
    const h = (k: string) => heights.current.get(k) ?? 80
    const want = (k: string, prev: number) => tops[k] ?? prev
    let y = HEAD
    const placed = order.map((k) => {
      const t = Math.max(HEAD, want(k, y))
      y = Math.max(t, y) + h(k) + GAP
      return t
    })
    const a = active ? order.indexOf(active) : -1
    const pos = order.map(() => 0)
    if (a < 0) {
      let next = HEAD
      order.forEach((k, i) => {
        pos[i] = Math.max(placed[i], next)
        next = pos[i] + h(k) + GAP
      })
    } else {
      pos[a] = Math.max(HEAD, placed[a])
      for (let i = a + 1; i < order.length; i++) pos[i] = Math.max(placed[i], pos[i - 1] + h(order[i - 1]) + GAP)
      for (let i = a - 1; i >= 0; i--) pos[i] = Math.min(placed[i], pos[i + 1] - h(order[i]) - GAP)
      if (pos[0] < HEAD) {
        let next = HEAD
        order.forEach((k, i) => {
          pos[i] = Math.max(pos[i], next)
          next = pos[i] + h(k) + GAP
        })
      }
    }
    order.forEach((k, i) => (out[k] = pos[i]))
    return out
  }, [order, tops, active, narrow, version])
  const marginHeight = order.length ? Math.max(...order.map((k) => (ys[k] ?? 0) + (heights.current.get(k) ?? 80))) + GAP : 0

  const roRef = useRef<ResizeObserver | null>(null)
  if (!roRef.current && typeof ResizeObserver !== 'undefined')
    roRef.current = new ResizeObserver((entries) => {
      let changed = false
      for (const e of entries) {
        const k = (e.target as HTMLElement).dataset.thread
        const h = Math.round((e.target as HTMLElement).offsetHeight)
        if (k && heights.current.get(k) !== h) {
          heights.current.set(k, h)
          changed = true
        }
      }
      if (changed) setHv((v) => v + 1)
    })
  useEffect(() => () => roRef.current?.disconnect(), [])
  const register = useCallback((el: HTMLElement | null) => {
    if (el) roRef.current?.observe(el)
  }, [])

  const onMarginKey = (e: ReactKeyboardEvent) => {
    const t = e.target as HTMLElement
    if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') return
    const i = active ? order.indexOf(active) : -1
    const go = (j: number) => {
      const k = order[Math.max(0, Math.min(order.length - 1, j))]
      if (!k) return
      setActive(k)
      marginRef.current?.querySelector<HTMLElement>(`[data-thread="${k}"]`)?.focus()
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(order.length - 1)
    else if (e.key === 'Escape' && active) setActive(null)
    else return
    e.preventDefault()
  }

  const byId = new Map(visible.map((c) => [c.id, c]))
  const openCount = all.filter((c) => c.kind === 'comment' && !c.resolved).length

  return (
    <div ref={paperRef} className={`np-paper${marginOn ? ' has-margin' : ''}${narrow ? ' is-narrow' : ''}`}>
      <div ref={pageRef} className="np-paper-page notes-page" onClick={onPageClick} onMouseMove={onPageMove} onMouseLeave={() => peek && dropPeek()}>
        {children}
      </div>
      {marginOn && (
        <aside ref={marginRef} className="nc-margin" aria-label="Comments" onKeyDown={onMarginKey} style={{ minHeight: narrow ? undefined : marginHeight } as CSSProperties}>
          <div className="nc-margin-head">
            {comments.error && !comments.value ? (
              <span className="nb-error">
                Can’t load comments: {comments.error}{' '}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reload()}>
                  Retry
                </button>
              </span>
            ) : (
              <>
                <span className="muted">{openCount ? `${openCount} open` : 'No open comments'}</span>
                <button type="button" className="btn btn-ghost btn-sm" aria-pressed={showResolved} disabled={!resolvedCount} title={resolvedCount ? (showResolved ? 'Hide resolved threads' : 'Show resolved threads') : 'No resolved threads'} onClick={() => setShowResolved(!showResolved)}>
                  {showResolved ? 'Hide' : 'Show'} resolved{resolvedCount ? ` (${resolvedCount})` : ''}
                </button>
              </>
            )}
          </div>
          {order.map((k) => {
            const style = narrow ? undefined : ({ transform: `translateY(${ys[k] ?? 0}px)` } as CSSProperties)
            if (k === 'draft' && draft)
              return (
                <DraftCard
                  key="draft"
                  draft={draft}
                  orphan={spans['draft'] === null}
                  style={style}
                  register={register}
                  recips={recips}
                  active={active === 'draft'}
                  onFocus={() => setActive('draft')}
                  change={(d) => setDraftAll(d)}
                  cancel={() => {
                    setDraftAll(null)
                    setActive(null)
                  }}
                  post={async () => {
                    const c = await addComment(id, draft.anchor, draft.text, 'comment', draft.to)
                    setDraftAll(null)
                    await reload()
                    setActive(c.id)
                  }}
                />
              )
            const c = byId.get(k)
            if (!c) return null
            return (
              <Thread
                key={k}
                c={c}
                post={id}
                style={style}
                register={register}
                orphan={spans[k] === null}
                active={active === k}
                recips={recips}
                onActivate={() => setActive(k)}
                act={act}
                remove={() => removeThread(c)}
                setUndo={setUndo}
              />
            )
          })}
        </aside>
      )}
      {peek && shown && narrow && byId.get(peek.id) && (
        <div className="nc-peek" role="dialog" aria-label="Comment on this passage" style={{ left: peek.x, top: peek.y } as CSSProperties} onMouseEnter={holdPeek} onMouseLeave={dropPeek} onKeyDown={(e) => e.key === 'Escape' && setPeek(null)}>
          <Thread c={byId.get(peek.id)!} post={id} register={() => {}} orphan={false} active recips={recips} onActivate={() => setActive(peek.id)} act={act} remove={() => { setPeek(null); removeThread(byId.get(peek.id)!) }} setUndo={setUndo} />
        </div>
      )}
      {pop && shown && (
        <div ref={popRef} className="nc-pop" role="toolbar" aria-label="Annotate the selection" style={{ left: pop.x, top: pop.y } as CSSProperties} onMouseDown={(e) => e.preventDefault()}>
          {pop.kind === 'select' ? (
            <>
              <button type="button" className="nc-pop-btn" disabled={busy} title="Highlight the selection (H)" onClick={() => highlight(pop.anchor)}>
                <span className="nc-swatch" aria-hidden />
                Highlight
              </button>
              <button type="button" className="nc-pop-btn" title="Comment on the selection (C)" onClick={() => startDraft(pop.anchor)}>
                <Icon name="chat" size={13} />
                Comment
              </button>
            </>
          ) : pop.kind === 'mark' ? (
            <>
              <button type="button" className="nc-pop-btn" disabled={busy} title="Remove this highlight (you can undo)" onClick={() => removeThread(pop.comment)}>
                <Icon name="close" size={13} />
                Remove highlight
              </button>
              <button type="button" className="nc-pop-btn" title="Comment on the highlighted text (C)" onClick={() => startDraft(pop.comment.anchor)}>
                <Icon name="chat" size={13} />
                Comment
              </button>
            </>
          ) : (
            <button type="button" className="nc-pop-btn" title={`Comments belong to the post they are on; open ${pop.title} to comment on it`} onClick={() => openPost(pop.post)}>
              Open “{pop.title}” to comment
            </button>
          )}
        </div>
      )}
      {undo && (
        <div className="nc-undo" role="status">
          <span>{undo.label}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              const u = undo
              setUndo(null)
              void act(u.run)
            }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  )
}


export function CommentsToggle({ comments, shown, setShown }: { comments: Polled<KbComment[]>; shown: boolean; setShown: (v: boolean) => void }) {
  const open = (comments.value ?? []).filter((c) => c.kind === 'comment' && !c.resolved).length
  return (
    <button type="button" className={`icon-btn notes-comments-toggle${shown ? ' is-on' : ''}`} aria-pressed={shown} title={`${shown ? 'Hide' : 'Show'} comments and highlights${open ? ` (${open} open)` : ''}; select text in the post to add one`} onClick={() => setShown(!shown)}>
      <Icon name="chat" size={15} />
      {open > 0 && <span className="notes-comments-count">{open}</span>}
    </button>
  )
}
