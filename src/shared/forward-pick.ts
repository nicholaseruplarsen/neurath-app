export interface PickedItem {
  role: 'user' | 'assistant' | string
  body: string
  time?: string | null
}

export interface ClickedMessage {
  text: string
  from?: string
  at?: string | null
}

export interface PickedForward {
  text: string
  from: string
  at: string | null
  matched: boolean
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

export function sameMessage(item: string, clicked: string): boolean {
  const a = norm(item)
  const b = norm(clicked)
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a))
}

export function pickForward(item: PickedItem | null, clicked: ClickedMessage): PickedForward {
  const label = String(clicked.from ?? '').trim()
  const useItem = !!item && (!norm(clicked.text) || sameMessage(item.body, clicked.text))
  if (item && useItem) {
    const from = item.role === 'user' ? 'Owner' : label && label !== 'Owner' ? label : 'An agent'
    return { text: item.body, from, at: item.time ?? clicked.at ?? null, matched: true }
  }
  return { text: clicked.text, from: label || 'An agent', at: clicked.at ?? null, matched: false }
}
