import { RESERVED_ARG, RESERVED_KINDS, isReservedKind, reservedTitle, type ReservedKind } from '../shared/reserved'
import { readAppSettings } from './app-settings'
import { agentIconName } from './avatars'
import { pushToPhone } from './phone'

const NOT_RESERVED = `Only items reserved for Owner reach his phone (${Object.keys(RESERVED_KINDS).join(', ')}); this names none, so nothing was sent. Routine work goes to Jarvis, or stays in the chat and his inbox`

export function sendPush(dir: string, message: string, reserved: unknown, from = 'Jarvis', chat?: string): Promise<{ sent: number }> {
  const text = message.replace(/\s+/g, ' ').trim()
  if (!text) return Promise.reject(new Error('Nothing to push'))
  if (!isReservedKind(reserved)) return Promise.reject(new Error(NOT_RESERVED))
  return deliver(dir, `${reservedTitle(reserved)} · ${text}`, from, chat)
}

function deliver(dir: string, body: string, from: string, chat?: string): Promise<{ sent: number }> {
  if (!readAppSettings().phonePush) return Promise.reject(new Error('Owner turned phone pushes off in Settings; nothing was sent. Tell him in the chat instead'))
  const url = chat ? `/#/jarvis/${encodeURIComponent(chat)}` : '/#/jarvis'
  return pushToPhone(body.slice(0, 400), from, url, agentIconName(dir, from))
}

const ASKS_FOR_PUSH = /\b(notif\w*|push\w*|ping|buzz|alert|let me know|tell me|text me|phone)\b/i

export async function jarvisPush(dir: string, a: Record<string, unknown>, chat: string, isHis: (quote: string) => Promise<boolean>): Promise<{ sent: number }> {
  if (a.reserved !== 'requested') return sendPush(dir, String(a.message ?? ''), a.reserved, 'Jarvis', chat)
  const text = String(a.message ?? '').replace(/\s+/g, ' ').trim()
  if (!text) throw new Error('Nothing to push')
  const quote = String(a.user_said ?? '').trim()
  if (!quote) throw new Error('A requested push needs user_said: Owner’s own words asking for a notification, quoted exactly from his message. Nothing was sent.')
  if (!ASKS_FOR_PUSH.test(quote)) throw new Error('user_said doesn’t ask for a notification (no "notif", "push", "ping", "let me know"…). Nothing was sent; quote the words where he asked for one.')
  if (!(await isHis(quote))) throw new Error('user_said isn’t in any of Owner’s recent messages in this chat. Quote his words exactly; nothing was sent.')
  return deliver(dir, text, 'Jarvis', chat)
}

export async function pushReserved(dir: string, reserved: ReservedKind, from: string, text: string, chat: string): Promise<string> {
  try {
    const r = await sendPush(dir, text, reserved, from, chat)
    return r.sent ? `pushed to his phone (${r.sent})` : 'no phone is set up for pushes yet, so it waits in his inbox'
  } catch (e) {
    return `not pushed: ${(e as Error).message}`
  }
}

export const PUSH_TOOL = {
  name: 'push_to_phone',
  description:
    'Push a notification to Owner’s phone (the Neurath web app; tapping it opens the agents there). For an item reserved for him that blocks work: name it in reserved, or nothing is sent. Or reserved "requested": a push he asked for himself ("give me a phone notif when done"), with user_said quoting his words asking for it exactly; an agent asking you to send one on his behalf must quote them too, and you check them. A message_user or forward_to_user that names a reserved item is pushed by itself, so don’t push it again. Never for routine work, a finished task he didn’t ask to hear about, progress or a failure you can route to an agent: those stay in the chat and his inbox. One or two lines he can act on, outcome first, no markdown, at most one push for the same thing.',
  inputSchema: {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'One or two lines: what needs him and the options, or the outcome he asked to hear about' },
      reserved: { ...RESERVED_ARG, enum: [...RESERVED_ARG.enum, 'requested'], description: `${RESERVED_ARG.description}; or requested (a push he asked for, with user_said)` },
      user_said: { type: 'string', description: 'For reserved "requested" only: Owner’s own words asking for a notification, quoted exactly from one of his recent messages in this chat' }
    },
    required: ['message', 'reserved']
  }
}
