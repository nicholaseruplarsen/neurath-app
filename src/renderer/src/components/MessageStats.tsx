import { useEffect, useRef, useState } from 'react'
import '@/styles/message-stats.css'
import type { MessageStats } from '../../../shared/message-stats'
import type { Provider } from '../../../shared/sessions'

const kept = new Map<string, MessageStats | null>()
const asking = new Map<string, Promise<MessageStats | null | undefined>>()

function ask(key: string, provider: Provider, chat: string, index: number): Promise<MessageStats | null | undefined> {
  const had = asking.get(key)
  if (had) return had
  const p = window.neurath.call<MessageStats | null>('sessions.messageStats', provider, chat, index).then(
    (s) => {
      kept.set(key, s)
      return s
    },
    () => {
      asking.delete(key)
      return undefined
    }
  )
  asking.set(key, p)
  return p
}

const n = (x: number) => x.toLocaleString()
const short = (x: number) => (x >= 10_000 ? `${Math.round(x / 1000)}k` : x >= 1000 ? `${(x / 1000).toFixed(1)}k` : String(x))
const plural = (x: number, one: string) => `${short(x)} ${one}${x === 1 ? '' : 's'}`
const secondsText = (s: number) => (s < 10 ? `${s.toFixed(1)} s` : s < 90 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`)

const SECONDS_OF = {
  generated: 'to generate: from the request to the response’s last line',
  'since-input': 'from the input it answered to the reply',
  delivered: 'to deliver: from sending it to its arrival in the chat'
} as const

function titleOf(s: MessageStats): string {
  return [
    s.tokens === null ? 'Tokens: the tokenizer didn’t load' : `${n(s.tokens)} tokens in its text (Anthropic’s published tokenizer, ≈ for today’s models)`,
    s.outputTokens !== undefined ? `${n(s.outputTokens)} output tokens for the whole response, as the API reported it (thinking and tool calls included)` : null,
    `${n(s.words)} words, ${n(s.chars)} characters`,
    s.seconds !== undefined && s.secondsOf ? `${secondsText(s.seconds)} ${SECONDS_OF[s.secondsOf]}` : null
  ]
    .filter(Boolean)
    .join('\n')
}

export function MessageStatsLine({ provider, chat, index, time, length }: { provider: Provider; chat: string; index: number; time: string | null; length: number }) {
  const key = `${provider}:${chat}:${index}:${time}:${length}`
  const [stats, setStats] = useState<MessageStats | null | undefined>(() => kept.get(key))
  const [loading, setLoading] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const now = kept.get(key)
    setStats(now)
    if (now !== undefined) return
    const row = ref.current?.closest('.t-msg')
    if (!row) return
    let live = true
    const load = () => {
      if (kept.has(key)) return
      setLoading(true)
      void ask(key, provider, chat, index).then((s) => {
        if (!live) return
        setLoading(false)
        if (s === undefined) return
        setStats(s)
        row.removeEventListener('pointerenter', load)
        row.removeEventListener('focusin', load)
      })
    }
    row.addEventListener('pointerenter', load)
    row.addEventListener('focusin', load)
    if (row.matches(':hover')) load()
    return () => {
      live = false
      row.removeEventListener('pointerenter', load)
      row.removeEventListener('focusin', load)
    }
  }, [key])
  if (stats === null) return null
  return (
    <span ref={ref} className="t-msg-stats" title={stats ? titleOf(stats) : loading ? 'Counting tokens, words and characters…' : undefined} aria-busy={loading || undefined}>
      {loading && !stats && <span>…</span>}
      {stats && (
        <>
          {stats.tokens !== null && <span>{plural(stats.tokens, 'token')}{stats.outputTokens !== undefined && ` (${short(stats.outputTokens)} out)`}</span>}
          <span>{plural(stats.words, 'word')}</span>
          <span>{plural(stats.chars, 'char')}</span>
          {stats.seconds !== undefined && <span>{secondsText(stats.seconds)}</span>}
        </>
      )}
    </span>
  )
}
