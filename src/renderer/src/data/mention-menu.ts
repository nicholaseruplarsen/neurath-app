import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { usePolled } from '@/data/polled'
import { lifeSearch } from '@/data/life'
import { lifeItemBlock, type LifeHit } from '../../../shared/life'
import { agentMentionText, matchAgents, matchFiles, mentionQuery } from '@/data/mentions'
import { useInbox } from '@/data/inbox'
import { lastCommandBlock, lastCommandLine, screenBlock, selectionBlock, terminalSelection } from '@/data/local-terminal'

export interface TerminalMention {
  key: string
  name: string
  hint: string
  block: () => string | null
}

export function useMentionMenu(draft: string, setDraft: (d: string) => void, box: RefObject<HTMLTextAreaElement | null>) {
  const [caret, setCaret] = useState(draft.length)
  const tweetQ = tweetQuery(draft, Math.min(caret, draft.length))
  const mention = tweetQ ? null : mentionQuery(draft, Math.min(caret, draft.length))
  const [dismissed, setDismissed] = useState<string | null>(null)
  const open = ((mention !== null && mention.query.length > 0) || tweetQ !== null) && dismissed !== draft
  const tweets = useTweetHits(open ? (tweetQ?.query ?? null) : null)
  const { value: files } = usePolled('repo.files', () => window.neurath.call<string[]>('repo.files'), 30_000)
  const q = mention?.query.toLowerCase() ?? ''
  const terminal: TerminalMention[] =
    open && q.length >= 2 && 'terminal'.startsWith(q)
      ? [
          ...(terminalSelection().trim() ? [{ key: 'terminal:selection', name: '@terminal selection', hint: `${terminalSelection().trim().split('\n').length} lines selected`, block: selectionBlock }] : []),
          ...(lastCommandLine() !== null ? [{ key: 'terminal:last', name: '@terminal last command', hint: lastCommandLine() || 'and its output', block: lastCommandBlock }] : []),
          ...(screenBlock() ? [{ key: 'terminal:screen', name: '@terminal screen', hint: 'what the terminal shows now', block: screenBlock }] : [])
        ]
      : []
  const inbox = useInbox()
  const agents = open && inbox ? matchAgents(inbox.rows, mention!.query) : []
  const tweetHelp = open && mention !== null && /^x$/i.test(mention.query)
  const matches = tweetQ
    ? tweets.map((t) => `tweet:${t.uid}`)
    : [...(tweetHelp ? [TWEET_HELP] : []), ...agents.map((a) => `agent:${a.id}`), ...terminal.map((t) => t.key), ...(open && files && mention ? matchFiles(files, mention.query) : [])]
  const [selected, setSelected] = useState(0)
  useEffect(() => setSelected(0), [mention?.query, tweetQ?.query])
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.querySelector(`[data-i="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const track = () => setCaret(box.current?.selectionStart ?? draft.length)

  const pending = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (pending.current === null || !box.current) return
    box.current.setSelectionRange(pending.current, pending.current)
    pending.current = null
  }, [draft, box])

  const complete = (path: string) => {
    if (tweetQ) {
      const hit = tweets.find((t) => `tweet:${t.uid}` === path)
      if (!hit) return
      const before = draft.slice(0, tweetQ.start)
      const text = `${before && !before.endsWith('\n') ? '\n' : ''}${lifeItemBlock(hit)}\n`
      pending.current = tweetQ.start + text.length
      setCaret(pending.current)
      setDraft(`${before}${text}${draft.slice(Math.min(caret, draft.length))}`)
      return
    }
    if (!mention) return
    if (path === TWEET_HELP) {
      const end = mention.start + 1 + mention.query.length
      pending.current = mention.start + 3
      setCaret(pending.current)
      setDraft(`${draft.slice(0, mention.start)}@x:${draft.slice(end)}`)
      return
    }
    const end = mention.start + 1 + mention.query.length
    const agent = agents.find((a) => `agent:${a.id}` === path)
    if (agent) {
      const text = `${agentMentionText(agent)} `
      pending.current = mention.start + text.length
      setCaret(pending.current)
      setDraft(`${draft.slice(0, mention.start)}${text}${draft.slice(end)}`)
      return
    }
    const term = terminal.find((t) => t.key === path)
    if (term) {
      const block = term.block() ?? ''
      const before = draft.slice(0, mention.start)
      const text = `${before && !before.endsWith('\n') ? '\n' : ''}${block}\n`
      pending.current = mention.start + text.length
      setCaret(pending.current)
      setDraft(`${before}${text}${draft.slice(end)}`)
      return
    }
    const at = mention.start + path.length + 2
    pending.current = at
    setCaret(at)
    setDraft(`${draft.slice(0, mention.start)}@${path} ${draft.slice(end)}`)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (open && tweetQ && !matches.length && e.key === 'Escape') {
      e.preventDefault()
      setDismissed(draft)
      return true
    }
    if (!open || !matches.length || e.nativeEvent.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((s) => (s + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
      return true
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      complete(matches[selected])
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setDismissed(draft)
      return true
    }
    return false
  }

  return { shown: open && (matches.length > 0 || tweetQ !== null), matches, agents, terminal, tweets, tweetQuery: tweetQ?.query ?? null, selected, setSelected, complete, list, onKey, track }
}

export const TWEET_HELP = 'tweet:help'

export function tweetQuery(draft: string, caret: number): { query: string; start: number } | null {
  const m = draft.slice(0, caret).match(/(^|\s)@x:([^\n@]*)$/)
  return m ? { query: m[2], start: caret - m[2].length - 3 } : null
}

function useTweetHits(query: string | null): LifeHit[] {
  const [hits, setHits] = useState<LifeHit[]>([])
  useEffect(() => {
    const q = query?.trim() ?? ''
    if (q.length < 2) {
      setHits([])
      return
    }
    let live = true
    const t = setTimeout(() => {
      lifeSearch(q, 8).then(
        (h) => live && setHits(h),
        () => live && setHits([])
      )
    }, 120)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [query])
  return hits
}

export type MentionMenuState = ReturnType<typeof useMentionMenu>
