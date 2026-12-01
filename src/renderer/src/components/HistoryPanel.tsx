import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { AgentAvatar, MyAvatar } from '@/components/AgentAvatar'
import { Icon } from '@/components/icons'
import { useAgentName } from '@/data/inbox'
import { nameHue } from '../../../shared/inbox'
import { usePersistentState } from '@/data/persist'
import { usePolled } from '@/data/polled'
import { useScrollMemory } from '@/data/scroll'
import { entryChat, entryTarget, openEntry } from '@/data/history-open'
import { HISTORY_KIND_KEY, HISTORY_PAGE as PAGE, HISTORY_QUERY_KEY as QUERY_KEY, HISTORY_WHO_KEY, historyKey, loadHistory } from '@/data/history-read'
import type { MenuItem } from '@/data/menu'
import '@/styles/history.css'
import { HISTORY_KINDS, type HistoryEntry, type HistoryFilter, type HistoryKind, type HistoryPage } from '../../../shared/history'

const PICKED_KEY = 'history.picked'

const WHO: { value: HistoryFilter; label: string; about: string }[] = [
  { value: 'user', label: 'User History', about: 'What you did in the window and on your phone' },
  { value: 'agent', label: 'Agent History', about: 'What agents did through app_call and the Neurath tools, each with its name' },
  { value: 'both', label: 'Both', about: 'Yours and the agents’, merged by time' }
]

const VIA: Record<string, string> = { window: 'window', phone: 'phone', browser: 'browser', app_call: 'app_call', mcp: 'tool' }

const TIME = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const times = new Map<string, string>()
const time = (at: string) => {
  let t = times.get(at)
  if (t === undefined) {
    if (times.size > 5000) times.clear()
    t = TIME.format(new Date(at))
    times.set(at, t)
  }
  return t
}
const secs = (ms: number | undefined) => (ms == null ? '–' : ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`)
const day = (at: string) => {
  const d = new Date(at)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
}

function Who({ e }: { e: HistoryEntry }) {
  const known = useAgentName(e.who === 'agent' ? e.chat : null)
  const via = VIA[e.via] ?? e.via
  if (e.who === 'user')
    return (
      <span className="hist-who-tag" title={`You, in the ${via}`}>
        <MyAvatar size={16} fallback={<span className="ag-avatar" style={{ '--ag-hue': nameHue('Owner'), '--ag-size': '16px' } as CSSProperties} aria-hidden>N</span>} />
        <span className="hist-who-name">You</span>
      </span>
    )
  const name = known?.name ?? e.agent ?? 'Agent'
  const agent = known ?? { name, hue: nameHue(name), model: null }
  return (
    <span className="hist-who-tag" title={`${name} via ${via}`}>
      <AgentAvatar agent={agent} size={16} jarvis={name === 'Jarvis'} />
      <span className="hist-who-name">{name}</span>
    </span>
  )
}

export function HistoryArea() {
  const { ref, onScroll } = useScrollMemory('harness:history', true)
  return (
    <div className="area-speed-scroll" ref={ref} onScroll={onScroll}>
      <HistoryPanel />
    </div>
  )
}

export function HistoryPanel() {
  const [who, setWho] = usePersistentState<HistoryFilter>(HISTORY_WHO_KEY, 'both')
  const [kind, setKind] = usePersistentState<HistoryKind | ''>(HISTORY_KIND_KEY, '')
  const [query, setQuery] = usePersistentState(QUERY_KEY, '')
  const [picked, setPicked] = usePersistentState<string | null>(PICKED_KEY, null)
  const [limit, setLimit] = useState(PAGE)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[]; kind?: boolean } | null>(null)
  const kindLabel = HISTORY_KINDS.find((k) => k.kind === kind)?.label ?? 'Every kind'
  const list = useRef<HTMLUListElement>(null)
  const q = query.trim()
  const page = usePolled<HistoryPage>(historyKey(who, kind, q, limit), loadHistory(who, kind, q, limit), 5000)
  const entries = useMemo(() => page.value?.entries ?? [], [page.value])

  useEffect(() => setLimit(PAGE), [who, kind, q])
  useEffect(() => {
    if (!picked) return
    list.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(picked)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [picked])

  const undo = async (e: HistoryEntry) => {
    setBusy(e.id)
    setFailed(null)
    try {
      await window.neurath.call('history.undo', e.id)
      await page.reload()
    } catch (err) {
      setFailed(`${e.what}: ${(err as Error).message}`)
    } finally {
      setBusy(null)
    }
  }
  const [missed, setMissed] = useState<string | null>(null)
  const open = (e: HistoryEntry) => {
    setMissed(null)
    if (entryChat(e)) openEntry(e).catch((err: Error) => setMissed(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
  }
  const undoReason = (e: HistoryEntry): string | null =>
    e.undone ? `Undone at ${time(e.undone)}` : !e.ok ? 'It failed, so there is nothing to undo' : !e.undo ? 'This action can’t be undone from here' : busy ? 'Undoing…' : null
  const itemsFor = (e: HistoryEntry): MenuItem[] => {
    const target = entryTarget(e)
    const reason = undoReason(e)
    return [
      { label: target ?? 'Open the chat', run: () => open(e), disabled: target ? undefined : 'It happened in no chat' },
      ...(e.undo ? [{ label: e.undone ? `${e.undo.label} (undone)` : e.undo.label, run: () => undo(e), disabled: reason ?? undefined }] : []),
      { label: 'Copy', run: () => navigator.clipboard.writeText([time(e.at), e.agent ?? 'You', e.what, e.where, e.preview].filter(Boolean).join(' · ')) },
      { label: e.who === 'agent' ? `Only ${e.agent ?? 'agents'}` : 'Only yours', run: () => (setWho(e.who), setQuery(e.who === 'agent' ? (e.agent ?? '') : '')) }
    ]
  }
  const onContext = (ev: MouseEvent, e: HistoryEntry) => {
    ev.preventDefault()
    setPicked(e.id)
    setMenu({ at: { x: ev.clientX, y: ev.clientY }, items: itemsFor(e) })
  }
  const onKey = (ev: KeyboardEvent) => {
    if (!entries.length) return
    const at = Math.max(0, entries.findIndex((e) => e.id === picked))
    const go = (i: number) => {
      ev.preventDefault()
      setPicked(entries[Math.max(0, Math.min(entries.length - 1, i))].id)
    }
    if (ev.key === 'ArrowDown') go(picked ? at + 1 : 0)
    else if (ev.key === 'ArrowUp') go(at - 1)
    else if (ev.key === 'Home') go(0)
    else if (ev.key === 'End') go(entries.length - 1)
    else if (ev.key === 'Enter' && picked) {
      ev.preventDefault()
      open(entries[at])
    } else if (ev.key === 'z' && (ev.metaKey || ev.ctrlKey) && !ev.shiftKey && picked) {
      const e = entries[at]
      if (!undoReason(e)) {
        ev.preventDefault()
        void undo(e)
      }
    }
  }

  let lastDay = ''
  return (
    <div className="hist" data-testid="history-panel">
      <div className="hist-head">
        <span className="view-switch hist-who" role="tablist" aria-label="Whose history">
          {WHO.map((w) => (
            <button key={w.value} type="button" role="tab" aria-selected={who === w.value} className={who === w.value ? 'is-on' : undefined} title={w.about} onClick={() => setWho(w.value)}>
              {w.label}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="hist-kind"
          aria-haspopup="menu"
          aria-expanded={!!menu?.kind}
          aria-label="Kind of action"
          title="Show only one kind of action"
          onClick={(ev) => {
            const r = ev.currentTarget.getBoundingClientRect()
            setMenu(
              menu?.kind
                ? null
                : {
                    kind: true,
                    at: { x: r.left, y: r.bottom + 4 },
                    items: [{ kind: '' as const, label: 'Every kind' }, ...HISTORY_KINDS].map((k, i) => ({ label: k.label, checked: kind === k.kind, separator: i === 1, run: () => setKind(k.kind) }))
                  }
            )
          }}
        >
          {kindLabel}
          <Icon name="chevronDown" size={12} />
        </button>
        <input
          className="input hist-search"
          type="search"
          placeholder="Filter"
          aria-label="Filter history"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              e.stopPropagation()
              setQuery('')
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              list.current?.focus()
              if (!picked && entries[0]) setPicked(entries[0].id)
            }
          }}
        />
      </div>
      {failed && (
        <p className="hist-note is-error small" role="alert">
          Couldn’t undo {failed}{' '}
          <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setFailed(null)}>
            Dismiss
          </button>
        </p>
      )}
      {missed && (
        <p className="hist-note is-error small" role="alert">
          {missed}{' '}
          <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setMissed(null)}>
            Dismiss
          </button>
        </p>
      )}
      {page.error && !page.value ? (
        <p className="hist-note is-error small">
          Can’t read the history: {/unknown backend method/.test(page.error) ? 'the backend your window runs doesn’t have it yet; it arrives when it restarts on dev.' : page.error}{' '}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void page.reload()}>
            Retry
          </button>
        </p>
      ) : !page.value ? (
        <p className="hist-note muted small">Loading the history…</p>
      ) : !entries.length ? (
        <p className="hist-note muted small">
          {q || kind
            ? 'Nothing matches. Clear the filter or pick every kind.'
            : who === 'agent'
              ? 'No agent has acted through app_call or the Neurath tools yet.'
              : 'Nothing yet. What you do in the window and on your phone shows here as you do it: sends, model changes, chats opened, closed or archived, ticket moves, settings, notes.'}
        </p>
      ) : (
        <ul className="hist-list" role="listbox" aria-label="History, newest first" tabIndex={0} ref={list} onKeyDown={onKey} aria-activedescendant={picked ? `hist-${picked}` : undefined}>
          <li className="hist-cols" role="presentation" aria-hidden>
            <span>Time</span>
            <span>Who</span>
            <span>Action</span>
            <span>Source</span>
            <span className="hist-secs">Took</span>
          </li>
          {entries.map((e) => {
            const d = day(e.at)
            const head = d !== lastDay
            lastDay = d
            const target = entryTarget(e)
            return [
              head && (
                <li key={`d-${e.id}`} className="hist-day" role="presentation">
                  {d}
                </li>
              ),
              <li
                key={e.id}
                id={`hist-${e.id}`}
                data-id={e.id}
                role="option"
                aria-selected={picked === e.id}
                className={`hist-row${picked === e.id ? ' is-picked' : ''}${e.undone ? ' is-undone' : ''}${e.ok ? '' : ' is-failed'}`}
                data-goes={target ? true : undefined}
                title={target ? `${target} (Enter)` : undefined}
                onClick={() => {
                  setPicked(e.id)
                  open(e)
                }}
                onContextMenu={(ev) => onContext(ev, e)}
              >
                <time className="hist-time" dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                  {time(e.at)}
                </time>
                <Who e={e} />
                <span className="hist-what" title={[e.what, e.preview, e.error].filter(Boolean).join('\n')}>
                  <span className="hist-text">{e.what}</span>
                  {e.where && <span className="hist-where"> · {e.where}</span>}
                  {e.preview && <span className="hist-preview muted"> {e.preview}</span>}
                  {!e.ok && <span className="hist-error"> failed{e.error ? `: ${e.error}` : ''}</span>}
                </span>
                <span className="hist-via muted">{VIA[e.via] ?? e.via}</span>
                <span className="hist-secs muted" title={e.durationMs == null ? 'Not timed' : `${e.durationMs} ms`}>
                  {secs(e.durationMs)}
                </span>
              </li>
            ]
          })}
        </ul>
      )}
      {page.value?.more && (
        <button type="button" className="btn btn-ghost btn-sm hist-more" data-action="local" onClick={() => setLimit((n) => n + PAGE)}>
          Load older
        </button>
      )}
      <ContextMenu at={menu?.at ?? null} items={menu?.items ?? []} onClose={() => setMenu(null)} label="History entry" />
    </div>
  )
}
