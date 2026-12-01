import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { bridgeFile } from './bridge'
import { decodeBridge, encodeBridge, type BridgeInfo } from '../shared/bridge'
import { LEFT_OUT, UI_ACTIONS, confirmWhy, isRoutine, macOnly, tierOf, type ControlLogEntry, type Tier } from '../shared/control'

const macBridgeFile = () => join(homedir(), '.neurath', 'mac-bridge.json')
const macRouteFile = () => join(homedir(), '.neurath', 'mac-route.json')

export function macRouteBridge(): BridgeInfo | null {
  try {
    const l = JSON.parse(readFileSync(macRouteFile(), 'utf8')) as BridgeInfo & { up?: boolean }
    if (!l.up || !l.token) return null
    process.kill(l.pid, 0)
    return l
  } catch {
    return null
  }
}

function macBridge(method: string, force = false): BridgeInfo | null {
  if (!force && (!macOnly(method) || !existsSync(macBridgeFile()))) return null
  const link = macRouteBridge()
  if (link) return link
  try {
    const b = JSON.parse(readFileSync(macBridgeFile(), 'utf8')) as BridgeInfo
    process.kill(b.pid, 0)
    return b
  } catch {
    throw new Error(`${method} needs the Mac (the window, its terminal, Finder or its settings), and the Mac isn’t connected now: it is asleep or Neurath is closed. Carry on without it, or ask again once it is back.`)
  }
}

export const macCall = (method: string, args: unknown[]): Promise<unknown> => backendCall(method, args, undefined, true)

export function backendCall(method: string, args: unknown[], agent?: string, mac = false): Promise<unknown> {
  let info: BridgeInfo
  try {
    info = macBridge(method, mac) ?? JSON.parse(readFileSync(bridgeFile(), 'utf8'))
  } catch (e) {
    return Promise.reject(/needs the Mac/.test((e as Error).message) ? e : new Error('Neurath isn’t running (no ~/.neurath/bridge.json), so the app can’t be reached'))
  }
  const origin = `http://127.0.0.1:${info.port}`
  const body = encodeBridge({ method, args, ...(agent ? { agent } : { client: 'relay' }) })
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: info.port, path: '/call', method: 'POST', headers: { authorization: `Bearer ${info.token}`, origin, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode !== 200) return reject(new Error(`Neurath’s backend refused the call (${res.statusCode}): ${text}`))
          try {
            const reply = decodeBridge(text) as { ok: boolean; value?: unknown; error?: string }
            if (reply.ok) resolve(reply.value)
            else reject(new Error(reply.error ?? 'The call failed'))
          } catch (e) {
            reject(e)
          }
        })
      }
    )
    req.setTimeout(60_000, () => req.destroy(new Error(`${method} took over a minute`)))
    req.on('error', (e) => reject(new Error(`Can’t reach Neurath’s backend: ${e.message}`)))
    req.end(body)
  })
}

const USER_SAID = {
  type: 'string',
  description:
    'For an action that needs the user’s go-ahead: their words asking for it, quoted exactly from one of their recent messages in this chat. For a routine method (restarting the preview or a runner, retrying or sending a queued message), a <from-jarvis> go-ahead in this chat counts too: quote Jarvis’s words. Never invent or paraphrase them; without them, ask first.'
}

const CARD_ID = { type: 'string', description: 'A card’s session id, or its first 8 characters' }

export const CARD_TOOLS = [
  {
    name: 'list_cards',
    description:
      'List the session cards in the Harness grid (the user’s right pane: every chat working on Neurath in the last hour), newest first, each with its state (working, needs_you, idle = a process alive but not working, maybe waiting on the user; finished = no process left), minutes since its log was written, whether Neurath runs it, and its coordinator task if any.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'dismiss_cards',
    description:
      'Close session cards as the user’s × does (a task’s card closes the task; other Neurath chats are archived; outside sessions hidden). Refuses a working session unless stop is true. Leave working, needs_you or idle cards unless the user asked for them.',
    inputSchema: {
      type: 'object',
      properties: {
        cards: { type: 'array', items: CARD_ID, description: 'The cards to close' },
        stop: { type: 'boolean', description: 'Stop a working session Neurath runs first. Only when the user explicitly asked to stop it.' },
        user_said: USER_SAID
      },
      required: ['cards']
    }
  }
]

export const TERMINAL_TOOLS = [
  {
    name: 'list_terminals',
    description:
      'The tabs of Owner’s terminal pane in Neurath: each tab’s key, name, folder, the command running or last run, which one is active (the one his messages carry the last lines of), how long since it was used, and whether he lets chats read it.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'read_terminal',
    description:
      'Read the last lines of one of Owner’s terminal tabs, as plain text with secrets redacted: the active tab unless you name one (its key, number or part of its name, from list_terminals). His messages already carry the active tab’s last lines when he has it open; use this for more, or for another tab. Refuses a tab he marked "don’t share", and says so when it is at a password prompt or runs a full-screen program.',
    inputSchema: {
      type: 'object',
      properties: {
        tab: { type: 'string', description: 'Which tab: its key, number (1 = first) or part of its name; the active one when left out' },
        lines: { type: 'number', description: 'How many lines, from the end (default 30, at most 500)' }
      }
    }
  }
]

export function callTerminalTool(name: string, a: Record<string, any>): Promise<unknown> | undefined {
  if (name === 'list_terminals') return backendCall('terminal.list', [])
  if (name === 'read_terminal') return backendCall('terminal.tail', [typeof a.tab === 'string' || typeof a.tab === 'number' ? String(a.tab) : null, Number(a.lines) || null])
  return undefined
}

export const APP_TOOLS = [
  {
    name: 'app_methods',
    description:
      'List what app_call can do: every backend method the Neurath window calls, with its arguments and tier (read, act, confirm), the window’s own ui.* actions, and the methods left out on purpose. Filter by a word to keep it short.',
    inputSchema: { type: 'object', properties: { filter: { type: 'string', description: 'Only methods whose name contains this, such as "agent." or "ticket"' } } }
  },
  {
    name: 'app_call',
    description:
      'Do what the user can in the window: a backend method or ui.* action, positional args (find them with app_methods). read/act run at once; confirm ones (delete, stop a running session, send messages, close >3 things, git, releases, money, remote boxes) need user_said. Logged.',
    inputSchema: {
      type: 'object',
      properties: {
        method: { type: 'string', description: 'Such as "agent.renameChat" or "ui.openInPane"' },
        args: { type: 'array', description: 'The positional arguments, as app_methods lists them', items: {} },
        user_said: USER_SAID,
        on: { type: 'string', enum: ['mac'], description: 'From a chat on devbox: run a read method on the Mac’s backend instead, to read the Mac’s files and data (files.read of a Mac log, say). Any Mac folder is reachable this way, read-only, no Mac task needed: files.list ["~/Documents/Project"] lists it, files.read [path] reads a text file. To copy a Mac file or folder (images, a whole library) to devbox, run from devbox: rsync -a "mac-tunnel:~/<path>" <dest> (pull only; never write to the Mac). Ignored on the Mac itself' }
      },
      required: ['method']
    }
  }
]

function signatures(repos: string[]): Map<string, string> {
  const out = new Map<string, string>()
  try {
    const repo = repos.find((r) => existsSync(join(r, 'src/shared/backend.ts')))
    if (!repo) return out
    const text = readFileSync(join(repo, 'src/shared/backend.ts'), 'utf8')
    const body = text.slice(text.indexOf('export interface BackendMethods'), text.indexOf('\n}', text.indexOf('export interface BackendMethods')))
    for (const m of body.matchAll(/^  '?([\w.]+)'?: \((.*)\) => /gm)) out.set(m[1], m[2].replace(/import\('[^']+'\)\./g, ''))
  } catch {
  }
  return out
}

function listMethods(repos: string[], filter: string): unknown {
  const sigs = signatures(repos)
  const f = filter.trim().toLowerCase()
  const has = (n: string) => !f || n.toLowerCase().includes(f)
  const backend = [...sigs.keys()].filter((n) => !n.startsWith('ui.') && has(n))
  const tiers: Record<string, string[]> = { read: [], act: [], confirm: [] }
  for (const n of backend) {
    const tier = tierOf(n, [])
    if (tier === 'left_out') continue
    const why = tier === 'confirm' ? confirmWhy(n) : null
    tiers[tier].push(`${n}(${sigs.get(n)})${why ? `: ${why}` : ''}`)
  }
  return {
    backend: tiers,
    ui: UI_ACTIONS.filter((u) => has(u.name)).map((u) => `${u.name}(${u.args}) [${tierOf(u.name, [])}]: ${u.about}`),
    left_out: Object.entries(LEFT_OUT)
      .filter(([n]) => has(n))
      .map(([n, why]) => `${n}: ${why}`),
    notes: [
      'A chat or session id is its full id (list_cards and agent.chats give them).',
      'The window’s settings (Agents list pins, groups and position, theme, sidebar, terminal, Speed range, pane sizes…): ui.settings lists them, ui.set changes one. Agents list: ui.pinAgent (scope “group” for Pin to Group), ui.moveToGroup, ui.foldGroup, ui.openAgent; inbox.view lists the agents and their groups.',
      'An agent’s row menu: Rename = agent.renameChat, Change role = agent.setRole(id, role; empty for the default), Mark as unread = inbox.unread, Fork = agent.forkFrom, Archive = agent.archiveChat(id, true) (finished worker task chats, closed or merged and idle 15 min, are archived by themselves every minute; agent.archiveFinished runs that now; one he unarchives stays out), Remove (an orchestrator or coordinator) = agent.removal(id) then agent.removeOrchestrator(id), Change icon = avatars.set(agent name, icon from avatars.view), Open in = ui.openInPane / ui.popOut / ui.openBeside.',
      'The composer’s model picker (“Opus 5.5 ⌄”) = agent.claudeModel(id, model; "" for its default), read with agent.claudeOptions(id); "gemini-4-neon-high" runs the chat on Gemini Neon through agy, any Claude id switches it back, the transcript carrying over both ways; ui.modelPicker(id) opens the picker like /model; a Codex chat’s = agent.codexModel. A coordinator gives a task its model with start_task’s or send_to_task’s model.',
      'cards.dismiss and agent.closeCard with stop=true, or more than 3 cards, are confirm.',
      'Closing or archiving more than 3 things in this turn without user_said is refused.'
    ]
  }
}

const closes = (method: string, args: unknown[]): number =>
  method === 'cards.dismiss' ? (Array.isArray(args[0]) ? args[0].length : 1) : method === 'agent.closeCard' || method === 'coordinator.close' || method === 'agent.removeOrchestrator' || (method === 'agent.archiveChat' && args[1] === true) ? 1 : 0

export async function userSaid(chat: string, quote: string, jarvisToo = false, recent = 8): Promise<'user' | 'jarvis' | null> {
  const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()
  const q = norm(quote.replace(/^["“'‘]|["”'’]$/g, ''))
  if (q.length < 6) return null
  const chats = (await backendCall('agent.chats', [])) as { id: string; transcriptId?: string | null }[]
  const log = chats.find((c) => c.id === chat)?.transcriptId ?? chat
  const t = (await backendCall('sessions.read', ['claude-code', log, Math.max(60, recent * 20)])) as { items: { kind: string; role?: string; text?: string }[] } | null
  const items = (t?.items ?? []).filter((i) => i.kind === 'message' && i.role === 'user' && i.text)
  const typed = (s: string) => !/^\s*<(?!pasted_content)[a-z][a-z_-]*[\s>]/.test(s) && !/^\s*(```\s*)?Neurath switched this turn/.test(s)
  const theirs = items.filter((i) => typed(i.text!)).slice(-recent)
  if (theirs.some((i) => norm(i.text!).includes(q))) return 'user'
  const jarvis = jarvisToo ? items.filter((i) => /^\s*<from-jarvis[\s>]/.test(i.text!)).slice(-8) : []
  return jarvis.some((i) => norm(i.text!).includes(q)) ? 'jarvis' : null
}

const logFile = (dir: string) => join(dir, 'control-log.jsonl')

function log(dir: string, e: ControlLogEntry): void {
  try {
    appendFileSync(logFile(dir), JSON.stringify(e) + '\n')
  } catch (err) {
    console.error('control log:', err)
  }
}

export function readControlLog(dir: string, limit: number): ControlLogEntry[] {
  try {
    return readFileSync(logFile(dir), 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-Math.max(1, Math.min(limit, 500)))
      .map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

export class AppControl {
  private closed = 0

  constructor(
    private chat: string,
    private dir: string,
    private repos: string[],
    private jarvis = false
  ) {}

  async tool(name: string, a: Record<string, any>): Promise<unknown> {
    if (name === 'list_cards') {
      const cards = (await this.call('cards.list', [], undefined)) as { id: string }[]
      return cards.map((c) => ({ ...c, id: c.id.slice(0, 8) }))
    }
    if (name === 'dismiss_cards') {
      const ids = Array.isArray(a.cards) ? a.cards.map(String) : typeof a.cards === 'string' ? [a.cards] : []
      if (!ids.length) throw new Error('cards is a list of card ids')
      return this.call('cards.dismiss', [ids, a.stop === true], a.user_said)
    }
    if (name === 'app_methods') return listMethods(this.repos, String(a.filter ?? ''))
    if (name === 'app_call') return this.call(String(a.method ?? ''), Array.isArray(a.args) ? a.args : a.args === undefined ? [] : [a.args], a.user_said, a.on === 'mac')
    return undefined
  }

  private async call(method: string, args: unknown[], said: unknown, onMac = false): Promise<unknown> {
    const tier: Tier | 'left_out' = tierOf(method, args)
    const entry: ControlLogEntry = { at: new Date().toISOString(), chat: this.chat, method, args: method === 'settings.setClaudeBilling' ? '[billing settings redacted]' : JSON.stringify(args).slice(0, 500), tier, ok: false }
    try {
      if (!/^[\w]+(\.[\w]+)?$/.test(method)) throw new Error(`No method ${method || '(none)'}; app_methods lists them`)
      if (tier === 'left_out') throw new Error(`${method} is left out of app_call on purpose: ${LEFT_OUT[method]}`)
      const n = closes(method, args)
      const quote = typeof said === 'string' ? said : ''
      const routine = tier === 'confirm' && this.closed + n <= 3 && isRoutine(method)
      if (routine && this.jarvis) entry.confirmedBy = 'Jarvis (routine, delegated by Owner)'
      else if (tier === 'confirm' || this.closed + n > 3) {
        const why = tier === 'confirm' ? (confirmWhy(method) ?? 'it is destructive or outward-facing') : `it would close or archive more than 3 things this turn`
        if (!quote) throw new Error(`${method} needs the user’s go-ahead (${why})${routine ? ', or Jarvis’s: it is routine' : ''}. Ask ${routine ? 'Jarvis (message_jarvis) or the user' : 'them in the chat'} first, then call again with user_said quoting their words exactly.`)
        const by = await userSaid(this.chat, quote, routine)
        if (!by) throw new Error(`user_said isn’t in any of the user’s recent messages in this chat${routine ? ' or Jarvis’s' : ''}. Quote their words exactly, or ask them first.`)
        entry.confirmedBy = `${by === 'jarvis' ? 'Jarvis: ' : ''}${quote.slice(0, 200)}`
      }
      if (onMac && tier !== 'read' && !(tier === 'act' && method.startsWith('pdfComments.'))) throw new Error(`on: "mac" is for read methods only; ${method} is ${tier}`)
      const toMac = onMac && existsSync(macBridgeFile())
      const value = method.startsWith('ui.') ? await backendCall('ui.run', method === 'ui.screenshot' ? [method, args, true] : [method, args], this.chat) : await backendCall(method, args, this.chat, toMac)
      this.closed += n
      entry.ok = true
      return value ?? { ok: true }
    } catch (e) {
      entry.error = (e as Error).message.slice(0, 300)
      throw e
    } finally {
      if (tier !== 'read') log(this.dir, entry)
    }
  }
}
