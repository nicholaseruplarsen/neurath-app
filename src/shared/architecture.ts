import { mergeTraces, type SendHop, type SendTraceLine } from './send-trace'
import type { SpanKind } from './trace'
import type { LinkOutage, LinkStat } from './speed-measure'

export type ArchNodeId =
  | 'you'
  | 'window'
  | 'mac'
  | 'devbox'
  | 'runner'
  | 'claude'
  | 'model'
  | 'tools'
  | 'acp'
  | 'mcp'
  | 'board'
  | 'kb'
  | 'github'
  | 'compute'
  | 'r2'
  | 'trace'
  | 'mirror'
  | 'phone'
  | 'cloudflare'
  | 'phonesrv'
  | 'push'

export interface ArchNode {
  id: ArchNodeId
  label: string
  sub: string
  x: number
  y: number
  about: string
  lives: string
}

export type Measure =
  | { kind: 'send'; from: SendHop[]; to: SendHop[]; about: string }
  | { kind: 'span'; span: SpanKind; names?: string[]; not?: string[]; host?: string; about: string }
  | { kind: 'link'; path: string; about: string }
  | { kind: 'phone'; field: 'ttfb' | 'usable'; about: string }

export interface Known {
  what: string
  p50?: number
  p90?: number
  text?: string
  date: string
  source: string
}

export interface ArchEdge {
  id: string
  from: ArchNodeId
  to: ArchNodeId
  label: string
  bend?: number
  onSendPath?: boolean
  limiting?: string
  outside?: string
  felt?: string
  measures: Measure[]
  known?: Known[]
  why?: string
}

export const ARCH_W = 1880
export const ARCH_H = 900
export const NODE_W = 172
export const NODE_H = 62

export const ARCH_NODES: ArchNode[] = [
  { id: 'you', label: 'You', sub: 'keys, scroll, clicks', x: 110, y: 90, about: 'Owner at the Mac: every key, scroll and click the window answers.', lives: 'the Mac' },
  { id: 'mirror', label: 'Live mirror', sub: 'merges and saves → dev', x: 440, y: 90, about: 'The dev checkout follows origin/dev, and task saves under src/ are mirrored into it, so both show in the window.', lives: 'the dev checkout; scripts/live' },
  { id: 'trace', label: 'Trace store', sub: 'spans, both hosts', x: 770, y: 90, about: 'Every backend call, process, fetch, send hop, turn and tool call as a span, in day files kept 7 days. Most numbers here come from it.', lives: '~/.neurath/traces/<host>/<day>.trc and .idx' },
  { id: 'github', label: 'GitHub', sub: 'PRs; CI on devbox runners', x: 1100, y: 90, about: 'Code and PRs. Ship pushes here; CI runs on self-hosted runners on devbox; the backends read PRs and checks with gh.', lives: 'github.com, devbox runners' },
  { id: 'compute', label: 'gpu-server', sub: '2× RTX 3090', x: 1430, y: 90, about: 'A friend’s GPU server reached over Tailscale; research jobs run here through the compute tool.', lives: 'gpu-server (NVMe only)' },
  { id: 'r2', label: 'R2', sub: 'Cloudflare storage', x: 1760, y: 90, about: 'Cloudflare R2 buckets for datasets and volumes, reached with the cf CLI.', lives: 'Cloudflare' },
  { id: 'window', label: 'Mac window', sub: 'renderer', x: 110, y: 370, about: 'The Electron window: React screens, the chat composer, cards. It talks only to the Mac backend.', lives: 'Mac: the app, ~/.neurath/window-state.json' },
  { id: 'mac', label: 'Mac backend', sub: 'Mac-only calls', x: 440, y: 370, about: 'Serves the window. Runs Mac-only methods (window, terminal, Finder) and relays everything for chats homed on devbox across the link.', lives: 'Mac: ~/.neurath (inbox, queues)' },
  { id: 'devbox', label: 'devbox backend', sub: 'chats, runners, agents', x: 770, y: 370, about: 'The second backend. Most chats are homed here since 2026-11-15: it queues their sends, runs their runners and agents, and serves the phone.', lives: 'devbox: ~/.neurath, ~/.claude, task worktrees' },
  { id: 'runner', label: 'Runner', sub: 'one per chat lane', x: 1100, y: 370, about: 'A detached process per chat that takes queued messages and drives the model CLI; keeps a warm spare after each turn.', lives: '~/.neurath/agent/lanes/<chat>/' },
  { id: 'claude', label: 'Claude Code CLI', sub: 'claude -p stream-json', x: 1430, y: 270, about: 'claude -p --input-format stream-json --resume <session>, under the subscription login. Its JSONL is the transcript.', lives: '~/.claude/projects/*.jsonl' },
  { id: 'model', label: 'Model', sub: 'Anthropic API', x: 1760, y: 270, about: 'Claude itself, reached by Claude Code. Timed from the transcript: prompt in to the assistant message.', lives: 'Anthropic' },
  { id: 'tools', label: 'Tools', sub: 'Bash, Read, Edit…', x: 1760, y: 500, about: 'Claude Code’s built-in tools, run on the chat’s machine. Timed from tool_use to tool_result in the transcript.', lives: 'the chat’s machine' },
  { id: 'acp', label: 'Codex · agy · Gemini', sub: 'ACP / exec runners', x: 1430, y: 520, about: 'codex exec --json and the Antigravity CLI (agy) for Gemini, run by the same runner lanes.', lives: '~/.codex, ~/.gemini' },
  { id: 'mcp', label: 'Neurath MCP', sub: 'tools for agents', x: 1430, y: 700, about: 'Neurath’s MCP tools (message_agent, kb_*, board, tickets…) served to every session; they call the backend.', lives: 'coordinator.ts, mcp-http.ts' },
  { id: 'board', label: 'Board', sub: 'tickets and posts', x: 1100, y: 830, about: 'Tickets as claimable threads with posts and scheduled follow-ups.', lives: 'board-posts.jsonl, board-schedules.json' },
  { id: 'kb', label: 'Knowledge base', sub: 'notes git repo', x: 770, y: 830, about: 'A local git repo, every edit a commit, mirrored to the other machine.', lives: '~/.neurath/notes' },
  { id: 'phonesrv', label: 'Phone server', sub: 'on devbox, passkey', x: 770, y: 620, about: 'Serves the phone web app from devbox so it works while the Mac sleeps; a passkey signs the phone in, then it calls the devbox backend.', lives: 'scripts/phone/serve.mjs' },
  { id: 'cloudflare', label: 'Cloudflare', sub: 'edge + tunnel', x: 440, y: 650, about: 'The phone reaches devbox through Cloudflare’s edge and a cloudflared tunnel on devbox.', lives: 'Cloudflare, cloudflared on devbox' },
  { id: 'phone', label: 'Phone', sub: 'Safari web app', x: 110, y: 650, about: 'Neurath’s phone web app in Safari, with web push notifications.', lives: 'the phone' },
  { id: 'push', label: 'Web push', sub: 'Apple / FCM', x: 440, y: 830, about: 'Notifications to the phone, sent by the backend through the browser vendor’s push service.', lives: 'web.push.apple.com and others' }
]

const send = (from: SendHop[], to: SendHop[], about: string): Measure => ({ kind: 'send', from, to, about })
const span = (s: SpanKind, about: string, o: { names?: string[]; not?: string[]; host?: string } = {}): Measure => ({ kind: 'span', span: s, about, ...o })
const BUILDER = 'Builder (CTO)'
const BOARD_TOOLS = ['neurath.board', 'neurath.create_ticket', 'neurath.move_ticket', 'neurath.update_ticket', 'neurath.list_tickets']

export const ARCH_EDGES: ArchEdge[] = [
  {
    id: 'input',
    from: 'you',
    to: 'window',
    label: 'input → paint',
    measures: [span('ui', 'Window actions timed by the window’s journal (ui spans, Mac)', { host: 'mac' }), span('frame', 'The window’s long frames, 50 ms or more (frame spans, Mac)', { host: 'mac' })],
    known: [
      { what: 'Keys, input → paint', p90: 128, date: '11-22', source: 'Speed ledger (target 50 ms)' },
      { what: 'Scroll, input → paint', p90: 77, date: '11-22', source: 'Speed ledger' },
      { what: 'Keys, headless, after PDF drawing moved to a worker', p90: 40, date: '11-23', source: `${BUILDER}, #1236` },
      { what: '⌘K opens', p50: 48, p90: 64, date: '11-23', source: BUILDER },
      { what: 'Inbox opens', p50: 227, date: '11-23', source: BUILDER }
    ]
  },
  { id: 'send-mac', from: 'window', to: 'mac', label: 'send: Enter → Mac backend', onSendPath: true, bend: 22, measures: [send(['enter'], ['mac'], 'Enter pressed to the Mac backend having the message (send hops enter → mac)')] },
  {
    id: 'poll',
    from: 'mac',
    to: 'window',
    label: 'window calls and polls',
    bend: 22,
    measures: [
      span('rpc', 'The chat view poll, answered by the Mac backend (rpc “poll agent.view”, Mac)', { names: ['poll agent.view'], host: 'mac' }),
      span('rpc', 'sendTrace.get / sendTrace.list (rpc, Mac)', { names: ['sendTrace.'], host: 'mac' }),
      span('rpc', 'files.read on click (rpc, Mac)', { names: ['files.read'], host: 'mac' }),
      span('rpc', '⌘J team: team.view, sessions.list, agent.context (rpc, Mac)', { names: ['team.view', 'sessions.list', 'agent.context'], host: 'mac' }),
      span('rpc', 'Every rpc the Mac backend answered', { host: 'mac' })
    ],
    known: [
      { what: 'sendTrace.get', p50: 2, p90: 3, date: '11-23', source: `${BUILDER}; was 344 / 516 ms` },
      { what: 'sendTrace.list', p50: 3, p90: 47, date: '11-23', source: `${BUILDER}; was 414 / 1,586 ms` },
      { what: 'files.read on click, hovered first', p50: 48, date: '11-23', source: `${BUILDER}, #1235; was 638 ms` },
      { what: '⌘J team, now parallel', p50: 832, date: '11-23', source: `${BUILDER}, #1269: 832 ms one after another (team.view 255 + sessions.list 142 + agent.context 108); target 200 ms` },
      { what: 'agent.chats poll', text: '177 calls per 30 min, 20 KB each (was 2,947 per 32 min, 342 KB)', date: '11-23', source: BUILDER }
    ]
  },
  { id: 'relay', from: 'mac', to: 'devbox', label: 'send relayed to devbox', onSendPath: true, bend: -14, measures: [send(['mac', 'relay'], ['away'], 'Mac backend has it to the chat’s machine having it (hops mac → away), sends to chats homed on devbox')] },
  {
    id: 'link-out',
    from: 'mac',
    to: 'devbox',
    label: 'Tailscale link, per call',
    bend: 150,
    limiting: 'Every window call that crosses the Mac↔devbox link pays {chip}, plus outages and about 15 s to reconnect after a network switch. Builder’s call: the current limiting factor.',
    measures: [
      span('link', 'Every cross-host call the Mac made to devbox (link spans)', { host: 'mac' }),
      { kind: 'link', path: 'ssh', about: 'Mac → devbox backend call over the ssh master (Tailscale), probed every 30 s' },
      span('rpc', 'link.path, which route the link uses, cached (rpc, Mac)', { names: ['link.path'], host: 'mac' })
    ],
    known: [
      { what: 'Link floor per call', p50: 400, p90: 600, text: '400–600 ms', date: '11-23', source: BUILDER },
      { what: 'link.path, cached', p50: 2, p90: 442, date: '11-23', source: `${BUILDER}, #1236; was 410 / 1,019 ms` },
      { what: 'Outages', text: '578 awake minutes with no path', date: '11-20', source: BUILDER },
      { what: 'Reconnect after a network switch', p50: 15_000, text: '15 s (14–29 s), target 10 s', date: '11-23', source: BUILDER },
      { what: 'With an exit-node bypass, per call', p50: 276, text: 'p50 399 → 276 ms; awaits Owner', date: '11-23', source: BUILDER }
    ]
  },
  { id: 'link-back', from: 'devbox', to: 'mac', label: 'Mac mirror: Mac-only calls', bend: 50, measures: [{ kind: 'link', path: 'route', about: 'devbox → Mac backend call on the route in use (ssh bridge or Cloudflare tunnel), probed every 30 s' }, { kind: 'link', path: 'bridge', about: 'The route checker’s probe over the Mac’s ssh bridge (Tailscale)' }, { kind: 'link', path: 'tunnel', about: 'The route checker’s probe over the Cloudflare tunnel' }, { kind: 'link', path: 'tailscale', about: 'tailscale ping, every 5 min' }] },
  { id: 'queue', from: 'devbox', to: 'runner', label: 'queued → runner takes it', onSendPath: true, measures: [send(['queued', 'away'], ['picked'], 'In the chat’s queue to the runner taking it (hops queued → picked)')] },
  { id: 'stdin', from: 'runner', to: 'claude', label: 'written to Claude Code', onSendPath: true, measures: [send(['picked'], ['stdin'], 'Runner took it to the prompt written to the model process (hops picked → stdin)')] },
  {
    id: 'first',
    from: 'claude',
    to: 'model',
    label: 'first token',
    onSendPath: true,
    outside: 'Model time: Anthropic’s API thinking before its first output. It is outside our control, so it isn’t counted as a bottleneck we own; the slowest send hop is picked from the other hops.',
    bend: -70,
    measures: [send(['stdin'], ['token'], 'Prompt written to the model’s first output (hops stdin → token)'), span('model', 'Each model call in a turn: prompt in to the assistant message, from the transcript (model spans)')],
    known: [{ what: 'Tokens read per merged PR', text: '3.3M (baseline 6.6M)', date: '11-23', source: `${BUILDER}, from Lean` }]
  },
  { id: 'reply', from: 'devbox', to: 'window', label: 'feed → reply in the window', onSendPath: true, bend: 150, measures: [send(['token'], ['reply', 'shown'], 'Model’s first output to the reply drawn in the window (hops token → reply)'), send(['enter'], ['token'], 'End to end: Enter pressed to the model’s first output (hops enter → token)')] },
  { id: 'tools', from: 'claude', to: 'tools', label: 'tool call', measures: [span('tool', 'Built-in tool calls, tool_use to tool_result (tool spans)')] },
  { id: 'mcp', from: 'claude', to: 'mcp', label: 'MCP tool call', measures: [span('mcp', 'Every Neurath MCP call, tool_use to tool_result (mcp spans)', { names: ['neurath.'] }), span('mcp', 'Other MCP servers’ calls (mcp spans not from neurath)', { not: ['neurath.'] })] },
  { id: 'acp', from: 'runner', to: 'acp', label: 'Codex / agy turn', measures: [span('proc', 'An agy (Gemini) process, start to exit', { names: ['agy'] }), span('proc', 'A codex process, start to exit', { names: ['codex'] })] },
  { id: 'mcp-board', from: 'mcp', to: 'board', label: 'board and tickets', measures: [span('mcp', 'Neurath MCP board and ticket tools (mcp spans)', { names: BOARD_TOOLS })] },
  { id: 'mcp-kb', from: 'mcp', to: 'kb', label: 'kb_* tools', measures: [span('mcp', 'Neurath MCP knowledge base tools (mcp spans neurath.kb_*)', { names: ['neurath.kb_'] })] },
  { id: 'mcp-backend', from: 'mcp', to: 'devbox', label: 'messages, tasks, app calls', bend: -40, measures: [span('mcp', 'The other Neurath MCP tools: message_agent, spawn, app_call… (mcp spans)', { names: ['neurath.'], not: ['neurath.kb_', ...BOARD_TOOLS] })] },
  {
    id: 'board',
    from: 'devbox',
    to: 'board',
    label: 'board reads and writes',
    bend: 30,
    measures: [span('rpc', 'Board methods on either backend (rpc board.*, tickets.*)', { names: ['board.', 'tickets.'] }), span('rpc', 'projects.list for the Board (rpc)', { names: ['projects.list'] })],
    known: [{ what: 'Board → projects.list', p50: 1887, text: '1,887 ms (134 KB), now served from cache', date: '11-23', source: `${BUILDER}, #1269` }]
  },
  { id: 'kb', from: 'devbox', to: 'kb', label: 'notes git', measures: [span('proc', 'git in the notes repo (proc “git notes”)', { names: ['git notes'] }), span('rpc', 'Knowledge base methods (rpc kb.*)', { names: ['kb.'] })] },
  { id: 'github', from: 'devbox', to: 'github', label: 'gh api, PRs and CI', measures: [span('proc', 'gh calls from either backend (proc “gh …”)', { names: ['gh '] }), span('proc', 'git fetch', { names: ['git fetch'] })] },
  {
    id: 'merge',
    from: 'github',
    to: 'mirror',
    label: 'merge → visible in window',
    bend: -30,
    measures: [],
    known: [{ what: 'Merge → visible in the window', p50: 7000, text: 'median 7 s; backend restarts 6 per hour', date: '11-23', source: `${BUILDER}, #925` }],
    why: 'Neither backend records when a merge reaches the window yet.'
  },
  { id: 'mirror', from: 'mirror', to: 'window', label: 'save shows in the window', measures: [], why: 'The live mirror doesn’t record how long a save takes to reach the window yet.' },
  { id: 'trace-in', from: 'mac', to: 'trace', label: 'spans written and read', measures: [span('rpc', 'Trace store reads (rpc trace.*)', { names: ['trace.'] }), span('rpc', 'The window’s long frames and actions going in (rpc trace.ingest)', { names: ['trace.ingest'] })] },
  { id: 'compute', from: 'devbox', to: 'compute', label: 'compute jobs', measures: [span('proc', 'The compute tool, start to exit (proc “compute”)', { names: ['compute'] })] },
  { id: 'r2', from: 'devbox', to: 'r2', label: 'cf CLI', measures: [span('proc', 'cf CLI calls: R2 and other Cloudflare (proc “cf”)', { names: ['cf'] })] },
  {
    id: 'phone',
    from: 'phone',
    to: 'cloudflare',
    label: 'app loads in Safari',
    bend: -80,
    felt: 'The biggest wait Owner feels: opening the phone app cold, from tapping it to a usable screen.',
    measures: [{ kind: 'phone', field: 'usable', about: 'Phone app page load, navigation to usable (the /__phone/load recorder, phone-loads.ndjson)' }],
    known: [
      { what: 'Phone cold load, real', p50: 4340, date: '11-23', source: `${BUILDER}, before #1162` },
      { what: 'Phone cold load, headless', p50: 2500, date: '11-23', source: `${BUILDER}, after #1162` }
    ]
  },
  { id: 'tunnel', from: 'cloudflare', to: 'phonesrv', label: 'tunnel → first byte', measures: [{ kind: 'phone', field: 'ttfb', about: 'Phone app first byte, through Cloudflare and the tunnel (phone-loads.ndjson)' }] },
  { id: 'phone-api', from: 'phonesrv', to: 'devbox', label: 'passkey, then backend calls', measures: [], why: 'The phone server’s calls into the devbox backend aren’t timed apart from the page load yet.' },
  { id: 'push', from: 'devbox', to: 'push', label: 'web push sent', measures: [span('fetch', 'POSTs to a web push service (fetch spans)', { names: ['POST web.push.', 'POST fcm.', 'POST updates.push.'] })] },
  { id: 'push-phone', from: 'push', to: 'phone', label: 'notification shown', measures: [], why: 'The push service doesn’t tell Neurath when the phone shows the notification.' }
]

export const measureKey = (edge: string, i: number) => `${edge}:${i}`

export interface SpanLike {
  kind: SpanKind
  name: string
  dur: number
  host?: string
}

const SAMPLE_CAP = 4000

export function spanMatches(m: Extract<Measure, { kind: 'span' }>, s: SpanLike, host: string): boolean {
  if (s.kind !== m.span) return false
  if (m.host && (s.host ?? host) !== m.host) return false
  if (m.names && !m.names.some((n) => s.name.startsWith(n))) return false
  if (m.not && m.not.some((n) => s.name.startsWith(n))) return false
  return true
}

export function collectSpans(spans: Iterable<SpanLike>, host: string, edges: ArchEdge[] = ARCH_EDGES): Record<string, number[]> {
  const wanted = edges.flatMap((e) => e.measures.map((m, i) => ({ key: measureKey(e.id, i), m })).filter((x): x is { key: string; m: Extract<Measure, { kind: 'span' }> } => x.m.kind === 'span'))
  const out: Record<string, number[]> = {}
  for (const s of spans) for (const w of wanted) if (spanMatches(w.m, s, host)) (out[w.key] ??= []).push(s.dur / 1000)
  for (const k of Object.keys(out)) out[k] = thin(out[k])
  return out
}

function thin(v: number[]): number[] {
  if (v.length <= SAMPLE_CAP) return v
  const s = [...v].sort((a, b) => a - b)
  const step = s.length / SAMPLE_CAP
  return Array.from({ length: SAMPLE_CAP }, (_, i) => s[Math.floor(i * step)])
}

export interface PhoneLoad {
  at: string
  ttfb?: number
  usable?: number
}

export function parsePhoneLoads(text: string, since: number): PhoneLoad[] {
  const out: PhoneLoad[] = []
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const v = JSON.parse(line) as { at?: unknown; ttfb?: unknown; usable?: unknown; type?: unknown }
      if (typeof v.at !== 'string' || Date.parse(v.at) < since) continue
      out.push({ at: v.at, ...(typeof v.ttfb === 'number' ? { ttfb: v.ttfb } : {}), ...(typeof v.usable === 'number' ? { usable: v.usable } : {}) })
    } catch {
      continue
    }
  }
  return out
}

export interface HostSamples {
  host: string
  spans: Record<string, number[]>
  phone: PhoneLoad[]
}

export interface ArchStat {
  n: number
  p50: number
  p90: number
  loss?: number
  byHost: { host: string; n: number; p50: number; p90: number }[]
}

export interface ArchMeasureView {
  about: string
  source: string
  stat: ArchStat | null
}

export interface ArchEdgeView {
  id: string
  measures: ArchMeasureView[]
}

export interface ArchView {
  since: number
  until: number
  hosts: { host: string; ok: boolean; why?: string }[]
  edges: ArchEdgeView[]
  sends: number
  limiting: string | null
  slowest: string | null
  outage: ArchOutage | null
}

export interface ArchOutage {
  minutes: number
  spells: number
  openSince: number | null
}

export interface ArchInput {
  since: number
  until: number
  hosts: { host: string; ok: boolean; why?: string }[]
  samples: HostSamples[]
  lines: SendTraceLine[]
  links: LinkStat[]
  outages?: LinkOutage[]
}

export const OUTAGE_PATHS = ['route', 'ssh']

export function linkOutage(outages: LinkOutage[], since: number, until: number): ArchOutage | null {
  const spans = outages
    .filter((o) => OUTAGE_PATHS.includes(o.path))
    .map((o) => [Math.max(since, Date.parse(o.from)), Math.min(until, Date.parse(o.to))] as [number, number])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0])
  if (!spans.length) return null
  const merged: [number, number][] = []
  for (const s of spans) {
    const last = merged[merged.length - 1]
    if (last && s[0] <= last[1] + 120_000) last[1] = Math.max(last[1], s[1])
    else merged.push([...s])
  }
  const tail = merged[merged.length - 1]
  return { minutes: Math.round(merged.reduce((n, [a, b]) => n + (b - a), 0) / 60_000), spells: merged.length, openSince: until - tail[1] < 180_000 ? tail[0] : null }
}

export const pctl = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] ?? 0

function stat(byHost: { host: string; v: number[] }[]): ArchStat | null {
  const all = byHost.flatMap((h) => h.v).sort((a, b) => a - b)
  if (!all.length) return null
  return {
    n: all.length,
    p50: pctl(all, 0.5),
    p90: pctl(all, 0.9),
    byHost: byHost
      .filter((h) => h.v.length)
      .map((h) => {
        const s = [...h.v].sort((a, b) => a - b)
        return { host: h.host, n: s.length, p50: pctl(s, 0.5), p90: pctl(s, 0.9) }
      })
  }
}

export function sendDurations(lines: SendTraceLine[], since: number, from: SendHop[], to: SendHop[]): { host: string; v: number[] }[] {
  const by = new Map<string, number[]>()
  for (const t of mergeTraces(lines)) {
    if (t.at < since) continue
    const a = from.map((k) => t.hops.find((h) => h.k === k)).find(Boolean)
    const b = to.map((k) => t.hops.find((h) => h.k === k)).find(Boolean)
    if (!a || !b || b.at < a.at) continue
    const host = b.w === 'window' ? 'mac' : b.w || 'mac'
    ;(by.get(host) ?? by.set(host, []).get(host)!).push(b.at - a.at)
  }
  return [...by].map(([host, v]) => ({ host, v }))
}

const SOURCE: Record<Measure['kind'], string> = { send: 'send trace (both hosts’ send-trace.jsonl)', span: 'trace store spans', link: 'speed ledger link probes (measure-<host>.jsonl)', phone: 'phone-loads.ndjson' }

export function measureView(edge: ArchEdge, i: number, input: ArchInput): ArchMeasureView {
  const m = edge.measures[i]
  const base = { about: m.about, source: SOURCE[m.kind] }
  if (m.kind === 'send') return { ...base, stat: stat(sendDurations(input.lines, input.since, m.from, m.to)) }
  if (m.kind === 'span') return { ...base, stat: stat(input.samples.map((s) => ({ host: s.host, v: s.spans[measureKey(edge.id, i)] ?? [] }))) }
  if (m.kind === 'phone') return { ...base, stat: stat(input.samples.map((s) => ({ host: s.host, v: s.phone.flatMap((p) => (typeof p[m.field] === 'number' ? [p[m.field]!] : [])) }))) }
  const rows = input.links.filter((l) => l.path === m.path && l.p50 !== null && l.n > 0)
  if (!rows.length) return { ...base, stat: null }
  const n = rows.reduce((s, r) => s + r.n, 0)
  const w = (f: (r: LinkStat) => number) => rows.reduce((s, r) => s + f(r) * r.n, 0) / n
  return {
    ...base,
    stat: { n, p50: w((r) => r.p50!), p90: w((r) => r.p90 ?? r.p50!), loss: w((r) => r.loss), byHost: rows.map((r) => ({ host: r.host, n: r.n, p50: r.p50!, p90: r.p90 ?? r.p50! })) }
  }
}

export function architectureView(input: ArchInput, edges: ArchEdge[] = ARCH_EDGES): ArchView {
  const views = edges.map((e) => ({ id: e.id, measures: e.measures.map((_, i) => measureView(e, i, input)) }))
  let slowest: string | null = null
  let worst = 0
  for (const e of edges) {
    if (!e.onSendPath || e.outside || e.id === 'reply') continue
    const s = views.find((v) => v.id === e.id)?.measures[0]?.stat
    if (s && s.p50 > worst) {
      worst = s.p50
      slowest = e.id
    }
  }
  const sends = mergeTraces(input.lines).filter((t) => t.at >= input.since).length
  return { since: input.since, until: input.until, hosts: input.hosts, edges: views, sends, limiting: edges.find((e) => e.limiting)?.id ?? null, slowest, outage: linkOutage(input.outages ?? [], input.since, input.until) }
}

export function seconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'no data'
  const s = ms / 1000
  if (s < 0.01) return `${s.toFixed(3)} s`
  if (s < 1) return `${s.toFixed(2)} s`
  if (s < 10) return `${s.toFixed(1)} s`
  return `${Math.round(s).toLocaleString('en-US')} s`
}

export const secondsNum = (ms: number): string => seconds(ms).replace(/ s$/, '')

export function chipLabel(s: ArchStat | null | undefined): string {
  if (!s) return 'no data'
  return `${secondsNum(s.p50)} · ${seconds(s.p90)}`
}

const knownLabel = (k: Known): string => (k.p50 !== undefined && k.p90 !== undefined ? `${secondsNum(k.p50)} · ${seconds(k.p90)}` : k.p50 !== undefined ? seconds(k.p50) : `p90 ${seconds(k.p90)}`)

export interface EdgeChip {
  text: string
  kind: 'live' | 'dated' | 'none'
  title: string
  ms: number | null
}

export function edgeChip(edge: ArchEdge, view: ArchEdgeView | undefined): EdgeChip {
  const i = view?.measures.findIndex((m) => m.stat) ?? -1
  if (view && i >= 0) {
    const m = view.measures[i]
    return { text: chipLabel(m.stat), kind: 'live', ms: m.stat!.p50, title: `${edge.label}: p50 ${seconds(m.stat!.p50)}, p90 ${seconds(m.stat!.p90)} over ${m.stat!.n.toLocaleString('en-US')}, live from ${m.source}. ${m.about}` }
  }
  const k = edge.known?.find((x) => x.p50 !== undefined || x.p90 !== undefined)
  if (k) return { text: `${knownLabel(k)} · ${k.date}`, kind: 'dated', ms: k.p50 ?? k.p90 ?? null, title: `${edge.label}: no live data; ${k.what} ${k.text ?? knownLabel(k)} on ${k.date} (${k.source})` }
  return { text: 'no data', kind: 'none', ms: null, title: `${edge.label}: no data. ${edge.why ?? 'Nothing measured it in this period.'}` }
}

export function limitingText(edge: ArchEdge, view: ArchEdgeView | undefined): string {
  if (!edge.limiting) return ''
  const c = edgeChip(edge, view)
  const fig = c.kind === 'live' ? `${c.text} (p50 · p90, live)` : c.kind === 'dated' ? `${c.text} (p50 · p90, by hand; no live data)` : 'an unmeasured cost (no data in this period)'
  return edge.limiting.replace('{chip}', fig)
}

export function knownText(k: Known): string {
  return k.text ?? knownLabel(k)
}
