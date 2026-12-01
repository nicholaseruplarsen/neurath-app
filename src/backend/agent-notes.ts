import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSection, NOTE_SECTIONS, SECTION_ABOUT, type AgentNotes, type NoteEdit, type NoteSection, type NoteText } from '../shared/agent-notes'

const MAX = 20_000
const HISTORY = 200

const dirOf = (dir: string) => join(dir, 'profiles')
const fileOf = (dir: string, chat: string) => join(dirOf(dir), `${safe(chat)}.json`)
const historyOf = (dir: string, chat: string) => join(dirOf(dir), `${safe(chat)}.history.jsonl`)

function safe(chat: string): string {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(chat)) throw new Error(`Not a chat id: ${chat}`)
  return chat
}

function readSections(dir: string, chat: string): Partial<Record<NoteSection, NoteText>> {
  try {
    return JSON.parse(readFileSync(fileOf(dir, chat), 'utf8')) as Partial<Record<NoteSection, NoteText>>
  } catch {
    return {}
  }
}

function readHistory(dir: string, chat: string): NoteEdit[] {
  try {
    return readFileSync(historyOf(dir, chat), 'utf8')
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as NoteEdit]
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}

export function readNotes(dir: string, chat: string): AgentNotes {
  return { chat, sections: readSections(dir, chat), history: readHistory(dir, chat).reverse().slice(0, HISTORY) }
}

export function allGoals(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  let names: string[] = []
  try {
    names = readdirSync(dirOf(dir))
  } catch {
    return out
  }
  for (const f of names) {
    if (!f.endsWith('.json')) continue
    const chat = f.slice(0, -5)
    const g = readGoal(dir, chat)
    if (g) out[chat] = g
  }
  return out
}

export function readGoal(dir: string, chat: string): string | null {
  try {
    return readSections(dir, chat).goal?.text.trim() || null
  } catch {
    return null
  }
}

export function writeNotes(dir: string, chat: string, section: unknown, text: unknown, by: string, restored?: string): AgentNotes {
  if (!isSection(section)) throw new Error(`section is one of ${NOTE_SECTIONS.join(', ')}`)
  if (typeof text !== 'string') throw new Error('text is the section’s whole new markdown (empty clears it)')
  if (text.length > MAX) throw new Error(`At most ${MAX} characters a section; this is ${text.length}`)
  const sections = readSections(dir, chat)
  const at = new Date().toISOString()
  if ((sections[section]?.text ?? '') === text) return readNotes(dir, chat)
  if (text.trim()) sections[section] = { text, by, at }
  else delete sections[section]
  mkdirSync(dirOf(dir), { recursive: true })
  const f = fileOf(dir, chat)
  writeFileSync(`${f}.tmp`, JSON.stringify(sections, null, 2))
  renameSync(`${f}.tmp`, f)
  const edit: NoteEdit = { section, text, by, at, ...(restored ? { restored } : {}) }
  appendFileSync(historyOf(dir, chat), `${JSON.stringify(edit)}\n`)
  return readNotes(dir, chat)
}

export function restoreNotes(dir: string, chat: string, section: unknown, at: unknown, by: string): AgentNotes {
  const hit = readHistory(dir, chat).find((e) => e.section === section && e.at === at)
  if (!hit) throw new Error(`No ${String(section)} edit at ${String(at)} in this agent’s history`)
  return writeNotes(dir, chat, section, hit.text, by, hit.at)
}

export function goalBlock(dir: string, chat: string): string | null {
  const s = readSections(dir, chat)
  const purpose = s.purpose?.text.trim()
  const scope = s.scope?.text.trim()
  const goal = s.goal?.text.trim()
  if (!purpose && !scope && !goal) return null
  const parts = [
    purpose && `<agent-purpose>\nYour purpose, from your profile page (Owner sets it, or you with agent_profile_write when asked). It isn't from the user:\n\n${purpose}\n</agent-purpose>`,
    scope && `<agent-scope>\nYour scope, from your profile page: what is and isn't yours to do. It isn't from the user:\n\n${scope}\n</agent-scope>`,
    goal && `<agent-goal>\nYour goal, from your profile page (Owner sets it, or you with agent_profile_write when asked; agent_profile_read has your rules, progress, memory and meta notes). It isn't from the user. Work toward it:\n\n${goal}\n</agent-goal>`
  ].filter(Boolean)
  return `<system-reminder>\n${parts.join('\n')}\n</system-reminder>`
}

const goalSentFile = (dir: string, chat: string) => join(dir, 'goal-sent', `${safe(chat)}.txt`)

export function goalToSend(dir: string, chat: string): { goal: string | undefined; commit: () => void } {
  const goal = goalBlock(dir, chat)
  let sent: string | null = null
  try {
    sent = readFileSync(goalSentFile(dir, chat), 'utf8')
  } catch {}
  if (!goal) return { goal: undefined, commit: () => (sent !== null ? forgetSentGoal(dir, chat) : undefined) }
  if (sent === goal) return { goal: undefined, commit: () => {} }
  return {
    goal,
    commit: () => {
      try {
        const f = goalSentFile(dir, chat)
        mkdirSync(join(dir, 'goal-sent'), { recursive: true })
        writeFileSync(`${f}.tmp`, goal)
        renameSync(`${f}.tmp`, f)
      } catch {}
    }
  }
}

export function forgetSentGoal(dir: string, chat: string): void {
  try {
    unlinkSync(goalSentFile(dir, chat))
  } catch {}
}

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function withGoalHook(settings: string | undefined, dir: string, chat: string): string {
  const s = (settings ? JSON.parse(settings) : {}) as { hooks?: Record<string, { matcher?: string; hooks: { type: string; command: string }[] }[]> }
  const file = sq(goalSentFile(dir, chat))
  const command = `[ -s ${file} ] && cat ${file}; true`
  ;((s.hooks ??= {}).SessionStart ??= []).push(...['compact', 'clear'].map((matcher) => ({ matcher, hooks: [{ type: 'command', command }] })))
  return JSON.stringify(s)
}

export const PROFILE_READ_TOOL = {
  name: 'agent_profile_read',
  description: `Read an agent's profile notes: its goal (put before its first message, again whenever it changes and after a compaction), rules, progress, memory and meta commentary, each with who last edited it and when, and the recent edit history. Yours by default; another agent's by its name or chat id.`,
  inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'An agent’s name or chat id; leave out for your own' }, history: { type: 'boolean', description: 'Include the edit history (newest first, up to 30)' } } }
}

export const PROFILE_WRITE_TOOL = {
  name: 'agent_profile_write',
  description: `Replace one section of your profile notes, shown on your profile page, with new markdown. Sections: ${NOTE_SECTIONS.map((s) => `${s} (${SECTION_ABOUT[s]})`).join('; ')}. Read first; send the whole new text. Edits are recorded and restorable. Change your goal only when Owner or your coordinator asks.`,
  inputSchema: {
    type: 'object',
    properties: {
      section: { type: 'string', enum: [...NOTE_SECTIONS] },
      text: { type: 'string', description: 'The section’s whole new markdown; empty clears it' },
      agent: { type: 'string', description: 'Another agent’s name or chat id, only when Owner or its coordinator asked you to edit its notes; leave out for your own' }
    },
    required: ['section', 'text']
  }
}

export function toolRead(n: AgentNotes, history: boolean) {
  return {
    sections: Object.fromEntries(NOTE_SECTIONS.map((s) => [s, n.sections[s] ?? null])),
    ...(history ? { history: n.history.slice(0, 30).map((e) => ({ section: e.section, by: e.by, at: e.at, chars: e.text.length, ...(e.restored ? { restored: e.restored } : {}) })) } : {})
  }
}
