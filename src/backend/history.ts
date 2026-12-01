import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { tierOf } from '../shared/control'
import { PREVIEW_CHARS, type HistoryCaller, type HistoryEntry, type HistoryKind, type HistoryPage, type HistoryQuery, type HistoryUndo, type HistoryVia, type HistoryWho } from '../shared/history'

type Call = (method: string, args: unknown[]) => Promise<unknown>

interface Deps {
  call: Call
  chatName: (id: string) => string | null
  chatTitle: (id: string) => string | null
  chatRole: (id: string) => string | null
}

let deps: Deps | null = null

export const HISTORY_HOST = process.env.HARNESS_AWAY === '1' ? process.env.HARNESS_AWAY_NAME || 'devbox' : 'mac'

export const historyFile = (): string => join(homedir(), '.neurath', process.env.HARNESS_DEMO === '1' ? 'history-demo.jsonl' : 'history.jsonl')
const syncFile = (): string => join(homedir(), '.neurath', 'history-sync.json')

export function initHistory(d: Deps): void {
  deps = d
}

const SKIP_PREFIXES = ['away.', 'poll.', 'journal.', 'hot.', 'dictation.', 'terminal.', 'phone.', 'history.', 'textInput.', 'boat.', 'workspace.', 'bridge.', 'notify.']
const SKIP = new Set(['inbox.read', 'agent.prewarm', 'attachments.add', 'chats.held', 'ui.next', 'ui.done', 'ui.screenshot', 'agent.liveWait', 'files.reveal', 'cards.dismissed', 'speed.chat', 'tools.local'])
const LOGGED_LEFT_OUT = new Set(['agent.rewind', 'files.write', 'attachments.saveTo'])

export function logged(method: string, args: unknown[]): boolean {
  if (SKIP.has(method) || SKIP_PREFIXES.some((p) => method.startsWith(p))) return false
  const inner = method === 'ui.run' ? String(args[0] ?? '') : method
  if (method === 'ui.run' && (inner === 'ui.state' || inner === 'ui.settings' || inner === 'ui.screenshot' || inner === 'ui.memory')) return false
  const tier = tierOf(inner, method === 'ui.run' && Array.isArray(args[1]) ? (args[1] as unknown[]) : args)
  if (tier === 'read') return false
  if (tier === 'left_out') return LOGGED_LEFT_OUT.has(inner)
  return true
}

const clip = (s: unknown, n = PREVIEW_CHARS): string | undefined => {
  if (typeof s !== 'string') return undefined
  const t = s.replace(/\s+/g, ' ').trim()
  if (!t) return undefined
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v))
const ticketIds = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map((x) => (x && typeof x === 'object' ? str((x as { id?: unknown }).id) : str(x))).filter(Boolean)

interface Described {
  kind: HistoryKind
  what: string
  chat?: string
  preview?: string
}

const humanize = (method: string): string => {
  const [ns, verb = ''] = method.split('.')
  const words = verb.replace(/([A-Z])/g, ' $1').toLowerCase().trim()
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} (${ns})`
}

const modelName = (m: unknown): string => {
  const s = str(m)
  if (!s) return 'its default model'
  const hit = /^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)/.exec(s)
  return hit ? `${hit[1][0].toUpperCase()}${hit[1].slice(1)} ${hit[2]}.${hit[3]}` : s
}

function describe(method: string, args: unknown[]): Described {
  const a = args
  if (method === 'ui.run') {
    const inner = String(a[0] ?? '')
    const ia = Array.isArray(a[1]) ? (a[1] as unknown[]) : []
    const d = describe(inner, ia)
    return { ...d, kind: d.kind === 'other' ? 'window' : d.kind }
  }
  switch (method) {
    case 'agent.send':
      return { kind: 'send', what: 'Sent a message', chat: str(a[3]) || undefined, preview: clip(a[0]) }
    case 'agent.forward':
      return { kind: 'send', what: 'Forwarded a message', chat: str(a[0]) || undefined }
    case 'agent.sendNow':
      return { kind: 'send', what: 'Sent a queued message now', chat: str(a[0]) || undefined }
    case 'agent.retry':
      return { kind: 'send', what: 'Retried a message', chat: str(a[0]) || undefined }
    case 'agent.update':
      return { kind: 'send', what: 'Edited a queued message', chat: str(a[0]) || undefined, preview: clip(a[2] ?? a[1]) }
    case 'agent.remove':
      return { kind: 'send', what: 'Removed a queued message', chat: str(a[0]) || undefined }
    case 'agent.discard':
      return { kind: 'send', what: 'Discarded a failed message', chat: str(a[0]) || undefined }
    case 'ui.retryFailed':
      return { kind: 'send', what: 'Retried every failed message', chat: str(a[0]) || undefined }
    case 'ui.discardFailed':
      return { kind: 'send', what: 'Discarded every failed message', chat: str(a[0]) || undefined }
    case 'channels.send':
      return { kind: 'send', what: 'Posted to a Claude app project', preview: clip(a[1]) }
    case 'agent.newProjectChat':
      return { kind: 'send', what: 'Started a Claude app project chat', preview: clip(a[1]) }
    case 'agent.claudeModel':
    case 'agent.codexModel':
      return { kind: 'model', what: `Model → ${modelName(a[1])}`, chat: str(a[0]) }
    case 'agent.autoCompact':
      return { kind: 'model', what: `Auto-compact window → ${str(a[1]) || 'default'}`, chat: str(a[0]) }
    case 'agent.host':
    case 'agent.home':
      return { kind: 'chat', what: `Moved to ${str(a[1]) || 'this Mac'}`, chat: str(a[0]) }
    case 'agent.renameChat':
      return { kind: 'chat', what: `Renamed to “${clip(a[1], 60) ?? ''}”`, chat: str(a[0]) }
    case 'agent.setRole':
      return { kind: 'chat', what: str(a[1]) ? `Role → ${str(a[1])}` : 'Role cleared', chat: str(a[0]) }
    case 'agent.archiveChat':
      return { kind: 'chat', what: a[1] === false ? 'Unarchived' : 'Archived', chat: str(a[0]) }
    case 'agent.removeOrchestrator':
      return { kind: 'chat', what: 'Removed orchestrator', chat: str(a[0]) }
    case 'agent.openChat':
      return { kind: 'chat', what: 'Opened', chat: str(a[0]) }
    case 'agent.newChat':
    case 'agent.createChat':
    case 'agent.createAgent':
      return { kind: 'chat', what: 'New chat' }
    case 'groups.create':
      return { kind: 'chat', what: 'New group chat' }
    case 'groups.skip':
      return { kind: 'chat', what: 'Skipped a group member’s turn', chat: str(a[0]) }
    case 'agent.forkFrom':
      return { kind: 'chat', what: 'Forked', chat: str(a[0]) }
    case 'agent.rewind':
      return { kind: 'chat', what: 'Rewound', chat: str(a[0]) }
    case 'agent.stop':
      return { kind: 'chat', what: 'Stopped its turn', chat: str(a[0]) }
    case 'agent.closeCard':
      return { kind: 'chat', what: a[1] === true ? 'Stopped and closed' : 'Closed', chat: str(a[0]) }
    case 'cards.dismiss': {
      const ids = Array.isArray(a[0]) ? (a[0] as unknown[]) : [a[0]]
      return { kind: 'chat', what: ids.length === 1 ? 'Closed its card' : `Closed ${ids.length} cards`, chat: ids.length === 1 ? str(ids[0]) : undefined }
    }
    case 'inbox.unread':
      return { kind: 'chat', what: 'Marked unread', chat: str(a[0]) }
    case 'avatars.set':
      return { kind: 'chat', what: a[1] ? 'Changed its icon' : 'Reset its icon', preview: str(a[0]) }
    case 'reactions.toggle': {
      const r = (a[0] ?? {}) as { chat?: string; emoji?: string; text?: string }
      return { kind: 'send', what: `Reacted ${r.emoji ?? ''}`.trim(), chat: r.chat, preview: clip(r.text) }
    }
    case 'coordinator.new':
      return { kind: 'task', what: 'New coordinator' }
    case 'coordinator.close':
      return { kind: 'task', what: 'Closed a task', chat: str(a[1] ?? a[0]) }
    case 'orchestrator.create':
      return { kind: 'task', what: 'New orchestrator', preview: clip((a[0] as { name?: string } | undefined)?.name) }
    case 'coordinator.setSettings':
      return { kind: 'model', what: 'Changed the task chats’ model or limit', preview: clip(JSON.stringify(a[0] ?? {})) }
    case 'tickets.create': {
      const list = Array.isArray(a[1]) ? (a[1] as { title?: string }[]) : null
      if (list) return { kind: 'ticket', what: `${list.length} new ticket${list.length === 1 ? '' : 's'}`, chat: str(a[0]), preview: clip(list.map((t) => t?.title ?? '').join(' · ')) }
      return { kind: 'ticket', what: 'New ticket', chat: str(a[0]), preview: clip((a[1] as { title?: string } | undefined)?.title) }
    }
    case 'tickets.update': {
      const p = (a[2] ?? {}) as { title?: string; note?: string | null; column?: string }
      if (Array.isArray(a[1])) {
        const ids = ticketIds(a[1])
        const col = p.column ?? (a[1] as { column?: string }[]).find((x) => x && typeof x === 'object' && x.column)?.column
        return { kind: 'ticket', what: col ? `${ids.length} tickets → ${col}` : `Edited ${ids.length} tickets`, chat: str(a[0]), preview: clip(ids.join(', ')) }
      }
      return { kind: 'ticket', what: p.column ? `Ticket ${str(a[1])} → ${p.column}` : `Edited ticket ${str(a[1])}`, chat: str(a[0]), preview: clip(p.title ?? p.note ?? undefined) }
    }
    case 'tickets.remove': {
      if (Array.isArray(a[1])) return { kind: 'ticket', what: `Deleted ${a[1].length} ticket${a[1].length === 1 ? '' : 's'}`, chat: str(a[0]), preview: clip(ticketIds(a[1]).join(', ')) }
      return { kind: 'ticket', what: `Deleted ticket ${str(a[1])}`, chat: str(a[0]) }
    }
    case 'tickets.restore':
      return { kind: 'ticket', what: 'Brought tickets back', chat: str(a[0]), preview: clip(ticketIds(a[1]).join(', ')) }
    case 'settings.set':
      return { kind: 'setting', what: `Settings: ${Object.entries((a[0] ?? {}) as Record<string, unknown>).map(([k, v]) => `${k} → ${str(v)}`).join(', ')}` }
    case 'settings.setClaudeBilling':
      return { kind: 'setting', what: 'Changed API billing' }
    case 'speed.setAuto':
    case 'speed.setAct':
    case 'speed.setLoop':
      return { kind: 'setting', what: `${method.replace('speed.set', 'Speed ')} → ${str(a[0])}` }
    case 'ui.set':
      return { kind: 'setting', what: `${str(a[0])} → ${a[1] === null ? 'default' : clip(str(a[1]), 60)}` }
    case 'ui.theme':
      return { kind: 'setting', what: `Theme → ${str(a[0])}` }
    case 'agents.setNotes':
      return { kind: 'note', what: `Edited ${str(a[1])} in the profile`, chat: str(a[0]), preview: clip(a[2]) }
    case 'agents.restoreNotes':
      return { kind: 'note', what: `Restored ${str(a[1])} in the profile`, chat: str(a[0]) }
    case 'kb.write':
      return { kind: 'note', what: `Edited note ${str(a[0])}`, preview: clip(a[3]) }
    case 'kb.writeData':
      return { kind: 'note', what: `Changed data of note ${str(a[0])}` }
    case 'kb.remove':
      return { kind: 'note', what: `Deleted note ${str(a[0])}` }
    case 'kb.revert':
      return { kind: 'note', what: `Reverted note ${str(a[0])} to ${str(a[1]).slice(0, 8)}` }
    case 'kb.import':
      return { kind: 'note', what: 'Imported notes' }
    case 'projects.set':
      return { kind: 'setting', what: `Project ${str(a[0])}: ${Object.keys((a[1] ?? {}) as object).join(', ') || 'changed'}` }
    case 'projects.resolve':
      return { kind: 'approval', what: 'Resolved a decision', preview: clip(str(a[1] ?? a[0])) }
    case 'ui.openChat':
    case 'ui.openInPane':
    case 'ui.openBeside':
    case 'ui.openAgent':
    case 'ui.popOut':
      return { kind: 'chat', what: 'Opened', chat: str(a[0]) || undefined }
    case 'ui.closePane':
      return { kind: 'chat', what: 'Closed the side pane' }
    case 'ui.openScreen':
      return { kind: 'window', what: `Opened ${str(a[0])}` }
    case 'ui.pinAgent':
      return { kind: 'window', what: a[1] ? 'Pinned' : 'Unpinned', preview: str(a[0]) }
    case 'ui.moveToGroup':
      return { kind: 'window', what: a[1] ? `Moved to group ${str(a[1])}` : 'Moved back under its owner', preview: str(a[0]) }
  }
  if (method.startsWith('ui.')) return { kind: 'window', what: humanize(method) }
  if (/^(preview|skypilot|venture|research|speed)\./.test(method)) return { kind: 'other', what: humanize(method) }
  return { kind: 'other', what: humanize(method) }
}

interface UndoRule {
  before?: (a: unknown[]) => Promise<unknown>
  undo: (a: unknown[], before: unknown, value: unknown) => HistoryUndo | null
}

const call = (m: string, a: unknown[]): Promise<unknown> => (deps ? deps.call(m, a) : Promise.reject(new Error('history not ready')))

const UNDO: Record<string, UndoRule> = {
  'agent.claudeModel': {
    before: async (a) => ((await call('agent.claudeOptions', [a[0]])) as { model?: string }).model ?? '',
    undo: (a, b) => ({ method: 'agent.claudeModel', args: [a[0], b ?? ''], label: `Back to ${modelName(b)}` })
  },
  'agent.codexModel': {
    before: async (a) => ((await call('agent.codexOptions', [a[0]])) as { model?: string }).model ?? '',
    undo: (a, b) => ({ method: 'agent.codexModel', args: [a[0], b ?? ''], label: `Back to ${str(b) || 'the default'}` })
  },
  'agent.renameChat': {
    before: async (a) => deps?.chatTitle(String(a[0])) ?? null,
    undo: (a, b) => (typeof b === 'string' && b ? { method: 'agent.renameChat', args: [a[0], b], label: `Rename back to “${clip(b, 40)}”` } : null)
  },
  'agent.setRole': {
    before: async (a) => deps?.chatRole(String(a[0])) ?? '',
    undo: (a, b) => ({ method: 'agent.setRole', args: [a[0], b ?? ''], label: b ? `Role back to ${str(b)}` : 'Clear the role' })
  },
  'agent.removeOrchestrator': { undo: (a) => ({ method: 'agent.archiveChat', args: [a[0], false], label: 'Unarchive' }) },
  'agent.archiveChat': { undo: (a) => ({ method: 'agent.archiveChat', args: [a[0], a[1] === false], label: a[1] === false ? 'Archive again' : 'Unarchive' }) },
  'reactions.toggle': { undo: (a) => ({ method: 'reactions.toggle', args: [a[0]], label: 'Toggle the reaction back' }) },
  'inbox.unread': { undo: (a) => ({ method: 'inbox.read', args: [a[0]], label: 'Mark read' }) },
  'tickets.update': {
    before: async (a) => {
      const list = (await call('tickets.list', [a[0]])) as { id: string; title: string; note: string | null; column: string }[]
      if (Array.isArray(a[1])) {
        const ids = new Set(ticketIds(a[1]))
        return list.filter((t) => ids.has(t.id))
      }
      return list.find((t) => t.id === a[1]) ?? null
    },
    undo: (a, b) => {
      if (!b) return null
      if (Array.isArray(b)) {
        const shared = (a[2] ?? {}) as object
        const back = (b as Record<string, unknown>[]).map((prev) => {
          const own = (a[1] as unknown[]).find((x) => x && typeof x === 'object' && (x as { id?: string }).id === prev.id) as object | undefined
          const keys = [...new Set([...Object.keys(shared), ...Object.keys(own ?? {})])].filter((k) => k !== 'id' && k in prev)
          return { id: prev.id, ...Object.fromEntries(keys.map((k) => [k, prev[k]])) }
        })
        if (!back.length || back.every((x) => Object.keys(x).length < 2)) return null
        return { method: 'tickets.update', args: [a[0], back], label: back.length === 1 ? 'Restore the ticket' : `Put ${back.length} tickets back` }
      }
      const prev = b as Record<string, unknown>
      const patch = Object.fromEntries(Object.keys((a[2] ?? {}) as object).filter((k) => k in prev).map((k) => [k, prev[k]]))
      if (!Object.keys(patch).length) return null
      return { method: 'tickets.update', args: [a[0], a[1], patch], label: 'column' in patch ? `Back to ${str(patch.column)}` : 'Restore the ticket' }
    }
  },
  'tickets.remove': {
    undo: (a, _b, value) => {
      const ids = ticketIds((value as { removed?: unknown } | undefined)?.removed ?? [])
      return ids.length ? { method: 'tickets.restore', args: [a[0], ids], label: ids.length === 1 ? 'Bring the ticket back' : `Bring ${ids.length} tickets back` } : null
    }
  },
  'settings.set': {
    before: async () => call('settings.get', []),
    undo: (a, b) => {
      if (!b) return null
      const prev = b as Record<string, unknown>
      const patch = Object.fromEntries(Object.keys((a[0] ?? {}) as object).map((k) => [k, prev[k]]))
      return { method: 'settings.set', args: [patch], label: 'Restore the settings' }
    }
  },
  'agents.setNotes': {
    before: async (a) => {
      const n = (await call('agents.notes', [a[0]])) as { history?: { section: string; at: string }[] }
      return n.history?.find((e) => e.section === a[1])?.at ?? null
    },
    undo: (a, b) => (typeof b === 'string' ? { method: 'agents.restoreNotes', args: [a[0], a[1], b], label: `Restore the earlier ${str(a[1])}` } : { method: 'agents.setNotes', args: [a[0], a[1], '', 'Owner'], label: `Clear ${str(a[1])}` })
  },
  'kb.write': {
    before: async (a) => (((await call('kb.history', [a[0], 1])) as { sha: string }[])[0]?.sha ?? null),
    undo: (a, b) => (typeof b === 'string' ? { method: 'kb.revert', args: [a[0], b, 'Owner', 'Undone from History'], label: 'Revert the note' } : { method: 'kb.remove', args: [a[0], 'Owner', 'Undone from History'], label: 'Remove the new note' })
  },
  'kb.remove': {
    before: async (a) => (((await call('kb.history', [a[0], 1])) as { sha: string }[])[0]?.sha ?? null),
    undo: (a, b) => (typeof b === 'string' ? { method: 'kb.revert', args: [a[0], b, 'Owner', 'Undone from History'], label: 'Bring the note back' } : null)
  },
  'ui.run': {
    undo: (a) => {
      const inner = String(a[0] ?? '')
      const ia = Array.isArray(a[1]) ? [...(a[1] as unknown[])] : []
      const flip = (i: number, label: string): HistoryUndo => {
        ia[i] = !ia[i]
        return { method: 'ui.run', args: [inner, ia], label }
      }
      if (inner === 'ui.pinAgent') return flip(1, ia[1] ? 'Unpin' : 'Pin again')
      if (inner === 'ui.foldGroup') return flip(1, ia[1] ? 'Open the group' : 'Fold the group')
      if (inner === 'ui.showGrid') return flip(0, ia[0] ? 'Hide the cards' : 'Show the cards')
      if (inner === 'ui.sidebar') return flip(0, ia[0] ? 'Expand the sidebar' : 'Collapse the sidebar')
      return null
    }
  }
}

function caller(c: HistoryCaller | undefined): { who: HistoryWho; via: HistoryVia; agent?: string; chat?: string } {
  if (c?.agent) return { who: 'agent', via: 'app_call', chat: c.agent, agent: deps?.chatName(c.agent) ?? c.agent.slice(0, 8) }
  if (!c || c.client === 'window') return { who: 'user', via: 'window' }
  if (c.client === 'phone') return { who: 'user', via: 'phone' }
  if (c.client === 'headless') return { who: 'agent', via: 'browser', agent: 'a headless browser' }
  if (c.client === 'browser') return { who: 'user', via: 'browser' }
  return { who: 'agent', via: 'browser', agent: 'a script without a chat id' }
}

let cache: { size: number; mtime: number; entries: HistoryEntry[] } | null = null

function append(lines: string[]): void {
  if (!lines.length) return
  const f = historyFile()
  if (!existsSync(dirname(f))) mkdirSync(dirname(f), { recursive: true })
  appendFileSync(f, lines.map((l) => l + '\n').join(''), { mode: 0o600 })
}

function write(e: HistoryEntry): void {
  try {
    append([JSON.stringify(e)])
  } catch (err) {
    console.error('history:', err)
  }
}

interface Mark {
  mark: 'undone'
  of: string
  at: string
  host: string
  id: string
}

function readAll(): HistoryEntry[] {
  const f = historyFile()
  let st
  try {
    st = statSync(f)
  } catch {
    return []
  }
  if (cache && cache.size === st.size && cache.mtime === st.mtimeMs) return cache.entries
  const byId = new Map<string, HistoryEntry>()
  const marks: Mark[] = []
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue
    try {
      const v = JSON.parse(line) as HistoryEntry | Mark
      if ('mark' in v) marks.push(v)
      else byId.set(v.id, v)
    } catch {
      continue
    }
  }
  for (const m of marks) {
    const e = byId.get(m.of)
    if (e) e.undone = m.at
  }
  const entries = [...byId.values()].sort((a, b) => b.at.localeCompare(a.at))
  cache = { size: st.size, mtime: st.mtimeMs, entries }
  return entries
}

export async function recorded<T>(method: string, args: unknown[], who: HistoryCaller | undefined, run: () => Promise<T>): Promise<T> {
  if (!deps || process.env.HARNESS_DEMO === '1' || who?.client === 'relay' || !logged(method, args)) return run()
  const rule = UNDO[method]
  let before: unknown
  if (rule?.before)
    try {
      before = await rule.before(args)
    } catch {
      before = undefined
    }
  const d = describe(method, method === 'settings.setClaudeBilling' ? [] : args)
  const c = caller(who)
  const where = d.chat ? (deps.chatName(d.chat) ?? deps.chatTitle(d.chat) ?? d.chat.slice(0, 8)) : undefined
  const base: HistoryEntry = { id: randomUUID(), at: new Date().toISOString(), ...c, host: HISTORY_HOST, method: method === 'ui.run' ? String(args[0] ?? method) : method, kind: d.kind, what: d.what, ...(where ? { where, whereChat: d.chat } : {}), ...(d.preview ? { preview: d.preview } : {}), ok: true }
  const t0 = performance.now()
  try {
    const value = await run()
    const durationMs = Math.round(performance.now() - t0)
    let undo: HistoryUndo | null = null
    try {
      undo = rule ? rule.undo(args, before, value) : null
    } catch {
      undo = null
    }
    write({ ...base, durationMs, ...(undo ? { undo } : {}) })
    return value
  } catch (e) {
    write({ ...base, durationMs: Math.round(performance.now() - t0), ok: false, error: (e as Error).message.slice(0, 200) })
    throw e
  }
}

export function addFromWindow(input: unknown, who: HistoryCaller | undefined): { id: string } {
  const i = (input ?? {}) as Partial<HistoryEntry>
  if (typeof i.what !== 'string' || !i.what.trim()) throw new Error('history.add needs what')
  const c = caller(who)
  const undo = i.undo && typeof i.undo.method === 'string' && Array.isArray(i.undo.args) && typeof i.undo.label === 'string' ? i.undo : undefined
  const e: HistoryEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    ...c,
    host: HISTORY_HOST,
    method: typeof i.method === 'string' ? i.method : 'window',
    kind: (i.kind as HistoryKind) ?? 'window',
    what: i.what.slice(0, 200),
    ...(typeof i.where === 'string' ? { where: i.where.slice(0, 80) } : {}),
    ...(typeof i.whereChat === 'string' ? { whereChat: i.whereChat } : {}),
    ...(typeof i.preview === 'string' ? { preview: clip(i.preview) } : {}),
    ...(undo ? { undo } : {}),
    ...(typeof i.durationMs === 'number' && Number.isFinite(i.durationMs) && i.durationMs >= 0 ? { durationMs: Math.round(i.durationMs) } : {}),
    ok: true
  }
  write(e)
  return { id: e.id }
}

export function recordTool(input: { chat: string; agent: string; tool: string; args: Record<string, unknown>; ok: boolean; error?: string; ms?: number; board?: string; out?: unknown }): void {
  if (process.env.HARNESS_DEMO === '1') return
  const a = input.args
  const s = (k: string) => (typeof a[k] === 'string' ? (a[k] as string) : undefined)
  const kinds: Record<string, [HistoryKind, string]> = {
    start_task: ['task', `Started task “${clip(s('title'), 60) ?? ''}”${s('model') ? ` on ${modelName(s('model'))}` : ''}`],
    send_to_task: ['send', `Sent to a task${s('model') ? `, model → ${modelName(s('model'))}` : ''}`],
    close_task: ['task', 'Closed a task'],
    send_to_orchestrator: ['send', `Sent to ${s('orchestrator') ?? 'an orchestrator'}`],
    send_to_chat: ['send', 'Sent to a chat'],
    message_agent: ['send', `Messaged ${s('agent') ?? 'an agent'}`],
    message_jarvis: ['send', 'Messaged Jarvis'],
    message_user: ['send', 'Messaged Owner'],
    forward_message: ['send', 'Forwarded a message'],
    push_to_phone: ['send', 'Pushed to the phone'],
    create_ticket: ['ticket', Array.isArray(a.tickets) && a.tickets.length ? `${a.tickets.length} new tickets` : 'New ticket'],
    update_ticket: ['ticket', `Edited ticket ${s('ticket') ?? ''}`.trim()],
    move_ticket: ['ticket', Array.isArray(a.tickets) && a.tickets.length ? `${a.tickets.length} tickets → ${s('column') ?? ''}` : `Ticket ${s('ticket') ?? ''} → ${s('column') ?? ''}`.trim()],
    remove_tickets: ['ticket', `Removed ${ticketIds((input.out as { removed?: unknown } | undefined)?.removed ?? []).length} tickets`],
    dismiss_cards: ['chat', 'Closed cards'],
    kb_write: ['note', `Edited note ${s('id') ?? ''}`.trim()],
    kb_write_data: ['note', `Changed data of note ${s('id') ?? ''}`.trim()],
    agent_profile_write: ['note', `Edited ${s('section') ?? 'a'} profile section`],
    remember: ['note', 'Jarvis kept a note'],
    forget: ['note', 'Jarvis dropped a note']
  }
  const [kind, what] = kinds[input.tool] ?? ['other', input.tool]
  const preview = clip(s('message') ?? s('brief') ?? s('text') ?? s('title') ?? s('reason') ?? s('note'))
  const where = s('task') ?? s('agent') ?? s('orchestrator') ?? s('chat') ?? s('ticket')
  const removed = input.tool === 'remove_tickets' && input.ok && input.board ? ticketIds((input.out as { removed?: unknown } | undefined)?.removed ?? []) : []
  const undo: HistoryUndo | undefined = removed.length ? { method: 'tickets.restore', args: [input.board, removed], label: removed.length === 1 ? 'Bring the ticket back' : `Bring ${removed.length} tickets back` } : undefined
  write({ id: randomUUID(), at: new Date().toISOString(), who: 'agent', via: 'mcp', agent: input.agent, chat: input.chat, host: HISTORY_HOST, method: input.tool, kind, what, ...(where ? { where: where.slice(0, 60) } : {}), ...(preview ? { preview } : {}), ...(undo ? { undo } : {}), ok: input.ok, ...(input.error ? { error: input.error.slice(0, 200) } : {}), ...(typeof input.ms === 'number' ? { durationMs: Math.round(input.ms) } : {}) })
}

const KB_NEAR_MS = 15 * 60_000
let kbWrites: { entries: HistoryEntry[]; byPost: Map<string, HistoryEntry[]> } | null = null

export function kbWriteChat(id: string, agent: string, at: string): string | null {
  const entries = readAll()
  if (kbWrites?.entries !== entries) {
    const byPost = new Map<string, HistoryEntry[]>()
    for (const e of entries) {
      if (!e.ok || !e.chat || e.undoOf || (e.method !== 'kb_write' && e.method !== 'kb.write')) continue
      const post = /^Edited note (\S+)$/.exec(e.what)?.[1]
      if (post) byPost.set(post, [...(byPost.get(post) ?? []), e])
    }
    kbWrites = { entries, byPost }
  }
  const t = Date.parse(at)
  let best: { chat: string; d: number } | null = null
  for (const e of kbWrites.byPost.get(id) ?? []) {
    if (e.agent && e.agent.toLowerCase() !== agent.toLowerCase()) continue
    const d = Math.abs(Date.parse(e.at) - t)
    if (d <= KB_NEAR_MS && (!best || d < best.d)) best = { chat: e.chat!, d }
  }
  return best?.chat ?? null
}

export const HISTORY_TOOL = {
  name: 'read_history',
  description:
    'What Owner did in Neurath’s window and on his phone (sends, model changes, opening, closing and archiving chats, ticket moves, settings, approvals, note and profile edits), and what agents did through app_call and the Neurath tools, each with its agent’s name: newest first, as his History panel shows it. Message texts are previews only.',
  inputSchema: {
    type: 'object',
    properties: {
      who: { type: 'string', enum: ['user', 'agent', 'both'], description: 'user: his own actions; agent: agents’ actions; both (the default): merged by time' },
      kind: { type: 'string', enum: ['send', 'model', 'chat', 'task', 'ticket', 'setting', 'note', 'approval', 'window', 'other'] },
      query: { type: 'string', description: 'Only entries whose text, place, agent or method contains this' },
      before: { type: 'string', description: 'An ISO time: only entries before it, for the next page' },
      limit: { type: 'number', description: 'How many (default 50, at most 500)' }
    }
  }
}

const READ_TOOLS =/^(list_|read_|search_|kb_(read|list|search|history)|agent_profile_read|app_methods|app_call|log_work|note|ticket_|get_)/

export const historyTool = (name: string): boolean => !READ_TOOLS.test(name)

export function readHistory(query: unknown): HistoryPage {
  const q = (query ?? {}) as HistoryQuery
  const who = q.who === 'user' || q.who === 'agent' ? q.who : null
  const text = typeof q.q === 'string' ? q.q.trim().toLowerCase() : ''
  const limit = Math.max(1, Math.min(Number(q.limit) || 50, 500))
  const all = readAll()
  const hosts = [...new Set(all.map((e) => e.host))]
  const hit = all.filter(
    (e) =>
      (!who || e.who === who) &&
      (!q.kind || e.kind === q.kind) &&
      (!q.before || e.at < q.before) &&
      (!text || [e.what, e.where, e.preview, e.agent, e.method].some((x) => x?.toLowerCase().includes(text)))
  )
  return { entries: hit.slice(0, limit), more: hit.length > limit, hosts }
}

export async function undoEntry(id: unknown): Promise<HistoryEntry> {
  const e = readAll().find((x) => x.id === id)
  if (!e) throw new Error('No such history entry')
  if (!e.undo) throw new Error('That action can’t be undone from here')
  if (e.undone) throw new Error('Already undone')
  const inner = e.undo.method === 'ui.run' ? String(e.undo.args[0] ?? '') : e.undo.method
  if (tierOf(inner, e.undo.method === 'ui.run' ? ((e.undo.args[1] as unknown[]) ?? []) : e.undo.args) !== 'act') throw new Error('Its undo isn’t a routine action, so it isn’t run from History')
  await call(e.undo.method, e.undo.args)
  const at = new Date().toISOString()
  try {
    append([JSON.stringify({ mark: 'undone', of: e.id, at, host: HISTORY_HOST, id: randomUUID() } satisfies Mark)])
  } catch (err) {
    console.error('history:', err)
  }
  return { ...e, undone: at }
}

function linesFrom(offset: number): { lines: string[]; offset: number } {
  const f = historyFile()
  let size = 0
  try {
    size = statSync(f).size
  } catch {
    return { lines: [], offset: 0 }
  }
  const from = offset > size ? 0 : Math.max(0, offset)
  if (from === size) return { lines: [], offset: size }
  const fd = openSync(f, 'r')
  try {
    const buf = Buffer.alloc(size - from)
    readSync(fd, buf, 0, buf.length, from)
    const text = buf.toString('utf8')
    const end = text.lastIndexOf('\n')
    if (end < 0) return { lines: [], offset: from }
    return { lines: text.slice(0, end).split('\n').filter(Boolean), offset: from + Buffer.byteLength(text.slice(0, end + 1)) }
  } finally {
    closeSync(fd)
  }
}

const own = (line: string): boolean => {
  try {
    return (JSON.parse(line) as { host?: string }).host === HISTORY_HOST
  } catch {
    return false
  }
}

export function historySince(offset: unknown): { lines: string[]; offset: number; host: string } {
  const r = linesFrom(Number(offset) || 0)
  return { lines: r.lines.filter(own), offset: r.offset, host: HISTORY_HOST }
}

export function historyCopy(lines: unknown): { added: number } {
  if (!Array.isArray(lines)) throw new Error('history.copy takes lines')
  const have = new Set<string>()
  for (const line of readFileSync(existsSync(historyFile()) ? historyFile() : '/dev/null', 'utf8').split('\n')) {
    const id = /"id":"([^"]+)"/.exec(line)?.[1]
    if (id) have.add(id)
  }
  const add = (lines as unknown[]).filter((l): l is string => typeof l === 'string' && l.length < 20_000).filter((l) => {
    try {
      const v = JSON.parse(l) as { id?: string }
      return !!v.id && !have.has(v.id)
    } catch {
      return false
    }
  })
  append(add)
  return { added: add.length }
}

interface Cursor {
  pull: number
  push: number
}

function readCursor(): Cursor {
  try {
    const c = JSON.parse(readFileSync(syncFile(), 'utf8')) as Partial<Cursor>
    return { pull: Number(c.pull) || 0, push: Number(c.push) || 0 }
  } catch {
    return { pull: 0, push: 0 }
  }
}

let syncing: Promise<void> | null = null
let lastSync = 0

export function syncHistory(awayCall: (method: string, args: unknown[], timeout?: number) => Promise<unknown>): Promise<void> {
  return (syncing ??= (async () => {
    const c = readCursor()
    const theirs = (await awayCall('history.since', [c.pull], 20_000)) as { lines: string[]; offset: number }
    if (theirs.lines.length) historyCopy(theirs.lines)
    c.pull = theirs.offset
    const mine = linesFrom(c.push)
    const send = mine.lines.filter(own)
    if (send.length) await awayCall('history.copy', [send], 20_000)
    c.push = mine.offset
    writeFileSync(syncFile(), JSON.stringify(c))
    lastSync = Date.now()
  })()
    .catch((e) => console.error('history sync:', (e as Error).message))
    .finally(() => (syncing = null)))
}

export const syncedAgo = (): number => Date.now() - lastSync
