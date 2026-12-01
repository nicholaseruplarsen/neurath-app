import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ChatRegistry, type ManagedChat } from './chats'
import { appendAcpTurn } from './acp-transcript'
import { agentNames, isPerson, nameAgent } from './inbox'
import { isDir } from './coordinator'
import { claudeHome, enqueue, sessionLog, type AgentConfig } from './agent'
import { PEOPLE, resolveModel } from '../shared/inbox'
import { emptyGroup, groupView, memberLine, memberReplied, nextAsk, ownerSaid, parseSeed, postedToGroup, type GroupLine, type GroupMember, type GroupState, type GroupView, type NewAgentSpec, type SeedTurn } from '../shared/group-chat'

const NAME_MAX = 60
const SEED_MAX = 400_000
const DEFAULT_MODEL = 'claude-opus-5-5'

const stateFile = (dir: string, id: string) => join(dir, 'groups', `${id}.json`)

export function readGroup(dir: string, id: string): GroupState | null {
  try {
    return JSON.parse(readFileSync(stateFile(dir, id), 'utf8')) as GroupState
  } catch {
    return null
  }
}

function writeGroup(dir: string, s: GroupState): void {
  const f = stateFile(dir, s.id)
  mkdirSync(join(dir, 'groups'), { recursive: true })
  writeFileSync(`${f}.tmp`, JSON.stringify(s))
  renameSync(`${f}.tmp`, f)
}

export const isGroup = (dir: string, id: string | null | undefined): boolean => !!id && !!new ChatRegistry(dir).get(id)?.group

function membersOf(config: AgentConfig, ids: string[]): GroupMember[] {
  const names = agentNames(config.dir, config.cwd)
  const registry = new ChatRegistry(config.dir)
  return ids.flatMap((id) => {
    const c = registry.get(id)
    if (!c || c.archived) return []
    return [{ id, name: names[id]?.name ?? c.title ?? id.slice(0, 8), model: names[id]?.model ?? null }]
  })
}

function post(config: AgentConfig, group: ManagedChat, text: string, at?: string): string {
  return appendAcpTurn({ log: sessionLog(group.id), claudeDir: claudeHome(), sessionId: group.id, cwd: group.cwd ?? config.cwd, model: '', message: text, steps: [], at })
}

function askNextInLine(config: AgentConfig, s: GroupState): void {
  const group = new ChatRegistry(config.dir).get(s.id)
  if (!group?.group) return
  const members = membersOf(config, s.members)
  const here = new Set(members.map((m) => m.id))
  const live = { ...s, queue: s.queue.filter((m) => here.has(m)) }
  const step = nextAsk(live, group.title ?? 'Group chat', members)
  writeGroup(config.dir, step?.state ?? live)
  if (step) enqueue(config, step.to, step.text, [], undefined, s.id, { origin: s.id })
}

export function groupSend(config: AgentConfig, id: string, text: string): void {
  const group = new ChatRegistry(config.dir).get(id)
  if (!group?.group) throw new Error('That isn’t a group chat')
  const said = text.trim()
  if (!said) throw new Error('Nothing to send')
  const at = post(config, group, said)
  askNextInLine(config, ownerSaid(readGroup(config.dir, id) ?? emptyGroup(id, group.group), said, at))
}

export function groupPostFrom(config: AgentConfig, id: string, from: string, name: string, text: string): void {
  const group = new ChatRegistry(config.dir).get(id)
  if (!group?.group) throw new Error('That isn’t a group chat')
  const said = text.trim()
  if (!said) throw new Error('Nothing to send')
  const model = membersOf(config, [from])[0]?.model ?? null
  const line: GroupLine = { who: from, name, model, text: said, at: new Date().toISOString() }
  const at = post(config, group, memberLine(line))
  askNextInLine(config, postedToGroup(readGroup(config.dir, id) ?? emptyGroup(id, group.group), { ...line, at }))
}

export function groupTurnEnded(config: AgentConfig, member: string, outcome: 'completed' | 'failed' | 'stopped', text: string, from: string[]): void {
  for (const id of new Set(from)) {
    const s = readGroup(config.dir, id)
    const group = new ChatRegistry(config.dir).get(id)
    if (!s || !group?.group || s.asked !== member) continue
    const m = membersOf(config, [member])[0] ?? { id: member, name: member.slice(0, 8), model: null }
    const said = text.trim()
    const failed = outcome !== 'completed'
    const line: Omit<GroupLine, 'who'> = { name: m.name, model: m.model, text: said || (failed ? (outcome === 'stopped' ? 'stopped' : 'its turn failed') : '(no reply)'), at: new Date().toISOString(), ...(failed ? { failed } : {}) }
    const next = memberReplied(s, member, line)
    if (!next) continue
    post(config, group, memberLine({ who: member, ...line }))
    askNextInLine(config, next)
  }
}

export function groupSkip(config: AgentConfig, id: string): GroupView | null {
  const s = readGroup(config.dir, id)
  const group = new ChatRegistry(config.dir).get(id)
  if (!s || !group?.group) throw new Error('That isn’t a group chat')
  if (!s.asked) throw new Error('No one is answering now')
  const m = membersOf(config, [s.asked])[0] ?? { id: s.asked, name: s.asked.slice(0, 8), model: null }
  const line = { name: m.name, model: m.model, text: 'skipped by Owner', at: new Date().toISOString(), failed: true }
  const next = memberReplied(s, s.asked, line)!
  post(config, group, memberLine({ who: m.id, ...line }))
  askNextInLine(config, next)
  return groupViewOf(config, id)
}

export function groupViewOf(config: AgentConfig, id: string): GroupView | null {
  const group = new ChatRegistry(config.dir).get(id)
  if (!group?.group) return null
  const s = readGroup(config.dir, id) ?? emptyGroup(id, group.group)
  return groupView(s, group.title ?? 'Group chat', membersOf(config, s.members))
}

function checkSpecBeforeMaking(dir: string, spec: NewAgentSpec, taken: Set<string>): SeedTurn[] {
  const name = String(spec?.name ?? '').trim()
  if (!isPerson(name)) throw new Error(`${name || '(empty)'} isn’t one of the agent names`)
  if (taken.has(name.toLowerCase()) || new ChatRegistry(dir).read().some((c) => !c.archived && c.agentName?.toLowerCase() === name.toLowerCase())) throw new Error(`An open chat is already called ${name}`)
  taken.add(name.toLowerCase())
  if (spec.model && !/^[\w.[\]-]+$/.test(spec.model)) throw new Error(`${spec.model} isn’t a model id`)
  if (spec.model && /^gpt-|codex/i.test(spec.model)) throw new Error('A new agent runs on Claude or Gemini; Codex models aren’t offered here')
  if (!spec.seed?.trim()) return []
  if (spec.seed.length > SEED_MAX) throw new Error(`The pasted conversation for ${name} is over ${SEED_MAX / 1000} KB`)
  const turns = parseSeed(spec.seed, [name, ...PEOPLE.map((p) => p.name)])
  if ('error' in turns) throw new Error(`${name}’s earlier conversation: ${turns.error}`)
  return turns
}

function seedAsOwnHistory(id: string, cwd: string, model: string, turns: SeedTurn[]): void {
  const at = Date.now() - turns.length * 1000
  let user: string[] = []
  let said: string[] = []
  let n = 0
  const flush = () => {
    if (!said.length) return
    appendAcpTurn({ log: sessionLog(id), claudeDir: claudeHome(), sessionId: id, cwd, model, message: user.join('\n\n') || '(This conversation was pasted in from an earlier chat.)', steps: said.map((text) => ({ kind: 'text' as const, text })), at: new Date(at + n++ * 1000).toISOString() })
    user = []
    said = []
  }
  for (const t of turns) {
    if (t.role === 'user') {
      flush()
      user.push(t.text)
    } else said.push(t.text)
  }
  flush()
}

function makeAgent(config: AgentConfig, spec: NewAgentSpec, cwd: string, turns: SeedTurn[]): ManagedChat {
  const registry = new ChatRegistry(config.dir)
  const id = randomUUID()
  const model = spec.model ? resolveModel(spec.model) : undefined
  registry.ensure(id)
  registry.update(id, { cwd, provider: 'claude-code', ...(model ? { claudeModel: model } : {}), ...(spec.bigPicture ? { bigPicture: true, roleTag: 'Idea partner' } : {}) })
  nameAgent(config.dir, id, spec.name.trim())
  if (turns.length) seedAsOwnHistory(id, cwd, model ?? DEFAULT_MODEL, turns)
  return registry.get(id)!
}

export function createAgent(config: AgentConfig, spec: NewAgentSpec, cwd: string): { id: string; entries: ManagedChat[]; seeded: number } {
  if (!isDir(cwd)) throw new Error(`There’s no folder at ${cwd}`)
  const turns = checkSpecBeforeMaking(config.dir, spec, new Set())
  const c = makeAgent(config, spec, cwd, turns)
  return { id: c.id, entries: [c], seeded: turns.length }
}

export function createGroup(config: AgentConfig, name: string, cwd: string, members: (string | NewAgentSpec)[]): { id: string; entries: ManagedChat[] } {
  const title = String(name ?? '').trim()
  if (!title) throw new Error('Name the group')
  if (title.length > NAME_MAX) throw new Error(`Keep the name under ${NAME_MAX} characters`)
  if (!isDir(cwd)) throw new Error(`There’s no folder at ${cwd}`)
  const list = Array.isArray(members) ? members : []
  const registry = new ChatRegistry(config.dir)
  const names = agentNames(config.dir, config.cwd)
  const existing = [...new Set(list.filter((m): m is string => typeof m === 'string'))].map((ref) => {
    const c = registry.get(ref) ?? registry.read().find((c) => ref.length >= 8 && c.id.startsWith(ref))
    const label = (c && names[c.id]?.name) ?? c?.title ?? ref.slice(0, 8)
    if (!c) throw new Error(`No chat ${ref.slice(0, 8)} here`)
    if (c.archived) throw new Error(`${label} is archived; open it first`)
    if (c.group) throw new Error(`${label} is a group chat itself`)
    if (c.home) throw new Error(`${label} runs on ${c.home}, not where this group runs; move it first`)
    if (c.provider === 'codex') throw new Error(`${label} is a Codex chat; a group takes Claude and Gemini agents`)
    return c.id
  })
  const taken = new Set<string>()
  const specs = list.filter((m): m is NewAgentSpec => typeof m === 'object' && m !== null).map((spec) => ({ spec, turns: checkSpecBeforeMaking(config.dir, spec, taken) }))
  if (existing.length + specs.length < 2) throw new Error('A group needs two or more agents')
  const made = specs.map(({ spec, turns }) => makeAgent(config, spec, cwd, turns))
  const id = randomUUID()
  const ids = [...existing, ...made.map((c) => c.id)]
  registry.ensure(id)
  registry.update(id, { cwd, provider: 'claude-code', title, group: ids, roleTag: 'Group' })
  writeGroup(config.dir, emptyGroup(id, ids))
  return { id, entries: [registry.get(id)!, ...made] }
}
