export interface MessageStats {
  tokens: number | null
  outputTokens?: number
  words: number
  chars: number
  seconds?: number
  secondsOf?: 'generated' | 'since-input' | 'delivered'
}
