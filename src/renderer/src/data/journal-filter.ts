const HEADER_POLL = /^(graph|chat-status|agents\.profile|agents\.notes|tickets\.list|coordinator\.tasks|agent\.outbox|sendTrace\.\w+|link\.\w+)(?::|$)/

export const headerPoll = (key: string): boolean => HEADER_POLL.test(key)
const CHAT_POLL = /^(graph|chat-status|agents\.[\w.]+|agent\.context|agent\.outbox):/
const idsIn = (key: string): string[] => key.match(/\b[0-9a-f]{8}(?:-[0-9a-f-]{27,})?\b/gi) ?? []

export const foreignPoll = (ch: string | undefined, key: string): boolean =>
  !!ch && CHAT_POLL.test(key) && idsIn(key).length > 0 && !idsIn(key).some((id) => ch.startsWith(id) || id.startsWith(ch))

const otherChat = (ch: string | undefined, key: string): boolean => {
  const id = key.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i)?.[0]
  return !!id && !!ch && id !== ch
}

export const holdsContent = (o: { chat: boolean; e: { ch?: string } }, key: string): boolean =>
  !(headerPoll(key) || foreignPoll(o.e.ch, key) || (o.chat && (otherChat(o.e.ch, key) || !(!o.e.ch || key.includes(o.e.ch)))))
