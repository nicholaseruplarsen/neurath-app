let newChatRequested = false
let chatRequests = 0

export function chatRequestCount(): number {
  return chatRequests
}

export function requestNewChat(): void {
  newChatRequested = true
  chatRequests++
  window.dispatchEvent(new Event('neurath:new-chat'))
}

export function takeNewChatRequest(): boolean {
  const asked = newChatRequested
  newChatRequested = false
  return asked
}

let openChatRequested: string | null = null

export function requestOpenChat(id: string, callIndex?: number, total?: number): void {
  openChatRequested = id
  chatRequests++
  if (callIndex !== undefined) focusRequested = { id, index: callIndex, total }
  else if (focusRequested?.id !== id) focusRequested = null
  window.dispatchEvent(new CustomEvent('neurath:open-chat', { detail: id }))
}

export function takeOpenChatRequest(): string | null {
  const asked = openChatRequested
  openChatRequested = null
  return asked
}

let focusRequested: { id: string; index: number; total?: number } | null = null

export function requestFocus(id: string, index: number, total?: number): void {
  focusRequested = { id, index, total }
  window.dispatchEvent(new Event('neurath:focus-row'))
}

export function peekFocusRequest(id: string | undefined): { index: number; total?: number } | null {
  return focusRequested && focusRequested.id === id ? focusRequested : null
}

export function takeFocusRequest(id: string | undefined, has: (index: number) => boolean): number | null {
  if (!focusRequested || focusRequested.id !== id || !has(focusRequested.index)) return null
  const { index } = focusRequested
  focusRequested = null
  return index
}
