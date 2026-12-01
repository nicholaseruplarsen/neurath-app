import { useRef, useSyncExternalStore, type ProfilerOnRenderCallback } from 'react'
import { addCallTimes, addSources, type SourceCounts } from '../../../shared/call-source'
import { inBrowser } from './browser-bridge'
import { countMemory } from './heap-census'
import { moduleCopy } from './module-copy'
import { noteCheckoutSha, runningSha } from './running-sha'
import { everyVisible } from './visible'
import { addSlowScripts, pageRenders, scriptLayoutAndStartMs } from './frame-split'
import { labelOf, type JEvent, type SlowInput } from './journal-format'
import { foreignPoll, headerPoll, holdsContent } from './journal-filter'

interface Open {
  e: JEvent
  t0: number
  last: number
  cause: number
  keys: Set<string>
  pending: number
  awaits: Set<string>
  chat: boolean
  waitEnd?: number
}

const DRY = inBrowser && new URLSearchParams(window.location.search).has('journal')
export const journalDry = DRY
const RECORD = !inBrowser || DRY
const PHONE = inBrowser && !DRY && window.location.protocol === 'https:' && window.location.hostname.endsWith('.ts.net')
const FLUSH_MS = 10_000
const SETTLE_MS = 400
const MAX_OPEN_MS = 8000
const CHAT_WAIT_MS = 15_000
const RING_MS = 15 * 60_000
const RING_MAX = 4000
const CALLS_MAX = 12
const LONG_MS = 50
const CAUSE_MS = 150
const LOAD_WHY = 'neurath.loadWhy'

const copy = moduleCopy('journal')
let replaced = false
const open: Open[] = []
let ring: JEvent[] = copy.keep('ring', () => [])
let batch: JEvent[] = copy.keep('batch', () => [])
const listeners = copy.keep('listeners', () => new Set<() => void>())
let version = 0

const freshMinute = () => ({ start: Date.now(), lf: 0, bl: 0, gap: 0, po: {} as Record<string, number>, rc: 0, rcMs: 0, rp: {} as Record<string, [number, number]>, hd: {} as Record<string, [number, number]>, hm: {} as Record<string, number>, typed: 0, typeMs: [] as number[] })
let minute = freshMinute()
let lastCtx = ''
let backendCalls: Record<string, [number, number, number]> = {}
let backendSources: SourceCounts = {}

const now = () => performance.now()
const ms = (n: number) => Math.max(0, Math.round(n))
const route = () => {
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  return h.split('/').filter((p) => p && !/^[0-9a-f-]{16,}$/i.test(p)).slice(0, 3).join('/') || 'harness'
}
const routeChat = () => window.location.hash.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i)?.[0]
const caused = (start: number) => open.filter((o) => start >= o.t0 - 5 && start - o.cause <= CAUSE_MS)
const lastOpen = (test: (o: Open) => boolean) => [...open].reverse().find(test)

const wallClockOf = (perfAt: number) => Math.round(Date.now() - (now() - perfAt))

const keptOf = copy.keep('keptOf', () => ({ f: null as ((chat: string) => string | undefined) | null }))
export const journalKeptOf = (f: (chat: string) => string | undefined): void => void (keptOf.f = f)
export const journalAgentOpen = (chat: string): void => {
  if (RECORD) begin('o', now(), { a: 'ui.openChat', ch: chat }, true).e.byAgent = 1
}
function begin(k: string, at: number, label: { a: string; ch?: string }, chat = false): Open {
  const kp = chat && label.ch ? keptOf.f?.(label.ch) : undefined
  const o: Open = { e: { t: wallClockOf(at), k, a: label.a.slice(0, 80), s: route(), ...(label.ch ? { ch: label.ch } : {}), ...(kp ? { kp } : {}) }, t0: at, last: now(), cause: at, keys: new Set(), pending: 0, awaits: new Set(), chat }
  if (chat && label.ch)
    for (const x of [...open])
      if (x.chat && x.e.tv === undefined && x.e.ch && x.e.ch !== label.ch) {
        x.e.left = ms(at - x.t0)
        finish(x)
      }
  open.push(o)
  if (open.length > 8) finish(open.find((x) => !x.chat) ?? open[0])
  if (chat) shownAlready(o)
  requestAnimationFrame(() =>
    setTimeout(() => {
      Object.assign(o.e, pageRenders.now() ? { pr: pageRenders.now() } : {}, { p: o.e.p ?? ms(now() - at) })
    }, 0)
  )
  tick()
  return o
}

function stage(o: Open, key: 'sh' | 'ct' | 'tv' | 'sb' | 'cf', at = now()): void {
  o.e[key] ??= ms(at - o.t0)
  o.last = o.cause = now()
}

function finish(o: Open): void {
  open.splice(open.indexOf(o), 1)
  const e = o.e
  const ends = [e.p, e.sh, e.ct, e.tv, e.sb, e.cf, ...(e.c ?? []).map((c) => c[1] + c[2])].filter((x): x is number => typeof x === 'number')
  e.d = ends.length ? Math.max(...ends) : ms(o.last - o.t0)
  if (e.c && e.c.length > CALLS_MAX) e.c = e.c.sort((a, b) => b[2] - a[2]).slice(0, CALLS_MAX)
  push(e)
  for (const f of finished) f(e)
}

const finished = copy.keep('finished', () => new Set<(e: JEvent) => void>())
export function onJournalFinish(f: (e: JEvent) => void): () => void {
  finished.add(f)
  return () => void finished.delete(f)
}

export function journalReload(kind: 'b' | 'R', what: string): void {
  if (RECORD) push({ t: Date.now(), k: kind, a: what })
}

export function journalMark(e: JEvent): void {
  if (DRY) console.info('journal', JSON.stringify(e))
  if (RECORD) push(e)
  else if (PHONE) void rawCall()('journal.write', JSON.stringify({ ...e, ph: 1 }) + '\n').catch(() => undefined)
}

function push(e: JEvent): void {
  batch.push(e)
  ring.push(e)
  const cut = Date.now() - RING_MS
  if (ring.length > RING_MAX || (ring[0] && ring[0].t < cut)) ring = ring.filter((x) => x.t >= cut).slice(-RING_MAX)
  version++
  for (const l of listeners) l()
}

let stopSettling: (() => void) | null = null
function settle(): void {
  const t = now()
  for (const o of [...open]) {
    const quiet = t - o.last > SETTLE_MS && o.pending <= 0 && !o.awaits.size && o.e.p !== undefined
    if (o.chat && o.e.tv === undefined) {
      if (t - o.t0 < CHAT_WAIT_MS) continue
      o.e.tv = ms(t - o.t0)
      o.e.tvTimeout = true
      finish(o)
    } else if (quiet || t - o.t0 > MAX_OPEN_MS) finish(o)
  }
  if (open.length) return
  stopSettling?.()
  stopSettling = null
}
function tick(): void {
  stopSettling ??= everyVisible(settle, 100)
}

type Call = <T = unknown>(method: string, ...args: unknown[]) => Promise<T>
const ORIGINAL = '__journalCall'
const rawCall = (): Call => ((window as unknown as Record<string, Call>)[ORIGINAL] ?? window.neurath.call) as Call
export const untimedCall: Call = (method, ...args) => rawCall()(method, ...args)

export function journalPoll(key: string, msTaken: number, bytes: number, note = ''): void {
  if (!RECORD) return
  minute.po[key] = (minute.po[key] ?? 0) + 1
  if (key === 'boat.sync' || headerPoll(key)) return
  const end = now()
  for (const o of caused(end - msTaken)) {
    if (foreignPoll(o.e.ch, key)) continue
    ;(o.e.c ??= []).push([`poll:${key.slice(0, 40)}${note.slice(0, 30)}`, ms(end - msTaken - o.t0), ms(msTaken), bytes])
    o.keys.add(key)
    o.last = o.cause = o.waitEnd = end
  }
}


export function journalContent(key: string): void {
  if (!RECORD) return
  for (const o of open)
    if ((o.keys.has(key) || o.awaits.has(key)) && holdsContent(o, key)) {
      o.last = now()
      requestAnimationFrame(() => {
        o.awaits.delete(key)
        if (o.awaits.size) return
        const at = now()
        if (o.e.ct === undefined && o.waitEnd !== undefined && at - o.waitEnd > 100) o.e.cb = [key.slice(0, 60), ms(at - o.waitEnd)]
        stage(o, 'ct', at)
      })
    }
}

export function journalAwait(key: string): () => void {
  if (!RECORD) return () => {}
  const mine = caused(now()).filter((o) => holdsContent(o, key))
  for (const o of mine) o.awaits.add(key)
  return () => {
    for (const o of mine) o.awaits.delete(key) && (o.waitEnd = now())
  }
}

export const journalTranscript = (chat: string | null | undefined, method: string, startedAt: number, msTaken: number, bytes: number): void => {
  const o = RECORD && chat ? lastOpen((x) => x.chat && (x.e.ch === chat || !x.e.ch) && startedAt + msTaken >= x.t0) : undefined
  if (o && !o.e.tf) o.e.tf = [method, ms(startedAt - o.t0), ms(msTaken), Math.round(bytes / 102.4) / 10]
}
const drawnChats = new Map<string, number>()

export function journalChatDrawn(chat: string): () => void {
  drawnChats.set(chat, (drawnChats.get(chat) ?? 0) + 1)
  return () => {
    const n = (drawnChats.get(chat) ?? 1) - 1
    if (n > 0) drawnChats.set(chat, n)
    else drawnChats.delete(chat)
  }
}

function shownAlready(o: Open): void {
  const ch = o.e.ch
  if (!ch || !drawnChats.has(ch)) return
  requestAnimationFrame(() => {
    if (o.e.tv !== undefined || !drawnChats.has(ch) || !open.includes(o)) return
    o.e.ad = true
    stage(o, 'tv')
  })
}

export function journalChatShown(chat: string, messages: number, atBottom: boolean): void {
  if (!RECORD || !open.length) return
  const o = lastOpen((x) => x.e.ch === chat) ?? lastOpen((x) => x.chat && !x.e.ch) ?? open[open.length - 1]
  o.e.ch ??= chat
  o.e.mn = messages
  o.chat = true
  o.last = now()
  requestAnimationFrame(() => {
    stage(o, 'tv')
    if (atBottom) stage(o, 'sb')
  })
}

const addRender = (by: Record<string, [number, number]>, id: string, actual: number) => {
  const r = (by[id] ??= [0, 0])
  r[0]++
  r[1] = Math.round((r[1] + actual) * 10) / 10
}

const PARTS_COUNTED_APART_FROM_THEIR_SCREEN = new Set(['stream', 'cards'])
let commitWithSuchParts = -1
let msInSuchPartsThisCommit = 0
export const journalRender: ProfilerOnRenderCallback = (id, _phase, actual, _base, _start, commitTime) => {
  if (!RECORD) return
  if (id === 'app') {
    minute.rc++
    minute.rcMs += actual
    for (const o of open) {
      const r = (o.e.rc ??= [0, 0])
      r[0]++
      r[1] = Math.round(r[1] + actual)
    }
    return
  }
  if (PARTS_COUNTED_APART_FROM_THEIR_SCREEN.has(id) || id.startsWith('composer:')) {
    if (commitTime !== commitWithSuchParts) {
      commitWithSuchParts = commitTime
      msInSuchPartsThisCommit = 0
    }
    msInSuchPartsThisCommit += actual
  } else if (commitTime === commitWithSuchParts && actual - msInSuchPartsThisCommit < 1) return
  addRender(minute.rp, id, actual)
  for (const o of open) addRender((o.e.rp ??= {}) as Record<string, [number, number]>, id, actual)
}

const HIDE_SETTLE_MS = 500
const hiddenSince = copy.keep('hiddenSince', () => new Map<string, number>())

function endHidden(id: string): void {
  const since = hiddenSince.get(id)
  if (since === undefined) return
  hiddenSince.delete(id)
  const ms = Date.now() - Math.max(since + HIDE_SETTLE_MS, minute.start)
  if (ms > 0) minute.hm[id] = (minute.hm[id] ?? 0) + ms
}

export function journalScreenShown(id: string, shown: boolean): void {
  if (shown) endHidden(id)
  else if (!hiddenSince.has(id)) hiddenSince.set(id, Date.now())
}

export const journalScreenGone = endHidden

export const journalHiddenRender: ProfilerOnRenderCallback = (id, phase, actual, base, start, commitTime) => {
  journalRender(id, phase, actual, base, start, commitTime)
  const since = hiddenSince.get(id)
  if (!RECORD || since === undefined || Date.now() - since < HIDE_SETTLE_MS) return
  addRender(minute.hd, id, actual)
}

function hiddenSeconds(end: number): Record<string, number> {
  const ms: Record<string, number> = { ...minute.hm }
  for (const [id, since] of hiddenSince) ms[id] = (ms[id] ?? 0) + Math.max(0, end - Math.max(since + HIDE_SETTLE_MS, minute.start))
  const out: Record<string, number> = {}
  for (const [id, n] of Object.entries(ms)) if (n >= 1000) out[id] = Math.round(n / 1000)
  return out
}

function minuteLine(partial = false): JEvent {
  const end = Date.now()
  const hs = hiddenSeconds(end)
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
  const typeMs = [...minute.typeMs].sort((a, b) => a - b)
  return {
    t: end,
    k: 'j',
    from: minute.start,
    lf: minute.lf,
    bl: Math.round(minute.bl),
    gap: minute.gap,
    po: minute.po,
    bc: Object.fromEntries(Object.entries(backendCalls).sort((a, b) => b[1][1] - a[1][1]).slice(0, 30).map(([k, v]) => [k, [v[0], v[1]]])),
    ...(Object.keys(backendSources).length ? { bs: backendSources } : {}),
    rc: [minute.rc, Math.round(minute.rcMs)],
    rp: Object.fromEntries(Object.entries(minute.rp).sort((a, b) => b[1][1] - a[1][1]).slice(0, 20).map(([k, v]) => [k, [v[0], Math.round(v[1])]])),
    ...(Object.keys(hs).length ? { hs, hd: Object.fromEntries(Object.keys(hs).map((k) => [k, [minute.hd[k]?.[0] ?? 0, Math.round(minute.hd[k]?.[1] ?? 0)]])) } : {}),
    ...(mem ? { hp: Math.round(mem.usedJSHeapSize / 1048576) } : {}),
    dom: document.getElementsByTagName('*').length,
    ty: [minute.typed, typeMs.length ? Math.round(typeMs[Math.min(typeMs.length - 1, Math.floor(typeMs.length * 0.95))]) : null],
    ...(document.hidden ? { hid: true } : {}),
    ...(partial ? { partial: true } : {})
  }
}

async function flush(force = false): Promise<void> {
  const call = rawCall()
  const ctx = DRY ? null : await call<{ sha: string; ag: number; ld: number; fr: number; br?: number; bc: Record<string, [number, number, number]>; bs?: SourceCounts }>('journal.context').catch(() => null)
  if (ctx?.bs) backendSources = addSources(backendSources, ctx.bs)
  if (ctx) backendCalls = addCallTimes(backendCalls, ctx.bc ?? {})
  if (replaced) return
  if (Date.now() - minute.start >= 60_000) {
    push(minuteLine())
    backendCalls = {}
    backendSources = {}
    minute = freshMinute()
  }
  if (ctx?.sha) noteCheckoutSha(ctx.sha, () => void flush(true))
  if (!batch.length && !force) return
  const lines: JEvent[] = []
  for (const e of batch) {
    const prev = lines.at(-1)
    if (prev && (prev.d ?? 0) < 100 && typeof e.d === 'number' && e.d < 100 && prev.k === e.k && prev.a === e.a && prev.s === e.s && prev.to === e.to) {
      prev.n = (prev.n ?? 1) + 1
      prev.d = Math.max(prev.d ?? 0, e.d)
    } else lines.push({ ...e })
  }
  batch = []
  if (ctx) {
    const x = { sha: ctx.sha, ...(runningSha() ? { rs: runningSha() } : {}), ag: ctx.ag, w: window.innerWidth, h: window.innerHeight, ld: ctx.ld, fr: ctx.fr, ...(typeof ctx.br === 'number' ? { br: ctx.br } : {}) }
    const key = JSON.stringify({ ...x, ld: Math.round(x.ld), fr: Math.round(x.fr / 256) })
    if (key !== lastCtx || lines.some((l) => typeof l.d === 'number' && l.d > 300)) {
      lastCtx = key
      const line = { t: Date.now(), k: 'x', ...x }
      lines.unshift(line)
      ring.push(line)
    }
  }
  if (!lines.length || DRY) return
  await call('journal.write', lines.map((l) => JSON.stringify(l)).join('\n') + '\n').catch(() => undefined)
}

export const LAG_EVENT = 'neurath:journal-lag'

let manualPinAt = 0
export const lastManualPin = () => manualPinAt

export async function pinLag(note?: string, slow?: SlowInput): Promise<{ path: string; chat: string | null; capped?: string }> {
  if (!RECORD || DRY) throw new Error('Only the Neurath window keeps a journal')
  const cut = Date.now() - 30_000
  if (!slow) manualPinAt = Date.now()
  if (!slow) for (const o of [...open]) finish(o)
  await flush(true)
  const lines = ring.filter((e) => e.t >= cut)
  const own = slow && [...ring].reverse().find((e) => e.t === slow.t && e.k === slow.k && String(e.a ?? '?') === slow.a)
  if (own && !lines.includes(own)) lines.push(own)
  lines.sort((a, b) => a.t - b.t)
  const ctx = [...ring].reverse().find((e) => e.k === 'x')
  if (ctx && !lines.includes(ctx)) lines.unshift(ctx)
  lines.push(minuteLine(true))
  if (!slow) push({ t: Date.now(), k: 'p', a: 'lagged', s: route() })
  return rawCall()('journal.pin', lines.map((l) => JSON.stringify(l)).join('\n') + '\n', note, ...(slow ? [slow] : []))
}

export function useJournalPick<T>(pick: (ring: JEvent[]) => T): T {
  const seen = useRef<{ version: number; json: string; value: T } | null>(null)
  const pickRef = useRef(pick)
  pickRef.current = pick
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => {
      const was = seen.current
      if (was?.version === version) return was.value
      const value = pickRef.current(ring)
      const json = JSON.stringify(value)
      if (was?.json === json) {
        was.version = version
        return was.value
      }
      seen.current = { version, json, value }
      return value
    }
  )
}

export const [journalRecording, journalWrites] = [RECORD, RECORD && !DRY]
countMemory('journal', () => ({ ring, batch, open, drawnChats, hiddenSince, listeners: listeners.size, finished: finished.size }))

const stop = new AbortController()
const stops: (() => void)[] = [() => stop.abort()]
if (RECORD) {
  const api = window.neurath as unknown as Record<string, unknown>
  const w = window as unknown as Record<string, unknown>
  const orig = (w[ORIGINAL] as Call | undefined) ?? (api.call as Call)
  w[ORIGINAL] = orig
  const wrapped = (<T,>(method: string, ...args: unknown[]): Promise<T> => {
    const start = now()
    const mine = caused(start)
    if (!mine.length) return orig<T>(method, ...args)
    for (const o of mine) o.pending++
    const p = orig<T>(method, ...args)
    const done = () => {
      const end = now()
      for (const o of mine) {
        o.pending--
        o.last = o.cause = end
        ;(o.e.c ??= []).push([method, ms(start - o.t0), ms(end - start)])
      }
    }
    p.then(done, done)
    return p
  }) as Call
  try {
    api.call = wrapped
  } catch {}
  if (api.call !== wrapped)
    try {
      Object.defineProperty(window, 'neurath', { value: { ...api, call: wrapped }, configurable: true, writable: true })
    } catch {}

  try {
    const events = new PerformanceObserver((list) => {
      for (const en of list.getEntries() as PerformanceEventTiming[]) {
        const o = open.find((x) => Math.abs(x.t0 - en.startTime) < 2)
        if (o) o.e.p = Math.round(en.duration)
        else if (en.name === 'keydown') minute.typeMs.push(en.duration)
      }
    })
    events.observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
    stops.push(() => events.disconnect())
  } catch {}
  try {
    const frames = new PerformanceObserver((list) => {
      for (const en of list.getEntries()) {
        const { startTime: start, duration } = en
        minute.lf++
        minute.bl += duration - LONG_MS
        for (const o of open) {
          if (start + duration < o.t0) continue
          const l = (o.e.lt ??= [0, 0])
          l[0]++
          l[1] = Math.round(l[1] + duration)
          l[2] = Math.max(l[2] ?? 0, Math.round(duration))
          if (Math.round(duration) >= (l[2] ?? 0)) o.e.lw = scriptLayoutAndStartMs(en, o.t0) ?? o.e.lw
          if (o.e.k !== 's' && o.e.k !== 'o' && !(o.e.k === 'k' && o.e.ch)) continue
          addSlowScripts((o.e.ls ??= []) as [number, number, string][], en, o.t0)
        }
      }
    })
    frames.observe({ type: (PerformanceObserver.supportedEntryTypes ?? []).includes('long-animation-frame') ? 'long-animation-frame' : 'longtask' })
    stops.push(() => frames.disconnect())
  } catch {}

  let lastWheel = 0
  let lastInput: Open | null = null
  const opts = { capture: true, passive: true, signal: stop.signal }
  window.addEventListener(
    'click',
    (e) => {
      const label = labelOf(e.target)
      const send = /send/i.test(label.a)
      const chat = !!label.ch && !send
      lastInput = begin(send ? 's' : chat ? 'o' : 'c', e.timeStamp, label, chat)
    },
    opts
  )
  window.addEventListener(
    'pointerdown',
    (e) => {
      const resizer = (e.target as Element | null)?.closest?.('[role="separator"], [class*="resizer"], [class*="Resizer"]')
      if (resizer) lastInput = begin('z', e.timeStamp, labelOf(resizer))
    },
    opts
  )
  window.addEventListener('contextmenu', (e) => void (lastInput = begin('m', e.timeStamp, labelOf(e.target))), opts)
  window.addEventListener(
    'wheel',
    (e) => {
      const t = e.timeStamp
      const start = t - lastWheel > 1000
      lastWheel = t
      if (!start) return
      const scroller = (e.target as Element | null)?.closest?.('[class*="scroll"], [class*="transcript"], [class*="list"], main, section')
      begin('w', t, labelOf(scroller ?? e.target))
    },
    opts
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        void pinLag().then(
          (r) => window.dispatchEvent(new CustomEvent(LAG_EVENT, { detail: { ok: true, ...r } })),
          (err) => window.dispatchEvent(new CustomEvent(LAG_EVENT, { detail: { ok: false, error: err instanceof Error ? err.message : String(err) } }))
        )
        return
      }
      const mod = e.metaKey || e.ctrlKey || e.altKey
      const t = e.target as Element | null
      const typing = !!t?.closest('textarea, input, [contenteditable="true"]')
      if (!mod && !/^(Escape|Enter|Tab|F\d+|Arrow\w+|Page\w+|Home|End|Delete|Backspace)$/.test(e.key)) {
        minute.typed++
        return
      }
      const send = typing && e.key === 'Enter' && !e.shiftKey && !!t?.closest('textarea')
      if (typing && !mod && e.key !== 'Escape' && !send) return
      const key = `${e.ctrlKey ? '⌃' : ''}${e.altKey ? '⌥' : ''}${e.shiftKey ? '⇧' : ''}${e.metaKey ? '⌘' : ''}${e.key.length === 1 ? e.key.toUpperCase() : e.key}`
      lastInput = begin(e.key === 'Escape' ? 'e' : send ? 's' : 'k', e.timeStamp, { a: send ? 'composer' : key, ch: routeChat() })
    },
    { capture: true, signal: stop.signal }
  )
  window.addEventListener(
    'hashchange',
    () => {
      const at = now()
      const prev = lastInput && open.includes(lastInput) && at - lastInput.t0 < 300 ? lastInput : null
      if (prev) {
        prev.cause = at
        prev.e.to = route()
        prev.e.ch ??= routeChat()
        if (prev.e.to.startsWith('session') && !prev.chat) {
          prev.chat = true
          shownAlready(prev)
        }
      }
      const o = prev ?? (lastInput = begin('r', at, { a: route(), ch: routeChat() }, route().startsWith('session')))
      requestAnimationFrame(() => stage(o, 'sh'))
    },
    { signal: stop.signal }
  )
  window.addEventListener(
    'focusin',
    (e) => {
      const o = (e.target as Element | null)?.matches?.('textarea') && lastOpen((x) => x.chat)
      if (o) stage(o, 'cf')
    },
    opts
  )
  window.addEventListener('pagehide', () => void flush(), { signal: stop.signal })
  const sampleFrames = () => {
    if (document.hidden) return
    let prev = 0
    let n = 0
    const step = (t: number) => {
      if (prev) minute.gap = Math.max(minute.gap, Math.round(t - prev))
      prev = t
      if (++n < 30) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  document.addEventListener('visibilitychange', () => document.hidden && void flush(), { signal: stop.signal })
  stops.push(everyVisible(() => void flush(), FLUSH_MS), everyVisible(sampleFrames, 15_000))
  const hot = import.meta.hot
  const recordRunningSha = (): void => void setTimeout(() => void flush(true), 1000)
  hot?.on('vite:afterUpdate', recordRunningSha)
  stops.push(() => hot?.off('vite:afterUpdate', recordRunningSha))
  recordRunningSha()
}

const LOGGED = window as unknown as { __neurathLoadLogged?: boolean }
if (!LOGGED.__neurathLoadLogged) {
  LOGGED.__neurathLoadLogged = true
  let why = ''
  try {
    why = sessionStorage.getItem(LOAD_WHY) ?? ''
    sessionStorage.removeItem(LOAD_WHY)
  } catch {}
  const nav = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type
  journalReload('b', why || (nav === 'reload' ? 'reload' : 'open'))
}
window.addEventListener('neurath:remount', (e) => journalReload('R', String((e as CustomEvent).detail ?? 'app')), { signal: stop.signal })
copy.onReplace((kept) => {
  replaced = true
  for (const s of stops) s()
  for (const o of [...open]) finish(o)
  kept.ring = ring
  kept.batch = batch
})
