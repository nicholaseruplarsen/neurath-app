import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '@/components/icons'
import { UsageMeter } from '@/components/UsageMeter'
import { tokens } from '@/data/usage'
import { useKeepInside } from '@/data/keep-inside'
import { planDrops } from '@/data/strip-drops'
import type { ChatStats, ChatUsage } from '../../../shared/agent'

const whole = (n: number) => n.toLocaleString('en-US')
const plural = (n: number, one: string) => `${whole(n)} ${one}${n === 1 ? '' : 's'}`
const pct = (x: number) => `${Math.round(x * 100)}%`

function span(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
}

const DROP_ORDER = ["[data-d='rate']", "[data-d='steps']", "[data-k='session']", "[data-d='hit']", "[data-k='tokens'] > svg", "[data-k='tokens']"]

function fit(strip: HTMLElement) {
  for (const el of strip.querySelectorAll('[data-dropped]')) el.removeAttribute('data-dropped')
  strip.setAttribute('data-measure', '')
  const right = strip.getBoundingClientRect().right
  const over = Math.max(0, ...[...strip.children].map((c) => c.getBoundingClientRect().right)) - right - 1
  const els = DROP_ORDER.map((sel) => strip.querySelector(sel))
  const candidates = els.map((el) => {
    if (!el) return null
    const p = els.findIndex((q) => !!q && q !== el && q.contains(el))
    return { width: el.getBoundingClientRect().width, inside: p < 0 ? null : p }
  })
  const plan = over > 0 ? planDrops(over, parseFloat(getComputedStyle(strip).columnGap) || 0, candidates) : []
  for (const i of plan) els[i]?.setAttribute('data-dropped', '')
  strip.removeAttribute('data-measure')
}

function useFit(content: string) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    fit(strip)
    let frame = 0
    let skippedFirstReport = false
    const watch = new ResizeObserver(() => {
      if (!skippedFirstReport) return void (skippedFirstReport = true)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fit(strip))
    })
    watch.observe(strip)
    if (strip.parentElement) watch.observe(strip.parentElement)
    let live = true
    document.fonts?.ready.then(() => live && fit(strip))
    return () => {
      live = false
      cancelAnimationFrame(frame)
      watch.disconnect()
    }
  }, [content])
  return ref
}

type StripProps = { usage: ChatUsage; chat: string | null; ring: boolean }

const sameStrip = (a: StripProps, b: StripProps) =>
  a.chat === b.chat && a.ring === b.ring && JSON.stringify([a.usage.provider, a.usage.stats, a.usage.context, a.usage.limits]) === JSON.stringify([b.usage.provider, b.usage.stats, b.usage.context, b.usage.limits])

export const ChatStatsStrip = memo(function ChatStatsStrip({ usage, chat, ring }: StripProps) {
  return (
    <>
      <Strip stats={usage.stats} />
      {ring && <UsageMeter usage={usage} modelName={null} chat={chat} showShare />}
    </>
  )
}, sameStrip)

function Strip({ stats }: { stats: ChatStats | null | undefined }) {
  const ref = useFit(stats ? JSON.stringify(stats) : '')
  if (!stats || (!stats.turns && !stats.steps)) return <span ref={ref} className="cstats small" />
  const uncached = stats.input + stats.cacheWrite
  const read = uncached + stats.cacheRead
  const total = read + stats.output
  const hit = read ? stats.cacheRead / read : null
  const rate = stats.modelMs >= 1000 && stats.output ? `${Math.round(stats.output / (stats.modelMs / 1000))} tok/s` : null
  const ttft = stats.firstTokenCalls ? span((stats.firstTokenMs ?? 0) / stats.firstTokenCalls) : null
  return (
    <span ref={ref} className="cstats small">
      <Pill
        k="session"
        icon="gauge"
        title="Session statistics"
        head={`${plural(stats.turns, 'turn')} ${plural(stats.steps, 'step')}`}
        rows={[
          ['LLM time', stats.modelMs ? span(stats.modelMs) : null],
          ['Tool time', stats.toolMs === undefined ? null : span(stats.toolMs)],
          ['Avg time to first token (TTFT)', ttft],
          ['Tokens per second (TPS)', rate]
        ]}
      >
        <span data-d="turns">{plural(stats.turns, 'turn')}</span>
        <span data-d="steps">{plural(stats.steps, 'step')}</span>
        {rate && (
          <span data-d="rate" className="cstats-dot">
            {rate}
          </span>
        )}
      </Pill>
      <Pill
        k="tokens"
        icon="database"
        title="Token usage"
        head={`${whole(total)} tok`}
        rows={[
          ['Cache hit', hit === null ? null : pct(hit)],
          ['Uncached input', `${whole(uncached)} tok`],
          ['Cached input', `${whole(stats.cacheRead)} tok`],
          ['Output', `${whole(stats.output)} tok`]
        ]}
      >
        <span data-d="total">{tokens(total)} tok</span>
        {hit !== null && (
          <span data-d="hit" className="cstats-dot">
            Cache hit {pct(hit)}
          </span>
        )}
      </Pill>
    </span>
  )
}

function Pill({ k, icon, title, head, rows: all, children }: { k: string; icon: IconName; title: string; head: string; rows: [string, string | null][]; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const tip = useRef<HTMLSpanElement>(null)
  useKeepInside(tip, open)
  const rows = all.filter((r): r is [string, string] => r[1] !== null)
  return (
    <span
      className="cstats-pill"
      data-k={k}
      data-open={open || undefined}
      tabIndex={0}
      aria-label={`${title}: ${head}. ${rows.map(([l, v]) => `${l} ${v}`).join(', ')}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={(e) => setOpen(e.currentTarget.matches(':focus-visible'))}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <Icon name={icon} size={14} />
      <span className="cstats-text">{children}</span>
      <span ref={tip} className="cstats-tip" aria-hidden="true">
        <span className="cstats-tip-head">
          <Icon name={icon} size={15} />
          <span>{title}</span>
          <span className="cstats-tip-value">{head}</span>
        </span>
        {rows.map(([l, v]) => (
          <span key={l} className="cstats-tip-row">
            <span>{l}</span>
            <span className="cstats-tip-value">{v}</span>
          </span>
        ))}
      </span>
    </span>
  )
}
