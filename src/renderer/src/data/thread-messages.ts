import type { SessionItem, ToolItem } from '../../../shared/sessions'
import { sendTool } from '../../../shared/sends'

const REPLY_TOOL = /^mcp__hearthbot__(reply|post_message)$/

export function threadReply(item: SessionItem): string | null {
  if (item.kind !== 'tool' || !REPLY_TOOL.test(item.name)) return null
  return argText((item as ToolItem).args)
}

function argText(args: string): string | null {
  try {
    const text = (JSON.parse(args) as { text?: unknown }).text
    return typeof text === 'string' ? text : null
  } catch {
    const m = /"text"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(args)
    if (!m) return null
    try {
      return JSON.parse(`"${m[1].replace(/\\$/, '')}"`) as string
    } catch {
      return null
    }
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (s: string) => s.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (all, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? all)))

export function wakeMessage(text: string): { body: string; from: 'human' | 'agent' | 'system' } | null {
  if (!/^\s*(@"[^"]*"\s*)*<wake\b/.test(text)) return null
  const m = /<message\b([^>]*)\btrigger="true"([^>]*)>([\s\S]*?)<\/message>/.exec(text)
  const from = m && /from="(human|agent|system)"/.exec(m[1] + m[2])?.[1]
  if (!m || !from) return null
  const body = unescape(m[3].replace(/<attachment\b[^>]*>(<\/attachment>)?/g, '').trim())
  return { body, from: from as 'human' | 'agent' | 'system' }
}

const WAKE_LABEL = { human: 'From the project thread', agent: 'From another session in the project', system: 'From the project' } as const

export function wakeLabel(from: keyof typeof WAKE_LABEL): string {
  return WAKE_LABEL[from]
}

export function foldsIntoRun(item: SessionItem): boolean {
  return item.kind === 'tool' && !threadReply(item) && !sendTool(item.name)
}
