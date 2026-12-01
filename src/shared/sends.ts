export type SendTool = 'message_jarvis' | 'message_user' | 'message_agent' | 'forward_to_user' | 'start_task' | 'send_to_task' | 'send_to_chat' | 'send_to_orchestrator'

const TOOL = /(?:^|__)(message_jarvis|message_user|message_agent|forward_to_user|start_task|send_to_task|send_to_chat|send_to_orchestrator)$/

export interface Send {
  tool: SendTool
  to: { kind: 'user' } | { kind: 'jarvis' } | { kind: 'chat'; ref: string | null; name: string | null }
  title: string | null
  text: string
}

export const ID_REF = /^[0-9a-f]{6,}(-[0-9a-f-]*)?$/i

export function resolveChat(ref: string | null, name: string | null, names: Record<string, { name: string }>): string | null {
  const keys = Object.keys(names)
  const byId = (r: string | null): string | null => {
    const v = r?.trim().toLowerCase()
    if (!v || !ID_REF.test(v)) return null
    const hits = keys.filter((k) => k.toLowerCase().startsWith(v))
    return hits.length === 1 ? hits[0] : null
  }
  const n = name?.trim().toLowerCase()
  return byId(ref) || byId(name) || (n ? (keys.find((k) => names[k].name.toLowerCase() === n) ?? null) : null)
}

export const sendTool =(name: string): SendTool | null => (TOOL.exec(name)?.[1] as SendTool | undefined) ?? null

export function jsonField(json: string, key: string): string | null {
  try {
    const v = (JSON.parse(json) as Record<string, unknown>)[key]
    return typeof v === 'string' ? v : null
  } catch {
    const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)(?:"|\\\\?$)`).exec(json)
    if (!m) return null
    try {
      return JSON.parse(`"${m[1]}"`) as string
    } catch {
      return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    }
  }
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

export function sendOf(name: string, args: string, output = ''): Send | null {
  const tool = sendTool(name)
  if (!tool) return null
  const out = (parse(output) ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const message = jsonField(args, 'message') ?? ''
  switch (tool) {
    case 'message_jarvis':
      return { tool, to: { kind: 'jarvis' }, title: null, text: message }
    case 'message_user':
      return { tool, to: { kind: 'user' }, title: null, text: message }
    case 'message_agent':
      return { tool, to: { kind: 'chat', ref: str(out.id), name: str(out.sent) ?? jsonField(args, 'agent') }, title: null, text: message }
    case 'forward_to_user': {
      const items = ((parse(args) as { items?: { agent?: unknown; summary?: unknown }[] } | null)?.items ?? []).filter((i) => i && typeof i === 'object')
      const text = items.length ? items.map((i) => `- **${String(i.agent ?? '')}**: ${String(i.summary ?? '')}`).join('\n') : (jsonField(args, 'summary') ?? '')
      return { tool, to: { kind: 'user' }, title: null, text }
    }
    case 'start_task':
      return { tool, to: { kind: 'chat', ref: str(out.id), name: null }, title: str(out.title) ?? jsonField(args, 'title'), text: jsonField(args, 'brief') ?? '' }
    case 'send_to_task':
      return { tool, to: { kind: 'chat', ref: str(out.id) ?? jsonField(args, 'task'), name: null }, title: str(out.title), text: message }
    case 'send_to_chat':
      return { tool, to: { kind: 'chat', ref: str(out.id), name: str(out.chat) ?? jsonField(args, 'chat') }, title: null, text: message }
    case 'send_to_orchestrator':
      return { tool, to: { kind: 'chat', ref: str(out.id), name: str(out.orchestrator) ?? jsonField(args, 'orchestrator') }, title: null, text: message }
  }
}

export const sendHead = (text: string, n = 160): string => text.replace(/\s+/g, ' ').trim().slice(0, n)
