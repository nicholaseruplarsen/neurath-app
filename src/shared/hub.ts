export type HubItemState = 'todo' | 'doing' | 'done'
export interface HubItem { text: string; state: HubItemState; finding: string | null }
export interface HubSeat { who: string; mandate: string | null; items: HubItem[] }
export interface HubLogEntry { file: string; who: string; title: string; at: string; text: string }
export interface HubVerdict { at: string; command: string; ok: boolean; code: number | null; ms: number; tail: string }
export interface Hub { title: string; goal: string; judge: string | null; seats: HubSeat[]; log: HubLogEntry[]; verdict: HubVerdict | null }
export type HubView = { ok: true; folder: string; hub: Hub } | { ok: false; reason: string }
export type HubResult = { ok: true; file: string } | { ok: false; reason: string }

const MARK: Record<string, HubItemState> = { ' ': 'todo', '~': 'doing', x: 'done', X: 'done' }
const TAIL_LINES = 20
const TAIL_CHARS = 2000

export function parseHubHead(text: string, fallback: string): Pick<Hub, 'title' | 'goal' | 'judge'> {
  let title: string | null = null
  let judge: string | null = null
  const goal: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const h = /^#\s+(.+)$/.exec(line)
    const j = /^judge:\s*(.+)$/i.exec(line)
    if (h && title == null) title = h[1].trim()
    else if (j) judge = j[1].trim()
    else goal.push(line)
  }
  return { title: title ?? fallback, goal: goal.join('\n').trim(), judge }
}

export function parseSeat(file: string, text: string): HubSeat {
  let who = file.replace(/\.md$/i, '')
  let mandate: string | null = null
  const items: HubItem[] = []
  for (const line of text.split(/\r?\n/)) {
    const h = /^#\s+(.+)$/.exec(line)
    const m = /^mandate:\s*(.+)$/i.exec(line)
    const i = /^\s*[-*]\s+\[([ ~xX])\]\s+(.+)$/.exec(line)
    if (h) who = h[1].trim()
    else if (m) mandate = m[1].trim()
    else if (i) {
      const [body, ...rest] = i[2].split(/\s+—\s+/)
      items.push({ text: body.trim(), state: MARK[i[1]], finding: rest.length ? rest.join(' — ').trim() : null })
    }
  }
  return { who, mandate, items }
}

export function parseLogEntry(file: string, text: string, modifiedAt: string): HubLogEntry {
  let title = file.replace(/\.md$/i, '')
  let who = 'unknown'
  let at = modifiedAt
  const body: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const h = /^#\s+(.+)$/.exec(line)
    const b = /^by:\s*(.+)$/i.exec(line)
    const d = /^at:\s*(\S+)$/i.exec(line)
    if (h && body.length === 0 && title === file.replace(/\.md$/i, '')) title = h[1].trim()
    else if (b) who = b[1].trim()
    else if (d && !Number.isNaN(Date.parse(d[1]))) at = d[1]
    else body.push(line)
  }
  return { file, who, title, at, text: body.join('\n').trim() }
}

export function newestFirst(log: HubLogEntry[]): HubLogEntry[] {
  return [...log].sort((a, b) => b.at.localeCompare(a.at))
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'entry'
}

export function logEntryFile(at: Date, who: string, title: string): string {
  return `${at.toISOString().slice(0, 19).replace(/:/g, '')}-${slug(who)}-${slug(title)}.md`
}

export function logEntryText(who: string, title: string, at: Date, text: string): string {
  return `# ${title.trim()}\nBy: ${who.trim()}\nAt: ${at.toISOString()}\n\n${text.trim()}\n`
}

export function checkLogEntry(who: unknown, title: unknown, text: unknown): string | null {
  if (typeof who !== 'string' || !who.trim()) return 'Say who wrote it.'
  if (typeof title !== 'string' || !title.trim()) return 'Give it a title.'
  if (/[\r\n]/.test(who) || /[\r\n]/.test(title)) return 'Who and title must be one line each.'
  if (typeof text !== 'string' || !text.trim()) return 'The entry is empty.'
  return null
}

export function judgeVerdict(command: string, code: number | null, output: string, at: Date, ms: number): HubVerdict {
  const tail = output.split(/\r?\n/).slice(-TAIL_LINES).join('\n').slice(-TAIL_CHARS)
  return { at: at.toISOString(), command, ok: code === 0, code, ms, tail }
}

export function parseVerdict(text: string | null): HubVerdict | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as Partial<HubVerdict>
    return typeof v.at === 'string' && typeof v.ok === 'boolean' && typeof v.command === 'string'
      ? { at: v.at, command: v.command, ok: v.ok, code: typeof v.code === 'number' ? v.code : null, ms: typeof v.ms === 'number' ? v.ms : 0, tail: typeof v.tail === 'string' ? v.tail : '' }
      : null
  } catch {
    return null
  }
}

export function hubCounts(hub: Hub): Record<HubItemState, number> {
  const n: Record<HubItemState, number> = { todo: 0, doing: 0, done: 0 }
  for (const s of hub.seats) for (const i of s.items) n[i.state]++
  return n
}
