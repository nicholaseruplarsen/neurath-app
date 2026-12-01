export type SendHop = 'enter' | 'drawn' | 'call' | 'mac' | 'upload' | 'uploaded' | 'relay' | 'away' | 'queued' | 'relayed' | 'acked' | 'picked' | 'stdin' | 'ready' | 'read' | 'token' | 'shown' | 'reply' | 'done'

export const HOP_ORDER: SendHop[] = ['enter', 'drawn', 'call', 'mac', 'upload', 'uploaded', 'relay', 'away', 'queued', 'relayed', 'acked', 'picked', 'stdin', 'ready', 'read', 'token', 'shown', 'reply', 'done']

export const HOP_LABEL: Record<SendHop, string> = {
  enter: 'Enter pressed',
  drawn: 'Bubble drawn',
  call: 'Window called the backend',
  mac: 'Mac backend has it',
  upload: 'Images uploading',
  uploaded: 'Images uploaded',
  relay: 'Sent to the chat’s machine',
  away: 'Chat’s machine has it',
  queued: 'In the chat’s queue',
  relayed: 'Chat’s machine answered',
  acked: 'Window got the answer',
  picked: 'Runner took it',
  stdin: 'Written to the model',
  ready: 'Model process ready',
  read: 'Model has the prompt',
  token: 'Model’s first output',
  shown: 'In the transcript',
  reply: 'Reply drawn',
  done: 'Reply done'
}

export const HOP_NOW: Record<SendHop, string> = {
  enter: 'Sending',
  drawn: 'Sending',
  call: 'Reaching the backend',
  mac: 'At the Mac backend',
  upload: 'Uploading images',
  uploaded: 'Images uploaded',
  relay: 'Crossing to the chat’s machine',
  away: 'Arrived',
  queued: 'Queued',
  relayed: 'Queued',
  acked: 'Queued',
  picked: 'Starting the model',
  stdin: 'Starting the model',
  ready: 'Model is reading it',
  read: 'Model is thinking',
  token: 'Replying',
  shown: 'The model is reading it',
  reply: 'The model is replying',
  done: 'Replied'
}

export interface SendHopStamp {
  k: SendHop
  at: number
  w: string
  note?: string
}

export interface SendTrace {
  nonce: string
  chat: string
  text?: string
  home?: string
  at: number
  hops: SendHopStamp[]
  skew?: number
}

export interface SendTraceLine {
  n: string
  ch: string
  k: SendHop
  at: number
  w: string
  note?: string
  text?: string
  home?: string
}

export function mergeTraces(lines: SendTraceLine[]): SendTrace[] {
  const by = new Map<string, SendTrace>()
  for (const l of lines) {
    if (!l || typeof l.n !== 'string' || !HOP_ORDER.includes(l.k)) continue
    let t = by.get(l.n)
    if (!t) by.set(l.n, (t = { nonce: l.n, chat: l.ch, at: l.at, hops: [] }))
    if (l.text && !t.text) t.text = l.text
    if (l.home && !t.home) t.home = l.home
    if ((!t.chat || t.chat === 'new') && l.ch) t.chat = l.ch
    const had = t.hops.find((h) => h.k === l.k)
    if (had && had.at <= l.at) continue
    if (had) t.hops.splice(t.hops.indexOf(had), 1)
    t.hops.push({ k: l.k, at: l.at, w: l.w, ...(l.note ? { note: l.note } : {}) })
  }
  return [...by.values()].map(settle).sort((a, b) => b.at - a.at)
}

const HOME_HOPS = new Set<SendHop>(['away', 'queued', 'picked', 'stdin', 'ready', 'read', 'token', 'done'])
const onHome = (h: SendHopStamp) => HOME_HOPS.has(h.k) && h.w !== 'mac' && h.w !== 'window'

export function settle(t: SendTrace): SendTrace {
  const at = (k: SendHop) => t.hops.find((h) => h.k === k)?.at
  const relay = at('relay')
  const relayed = at('relayed')
  const away = t.hops.find((h) => h.k === 'away')
  if (relay !== undefined && relayed !== undefined && away && onHome(away) && !t.skew) {
    const skew = away.at < relay ? relay - away.at : away.at > relayed ? relayed - away.at : 0
    if (skew) {
      t.skew = skew
      for (const h of t.hops) if (onHome(h)) h.at += skew
    }
  }
  t.at = at('enter') ?? Math.min(...t.hops.map((h) => h.at))
  t.hops.sort((a, b) => a.at - b.at || HOP_ORDER.indexOf(a.k) - HOP_ORDER.indexOf(b.k))
  return t
}

export function hopGaps(t: SendTrace): { k: SendHop; ms: number; since: number; w: string; note?: string }[] {
  return t.hops.map((h, i) => ({ k: h.k, ms: i ? h.at - t.hops[i - 1].at : 0, since: h.at - t.at, w: h.w, ...(h.note ? { note: h.note } : {}) }))
}

const MATCH_MS = 60_000
const sameStart = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)
const distance = (t: SendTrace, time: number) => Math.min(...[t.at, ...t.hops.filter((h) => h.k === 'picked' || h.k === 'stdin').map((h) => h.at)].map((at) => Math.abs(at - time)))

export function traceOfMessage(traces: SendTrace[], text: string, time: number): SendTrace | null {
  const head = text.trim().slice(0, 40)
  let best: SendTrace | null = null
  let bestD = MATCH_MS
  for (const t of traces) {
    if (t.text && head && !sameStart(t.text.trim().slice(0, 40), head)) continue
    const d = distance(t, time)
    if (d <= bestD) [best, bestD] = [t, d]
  }
  return best
}
