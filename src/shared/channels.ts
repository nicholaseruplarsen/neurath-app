export interface ChannelThread {
  id: string
  title: string | null
  replies: number
  state: 'working' | 'waiting' | 'idle' | 'resolved'
  sessions: string[]
  updatedAt: string | null
  pulls?: ChannelPull[]
}

export interface ChannelPull {
  url: string
  repo: string
  number: number
  state: 'draft' | 'open' | 'merged' | 'closed' | null
  branch: string | null
}

export interface ChannelMessage {
  id: string
  at: string
  from: 'you' | 'member' | 'claude' | 'system'
  author: string | null
  body: string
  notice: string | null
  status: string | null
  threadRoot: string | null
  link: string | null
  thread: ChannelThread | null
  routedTo?: string[]
  forwarded?: { text: string; ids: string[] } | null
  files?: string[]
  images?: { id: string; name: string; mime: string }[]
  divider?: boolean
}

export type ChannelView =
  | {
      ok: true
      source: 'api' | 'log'
      note: string | null
      messages: ChannelMessage[]
      threads: ChannelThread[]
    }
  | { ok: false; reason: string }

export type ThreadView =
  | { ok: true; source: 'api' | 'log'; note: string | null; thread: ChannelThread | null; messages: ChannelMessage[] }
  | { ok: false; reason: string }
