import { AttachmentStore } from './attachments'
import { enqueue, paths, type AgentConfig } from './agent'
import { agentMessageText, findAgent, postMessage, signer } from './inbox'
import { ensureJarvis } from './jarvis'
import { searchMessages } from './message-log'
import type { Attachment, AttachmentData } from '../shared/attachments'
import type { Provider, SessionItem } from '../shared/sessions'
import { envelope } from '../shared/envelope'
import { pickForward } from '../shared/forward-pick'

const attr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

function when(at: string | null | undefined): string | null {
  const ms = at ? Date.parse(at) : NaN
  if (Number.isNaN(ms)) return null
  const d = new Date(ms)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`
}

export interface Forwarded {
  from: string
  signed?: string | null
  chat?: string | null
  at?: string | null
  text: string
}

export function forwardedText(m: Forwarded, by: string, note: string): string {
  const time = when(m.at)
  const owner = m.from === 'Owner'
  const whose = owner ? 'It is Owner’s own message.' : `It is ${m.from}’s, not ${by === 'Owner' ? 'his' : 'Owner’s'}: “From ${m.signed ?? m.from}, not from Owner.”`
  const head = `${by} forwarded you this message from ${m.from}${time ? `, ${time}` : ''}${m.chat ? ` (chat ${m.chat.slice(0, 8)})` : ''}. ${whose}`
  const said = note.trim() ? `\n${by}’s note: ${note.trim()}` : ''
  return `<forwarded from="${attr(m.from)}"${m.chat ? ` chat="${m.chat.slice(0, 8)}"` : ''}${m.at ? ` at="${attr(m.at)}"` : ''} by="${attr(by)}">\n${head}${said}\n\n${m.text.trim()}\n</forwarded>`
}

export function deliverForward(config: AgentConfig, to: string, m: Forwarded, note: string, images: Attachment[], fromChat: string | null): { sent: string; id: string } {
  if (!m.text.trim() && !images.length) throw new Error('The message is empty')
  const target = findAgent(config.dir, config.cwd, to)
  if (fromChat && target.id === fromChat) throw new Error('That is you')
  if (!fromChat) {
    enqueue(config, target.id, forwardedText(m, 'Owner', note), images)
    return { sent: target.name, id: target.id.slice(0, 8) }
  }
  const me = signer(config.dir, config.cwd, fromChat)
  const body = forwardedText(m, me.name, note)
  const jarvis = ensureJarvis(config.dir)
  postMessage(config.dir, { from: fromChat, to: target.id, kind: 'message', text: body })
  enqueue(config, target.id, agentMessageText(me.name, me.signed, fromChat, null, body, target.id !== jarvis), images, undefined, fromChat, target.id === jarvis ? {} : { hold: 'debounce' })
  return { sent: target.name, id: target.id.slice(0, 8) }
}

export interface TranscriptSource {
  item: (provider: Provider, id: string, index: number) => Promise<SessionItem | null>
  attachment: (provider: Provider, id: string, attachmentId: string) => Promise<AttachmentData | null>
}

export interface ForwardRequest {
  to: string
  note?: string
  provider?: Provider
  chat?: string
  index?: number
  origin?: string
  text?: string
  from?: string
  at?: string | null
}

export async function forwardFromWindow(config: AgentConfig, source: TranscriptSource, r: ForwardRequest): Promise<{ sent: string; id: string; images: number }> {
  if (!r || typeof r !== 'object' || !String(r.to ?? '').trim()) throw new Error('Pick an agent to forward it to')
  const item = r.provider && r.chat && Number.isInteger(r.index) ? await source.item(r.provider, r.chat, r.index!) : null
  const fetched = item?.kind === 'message' ? item : null
  const pick = pickForward(fetched ? { role: fetched.role, body: envelope(fetched.text)?.body ?? fetched.text, time: fetched.time } : null, { text: String(r.text ?? ''), from: r.from, at: r.at })
  const message = pick.matched ? fetched : null
  const text = pick.text
  const store = new AttachmentStore(paths(config.dir).attachments)
  const images: Attachment[] = []
  for (const a of message?.attachments ?? []) {
    if (a.kind !== 'image') continue
    if (store.bytes(a.id)) {
      images.push(a)
      continue
    }
    const data = r.provider && r.chat ? await source.attachment(r.provider, r.chat, a.id) : null
    if (!data) throw new Error(`Can’t read the image ${a.name}. Nothing was sent`)
    images.push(store.add(a.name, Buffer.from(data.data, 'base64')))
  }
  const from = pick.from
  const fromId = r.origin && from !== 'Owner' ? findAgentQuiet(config, r.origin) : null
  const sent = deliverForward(config, String(r.to), { from, signed: fromId ? signer(config.dir, config.cwd, fromId).signed : null, chat: fromId ?? r.origin ?? null, at: pick.at, text }, String(r.note ?? ''), images, null)
  return { ...sent, images: images.length }
}

function findAgentQuiet(config: AgentConfig, chat: string): string | null {
  try {
    return findAgent(config.dir, config.cwd, chat).id
  } catch {
    return null
  }
}

export async function forwardById(config: AgentConfig, chat: string, a: Record<string, unknown>): Promise<unknown> {
  const id = String(a.id ?? '').trim()
  if (!id) throw new Error('Pass the message’s id, from search_messages')
  const m = (await searchMessages(config.dir, config.cwd, { id })) as { at: string; from: string; text: string }
  const [, name, short] = /^(.*?)(?: \(([0-9a-f]{6,})\))?$/.exec(m.from) ?? []
  const fromId = short ? findAgentQuiet(config, short) : null
  const sent = deliverForward(config, String(a.agent ?? ''), { from: name || m.from, signed: fromId ? signer(config.dir, config.cwd, fromId).signed : null, chat: short ?? null, at: m.at, text: m.text }, String(a.note ?? ''), [], chat)
  return { forwarded: id, ...sent, note: 'Its answer, if it sends one, arrives in this chat as an <agent-message>.' }
}
