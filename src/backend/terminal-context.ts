import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Terminals } from './terminals'

const run = promisify(execFile)

export interface TerminalMeta {
  open: boolean
  auto: boolean
  lines: number
  active: string | null
  terms: { key: string; id: string | null; shared: boolean }[]
}

export function barePrompt(text: string): boolean {
  return /^\S.{0,200}?[%$#>❯»λ]$/.test(text.trimEnd()) || /^[%$#>❯»λ]+$/.test(text.trim())
}
const TAIL_BYTES = 512 * 1024
export const MAX_LINES = 500
export const DEFAULT_LINES = 30

export interface Drawn {
  lines: { text: string; at: number }[]
  title: string | null
  cwd: string | null
  command: { line: string; exit: number | null; running: boolean } | null
  fullscreen: boolean
}

export function draw(data: string, from: number): Drawn {
  let i = 0
  if (from > 0) {
    const nl = data.indexOf('\n')
    i = nl < 0 ? data.length : nl + 1
  }
  let lines: { chars: string[]; at: number }[] = [{ chars: [], at: from + i }]
  let row = 0
  let col = 0
  let saved: typeof lines | null = null
  let title: string | null = null
  let cwd: string | null = null
  let pending: string | null = null
  let command: Drawn['command'] = null
  const line = () => {
    while (lines.length <= row) lines.push({ chars: [], at: from + i })
    return lines[row]
  }
  const put = (ch: string) => {
    if (saved) return
    const l = line()
    if (!l.chars.some((c) => c.trim())) l.at = from + i
    while (l.chars.length < col) l.chars.push(' ')
    l.chars[col++] = ch
  }
  const osc = (body: string) => {
    const semi = body.indexOf(';')
    const code = semi < 0 ? body : body.slice(0, semi)
    const rest = semi < 0 ? '' : body.slice(semi + 1)
    if (code === '0' || code === '2') title = rest
    else if (code === '7') {
      const m = /^file:\/\/[^/]*(\/.*)$/.exec(rest)
      if (m) {
        try {
          cwd = decodeURIComponent(m[1])
        } catch {
          cwd = m[1]
        }
      }
    } else if (code === '633' && rest.startsWith('E;')) pending = rest.slice(2)
    else if (code === '133') {
      if (rest === 'C') command = { line: pending ?? '', exit: null, running: true }
      else if (rest.startsWith('D') && command?.running) command = { ...command, exit: Number(rest.split(';')[1]) || 0, running: false }
      if (rest === 'C') pending = null
    }
  }
  while (i < data.length) {
    const ch = data[i]
    if (ch === '\x1b') {
      const next = data[i + 1]
      if (next === '[') {
        let j = i + 2
        while (j < data.length && !(data.charCodeAt(j) >= 0x40 && data.charCodeAt(j) <= 0x7e)) j++
        const params = data.slice(i + 2, j)
        const final = data[j]
        const n = (k = 0, d = 1) => {
          const v = parseInt(params.replace(/^[?>=]/, '').split(';')[k] ?? '', 10)
          return Number.isFinite(v) ? v : d
        }
        if (/^\?(1049|1047|47)$/.test(params) && (final === 'h' || final === 'l')) {
          if (final === 'h' && !saved) saved = lines
          else if (final === 'l' && saved) {
            lines = saved
            saved = null
            row = lines.length - 1
            col = 0
          }
        } else if (!saved) {
          if (final === 'K') {
            const l = line()
            const mode = n(0, 0)
            if (mode === 0) l.chars.length = Math.min(l.chars.length, col)
            else if (mode === 2) l.chars = []
            else for (let k = 0; k <= col && k < l.chars.length; k++) l.chars[k] = ' '
          } else if (final === 'J' && (n(0, 0) === 2 || n(0, 0) === 3)) {
            lines = [{ chars: [], at: from + j + 1 }]
            row = 0
            col = 0
          } else if (final === 'J' && n(0, 0) === 0) {
            line().chars.length = Math.min(line().chars.length, col)
            lines.length = row + 1
          } else if (final === 'A') row = Math.max(0, row - n())
          else if (final === 'B') row += n()
          else if (final === 'C') col += n()
          else if (final === 'D') col = Math.max(0, col - n())
          else if (final === 'G') col = Math.max(0, n() - 1)
          else if (final === 'H' || final === 'f') {
            if (!params || params === '1;1') col = 0
            else col = Math.max(0, n(1) - 1)
          }
        }
        i = j + 1
        continue
      }
      if (next === ']') {
        let j = i + 2
        let end = -1
        while (j < data.length) {
          if (data[j] === '\x07') {
            end = j + 1
            break
          }
          if (data[j] === '\x1b' && data[j + 1] === '\\') {
            end = j + 2
            break
          }
          j++
        }
        if (end < 0) break
        osc(data.slice(i + 2, data[end - 1] === '\x07' ? end - 1 : end - 2))
        i = end
        continue
      }
      if (next === 'P' || next === '_' || next === '^') {
        const end = data.indexOf('\x1b\\', i + 2)
        i = end < 0 ? data.length : end + 2
        continue
      }
      i += next === '(' || next === ')' || next === '#' ? 3 : 2
      continue
    }
    if (ch === '\r') col = 0
    else if (ch === '\n') {
      row++
      col = 0
      line()
    } else if (ch === '\b') col = Math.max(0, col - 1)
    else if (ch === '\t') col = (Math.floor(col / 8) + 1) * 8
    else if (ch >= ' ' || ch > '\x7f') put(ch)
    i++
  }
  const out = lines.map((l) => ({ text: l.chars.join('').replace(/\s+$/, ''), at: l.at }))
  while (out.length && !out[out.length - 1].text) out.pop()
  return { lines: out, title, cwd, command, fullscreen: !!saved }
}

const SECRET_NAME = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|CREDENTIALS?|AUTH|COOKIE|SESSION)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)([^\s"']+)\3/gi
const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/g,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g,
  /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\b(?:hf|glpat|npm|pypi|dop_v1|tskey|cfut|r8)_[A-Za-z0-9_-]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g
]

export function redact(text: string): string {
  let s = text
  for (const re of PATTERNS) s = s.replace(re, '[redacted]')
  s = s.replace(/\b(Authorization|Proxy-Authorization|X-Api-Key|Api-Key|Cookie|Set-Cookie)(\s*:\s*)(?:(Bearer|Basic|Token)\s+)?[^\s'"]+/gi, (_m, h, sep, scheme) => `${h}${sep}${scheme ? `${scheme} ` : ''}[redacted]`)
  s = s.replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{12,}/g, '$1 [redacted]')
  s = s.replace(SECRET_NAME, (m, name, sep, q, value) => (value === '[redacted]' || /^\$/.test(value) || /^(Bearer|Basic|Token)$/i.test(value) ? m : `${name}${sep}${q}[redacted]${q}`))
  s = s.replace(/(--?(?:password|passwd|token|api-key|apikey|secret|auth)(?:=|\s+))(["']?)[^\s"']+\2/gi, '$1$2[redacted]$2')
  s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^/\s@]+@/gi, '$1[redacted]@')
  return s
}

export function atPasswordPrompt(lines: { text: string }[]): boolean {
  const last = [...lines].reverse().find((l) => l.text.trim())?.text ?? ''
  return /(password|passphrase|passcode|pin|one-time code|verification code|otp|2fa code)\b[^\n]{0,60}[:?]\s*$/i.test(last) || /^\[sudo\]/i.test(last.trim())
}

async function shellCwd(pid: number | undefined): Promise<string | null> {
  if (!pid) return null
  try {
    const { stdout } = await run('pgrep', ['-P', String(pid)], { timeout: 2000 })
    const shell = stdout.split('\n').find(Boolean)
    if (!shell) return null
    if (process.platform === 'linux') {
      const { readlinkSync } = await import('node:fs')
      return readlinkSync(`/proc/${shell}/cwd`)
    }
    const { stdout: out } = await run('lsof', ['-a', '-d', 'cwd', '-p', shell, '-Fn'], { timeout: 2000 })
    return out.split('\n').find((l) => l.startsWith('n'))?.slice(1) ?? null
  } catch {
    return null
  }
}

export interface TerminalInfo {
  tab: string
  name: string
  index: number
  active: boolean
  shared: boolean
  cwd: string | null
  command: string | null
  running: boolean
  idleMin: number | null
}

export interface TerminalRead extends TerminalInfo {
  lines: number
  text: string
  note?: string
}

export class TerminalContext {
  private meta: TerminalMeta | null = null
  private metaAt = 0
  private attached = new Map<string, number>()

  constructor(private terminals: Terminals) {}

  setMeta(m: TerminalMeta): void {
    const lines = Math.min(MAX_LINES, Math.max(1, Math.round(Number(m?.lines) || DEFAULT_LINES)))
    const terms = Array.isArray(m?.terms) ? m.terms.filter((t) => t && typeof t.key === 'string').map((t) => ({ key: t.key, id: typeof t.id === 'string' ? t.id : null, shared: t.shared !== false })) : []
    this.meta = { open: !!m?.open, auto: m?.auto !== false, lines, active: typeof m?.active === 'string' ? m.active : null, terms }
    this.metaAt = Date.now()
  }

  private terms() {
    const m = this.meta
    if (!m) return null
    return { ...m, open: m.open && Date.now() - this.metaAt < 60_000 }
  }

  private async info(t: TerminalMeta['terms'][number], index: number, m: TerminalMeta) {
    const tail = t.id ? await this.terminals.tail(t.id, TAIL_BYTES) : null
    const drawn = tail ? draw(tail.data, tail.from) : null
    const last = tail ? Math.max(tail.inAt, tail.outAt) : 0
    const info: TerminalInfo = {
      tab: t.key,
      name: drawn?.title?.trim() || `Terminal ${index + 1}`,
      index: index + 1,
      active: t.key === (m.active ?? m.terms[0]?.key),
      shared: t.shared,
      cwd: drawn?.cwd ?? (tail?.running ? await shellCwd(tail.pid) : null),
      command: drawn?.command?.line || null,
      running: !!drawn?.command?.running,
      idleMin: last ? Math.round((Date.now() - last) / 60_000) : null
    }
    return { info, tail, drawn }
  }

  async list(): Promise<TerminalInfo[] | { note: string }> {
    const m = this.terms()
    if (!m || !m.terms.length) return { note: 'No terminal is open in Neurath’s window.' }
    return Promise.all(m.terms.map(async (t, i) => (await this.info(t, i, m)).info))
  }

  async read(tab?: string, lines?: number): Promise<TerminalRead> {
    const m = this.terms()
    if (!m || !m.terms.length) throw new Error('No terminal is open in Neurath’s window.')
    const want = String(tab ?? '').trim()
    const n = Math.min(MAX_LINES, Math.max(1, Math.round(Number(lines) || DEFAULT_LINES)))
    let pick = want ? m.terms.findIndex((t) => t.key === want) : m.terms.findIndex((t) => t.key === (m.active ?? m.terms[0].key))
    if (pick < 0 && /^\d+$/.test(want)) pick = Number(want) - 1
    if (pick < 0 || !m.terms[pick]) {
      const infos = await Promise.all(m.terms.map(async (t, i) => (await this.info(t, i, m)).info))
      pick = infos.findIndex((x) => x.name.toLowerCase().includes(want.toLowerCase()))
      if (pick < 0) throw new Error(`No terminal tab "${want}"; list_terminals lists them`)
    }
    if (pick < 0) pick = 0
    const { info, tail, drawn } = await this.info(m.terms[pick], pick, m)
    if (!info.shared) throw new Error(`Owner marked tab "${info.name}" "Don't share with chats"`)
    if (!tail || !drawn) return { ...info, lines: 0, text: '', note: 'Its shell isn’t running.' }
    if (atPasswordPrompt(drawn.lines)) return { ...info, lines: 0, text: '', note: 'It is at a password prompt, so it isn’t read.' }
    if (drawn.fullscreen) return { ...info, lines: 0, text: '', note: `A full-screen program${info.command ? ` (${info.command})` : ''} holds it; its screen isn’t lines.` }
    const shown = drawn.lines.slice(-n)
    return { ...info, lines: shown.length, text: redact(shown.map((l) => l.text).join('\n')) }
  }

  async forMessage(): Promise<string | null> {
    const m = this.terms()
    if (!m || !m.auto || !m.open || !m.terms.length) return null
    const at = Math.max(0, m.terms.findIndex((t) => t.key === m.active))
    const t = m.terms[at]
    if (!t.shared || !t.id) return null
    const since = this.attached.get(t.id) ?? 0
    const first = (await this.terminals.tail(t.id, 1))?.enters.find((e) => e.at > since)
    if (!first) return null
    const { info, tail, drawn } = await this.info(t, at, m)
    if (!tail || !drawn || !tail.running || drawn.fullscreen || atPasswordPrompt(drawn.lines)) return null
    let start = drawn.lines.findIndex((l) => l.at >= first.out)
    start = start < 0 ? drawn.lines.length - 1 : Math.max(0, start - 1)
    const fresh = drawn.lines.slice(start)
    const isPrompt = (s: string) => barePrompt(s) || (fresh.length > 1 && fresh[0].text.length > s.trimEnd().length && fresh[0].text.startsWith(s.trimEnd()))
    while (fresh.length && (!fresh.at(-1)!.text.trim() || isPrompt(fresh.at(-1)!.text))) fresh.pop()
    while (fresh.length && (!fresh[0].text.trim() || barePrompt(fresh[0].text))) fresh.shift()
    if (!fresh.some((l) => l.text.trim() && !barePrompt(l.text))) return null
    this.attached.set(t.id, Date.now())
    const shown = fresh.slice(-m.lines)
    const head = [info.cwd && `cwd: ${info.cwd}`, info.command && `${info.running ? 'running' : 'last command'}: ${info.command}${!info.running && drawn.command?.exit ? ` (exit ${drawn.command.exit})` : ''}`].filter(Boolean).join(' · ')
    const body = redact([head, ...shown.map((l) => l.text)].filter((x) => x !== '' && x !== null).join('\n'))
    return terminalBlock(info.name, shown.length, body)
  }
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/[<>\n]/g, ' ')

export function terminalBlock(tab: string, lines: number, body: string): string {
  return `<terminal-context tab="${attr(tab)}" lines="${lines}">\nFrom Owner's terminal in Neurath, attached automatically: its last lines (secrets redacted). Use read_terminal for more.\n${body.replace(/<\/terminal-context>/g, '</terminal-context >')}\n</terminal-context>`
}
