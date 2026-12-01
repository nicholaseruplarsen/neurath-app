import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { ChatRegistry, type ManagedChat } from './chats'
import { enqueue, type AgentConfig } from './agent'
import { iconNames, setPick } from './avatars'
import { agentNames } from './inbox'

export interface NewOrchestrator {
  name: string
  cwds: string[]
  icon?: string | null
  parent?: string | null
  brief?: string
  start?: boolean
  company?: string
  roleTag?: string
}

const NAME_MAX = 40

const RESERVED = ['jarvis', 'harness', 'venture', 'analyst', 'compute', 'owner', 'you']

const folder = (p: string) => {
  const t = p.trim().replace(/^~(?=\/|$)/, homedir())
  return isAbsolute(t) ? resolve(t) : null
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function findParent(chats: ManagedChat[], dir: string, repo: string, ref: string): ManagedChat {
  const r = ref.trim().toLowerCase()
  const names = agentNames(dir, repo)
  const open = chats.filter((c) => c.role === 'coordinator' && !c.archived && c.scope !== 'jarvis')
  const p = open.find((c) => c.id === r || (r.length >= 8 && c.id.startsWith(r))) ?? open.find((c) => names[c.id]?.name.toLowerCase() === r || c.title?.toLowerCase() === r)
  if (!p) throw new Error(`No orchestrator ${ref}; they are ${open.map((c) => names[c.id]?.name ?? c.title).filter(Boolean).join(', ')}`)
  return p
}

export function createOrchestrator(config: AgentConfig, input: NewOrchestrator): { id: string; name: string; group: string | null; parent: string | null } {
  const name = String(input?.name ?? '').trim()
  if (!name) throw new Error('Give the orchestrator a name')
  if (name.length > NAME_MAX) throw new Error(`A name can be at most ${NAME_MAX} characters`)
  const registry = new ChatRegistry(config.dir)
  const chats = registry.read()
  const taken = Object.entries(agentNames(config.dir, config.cwd)).some(([id, n]) => n.name.toLowerCase() === name.toLowerCase() && !chats.find((c) => c.id === id)?.archived)
  if (taken || RESERVED.includes(name.toLowerCase())) throw new Error(`Another agent is called ${name}; pick another name`)
  const cwds = [...new Set((Array.isArray(input.cwds) ? input.cwds : []).map(String).filter((p) => p.trim()).map((p) => folder(p) ?? p))]
  if (!cwds.length) throw new Error('Give it at least one folder')
  for (const p of cwds) if (!isAbsolute(p) || !isDir(p)) throw new Error(`There’s no folder at ${p}`)
  const icon = input.icon?.trim() || null
  if (icon && !iconNames().includes(icon)) throw new Error(`No icon ${icon} in ~/.neurath/icons/wc3`)
  const parent = input.parent?.trim() ? findParent(chats, config.dir, config.cwd, input.parent) : null
  const brief = input.brief?.trim() || undefined
  const id = randomUUID()
  registry.ensure(id)
  registry.update(id, {
    cwd: cwds[0],
    role: 'coordinator',
    provider: 'claude-code',
    title: name,
    members: [],
    made: { ...(brief ? { brief } : {}), ...(cwds.length > 1 ? { dirs: cwds.slice(1) } : {}), ...(parent ? {} : { group: name }), ...(input.company ? { company: input.company } : {}) },
    ...(input.roleTag?.trim() ? { roleTag: input.roleTag.trim() } : {})
  })
  if (parent) registry.update(parent.id, { members: [...(registry.get(parent.id)?.members ?? []), id] })
  if (icon) setPick(config.dir, name, icon)
  if (brief && input.start !== false) enqueue(config, id, kickoff(name, parent ? (agentNames(config.dir, config.cwd)[parent.id]?.name ?? parent.title ?? 'its orchestrator') : null, cwds))
  return { id, name, group: parent ? null : name, parent: parent?.id ?? null }
}

function kickoff(name: string, parent: string | null, cwds: string[]): string {
  return `From Neurath (automatic), not from Owner.

You are ${name}, an orchestrator just made with New orchestrator…, ${parent ? `one of ${parent}'s standing chats: ${parent} can send you work, and hears how each of your turns ends` : `the Lead of the ${name} group in the Agents list`}. You work in ${cwds.join(' and ')}. Your standing brief is in your instructions: start on it now, and reply with what you found and what you started.`
}

export function madePrompt(self: ManagedChat, members: ManagedChat[], names: Record<string, { name: string }>): string {
  const m = self.made ?? {}
  const folders = [self.cwd, ...(m.dirs ?? [])].filter(Boolean)
  const list = members.map((c) => `- ${names[c.id]?.name ?? c.title} (${c.id.slice(0, 8)}), in ${[c.cwd, ...(c.made?.dirs ?? [])].filter(Boolean).join(' and ')}${c.made?.brief ? `: ${c.made.brief.split('\n')[0].slice(0, 300)}` : ''}`)
  return `You are an orchestrator the user made${m.group ? `, the Lead of the ${m.group} group in the Agents list` : ''}. Your folders: ${folders.join(', ')}; tasks can work in any of them.${
    list.length
      ? `

Your standing chats, each with its own history and brief, do the work in their area. Send one work or a question with send_to_chat (by name or id); how its turn ends comes back to you as a <chat-update>, which you relay as the user would want it. Prefer a standing chat to a new task whenever one fits.
${list.join('\n')}`
      : ''
  }${
    m.brief
      ? `

Your standing brief, from the user:
${m.brief}`
      : ''
  }`
}
