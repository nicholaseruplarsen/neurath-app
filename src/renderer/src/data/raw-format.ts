import { useEffect, useState } from 'react'
import { loadPersistent } from '@/data/persist'

export type RawFormat = 'markdown' | 'sent'
export const RAW_FORMAT_KEY = 'message.rawFormat'

export const rawFormat = (v: unknown): RawFormat => (v === 'sent' ? 'sent' : 'markdown')
export const storedRawFormat = (): RawFormat => rawFormat(loadPersistent<unknown>(RAW_FORMAT_KEY, 'markdown'))

export interface AsSent {
  text: string
  to: string | null
  kind: string
  at: string
}

export type AsSentState = { state: 'loading' } | { state: 'none' } | { state: 'error'; error: string } | { state: 'found'; sent: AsSent }

export function useAsSent(on: boolean, chat: string | undefined, getText: () => Promise<string>): [AsSentState, () => void] {
  const [result, setResult] = useState<AsSentState>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!on) return
    if (!chat) return setResult({ state: 'none' })
    let live = true
    setResult({ state: 'loading' })
    getText()
      .then((text) => window.neurath.call('messages.asSent', chat, text) as Promise<AsSent | null>)
      .then(
        (sent) => live && setResult(sent ? { state: 'found', sent } : { state: 'none' }),
        (e: Error) => live && setResult({ state: 'error', error: /unknown backend method/.test(e.message) ? 'the running backend predates this lookup; it has it after its next restart' : e.message })
      )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, chat, attempt])
  return [result, () => setAttempt((n) => n + 1)]
}
