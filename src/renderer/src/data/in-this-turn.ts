import { useLatestSend, useSendTrace } from './send-trace'

const sameText = (a: string, b: string) => a.trim().startsWith(b.trim()) || b.trim().startsWith(a.trim())

export function useInThisTurn(chat: string | null | undefined, text: string, nonce: string | null | undefined): boolean {
  const latest = useLatestSend(chat ?? null)
  const mine = !!latest && (nonce ? latest.nonce === nonce : sameText(text, latest.text))
  const trace = useSendTrace(nonce ?? (mine ? latest.nonce : null))
  return !!trace && trace.hops.some((h) => h.k === 'stdin' || h.k === 'token')
}
