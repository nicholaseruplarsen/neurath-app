export interface PinnedMessage {
  index: number
  text: string
  from: string | null
  at: string | null
  pinnedAt: string
}

export interface PinRequest {
  chat: string
  index: number
  on?: boolean
  text?: string
  from?: string
  at?: string
}
