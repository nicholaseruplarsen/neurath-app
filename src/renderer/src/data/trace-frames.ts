import { inBrowser } from './browser-bridge'
import { onJournalFinish } from './journal'
import { JOURNAL_KIND } from './journal-format'
import { everyVisible } from './visible'

type WindowSpan = { k: 'frame' | 'ui'; name: string; start: number; dur: number; attrs?: Record<string, string | number> }

const LONG_MS = 50
const SEND_EVERY_MS = 10_000
const MAX_BATCH = 500

type Script = { invoker?: string; invokerType?: string; sourceURL?: string; sourceFunctionName?: string; duration?: number; forcedStyleAndLayoutDuration?: number }
type LongFrame = PerformanceEntry & { blockingDuration?: number; renderStart?: number; styleAndLayoutStart?: number; scripts?: Script[] }

const fileOf = (url?: string) => (url ? (url.split('?')[0].split('/').pop() ?? '') : '')

function frameSpan(e: LongFrame): WindowSpan {
  const top = [...(e.scripts ?? [])].sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0))[0]
  const what = top ? top.sourceFunctionName || top.invoker || top.invokerType || 'script' : e.entryType === 'longtask' ? 'long task' : 'render'
  const attrs: Record<string, string | number> = { block: Math.round(e.blockingDuration ?? 0) }
  if (e.renderStart) attrs.render = Math.round(e.startTime + e.duration - e.renderStart)
  if (e.styleAndLayoutStart) attrs.layout = Math.round(e.startTime + e.duration - e.styleAndLayoutStart)
  if (top) {
    attrs.script = Math.round(top.duration ?? 0)
    if (top.forcedStyleAndLayoutDuration) attrs.forced = Math.round(top.forcedStyleAndLayoutDuration)
    const file = fileOf(top.sourceURL)
    if (file) attrs.file = file
    if (top.invoker && top.invoker !== what) attrs.by = top.invoker.slice(0, 60)
  }
  if (e.scripts?.length) attrs.scripts = e.scripts.length
  return { k: 'frame', name: String(what).slice(0, 60), start: performance.timeOrigin + e.startTime, dur: e.duration, attrs }
}

const G = globalThis as { __neurathTraceFrames?: () => void }

function start(): void {
  G.__neurathTraceFrames?.()
  let batch: WindowSpan[] = []
  const push = (s: WindowSpan) => {
    if (batch.length < MAX_BATCH) batch.push(s)
  }
  const observers: PerformanceObserver[] = []
  const types = PerformanceObserver.supportedEntryTypes ?? []
  const type = types.includes('long-animation-frame') ? 'long-animation-frame' : types.includes('longtask') ? 'longtask' : null
  if (type) {
    const o = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.duration >= LONG_MS) push(frameSpan(e as LongFrame))
    })
    o.observe({ type, buffered: true })
    observers.push(o)
  }
  const unJournal = onJournalFinish((e) => {
    if (typeof e.d !== 'number' || typeof e.t !== 'number') return
    const attrs: Record<string, string | number> = {}
    if (e.s) attrs.s = String(e.s)
    if (e.to && e.to !== e.s) attrs.to = String(e.to)
    if (e.ch) attrs.ch = String(e.ch)
    if (e.c?.length) attrs.calls = e.c.length
    push({ k: 'ui', name: `${JOURNAL_KIND[e.k] ?? e.k} ${e.a ?? ''}`.trim().slice(0, 80), start: e.t, dur: e.d, attrs })
  })
  const send = () => {
    if (!batch.length) return
    const out = batch
    batch = []
    void window.neurath.call('trace.ingest', out).catch(() => undefined)
  }
  const stop = everyVisible(send, SEND_EVERY_MS)
  window.addEventListener('pagehide', send)
  G.__neurathTraceFrames = () => {
    for (const o of observers) o.disconnect()
    unJournal()
    stop()
    window.removeEventListener('pagehide', send)
    send()
  }
}

if (!inBrowser && typeof PerformanceObserver !== 'undefined') start()
import.meta.hot?.accept()
