import { journalMark, journalWrites } from './journal'
import { everyVisible } from './visible'
import { lastSend, sendMilestone } from './send-watch'
import './auto-pin'

const SENDING = '[title="Sending…"], [placeholder="Sending…"]'
const chatOf = (el: Element | null): string | undefined =>
  (el?.closest<HTMLElement>('[data-chat], [data-session-id], [data-chat-id]')?.dataset ?? {}).chat ?? window.location.hash.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i)?.[0]
const whatOf = (el: Element | null): string => (el ? `${el.tagName.toLowerCase()}.${(typeof el.className === 'string' ? el.className : '').split(/\s+/)[0] ?? ''}` : '?')
const SENT = 'Sending…'
const SENDING_MS = 100
const WATCH_MS = 50
const STUCK_MS = 5000
const AGAIN_MS = 60_000
const TAGS = /live held|live clash|dev paused/
const TAG_MS = 120_000
const NOISE = [/Download the React DevTools/, /Failed to load resource: net::ERR_/, /\[vite\]/, /source map/i, /WebSocket closed without opened/, /ResizeObserver loop/]
const REACT = /^Warning: |React|The above error occurred|Minified React error|Each child in a list|Cannot update a component|Maximum update depth/

const route = (): string => window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter((p) => p && !/^[0-9a-f-]{16,}$/i.test(p)).slice(0, 3).join('/') || 'harness'
const files = (stack: string | undefined): string[] => [...new Set([...(stack ?? '').matchAll(/\/(src\/[\w./-]+\.(?:tsx?|css))/g)].map((m) => m[1]))].slice(0, 4)

const sent = new Map<string, number>()
function mark(a: string, m: string, extra: Record<string, unknown> = {}): void {
  const key = `${a}:${m.slice(0, 120)}`
  const now = Date.now()
  if (now - (sent.get(key) ?? 0) < AGAIN_MS) return
  sent.set(key, now)
  if (sent.size > 200) for (const [k, t] of sent) if (now - t > AGAIN_MS) sent.delete(k)
  journalMark({ t: now, k: 'h', a, s: route(), m: m.slice(0, 400), ...extra })
}

const textOf = (args: unknown[]): string => args.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : (() => { try { return JSON.stringify(x) } catch { return String(x) } })())).join(' ')

function install(): () => void {
  if (!journalWrites) return () => undefined
  const onError = (e: ErrorEvent): void => {
    const el = e.target as HTMLElement | null
    if (el && el !== (window as unknown as HTMLElement) && 'tagName' in el) {
      if (el.tagName === 'SCRIPT') mark('error', `A script didn’t load: ${(el as HTMLScriptElement).src ? new URL((el as HTMLScriptElement).src).pathname : '(inline)'}`)
      return
    }
    const m = e.error instanceof Error ? `${e.error.name}: ${e.error.message}` : e.message || 'An error with no message'
    if (NOISE.some((r) => r.test(m))) return
    mark('error', m, { f: files(e.error?.stack ?? `${e.filename}`) })
  }
  const onRejection = (e: PromiseRejectionEvent): void => {
    const r = e.reason as unknown
    const m = r instanceof Error ? `${r.name}: ${r.message}` : String(r)
    if (NOISE.some((x) => x.test(m))) return
    mark('error', `Unhandled rejection: ${m}`, { f: files(r instanceof Error ? r.stack : '') })
  }
  window.addEventListener('error', onError, true)
  window.addEventListener('unhandledrejection', onRejection)
  const original = console.error
  console.error = (...args: unknown[]) => {
    original.apply(console, args)
    try {
      const m = textOf(args)
      if (REACT.test(m) && !NOISE.some((r) => r.test(m))) mark('react', m, { f: files(args.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : '')).join('\n')) })
    } catch {}
  }

  let sendingSince = 0
  let sendingAt: { ch?: string; w: string } = { w: '?' }
  let stuckMarked = false
  let tags = ''
  let tagsSince = 0
  let tagMarked = false
  let blankSince = 0
  let scheduled: ReturnType<typeof setTimeout> | null = null
  const check = (): void => {
    scheduled = null
    const now = Date.now()
    const overlay = document.querySelector('vite-error-overlay')
    if (overlay) mark('overlay', overlay.shadowRoot?.querySelector('.message')?.textContent?.trim() || 'Vite’s error overlay is shown', { f: files(overlay.shadowRoot?.querySelector('.file')?.textContent ?? '') })
    for (const el of document.querySelectorAll('.mend[role="alert"]')) mark('crash', el.querySelector('.mend-error')?.textContent ?? 'A part of the window hit an error')
    const boot = document.getElementById('boot-error')
    const root = document.getElementById('root')
    if (boot || (document.readyState === 'complete' && root && !root.childElementCount)) {
      blankSince ||= now
      if (now - blankSince > 3000) mark('blank', boot?.textContent?.slice(0, 300) || 'The window shows nothing (#root is empty)')
    } else blankSince = 0
    const shown = [...document.querySelectorAll('.sidebar-follow')].map((el) => el.textContent?.trim() ?? '').filter((t) => TAGS.test(t))
    const shownTags = shown.join(', ')
    if (shownTags !== tags) {
      tags = shownTags
      tagsSince = now
      tagMarked = false
    } else if (shownTags && !tagMarked && now - tagsSince >= TAG_MS) {
      tagMarked = true
      mark('tag', `${shownTags}, shown ${Math.round((now - tagsSince) / 60_000)} min`, { title: (document.querySelector('.sidebar-follow') as HTMLElement | null)?.title?.slice(0, 600) })
    }
    const sendingEl = document.querySelector(SENDING)
    const sending = !!sendingEl
    if (sending && !sendingSince) {
      sendingSince = now
      sendingAt = { ch: chatOf(sendingEl) ?? lastSend(now)?.chat, w: whatOf(sendingEl) }
      stuckMarked = false
    } else if (sending && !stuckMarked && now - sendingSince > STUCK_MS) {
      stuckMarked = true
      mark('sending', `“Sending…” still shown after ${Math.round((now - sendingSince) / 1000)} s`, { d: now - sendingSince, ...sendingAt })
    } else if (!sending && sendingSince) {
      const d = now - sendingSince
      sendingSince = 0
      if (sendingAt.ch) sendMilestone(sendingAt.ch, 'cl')
      const from = lastSend(now)
      const e = from && from.chat === sendingAt.ch ? now - from.at : undefined
      if (stuckMarked) void 0
      else if (d > SENDING_MS) mark('sending', `“Sending…” was shown ${d} ms`, { d, e, ...sendingAt })
      else journalMark({ t: now, k: 'h', a: 'sent', s: route(), m: `“Sending…” was shown ${d} ms`, d, e, ...sendingAt })
    }
    if (sendingSince) schedule(WATCH_MS)
  }
  const schedule = (ms = WATCH_MS): void => {
    if (!scheduled) scheduled = setTimeout(check, ms)
  }
  const flipsSending = (r: MutationRecord): boolean =>
    r.type === 'attributes' && (r.attributeName === 'title' || r.attributeName === 'placeholder') && (r.oldValue === SENT) !== ((r.target as Element).getAttribute(r.attributeName) === SENT)
  const observer = new MutationObserver((records) => {
    if (!records.some(flipsSending) && !(sendingSince && records.some((r) => r.type === 'childList' && r.removedNodes.length))) return schedule()
    if (scheduled) clearTimeout(scheduled)
    check()
  })
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['title', 'placeholder', 'class'] })
  const stopSlow = everyVisible(check, 5000)
  schedule()
  return () => {
    window.removeEventListener('error', onError, true)
    window.removeEventListener('unhandledrejection', onRejection)
    console.error = original
    observer.disconnect()
    stopSlow()
    if (scheduled) clearTimeout(scheduled)
  }
}

const uninstall = install()
import.meta.hot?.dispose(() => uninstall())
import.meta.hot?.accept()
