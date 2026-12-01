import { useEffect, useRef, useState } from 'react'
import '@/styles/message-stats.css'
import type { CallCost } from '../../../shared/call-cost'
import type { Provider } from '../../../shared/sessions'

const kept = new Map<string, CallCost | null>()
const asking = new Map<string, Promise<CallCost | null | undefined>>()

function ask(key: string, provider: Provider, chat: string, indices: number[]): Promise<CallCost | null | undefined> {
  const had = asking.get(key)
  if (had) return had
  const p = window.neurath.call<CallCost | null>('sessions.callCost', provider, chat, indices).then(
    (s) => {
      kept.set(key, s)
      asking.delete(key)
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

function titleOf(c: CallCost): string {
  const one = c.calls === 1
  const approx = c.shared ? '~' : ''
  return [
    c.output !== undefined
      ? `${approx}${n(c.output)} output tokens: what the model wrote in the ${c.turns === 1 ? 'turn' : `${c.turns} turns`} that made ${one ? 'this call' : 'these calls'} (thinking and call input included), as the API reported it`
      : 'No API usage in the log for these calls (Codex logs, or calls not found)',
    c.input !== undefined
      ? `${approx}${n((c.input ?? 0) + (c.cacheRead ?? 0) + (c.cacheWrite ?? 0))} context tokens read by ${c.turns === 1 ? 'that turn' : 'those turns'}: ${n(c.cacheRead ?? 0)} cached, ${n(c.cacheWrite ?? 0)} written to cache, ${n(c.input ?? 0)} uncached`
      : null,
    c.results === null ? 'Results: the tokenizer didn’t load' : `${n(c.results)} tokens of ${one ? 'its result' : 'their results'} fed back into context (Anthropic’s published tokenizer, ≈ for today’s models)`,
    c.shared ? '~ the same turn also wrote text or made other calls, so its usage isn’t these calls’ alone' : null
  ]
    .filter(Boolean)
    .join('\n')
}

export function CallCostLine({ provider, chat, indices, host, live }: { provider: Provider; chat: string; indices: number[]; host: string; live?: boolean }) {
  const key = `${provider}:${chat}:${indices.join(',')}`
  const [cost, setCost] = useState<CallCost | null | undefined>(() => (live ? undefined : kept.get(key)))
  const [loading, setLoading] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const now = live ? undefined : kept.get(key)
    setCost(now)
    if (now !== undefined) return
    const row = ref.current?.closest(host)
    if (!row) return
    let on = true
    const load = () => {
      setLoading(true)
      if (live) kept.delete(key)
      void ask(key, provider, chat, indices).then((s) => {
        if (!on) return
        setLoading(false)
        if (s !== undefined) setCost(s)
      })
    }
    row.addEventListener('pointerenter', load)
    row.addEventListener('focusin', load)
    if (row.matches(':hover')) load()
    return () => {
      on = false
      row.removeEventListener('pointerenter', load)
      row.removeEventListener('focusin', load)
    }
  }, [key, live])
  if (cost === null) return null
  const approx = cost?.shared ? '~' : ''
  return (
    <span ref={ref} className="t-msg-stats t-call-cost" title={cost ? titleOf(cost) : loading ? 'Counting these calls’ tokens…' : undefined} aria-busy={loading || undefined}>
      {loading && !cost && <span>…</span>}
      {cost && (
        <>
          {cost.output !== undefined && <span>{approx}{short(cost.output)} out</span>}
          {cost.input !== undefined && <span>{approx}{short((cost.input ?? 0) + (cost.cacheRead ?? 0) + (cost.cacheWrite ?? 0))} context</span>}
          {cost.results !== null && <span>{short(cost.results)} result tokens</span>}
        </>
      )}
    </span>
  )
}
