import type { ToolItem } from '../../../shared/sessions'
import type { Send } from '../../../shared/sends'
import { sendOf, resolveChat, ID_REF } from '../../../shared/sends'
import { nameHue, type AgentName, type InboxView } from '../../../shared/inbox'
import { openChatAt, openJarvisSend } from './jarvis'
import { openAgent } from './home'
import { aimScroll } from './scroll'

export { sendOf, sendTool, type Send } from '../../../shared/sends'

type Located = { chat: string; scope: string | null; title: string; cwd: string; archived: boolean; index: number | null; total: number }

export const sendOfItem = (item: ToolItem): Send | null => sendOf(item.name, item.args, item.status === 'ok' ? item.output : '')

export function recipientOf(send: Send, inbox: InboxView | null): { id: string | null; agent: AgentName; me: boolean } {
  if (send.to.kind === 'user') return { id: null, agent: { name: 'Owner', hue: 0, model: null }, me: true }
  const names = inbox?.names ?? {}
  if (send.to.kind === 'jarvis') {
    const id = inbox?.jarvis ?? null
    return { id, agent: (id && names[id]) || { name: 'Jarvis', hue: nameHue('Jarvis'), model: null }, me: false }
  }
  const id = resolveChat(send.to.ref, send.to.name, names)
  const raw = send.to.ref ?? (send.to.name && ID_REF.test(send.to.name) ? send.to.name : null)
  const label = send.to.name ?? send.title ?? 'a chat'
  return { id: id || (raw && raw.length >= 8 ? raw : null), agent: (id && names[id]) || { name: label, hue: nameHue(label), model: null }, me: false }
}

function forwardedAbout(item: ToolItem): string[] {
  try {
    const out = JSON.parse(item.output) as { id?: string }[]
    return Array.isArray(out) ? out.map((o) => o.id ?? '').filter(Boolean) : []
  } catch {
    return []
  }
}

export async function openSend(item: ToolItem, send: Send, from: string | null, inbox: InboxView | null, inPane?: (chat: string) => boolean): Promise<void> {
  if (send.to.kind === 'user') {
    const about = send.tool === 'forward_to_user' ? forwardedAbout(item)[0] : null
    const id = (about && Object.keys(inbox?.names ?? {}).find((k) => k.startsWith(about))) || (send.tool === 'forward_to_user' ? null : from)
    return openAgent(id)
  }
  if (send.tool === 'send_to_orchestrator' && item.id) return openJarvisSend(item.id)
  const to = send.to.kind === 'jarvis' ? 'jarvis' : recipientOf(send, inbox).id
  if (!to) throw new Error('Can’t tell which chat it went to')
  const at = await window.neurath.call<Located | null>('agent.locateMessage', to, send.text, item.time)
  if (!at) throw new Error('Can’t find where it went')
  if (inPane && at.index !== null) aim(at)
  if (inPane?.(at.chat)) return
  openAt(at)
}

const aim = (at: Located) => {
  if (at.index !== null) for (const key of [`harness:${at.chat}`, `float:${at.chat}`]) aimScroll(key, at.index)
}

function openAt(at: Located): void {
  openChatAt(at.chat, at.archived ? null : at.scope, at.index, at.total)
}

export async function openSender(from: string, text: string): Promise<void> {
  const at = await window.neurath.call<Located | null>('agent.locateSender', from, text)
  if (!at) throw new Error('Can’t find the chat it came from')
  openAt(at)
}

export const isLongSend = (text: string): boolean => text.length > 700 || text.split('\n').length > 10
