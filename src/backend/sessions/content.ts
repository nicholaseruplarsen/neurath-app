import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Recalled, SessionHit, SessionSearch, SessionSummary } from '../../shared/sessions'
import { isPlumbing } from './claude'
import { isInjected, messageText } from './codex'

type Role = 'user' | 'assistant'

interface Entry {
  offset: number
  text: string
  at: number[]
  roles: Role[]
}

const MESSAGE_CHARS = 20_000
const CHUNK = 4 * 1024 * 1024

function claudeMessage(line: string): { role: Role; text: string } | null {
  if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return null
  let o: any
  try {
    o = JSON.parse(line)
  } catch {
    return null
  }
  if (o.isSidechain || o.isMeta || o.isCompactSummary) return null
  const content = o.message?.content
  if (o.type === 'user') {
    const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text) : []
    const text = texts.filter((t: string) => !isPlumbing(t)).join('\n\n').trim()
    return text ? { role: 'user', text } : null
  }
  if (o.type === 'assistant' && Array.isArray(content)) {
    const text = content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n\n').trim()
    return text ? { role: 'assistant', text } : null
  }
  return null
}

function codexMessage(line: string): { role: Role; text: string } | null {
  if (!line.includes('"type":"message"')) return null
  let o: any
  try {
    o = JSON.parse(line)
  } catch {
    return null
  }
  const p = o?.payload
  if (o?.type !== 'response_item' || p?.type !== 'message' || (p.role !== 'user' && p.role !== 'assistant')) return null
  const text = messageText(p).trim()
  return text && !isInjected(text) ? { role: p.role, text } : null
}

const VERSION = createHash('sha256').update(claudeMessage.toString()).update(codexMessage.toString()).update(String(MESSAGE_CHARS)).digest('hex').slice(0, 16)

export class ContentIndex {
  private entries = new Map<string, Entry>()
  private lower = new Map<string, string>()
  private updating: Promise<void> | null = null
  private again: SessionSummary[] | null = null
  private saving: NodeJS.Timeout | null = null
  private dirty = new Set<string>()
  private readonly dir: string | null

  constructor(private readonly file: string | null) {
    this.dir = file ? file.replace(/\.json$/, '') : null
    if (!file || !this.dir) return
    let names: string[] = []
    try {
      names = readdirSync(this.dir).filter((n) => n.endsWith('.json'))
    } catch {
    }
    for (const name of names) {
      try {
        const kept = JSON.parse(readFileSync(join(this.dir, name), 'utf8')) as { version?: string; path?: string; entry?: Entry }
        if (kept.version === VERSION && kept.path && kept.entry) this.entries.set(kept.path, kept.entry)
      } catch {
      }
    }
    if (names.length) return
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8'))
      if (kept.version === VERSION)
        for (const [path, e] of Object.entries(kept.entries ?? {})) {
          this.entries.set(path, e as Entry)
          this.dirty.add(path)
        }
      if (this.dirty.size) this.keep()
    } catch {
    }
  }

  update(sessions: SessionSummary[]): Promise<void> {
    if (this.updating) {
      this.again = sessions
      return this.updating
    }
    this.updating = (async () => {
      try {
        await this.read(sessions)
      } finally {
        this.updating = null
      }
      const next = this.again
      this.again = null
      if (next) await this.update(next)
    })()
    return this.updating
  }

  private async read(sessions: SessionSummary[]): Promise<void> {
    const present = new Set(sessions.map((s) => s.path))
    let changed = false
    for (const path of this.entries.keys())
      if (!present.has(path)) {
        this.entries.delete(path)
        this.lower.delete(path)
        this.dirty.add(path)
        changed = true
      }
    const queue = [...sessions]
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) if (await this.readOne(s)) changed = true
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    if (changed) this.keep()
  }

  private async readOne(s: SessionSummary): Promise<boolean> {
    const extract = s.provider === 'codex' ? codexMessage : claudeMessage
    let entry = this.entries.get(s.path)
    let size: number
    try {
      size = (await stat(s.path)).size
    } catch {
      return false
    }
    if (entry && size < entry.offset) entry = undefined
    if (entry && size === entry.offset) return false
    const e: Entry = entry ?? { offset: 0, text: '', at: [], roles: [] }
    const before = e.text.length
    const fh = await open(s.path, 'r').catch(() => null)
    if (!fh) return false
    try {
      let rest = Buffer.alloc(0)
      let pos = e.offset
      while (pos < size) {
        const { bytesRead, buffer } = await fh.read({ buffer: Buffer.alloc(Math.min(CHUNK, size - pos)), position: pos })
        if (!bytesRead) break
        pos += bytesRead
        const data = rest.length ? Buffer.concat([rest, buffer.subarray(0, bytesRead)]) : buffer.subarray(0, bytesRead)
        const end = data.lastIndexOf(0x0a)
        if (end < 0) {
          rest = data
          continue
        }
        for (const line of data.subarray(0, end).toString('utf8').split('\n')) {
          const m = line && extract(line)
          if (!m) continue
          e.at.push(e.text.length ? e.text.length + 2 : 0)
          e.roles.push(m.role)
          e.text += (e.text.length ? '\n\n' : '') + (m.text.length > MESSAGE_CHARS ? `${m.text.slice(0, MESSAGE_CHARS)}…` : m.text)
        }
        rest = data.subarray(end + 1)
      }
      e.offset = pos - rest.length
    } finally {
      await fh.close()
    }
    this.entries.set(s.path, e)
    this.dirty.add(s.path)
    if (e.text.length !== before || !entry) this.lower.delete(s.path)
    return true
  }

  indexed(sessions: SessionSummary[]): number {
    return sessions.filter((s) => this.entries.has(s.path)).length
  }

  search(query: string, sessions: SessionSummary[], limit = 100): SessionSearch {
    const q = query.trim().toLowerCase()
    const words = [...new Set(q.split(/\s+/).filter(Boolean))]
    const hits: (SessionHit & { updatedAt: string })[] = []
    if (words.length)
      for (const s of sessions) {
        const e = this.entries.get(s.path)
        if (!e?.text) continue
        const low = this.lowered(s.path, e)
        const phrase = low.includes(q)
        if (!phrase && !words.every((w) => low.includes(w))) continue
        const needle = phrase ? q : words.reduce((a, b) => (b.length > a.length ? b : a))
        const found: number[] = []
        for (let i = low.indexOf(needle); i >= 0 && found.length < 50; i = low.indexOf(needle, i + needle.length)) found.push(i)
        hits.push({ provider: s.provider, id: s.id, phrase, matches: found.length, snippets: snippets(e, found, needle.length), updatedAt: s.updatedAt })
      }
    hits.sort((a, b) => Number(b.phrase) - Number(a.phrase) || b.updatedAt.localeCompare(a.updatedAt))
    return { hits: hits.slice(0, limit).map(({ updatedAt: _, ...h }) => h), indexed: this.indexed(sessions), total: sessions.length }
  }

  grep(re: RegExp, sessions: SessionSummary[], limit = 100): SessionSearch {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
    const hits: SessionHit[] = []
    for (const s of sessions) {
      const e = this.entries.get(s.path)
      if (!e?.text) continue
      g.lastIndex = 0
      const found: number[] = []
      let length = 0
      for (let m = g.exec(e.text); m && found.length < 50; m = g.exec(e.text)) {
        found.push(m.index)
        length ||= m[0].length
        if (!m[0].length) g.lastIndex++
      }
      if (found.length) hits.push({ provider: s.provider, id: s.id, phrase: true, matches: found.length, snippets: snippets(e, found, length) })
      if (hits.length >= limit) break
    }
    return { hits, indexed: this.indexed(sessions), total: sessions.length }
  }

  async recall(prompt: string, sessions: SessionSummary[], opts: { near: string | null; exclude: string[] }, limit = 3): Promise<Recalled[]> {
    const words = keywords(prompt)
    if (words.length < MATCHED) return []
    const pool = sessions.filter((s) => !opts.exclude.includes(s.id) && this.entries.get(s.path)?.text)
    const entries = pool.map((s) => this.entries.get(s.path)!)
    const hits: { at: number; k: number }[][] = []
    let slice = performance.now()
    for (const [i, s] of pool.entries()) {
      if (performance.now() - slice > 8) {
        await new Promise((r) => setImmediate(r))
        slice = performance.now()
      }
      const low = this.entries.get(s.path) === entries[i] ? this.lowered(s.path, entries[i]) : entries[i].text.toLowerCase()
      const first = words.map((w) => findWord(low, w))
      const found: { at: number; k: number }[] = []
      if (first.filter((j) => j >= 0).length < MATCHED) first.forEach((j, k) => j >= 0 && found.push({ at: j, k }))
      else
        words.forEach((w, k) => {
          for (let j = first[k], n = 0; j >= 0 && n < 2000; j = findWord(low, w, j + 1), n++) found.push({ at: j, k })
        })
      hits.push(found.sort((a, b) => a.at - b.at))
    }
    const holding = words.map((_, k) => hits.filter((h) => h.some((x) => x.k === k)).length)
    const weight = holding.map((n) => Math.log(1 + pool.length / Math.max(1, n)))
    const total = weight.reduce((a, b) => a + b, 0)
    const found: (Recalled & { score: number })[] = []
    pool.forEach((s, i) => {
      const h = hits[i]
      if (new Set(h.map((x) => x.k)).size < MATCHED) return
      const e = entries[i]
      const message = h.map((x) => messageAt(e.at, x.at))
      const count = new Array<number>(words.length).fill(0)
      let held = 0
      let best = { score: 0, from: 0, to: 0 }
      for (let l = 0, r = 0; r < h.length; r++) {
        if (count[h[r].k]++ === 0) held += weight[h[r].k]
        while (message[l] !== message[r] || h[r].at - h[l].at > SPAN) if (--count[h[l++].k] === 0) held -= weight[h[l - 1].k]
        if (held > best.score + 1e-9) best = { score: held, from: l, to: r }
      }
      const matched = [...new Set(h.slice(best.from, best.to + 1).map((x) => x.k))]
      const score = best.score / total
      if (matched.length < MATCHED || score < CLEARLY) return
      const rarest = matched.reduce((a, b) => (weight[b] > weight[a] || (weight[b] === weight[a] && words[b].length > words[a].length) ? b : a))
      const at = h.slice(best.from, best.to + 1).find((x) => x.k === rarest)!.at
      const m = message[best.from]
      const passages = [{ role: e.roles[m], text: excerpt(e, m, h[best.from].at, 360) }]
      if (e.roles[m] === 'user' && e.roles[m + 1] === 'assistant') passages.push({ role: 'assistant', text: excerpt(e, m + 1, e.at[m + 1], 360) })
      const find = e.text.slice(at, at + 120).match(/^[\p{L}\p{N}_]+(?:[-.'][\p{L}\p{N}_]+)*(?: [\p{L}\p{N}_]+(?:[-.'][\p{L}\p{N}_]+)*){0,2}/u)?.[0] ?? words[rarest]
      found.push({ provider: s.provider, id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, path: s.path, message: m + 1, passages, find, score: score + (opts.near && s.cwd === opts.near ? 0.1 : 0) })
    })
    found.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt))
    const seen = new Set<string>()
    return found
      .filter((r) => !seen.has(r.passages[0].text) && seen.add(r.passages[0].text))
      .slice(0, limit)
      .map(({ score: _, ...r }) => r)
  }

  private lowered(path: string, e: Entry): string {
    let low = this.lower.get(path)
    if (low === undefined) this.lower.set(path, (low = e.text.toLowerCase()))
    return low
  }

  private keep(): void {
    const dir = this.dir
    if (!dir || this.saving) return
    this.saving = setTimeout(() => void this.save(dir).finally(() => (this.saving = null)), 60_000)
    this.saving.unref()
  }

  private async save(dir: string): Promise<void> {
    await mkdir(dir, { recursive: true }).catch(() => undefined)
    const paths = [...this.dirty]
    this.dirty.clear()
    for (const path of paths) {
      const name = join(dir, `${createHash('sha1').update(path).digest('hex').slice(0, 24)}.json`)
      const e = this.entries.get(path)
      try {
        if (!e) await rm(name, { force: true })
        else {
          await writeFile(`${name}.tmp`, JSON.stringify({ version: VERSION, path, entry: e }))
          await rename(`${name}.tmp`, name)
        }
      } catch {
        this.dirty.add(path)
      }
    }
    if (this.file) await rm(this.file, { force: true }).catch(() => undefined)
    if (this.dirty.size) this.keep()
  }
}

function snippets(e: Entry, found: number[], length: number): SessionHit['snippets'] {
  const out: SessionHit['snippets'] = []
  const used = new Set<number>()
  for (const i of found) {
    const m = messageAt(e.at, i)
    if (used.has(m)) continue
    used.add(m)
    const start = e.at[m]
    const end = m + 1 < e.at.length ? e.at[m + 1] - 2 : e.text.length
    const from = Math.max(start, i - 60)
    const to = Math.min(end, i + length + 100)
    const lead = from > start ? '…' : ''
    const text = `${lead}${e.text.slice(from, to).replace(/\s+/g, ' ')}${to < end ? '…' : ''}`
    const at = text.toLowerCase().indexOf(e.text.slice(i, i + length).toLowerCase().replace(/\s+/g, ' '))
    out.push({ text, at: Math.max(0, at), length, role: e.roles[m] })
    if (out.length === 2) break
  }
  return out
}

const MATCHED = 3
const SPAN = 400
const CLEARLY = 0.75

const COMMON = new Set(
  (
    'the and for are but not you all any can had her was one our out get has him his how its may new now old see two who did let put say she too use way why yes ' +
    'this that with from have what when where which will would could should there their them they then than these those into onto about after again also ' +
    'been before being both does doing done each even every here just like make made many more most much must only other over same some such sure take ' +
    'very want well were while your yours okay please thanks thank need know think look looks seem seems still really something anything thing things ' +
    'because first last next able already actually maybe again ' +
    'can\'t don\'t it\'s i\'m let\'s that\'s what\'s there\'s'
  ).split(' ')
)

function keywords(prompt: string): string[] {
  const words = prompt.toLowerCase().match(/[\p{L}\p{N}_]+(?:['.-][\p{L}\p{N}_]+)*/gu) ?? []
  return [...new Set(words.filter((w) => w.length >= 3 && !COMMON.has(w) && !/^\d+$/.test(w)))].slice(0, 16)
}

const WORDY = /[\p{L}\p{N}_]/u

function findWord(low: string, word: string, from = 0): number {
  for (let i = low.indexOf(word, from); i >= 0; i = low.indexOf(word, i + 1)) {
    if (i > 0 && WORDY.test(low[i - 1])) continue
    if (word.length < 4 && i + word.length < low.length && WORDY.test(low[i + word.length])) continue
    return i
  }
  return -1
}

function excerpt(e: Entry, m: number, i: number, chars: number): string {
  const start = e.at[m]
  const end = m + 1 < e.at.length ? e.at[m + 1] - 2 : e.text.length
  let from = Math.max(start, Math.min(i - 80, end - chars))
  if (from > start) from = Math.min(i, e.text.indexOf(' ', from) + 1 || from)
  const to = Math.min(end, from + chars)
  return `${from > start ? '…' : ''}${e.text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < end ? '…' : ''}`
}

function messageAt(at: number[], i: number): number {
  let lo = 0
  let hi = at.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (at[mid] <= i) lo = mid
    else hi = mid - 1
  }
  return lo
}
