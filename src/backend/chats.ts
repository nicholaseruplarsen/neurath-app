import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatProvider } from '../shared/agent'
import type { ChatReady } from '../shared/chat-ready'
import { readJsonCached } from './json-cache'
import type { SessionSummary } from '../shared/sessions'

export interface ManagedChat {
  provider?: ChatProvider
  codexSessionId?: string
  codexModel?: string
  claudeModel?: string
  neonConversation?: string
  neonSeen?: string
  acpSessions?: Partial<Record<'agy' | 'codex', string>>
  acpSeen?: Partial<Record<'agy' | 'codex', string>>
  claudeEffort?: 'low' | 'medium'
  autoCompactWindow?: number
  id: string
  title?: string
  createdAt: string
  lastOpenedAt: string
  archived?: boolean
  archiveWhenLeft?: boolean
  keepOpen?: boolean
  cwd?: string
  box?: string
  host?: string
  hostFallback?: boolean
  cloud?: { repo: string; session?: string; url?: string; issue?: number; startedAt?: string; seen?: number; seenAt?: string; misses?: number }
  home?: string
  standIn?: { home: string; why: string; at: string; logSize: number }
  taskHost?: string | null
  forkOf?: string
  forkAt?: string
  rewinds?: Rewind[]
  project?: { id: string; name: string }
  role?: 'coordinator'
  coordinator?: string
  scope?: 'venture' | 'research' | 'compute' | 'jarvis' | 'speed' | 'lean' | 'sentinel'
  members?: string[]
  icon?: string
  color?: string
  agentName?: string
  made?: { brief?: string; dirs?: string[]; group?: string; company?: string }
  judge?: 'speed' | 'research' | 'lean'
  roleTag?: string
  reports?: string[]
  dirs?: string[]
  ready?: ChatReady
  runtime?: 'shared'
  claudeRunner?: 'acp' | 'cli'
  bigPicture?: boolean
  group?: string[]
}

export interface Rewind {
  from: string
  at: string
  end: string
  done?: boolean
}

interface Registry {
  chats: ManagedChat[]
}

const parseRegistry = (text: string): ManagedChat[] => (JSON.parse(text) as Registry).chats ?? []

export class ChatRegistry {
  private file: string

  constructor(dir: string) {
    this.file = join(dir, 'chats.json')
  }

  read(): ManagedChat[] {
    try {
      return readJsonCached(this.file, parseRegistry, []).slice()
    } catch {
      return []
    }
  }

  private readForWrite(): ManagedChat[] {
    let text: string
    try {
      text = readFileSync(this.file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw e
    }
    try {
      return (JSON.parse(text) as Registry).chats ?? []
    } catch (e) {
      throw new Error(`${this.file} doesn’t parse (${(e as Error).message}); fix it or restore it before chats can change`)
    }
  }

  change<T>(fn: (chats: ManagedChat[]) => T): T {
    const chats = this.readForWrite()
    const out = fn(chats)
    this.write(chats)
    return out
  }

  private write(chats: ManagedChat[]): void {
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ chats } satisfies Registry, null, 2))
    renameSync(tmp, this.file)
  }

  get(id: string): ManagedChat | undefined {
    return this.read().find((c) => c.id === id)
  }

  ensure(id: string, now = new Date().toISOString()): ManagedChat {
    const chats = this.readForWrite()
    const found = chats.find((c) => c.id === id)
    if (found) return found
    const chat = { id, createdAt: now, lastOpenedAt: now }
    this.write([...chats, chat])
    return chat
  }

  update(id: string, change: Partial<Omit<ManagedChat, 'id' | 'createdAt'>>): ManagedChat {
    const chats = this.readForWrite()
    const i = chats.findIndex((c) => c.id === id)
    if (i < 0) throw new Error('That chat isn’t one Neurath manages')
    const next = { ...chats[i], ...change }
    if (change.title !== undefined && !change.title.trim()) delete next.title
    chats[i] = next
    this.write(chats)
    return next
  }
}

export function withNeurathTitles(list: SessionSummary[], chats: ManagedChat[]): SessionSummary[] {
  const names = new Map(chats.filter((c) => c.title).map((c) => [`${c.provider ?? 'claude-code'}:${c.codexSessionId ?? c.id}`, c.title!]))
  if (!names.size) return list
  return list.map((s) => {
    const title = names.get(`${s.provider}:${s.id}`)
    return title && title !== s.title ? { ...s, title } : s
  })
}
