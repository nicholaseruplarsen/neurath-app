export interface GroupLine {
  who: 'you' | string
  name: string
  model: string | null
  text: string
  at: string
  failed?: boolean
}

export interface GroupState {
  id: string
  members: string[]
  log: GroupLine[]
  seen: Record<string, number>
  queue: string[]
  asked: string | null
}

export interface GroupMember {
  id: string
  name: string
  model: string | null
}

export interface GroupView {
  id: string
  name: string
  members: (GroupMember & { missing?: boolean })[]
  waitingOn: string | null
  queued: string[]
}

export interface NewAgentSpec {
  name: string
  model?: string
  bigPicture?: boolean
  seed?: string
}

export interface SeedTurn {
  role: 'user' | 'assistant'
  text: string
}

export const emptyGroup = (id: string, members: string[]): GroupState => ({ id, members, log: [], seen: {}, queue: [], asked: null })

export function groupByRef<C extends { id: string; title?: string; group?: string[]; archived?: boolean }>(chats: C[], ref: string): C | null {
  const r = ref.trim().toLowerCase()
  if (!r) return null
  const groups = chats.filter((c) => c.group?.length && !c.archived)
  return groups.find((c) => c.id === r || (r.length >= 8 && c.id.startsWith(r))) ?? groups.find((c) => c.title?.trim().toLowerCase() === r) ?? null
}

export function postedToGroup(s: GroupState, line: GroupLine): GroupState {
  const others = s.members.filter((m) => m !== line.who)
  const queue = s.queue.length ? [...s.queue, ...others.filter((m) => !s.queue.includes(m))] : others
  return { ...s, log: [...s.log, line], queue }
}

export const ownerSaid = (s: GroupState, text: string, at: string): GroupState => postedToGroup(s, { who: 'you', name: 'Owner', model: null, text, at })

export function memberReplied(s: GroupState, member: string, line: Omit<GroupLine, 'who'>): GroupState | null {
  if (s.asked !== member) return null
  return { ...s, log: [...s.log, { who: member, ...line }], queue: s.queue.filter((m, i) => !(i === 0 && m === member)), asked: null }
}

export function nextAsk(s: GroupState, groupName: string, members: GroupMember[]): { state: GroupState; to: string; text: string } | null {
  if (s.asked) return null
  const queue = s.queue.filter((m) => s.members.includes(m))
  const to = queue[0]
  if (!to) return null
  const fresh = s.log.slice(s.seen[to] ?? 0).filter((l) => l.who !== to)
  const state = { ...s, queue, asked: to, seen: { ...s.seen, [to]: s.log.length } }
  return { state, to, text: askText(groupName, s.id, to, members, fresh) }
}

const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function askText(groupName: string, id: string, to: string, members: GroupMember[], fresh: GroupLine[]): string {
  const others = members.filter((m) => m.id !== to)
  const who = (m: GroupMember) => `${m.name}${m.model ? ` (${m.model})` : ''}`
  const said = fresh.map((l) => `**${l.name}${l.model ? ` (${l.model})` : ''}:** ${l.failed ? `_(didn’t answer: ${l.text})_` : l.text}`).join('\n\n')
  return `<from-group name="${attr(groupName)}" chat="${id.slice(0, 8)}">
Group chat “${groupName}”: Owner, you and ${others.map(who).join(', ')}. You take turns; your last message this turn is posted to the group as yours, so talk to the group directly. Don’t repeat what others said; build on it, disagree where you do. New since your last turn:

${said || '(nothing new)'}
</from-group>`
}

export function groupView(s: GroupState, name: string, members: GroupMember[]): GroupView {
  const byId = new Map(members.map((m) => [m.id, m]))
  const label = (id: string) => byId.get(id)?.name ?? id.slice(0, 8)
  return {
    id: s.id,
    name,
    members: s.members.map((id) => byId.get(id) ?? { id, name: id.slice(0, 8), model: null, missing: true }),
    waitingOn: s.asked ? label(s.asked) : null,
    queued: s.queue.filter((m) => m !== s.asked).map(label)
  }
}

export const memberLine = (l: GroupLine): string =>
  `<agent-message from="${attr(l.name)}" chat="${attr(l.who)}"${l.model ? ` model="${attr(l.model)}"` : ''}>\n${l.failed ? `Didn’t answer: ${l.text}` : l.text}\n</agent-message>`

const USER = /^(you|me|user|human|owner|i)$/i
const LABEL = /^\s*(?:\*\*|#+\s*)?([A-Za-z][\w .-]{0,30}?)(?:\s+(?:said|says|responded|replied|wrote))?\s*:?\s*(?:\*\*)?\s*:?\s*$/
const INLINE = /^\s*(?:\*\*)?([A-Za-z][\w .-]{0,30}?)(?:\s+(?:said|says|responded|replied|wrote))?\s*:(?:\*\*)?\s+(\S[\s\S]*)$/

export function parseSeed(text: string, agentNames: string[] = []): SeedTurn[] | { error: string } {
  const assistant = new Set(['claude', 'gemini', 'assistant', 'ai', 'model', 'chatgpt', 'gpt', ...agentNames.map((n) => n.toLowerCase())])
  const roleOf = (label: string): SeedTurn['role'] | null => {
    const l = label.trim().toLowerCase()
    if (USER.test(l)) return 'user'
    const first = l.split(/\s+/)[0]
    return assistant.has(l) || assistant.has(first) ? 'assistant' : null
  }
  const turns: SeedTurn[] = []
  let cur: SeedTurn | null = null
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const only = LABEL.exec(line)
    const inline = only ? null : INLINE.exec(line)
    const role = only ? roleOf(only[1]) : inline ? roleOf(inline[1]) : null
    if (role) {
      if (cur && cur.text.trim()) turns.push({ ...cur, text: cur.text.trim() })
      cur = { role, text: inline ? inline[2] : '' }
      continue
    }
    if (cur) cur.text += `${cur.text ? '\n' : ''}${line}`
    else if (line.trim()) return { error: 'Start the pasted conversation with who speaks: a line like “You:” or “Claude:” before each turn' }
  }
  if (cur && cur.text.trim()) turns.push({ ...cur, text: cur.text.trim() })
  if (!turns.length) return { error: 'There is no conversation in it: mark each turn with “You:” or the agent’s name' }
  if (!turns.some((t) => t.role === 'assistant')) return { error: 'None of it is the agent’s: mark its turns with “Claude:”, “Gemini:” or its name' }
  return turns
}

export const seedSummary = (turns: SeedTurn[]): string => {
  const yours = turns.filter((t) => t.role === 'user').length
  return `${turns.length} turn${turns.length === 1 ? '' : 's'}: ${yours} yours, ${turns.length - yours} the agent’s`
}
