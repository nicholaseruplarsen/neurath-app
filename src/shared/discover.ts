
export type StoreLayout =
  | { kind: 'files'; ext: string; depth: [number, number]; parent?: string; prefix?: string; dirs?: boolean }
  | { kind: 'sqlite'; query: string }

export interface AgentStore {
  agent: string
  label: string
  root: string
  layout: StoreLayout
}

export interface StoreScan {
  agent: string
  label: string
  root: string
  exists: boolean
  count: number | null
  newest: number | null
  error?: string
}

export interface DiscoverView {
  at: number
  ms: number
  total: number
  agents: { agent: string; label: string; count: number; newest: number | null; stores: StoreScan[] }[]
  missing: StoreScan[]
}

type Env = Record<string, string | undefined>

const at = (base: string, ...parts: string[]) => [base.replace(/\/+$/, ''), ...parts].join('/')

export function agentStores(env: Env, home: string, platform: string): AgentStore[] {
  const claude = env.CLAUDE_CONFIG_DIR || at(home, '.claude')
  const codex = env.CODEX_HOME || at(home, '.codex')
  const xdgData = env.XDG_DATA_HOME || at(home, '.local', 'share')
  const appSupport = platform === 'darwin' ? at(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || at(home, '.config')
  const stores: AgentStore[] = [
    { agent: 'claude-code', label: 'Claude Code', root: at(claude, 'projects'), layout: { kind: 'files', ext: '.jsonl', depth: [1, 1] } },
    { agent: 'codex', label: 'Codex', root: at(codex, 'sessions'), layout: { kind: 'files', ext: '.jsonl', depth: [3, 3] } },
    { agent: 'codex', label: 'Codex (archived)', root: at(codex, 'archived_sessions'), layout: { kind: 'files', ext: '.jsonl', depth: [0, 0] } },
    { agent: 'gemini', label: 'Gemini CLI', root: at(home, '.gemini', 'tmp'), layout: { kind: 'files', ext: '.json', depth: [2, 2], parent: 'chats' } },
    { agent: 'antigravity', label: 'Antigravity', root: at(home, '.gemini', 'antigravity-cli', 'conversations'), layout: { kind: 'files', ext: '.db', depth: [0, 0] } },
    {
      agent: 'cursor',
      label: 'Cursor',
      root: at(appSupport, 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
      layout: { kind: 'sqlite', query: "select count(*) from cursorDiskKV where key like 'composerData:%'" }
    },
    { agent: 'cursor', label: 'Cursor CLI', root: at(home, '.cursor', 'chats'), layout: { kind: 'files', ext: '.db', depth: [2, 2], prefix: 'store' } },
    { agent: 'opencode', label: 'opencode', root: at(xdgData, 'opencode', 'opencode.db'), layout: { kind: 'sqlite', query: 'select count(*) from session' } },
    { agent: 'opencode', label: 'opencode (files)', root: at(xdgData, 'opencode', 'storage', 'session'), layout: { kind: 'files', ext: '.json', depth: [1, 2] } },
    { agent: 'pi', label: 'pi', root: at(home, '.pi', 'agent', 'sessions'), layout: { kind: 'files', ext: '.jsonl', depth: [1, 1] } }
  ]
  if (platform === 'darwin')
    stores.push(
      { agent: 'claude-desktop', label: 'Claude app (Code)', root: at(appSupport, 'Claude', 'claude-code-sessions'), layout: { kind: 'files', ext: '.json', depth: [2, 2], prefix: 'local_' } },
      { agent: 'claude-desktop', label: 'Claude app (Cowork)', root: at(appSupport, 'Claude', 'local-agent-mode-sessions'), layout: { kind: 'files', ext: '', depth: [2, 2], prefix: 'local_', dirs: true } }
    )
  return stores
}

export function isChat(layout: Extract<StoreLayout, { kind: 'files' }>, name: string, isDir: boolean, depth: number, parentName: string): boolean {
  if (depth < layout.depth[0] || depth > layout.depth[1]) return false
  if (Boolean(layout.dirs) !== isDir) return false
  if (name.startsWith('.')) return false
  if (layout.ext && !name.endsWith(layout.ext)) return false
  if (layout.prefix && !name.startsWith(layout.prefix)) return false
  if (layout.parent && parentName !== layout.parent) return false
  return true
}

export const descend = (layout: Extract<StoreLayout, { kind: 'files' }>, name: string, depth: number): boolean => depth < layout.depth[1] && !name.startsWith('.') && name !== 'node_modules'

export function summarize(scans: StoreScan[], now: number, ms: number): DiscoverView {
  const byAgent = new Map<string, StoreScan[]>()
  const missing: StoreScan[] = []
  for (const s of scans) {
    if (!s.exists) missing.push(s)
    else byAgent.set(s.agent, [...(byAgent.get(s.agent) ?? []), s])
  }
  const agents = [...byAgent.values()].map((stores) => ({
    agent: stores[0].agent,
    label: stores[0].label.replace(/ \(.*\)$/, ''),
    count: stores.reduce((n, s) => n + (s.count ?? 0), 0),
    newest: stores.reduce<number | null>((m, s) => (s.newest != null && (m == null || s.newest > m) ? s.newest : m), null),
    stores
  }))
  agents.sort((a, b) => (b.newest ?? 0) - (a.newest ?? 0) || b.count - a.count)
  return { at: now, ms, total: agents.reduce((n, a) => n + a.count, 0), agents, missing }
}

export const tilde = (path: string, home: string): string => (path === home ? '~' : path.startsWith(home + '/') ? '~' + path.slice(home.length) : path)

export interface FetchableTool {
  name: string
  about: string
  home: string
  license: string
  version: string
  builds: Record<string, { url: string; sha256: string; bytes: number }>
}

export const FETCHABLE_TOOLS: FetchableTool[] = [
  {
    name: 'fsearch',
    about: 'Indexed whole-disk file search: by name, inside files, and disk usage, from a small daemon.',
    home: 'https://github.com/noahdunnagan/fsearch',
    license: 'MIT',
    version: '0.2.2',
    builds: {
      'darwin-arm64': {
        url: 'https://github.com/noahdunnagan/fsearch/releases/download/v0.2.2/fsearch-aarch64-apple-darwin.tar.gz',
        sha256: '6a76c30f524473c40cc294fda250850fb24118d2adb97f3abf06498a48caf8c3',
        bytes: 1_994_818
      }
    }
  },
  {
    name: 'sgrep',
    about: 'Semantic code search: find code by what it does (local embeddings plus BM25).',
    home: 'https://github.com/mrmps/sgrep',
    license: 'MIT',
    version: '0.3.0',
    builds: {
      'darwin-arm64': {
        url: 'https://github.com/mrmps/sgrep/releases/download/v0.3.0/sgrep-macos-arm64.tar.gz',
        sha256: 'e387fca129c56824dd2292b4d6375fbddf1e73caac066ec5ef4f083ef27b2d8c',
        bytes: 3_176_546
      }
    }
  }
]

export interface ToolState {
  name: string
  about: string
  home: string
  license: string
  version: string
  path: string | null
  unavailable: string | null
  bytes: number | null
}

export function toolState(tool: FetchableTool, found: string | null, platformArch: string): ToolState {
  const build = tool.builds[platformArch]
  return {
    name: tool.name,
    about: tool.about,
    home: tool.home,
    license: tool.license,
    version: tool.version,
    path: found,
    unavailable: build ? null : `No ${tool.name} build for ${platformArch}; see ${tool.home}`,
    bytes: build?.bytes ?? null
  }
}

export function toolsToInstallOnStart(tools: FetchableTool[], alreadyInstalledOnce: string[], platformArch: string, found: (name: string) => boolean): string[] {
  return tools.filter((t) => t.builds[platformArch] && !alreadyInstalledOnce.includes(t.name) && !found(t.name)).map((t) => t.name)
}
