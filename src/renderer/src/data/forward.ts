import type { Provider } from './sessions'

export interface ForwardAsk {
  text: string
  from: string
  provider?: Provider
  chat?: string
  index?: number
  origin?: string
  at?: string
}

const listeners = new Set<(ask: ForwardAsk) => void>()

export function askForward(ask: ForwardAsk): void {
  for (const l of listeners) l(ask)
}

export function onAskForward(l: (ask: ForwardAsk) => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function forwardOf(message: HTMLElement, text: string): ForwardAsk {
  const index = Number(message.closest<HTMLElement>('[data-index]')?.dataset.index)
  const d = message.dataset
  return {
    text: d.markdown ?? text,
    from: d.sender || (d.from === 'User' ? 'Owner' : (d.from ?? 'An agent')),
    provider: (d.provider as Provider | undefined) || undefined,
    chat: d.chat || undefined,
    index: Number.isInteger(index) && d.chat ? index : undefined,
    origin: d.origin || undefined,
    at: d.at || undefined
  }
}
