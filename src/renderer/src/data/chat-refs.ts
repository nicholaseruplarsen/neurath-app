import type { AgentName, InboxView } from '../../../shared/inbox'

export interface ChatRef {
  id: string
  agent: AgentName
  title: string | null
}

const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?'
const BARE = new RegExp(`(?<![\\w/.#:=@$%&+-])(${ID})(?![\\w-])`, 'g')
const CODE_ID = new RegExp(`^\`(${ID})\`$`)
const FENCE = /(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|(?![\s\S])))/m
const LINKS_CODE_URLS_MATH = /(!?\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]+`|<[^>\n]+>|https?:\/\/\S+|\$[^$\n]+\$)/
const HAS_ID = /[0-9a-f]{8}/

export function linkChatIds(text: string): string {
  if (!HAS_ID.test(text)) return text
  return text
    .split(FENCE)
    .map((part, i) => (i % 2 === 1 ? part : linkPart(part)))
    .join('')
}

function linkPart(text: string): string {
  if (!HAS_ID.test(text)) return text
  return text
    .split(LINKS_CODE_URLS_MATH)
    .map((piece, i) => {
      if (i % 2 === 0) return piece.replace(BARE, (id: string) => `[${id}](#chat:${id})`)
      const code = CODE_ID.exec(piece)
      return code ? `[${code[1]}](#chat:${code[1]}:code)` : piece
    })
    .join('')
}

export function chatHref(href: string | undefined): { id: string; code: boolean } | null {
  const m = /^#chat:([0-9a-f-]{8,36})(:code)?$/.exec(href ?? '')
  return m ? { id: m[1], code: !!m[2] } : null
}

export const isChatId = (s: string): boolean => new RegExp(`^${ID}$`).test(s)

const refsByInboxAnswer = new WeakMap<InboxView, Map<string, ChatRef | null>>()

function refsOf(inbox: InboxView): Map<string, ChatRef | null> {
  const hit = refsByInboxAnswer.get(inbox)
  if (hit) return hit
  const map = new Map<string, ChatRef | null>()
  const titles = new Map(inbox.rows.map((r) => [r.id, r]))
  const put = (ref: ChatRef) => {
    map.set(ref.id, ref)
    const short = ref.id.slice(0, 8)
    const was = map.get(short)
    map.set(short, was === undefined || was?.id === ref.id ? ref : null)
  }
  for (const [id, agent] of Object.entries(inbox.names)) put({ id, agent, title: titles.get(id)?.doing ?? null })
  for (const r of inbox.rows) if (!inbox.names[r.id]) put({ id: r.id, agent: { name: r.name, hue: r.hue, model: r.model }, title: r.doing })
  refsByInboxAnswer.set(inbox, map)
  return map
}

export function findChatRef(inbox: InboxView | null, ref: string): ChatRef | null {
  return inbox ? (refsOf(inbox).get(ref.toLowerCase()) ?? null) : null
}
