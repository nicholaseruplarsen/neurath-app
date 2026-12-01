export interface ChatLike {
  id: string
  provider?: string | null
  transcriptId?: string | null
  archived?: boolean | null
}

export function harnessChatId(chats: readonly ChatLike[] | null | undefined, provider: string, id: string): string | null {
  if (provider !== 'claude-code' || !chats) return null
  const chat = chats.find((c) => (c.provider ?? 'claude-code') === 'claude-code' && (c.transcriptId ?? c.id) === id) ?? chats.find((c) => (c.provider ?? 'claude-code') === 'claude-code' && c.id === id)
  return chat && !chat.archived ? chat.id : null
}
