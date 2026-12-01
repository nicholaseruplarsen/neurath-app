export type MachineId = 'session' | 'task' | 'window' | 'ship' | 'tunnel'

export interface StateSpec {
  id: string
  label: string
  x: number
  y: number
  about: string
  final?: boolean
}

export interface EdgeSpec {
  from: string
  to: string
  label: string
  racy?: string
  bend?: number
}

export interface MachineSpec {
  id: MachineId
  title: string
  rank: number
  risk: 'very high' | 'high' | 'medium' | 'low'
  explicit: boolean
  summary: string
  owner: string
  runBy: string
  lives: string[]
  cost: string
  bugs: string[]
  start: string
  states: StateSpec[]
  edges: EdgeSpec[]
}

export const MACHINES: MachineSpec[] = [
  {
    id: 'session',
    title: 'Session ownership',
    rank: 1,
    risk: 'very high',
    explicit: false,
    summary: 'Which process runs a chat’s Claude Code: one runner per chat, which keeps a warm spare after each turn, on the Mac or homed on devbox.',
    owner: 'Builder',
    runBy: 'Nobody yet: enqueue, the status poll, the watchdog, the reaper and the relay all start or end runners (shared runner #377 is moving this to one supervisor).',
    lives: ['~/.neurath/agent/lanes/<chat>/ (runner.pid, idle, warm, live.json, runner.lock)', 'chats.json: host, home, taskHost', 'state.json startedSessions, and the session log itself'],
    cost: 'One runner (~100 MB) per chat, plus a warm Claude Code for 15 min after each turn; its queue is polled every 200 ms.',
    bugs: ['#260', '#303', '#317', '#344', '#347', '#364'],
    start: 'none',
    states: [
      { id: 'none', label: 'No runner', x: 90, y: 200, about: 'Nothing runs this chat. A message queued now starts a runner.' },
      { id: 'busy', label: 'Busy', x: 380, y: 90, about: 'A runner is running a turn of this chat.' },
      { id: 'idle', label: 'Idle, warm', x: 650, y: 200, about: 'The turn ended; the runner keeps a Claude Code started for the next message, for 15 minutes.' },
      { id: 'held', label: 'Homed elsewhere', x: 380, y: 330, about: 'The chat lives on the other machine; a placeholder holds its lane here so no runner starts.' }
    ],
    edges: [
      { from: 'none', to: 'busy', label: 'message queued: runner starts' },
      { from: 'busy', to: 'idle', label: 'turn ends' },
      { from: 'idle', to: 'busy', label: 'next message', bend: 40 },
      { from: 'idle', to: 'none', label: 'warm window over, or code rebuilt', bend: -30 },
      { from: 'none', to: 'held', label: 'homed on the other machine' },
      { from: 'held', to: 'none', label: 'home moved back', bend: 40 },
      { from: 'busy', to: 'none', label: 'killed mid-turn', racy: 'No cleanup runs: startedSessions isn’t written and the next turn hits “Session ID already in use” (#364).', bend: 50 },
      { from: 'held', to: 'busy', label: 'an older backend starts it', racy: 'Mac and devbox both run the chat (#344).', bend: -40 }
    ]
  },
  {
    id: 'task',
    title: 'Task lifecycle',
    rank: 2,
    risk: 'high',
    explicit: true,
    summary: 'Where each task stands: running a turn, waiting for its coordinator, waiting for you, paused for a lid close, failed or closed.',
    owner: 'Builder',
    runBy: 'src/backend/task-state.ts (#373, #374): every move goes through its table; refused moves are logged.',
    lives: ['~/.neurath/agent/tasks.json (state, version)', 'the other backend’s copy, kept by the relay (newer version wins)'],
    cost: 'The sweep checks running tasks every 30 s; the ticket list is re-synced on each 2 s poll.',
    bugs: ['#336', 'closed tasks reopening', 'lost ticket moves'],
    start: 'running',
    states: [
      { id: 'running', label: 'Running', x: 380, y: 70, about: 'Its chat is running a turn.' },
      { id: 'waiting', label: 'Waiting', x: 110, y: 200, about: 'The turn ended. Until the coordinator’s turn that got its update ends, it waits on the coordinator; after that, on a reply (the user’s, a peer’s, Jarvis’s), shown apart in the dwell table.' },
      { id: 'needs_you', label: 'Needs you', x: 300, y: 250, about: 'The turn ended on a question for you.' },
      { id: 'paused', label: 'Paused', x: 650, y: 70, about: 'Paused while the Mac sleeps; resumed on wake.' },
      { id: 'failed', label: 'Failed', x: 650, y: 230, about: 'The turn failed.' },
      { id: 'closed', label: 'Closed', x: 380, y: 360, about: 'Done. Only a new message reopens it.', final: true }
    ],
    edges: [
      { from: 'running', to: 'waiting', label: 'turn ended', bend: 10 },
      { from: 'waiting', to: 'running', label: 'coordinator sends', bend: 10 },
      { from: 'running', to: 'needs_you', label: 'ended on a question', bend: 10 },
      { from: 'needs_you', to: 'running', label: 'answered', bend: 10 },
      { from: 'running', to: 'paused', label: 'lid closed', bend: 10 },
      { from: 'paused', to: 'running', label: 'Mac woke', bend: 10 },
      { from: 'running', to: 'failed', label: 'turn failed' },
      { from: 'failed', to: 'running', label: 'sent again', bend: 40 },
      { from: 'waiting', to: 'closed', label: 'closed' },
      { from: 'needs_you', to: 'closed', label: 'closed' },
      { from: 'failed', to: 'closed', label: 'closed' },
      { from: 'closed', to: 'running', label: 'reopened by a message', bend: 60 }
    ]
  },
  {
    id: 'window',
    title: 'Window backend',
    rank: 3,
    risk: 'high',
    explicit: true,
    summary: 'Which code your window runs: the dev preview (dev, plus every task’s live saves) or, when that stops, the release.',
    owner: 'Builder',
    runBy: 'The preview holding ~/.neurath/preview.lock (scripts/window-state.mjs, #375); restarts go through preview.restart.',
    lives: ['~/.neurath/window-state.json', 'preview.json, preview.lock, dev-follow.json', 'the live mirror’s manifest in the dev checkout'],
    cost: 'The mirror rescans worktrees every 2–3 s with an fs.watch per worktree; dev is followed every minute.',
    bugs: ['release-backend fallback', '#343', '#85', '#98'],
    start: 'stopped',
    states: [
      { id: 'stopped', label: 'Stopped', x: 100, y: 200, about: 'No preview runs: the window shows the release, not dev.' },
      { id: 'starting', label: 'Starting', x: 380, y: 70, about: 'A preview took the lock and is starting its server.' },
      { id: 'live', label: 'Live', x: 660, y: 200, about: 'The window runs dev, with every task’s saves mirrored in.' },
      { id: 'stopping', label: 'Stopping', x: 380, y: 330, about: 'The preview is stopping, or handing over to a successor (a restart).' }
    ],
    edges: [
      { from: 'stopped', to: 'starting', label: 'start (dev-keeper, backend or by hand)' },
      { from: 'starting', to: 'live', label: 'server ready' },
      { from: 'starting', to: 'stopped', label: 'failed to start', bend: 30 },
      { from: 'live', to: 'stopping', label: 'idle, signal, replaced, or restart' },
      { from: 'stopping', to: 'stopped', label: 'stopped' },
      { from: 'stopping', to: 'starting', label: 'successor takes over (restart)', bend: 40 },
      { from: 'stopping', to: 'live', label: 'restart failed: kept', bend: 40 },
      { from: 'live', to: 'stopped', label: 'died without saying so', racy: 'The window silently fell back to the release backend; preview.json still read as running.', bend: 50 }
    ]
  },
  {
    id: 'ship',
    title: 'Ship into dev',
    rank: 4,
    risk: 'high',
    explicit: false,
    summary: 'How a task’s branch becomes a commit on dev: rebase, typecheck, squash, push.',
    owner: 'Builder',
    runBy: 'scripts/ship.mjs, one ship at a time per machine; origin/dev is shared by every worktree.',
    lives: ['refs/remotes/origin/dev (shared)', '~/.neurath/ships'],
    cost: 'A typecheck per ship (~5 s, 0.6 GB).',
    bugs: ['#328', '#329', '#337'],
    start: 'branch',
    states: [
      { id: 'branch', label: 'Branch', x: 90, y: 200, about: 'The task’s commits, on its own branch.' },
      { id: 'rebased', label: 'Rebased', x: 270, y: 90, about: 'Rebased onto origin/dev.' },
      { id: 'checked', label: 'Typechecked', x: 480, y: 90, about: 'No type errors from this branch.' },
      { id: 'squashed', label: 'Squashed', x: 660, y: 200, about: 'One commit, parented on origin/dev.' },
      { id: 'merged', label: 'On dev', x: 380, y: 330, about: 'Pushed: dev has it.', final: true }
    ],
    edges: [
      { from: 'branch', to: 'rebased', label: 'fetch and rebase' },
      { from: 'rebased', to: 'checked', label: 'typecheck passes' },
      { from: 'checked', to: 'branch', label: 'type error: fix and ship again', bend: -30 },
      { from: 'checked', to: 'squashed', label: 'commit-tree' },
      { from: 'squashed', to: 'merged', label: 'push (fast-forward)' },
      { from: 'squashed', to: 'rebased', label: 'push refused: rebase again', bend: -40 },
      { from: 'checked', to: 'merged', label: 'origin/dev moved meanwhile', racy: 'Squashed onto a newer dev with the old tree: the push silently reverted another ship (#337 reverted #336). See docs/state-machines.md §0.', bend: 60 }
    ]
  },
  {
    id: 'tunnel',
    title: 'Tunnels and bridge tokens',
    rank: 5,
    risk: 'medium',
    explicit: false,
    summary: 'The ssh tunnels between the Mac and devbox, and the key each side uses to call the other’s backend.',
    owner: 'Builder',
    runBy: 'Spread: the away tunnel in the backend, live-remote’s ssh on devbox, each bridge.json written by whichever backend started last.',
    lives: ['bridge.json on each machine', 'mac-bridge.json on devbox', 'mac-route.json on devbox (the away backend’s Tailscale/Cloudflare-tunnel failover proxy, switches in mac-route.log)', 'the ssh ControlMaster forwards'],
    cost: 'An ssh check per homed chat every 15 s.',
    bugs: ['#359', '#348'],
    start: 'down',
    states: [
      { id: 'down', label: 'Down', x: 100, y: 200, about: 'No tunnel: devbox can’t reach the Mac backend, or the other way round.' },
      { id: 'up', label: 'Up', x: 420, y: 90, about: 'Forwarded, with the current key.' },
      { id: 'stale', label: 'Stale key', x: 420, y: 320, about: 'Forwarded, but the backend behind it restarted with a new key: every call is refused.' }
    ],
    edges: [
      { from: 'down', to: 'up', label: 'ssh connects' },
      { from: 'up', to: 'down', label: 'ssh drops', bend: 30 },
      { from: 'up', to: 'stale', label: 'backend restarted, new key', racy: 'Calls failed with a stale token until the ssh restarted (#359; now healed by a 2 s watch).' },
      { from: 'stale', to: 'up', label: 'key re-pushed', bend: 40 },
      { from: 'stale', to: 'down', label: 'ssh restarted' }
    ]
  }
]

export interface MachineStats {
  id: MachineId
  edges: Record<string, { count: number; refused: number }>
  states: Record<string, { now: number | null; entered: number; medianMs: number | null; totalMs: number }>
  logged: boolean
  facts: { label: string; value: string; about: string }[]
  recent: { ts: number; from: string | null; to: string; why: string; refused?: string; who?: string }[]
}

export interface MachinesView {
  since: number
  machines: MachineStats[]
}

export const DWELL_STATES = [
  { id: 'working', label: 'Working' },
  { id: 'waiting', label: 'Waiting on coordinator' },
  { id: 'replied', label: 'Relayed, waiting on a reply' },
  { id: 'needs_you', label: 'Needs you' },
  { id: 'paused', label: 'Paused' },
  { id: 'failed', label: 'Failed' },
  { id: 'pr_open', label: 'PR open' },
  { id: 'merged', label: 'Merged, not closed' }
] as const

export interface DwellRow {
  state: string
  label: string
  exits: number
  exitsPerDay: number
  medianMs: number | null
  p90Ms: number | null
  totalMs: number
  inItNow: number
  by?: DwellBy[]
  waitedOn?: DwellBy[]
}

export interface DwellBy {
  id: string
  name: string
  exits: number
  exitsPerDay: number
  medianMs: number | null
  p90Ms: number | null
  totalMs: number
  inItNow: number
}

export interface DwellView {
  machine: 'task'
  days: number
  since: number
  tasks: number
  rows: DwellRow[]
  note: string
}
