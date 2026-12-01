import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { inBrowser } from '@/data/browser-bridge'
import { updatePersistent, usePersistentState } from '@/data/persist'
import { everyVisible } from '@/data/visible'

export const onPhoneOrigin = inBrowser && location.protocol === 'https:' && location.hostname.endsWith('.ts.net')
export const phoneBuild = import.meta.env.VITE_PHONE_BUILD === '1'

const FONTS = [{ family: 'Anthropic Sans', file: 'Anthropic-Sans-Variable-Regular', style: 'normal' }]
const FONT_AFTER_LOAD_MS = 3000
function loadPhoneFonts(): void {
  const key = localStorage.getItem('neurath.bridge')
  for (const { family, file, style } of FONTS) {
    fetch(`/__phone/fonts/${file}.woff2`, { credentials: 'include', headers: key ? { authorization: `Bearer ${key}` } : {} })
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${file}: ${r.status}`))))
      .then((data) => new FontFace(family, data, { weight: '300 800', style, display: 'swap' }).load())
      .then((face) => document.fonts.add(face))
      .catch((e) => console.warn('phone font not loaded, using the native one:', e instanceof Error ? e.message : e))
  }
}
if (phoneBuild && 'FontFace' in window) {
  const later = () => setTimeout(loadPhoneFonts, FONT_AFTER_LOAD_MS)
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
}

const NARROW = '(max-width: 700px)'

export function usePhoneLayout(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => {
    const m = window.matchMedia(NARROW)
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}

export type PushState = 'unsupported' | 'install' | 'denied' | 'off' | 'on' | 'busy'

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!onPhoneOrigin || !('serviceWorker' in navigator)) return null
  return navigator.serviceWorker.register('/__phone/sw.js', { scope: '/' })
}

async function currentState(): Promise<PushState> {
  if (!onPhoneOrigin) return 'unsupported'
  if (!('PushManager' in window) || !('Notification' in window)) return standalone() ? 'unsupported' : 'install'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await registration()
  const sub = await reg?.pushManager.getSubscription()
  return sub ? 'on' : 'off'
}

const keyBytes = (b64u: string) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4)), (c) => c.charCodeAt(0))

async function turnOn(): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. Settings → Notifications → Neurath turns them on.')
  const reg = await registration()
  if (!reg) throw new Error('This browser has no service workers')
  await navigator.serviceWorker.ready
  const key = await window.neurath.call<string>('phone.vapidKey')
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }))
  await window.neurath.call('phone.subscribe', sub.toJSON(), navigator.userAgent.includes('iPhone') ? 'iPhone' : navigator.userAgent.slice(0, 60))
  await window.neurath.call('phone.test')
}

export function usePhonePush(): { state: PushState; error: string | null; enable: () => void } {
  const [state, setState] = useState<PushState>('busy')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void currentState().then(setState, () => setState('unsupported'))
  }, [])
  const enable = () => {
    setState('busy')
    setError(null)
    turnOn().then(
      () => setState('on'),
      (e: Error) => {
        setError(e.message)
        void currentState().then(setState, () => setState('off'))
      }
    )
  }
  return { state, error, enable }
}

export function useMacAsleep(): string | null {
  const [asleep, setAsleep] = useState<string | null>(null)
  useEffect(() => {
    if (!onPhoneOrigin) return
    let stop = false
    const look = () => {
      const key = localStorage.getItem('neurath.bridge')
      fetch('/__phone/mac', { credentials: 'include', headers: key ? { authorization: `Bearer ${key}` } : {} })
        .then((r) => (r.ok ? (r.json() as Promise<{ up: boolean }>) : null))
        .then((m) => !stop && setAsleep(m && !m.up ? 'The Mac is asleep. Chats, the inbox and pushes work; the Mac’s own window, terminal and settings wait until it wakes.' : null))
        .catch(() => undefined)
    }
    look()
    const off = everyVisible(look, 15_000)
    return () => {
      stop = true
      off()
    }
  }, [])
  return asleep
}

if (onPhoneOrigin) void registration().catch(() => undefined)

const PAGE_MS = 420
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function useKeyboardUp(enabled = true): boolean {
  const read = () => document.documentElement.classList.contains('ph-kb')
  const [up, setUp] = useState(read)
  useEffect(() => {
    if (!enabled) return
    const mo = new MutationObserver(() => setUp(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    setUp(read())
    return () => mo.disconnect()
  }, [enabled])
  return enabled && up
}

export function useComposerInset(ref: RefObject<HTMLElement | null>, chat: string | null): void {
  useEffect(() => {
    const el = ref.current
    if (!el || !chat) return
    let frame = 0
    const ro = new ResizeObserver(([e]) => el.style.setProperty('--ph-composer', `${Math.ceil((e.target as HTMLElement).offsetHeight)}px`))
    const find = () => {
      const box = el.querySelector('.ph-chat .hxl-composer')
      if (box) ro.observe(box)
      else frame = requestAnimationFrame(find)
    }
    find()
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [ref, chat])
}

export function usePhoneStack(open: boolean, close: () => void): { ref: RefObject<HTMLDivElement | null>; back: () => void } {
  const ref = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  const closeRef = useRef(close)
  closeRef.current = close
  const back = useCallback(() => {
    const el = ref.current
    if (leaving.current) return
    if (!el) return closeRef.current()
    leaving.current = true
    el.classList.remove('is-dragging')
    el.style.setProperty('--ph-p', '1')
    window.setTimeout(
      () => {
        closeRef.current()
        leaving.current = false
        el.style.removeProperty('--ph-p')
      },
      reducedMotion() ? 0 : PAGE_MS
    )
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!el || !open) return
    let mode: 'idle' | 'maybe' | 'drag' = 'idle'
    let x0 = 0
    let y0 = 0
    let w = 1
    let last = { x: 0, t: 0 }
    let prev = { x: 0, t: 0 }
    const start = (e: TouchEvent) => {
      const t = e.touches[0]
      if (e.touches.length !== 1 || leaving.current || t.clientX > 28) return
      mode = 'maybe'
      x0 = t.clientX
      y0 = t.clientY
      w = el.clientWidth || 1
      last = prev = { x: t.clientX, t: e.timeStamp }
    }
    const move = (e: TouchEvent) => {
      if (mode === 'idle') return
      const t = e.touches[0]
      const dx = t.clientX - x0
      const dy = t.clientY - y0
      if (mode === 'maybe') {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          mode = 'idle'
          return
        }
        if (dx < 8) return
        mode = 'drag'
        el.classList.add('is-dragging')
      }
      e.preventDefault()
      prev = last
      last = { x: t.clientX, t: e.timeStamp }
      el.style.setProperty('--ph-p', String(Math.min(1, Math.max(0, dx / w))))
    }
    const end = () => {
      if (mode !== 'drag') {
        mode = 'idle'
        return
      }
      mode = 'idle'
      el.classList.remove('is-dragging')
      const p = Math.max(0, last.x - x0) / w
      const v = (last.x - prev.x) / Math.max(1, last.t - prev.t)
      if ((p > 0.33 && v > -0.2) || v > 0.5) back()
      else el.style.setProperty('--ph-p', '0')
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [open, back])
  return { ref, back }
}

export function useRowSwipe(listRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const list = listRef.current
    if (!list || !enabled) return
    let li: HTMLElement | null = null
    let row: HTMLElement | null = null
    let mode: 'idle' | 'maybe' | 'drag' = 'idle'
    let x0 = 0
    let y0 = 0
    let base = 0
    let w = 0
    let x = 0
    let last = { x: 0, t: 0 }
    let prev = { x: 0, t: 0 }
    let swallow = false
    const opened = () => list.querySelector<HTMLElement>('.ib-swipe.is-swiped')
    const start = (e: TouchEvent) => {
      const t = e.touches[0]
      const target = e.target as HTMLElement
      const open = opened()
      if (open && !target.closest('.ib-swipe-acts')) {
        open.classList.remove('is-swiped')
        swallow = true
        mode = 'idle'
        return
      }
      li = target.closest<HTMLElement>('.ib-swipe')
      row = li?.querySelector<HTMLElement>(':scope > .ib-row') ?? null
      if (!li || !row || e.touches.length !== 1 || target.closest('.ib-swipe-acts')) return
      mode = 'maybe'
      x0 = t.clientX
      y0 = t.clientY
      w = li.querySelector<HTMLElement>(':scope > .ib-swipe-acts')?.offsetWidth ?? 0
      base = 0
      last = prev = { x: t.clientX, t: e.timeStamp }
    }
    const move = (e: TouchEvent) => {
      if (mode === 'idle' || !li || !row) return
      const t = e.touches[0]
      const dx = t.clientX - x0
      const dy = t.clientY - y0
      if (mode === 'maybe') {
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
          mode = 'idle'
          return
        }
        if (Math.abs(dx) < 10 || dx > 0) return
        mode = 'drag'
        li.classList.add('is-dragging')
      }
      e.preventDefault()
      prev = last
      last = { x: t.clientX, t: e.timeStamp }
      const raw = base + dx
      x = raw < -w ? -w + (raw + w) / 3 : Math.min(0, raw)
      row.style.transform = `translateX(${x}px)`
    }
    const end = () => {
      if (mode !== 'drag' || !li || !row) {
        mode = 'idle'
        return
      }
      mode = 'idle'
      swallow = true
      const v = (last.x - prev.x) / Math.max(1, last.t - prev.t)
      const open = v < -0.4 || (x < -w / 2 && v < 0.4)
      li.classList.remove('is-dragging')
      row.style.transform = ''
      li.classList.toggle('is-swiped', open)
    }
    const click = (e: MouseEvent) => {
      if (!swallow) return
      swallow = false
      if ((e.target as HTMLElement).closest('.ib-swipe-acts')) return
      e.preventDefault()
      e.stopPropagation()
    }
    list.addEventListener('touchstart', start, { passive: true })
    list.addEventListener('touchmove', move, { passive: false })
    list.addEventListener('touchend', end)
    list.addEventListener('touchcancel', end)
    list.addEventListener('click', click, true)
    return () => {
      list.removeEventListener('touchstart', start)
      list.removeEventListener('touchmove', move)
      list.removeEventListener('touchend', end)
      list.removeEventListener('touchcancel', end)
      list.removeEventListener('click', click, true)
    }
  }, [listRef, enabled])
}

const SHARED_KEYS: Record<string, unknown> = { 'inbox.grouped': false, 'inbox.pins': [], 'inbox.groupPins': [], 'inbox.folded': [], 'inbox.groups': [], 'inbox.groupOf': {} }

export function useWindowListSync(enabled: boolean): void {
  const values = [
    usePersistentState('inbox.grouped', SHARED_KEYS['inbox.grouped'])[0],
    usePersistentState('inbox.pins', SHARED_KEYS['inbox.pins'])[0],
    usePersistentState('inbox.groupPins', SHARED_KEYS['inbox.groupPins'])[0],
    usePersistentState('inbox.folded', SHARED_KEYS['inbox.folded'])[0],
    usePersistentState('inbox.groups', SHARED_KEYS['inbox.groups'])[0],
    usePersistentState('inbox.groupOf', SHARED_KEYS['inbox.groupOf'])[0]
  ]
  const synced = useRef(new Map<string, string>())
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    const pull = async () => {
      const list = await window.neurath.call<{ key: string; value: unknown }[]>('ui.run', 'ui.settings', ['inbox.']).catch(() => null)
      if (stopped || !list) return
      for (const s of list) {
        if (!(s.key in SHARED_KEYS)) continue
        synced.current.set(s.key, JSON.stringify(s.value))
        updatePersistent(s.key, SHARED_KEYS[s.key], s.value)
      }
    }
    const visible = () => document.visibilityState === 'visible' && void pull()
    void pull()
    const stopPulling = everyVisible(() => void pull(), 30_000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      stopped = true
      stopPulling()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled])
  const keyed = JSON.stringify(values)
  useEffect(() => {
    if (!enabled || navigator.webdriver) return
    Object.keys(SHARED_KEYS).forEach((k, i) => {
      const now = JSON.stringify(values[i])
      const was = synced.current.get(k)
      if (was === undefined || was === now) return
      synced.current.set(k, now)
      void window.neurath.call('ui.run', 'ui.set', [k, values[i]]).catch(() => undefined)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, keyed])
}

const vv = typeof window !== 'undefined' ? window.visualViewport : null
if (vv) {
  const tallest = new Map<number, number>()
  const fit = () => {
    const root = document.documentElement
    const w = Math.round(vv.width)
    const standalone = (navigator as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches
    const screenH = standalone && Math.abs(window.screen.width - w) <= 1 ? window.screen.height : 0
    const full = Math.max(tallest.get(w) ?? 0, vv.height, screenH)
    tallest.set(w, full)
    const kb = full - vv.height > 120
    const h = Math.round(standalone && !kb ? full : vv.height)
    root.style.setProperty('--ph-vh', `${h}px`)
    root.classList.toggle('ph-kb', kb)
    ;(window as { __neurathVp?: unknown }).__neurathVp = { vv: Math.round(vv.height), ih: window.innerHeight, ch: root.clientHeight, sh: window.screen.height, h, kb }
    if (window.matchMedia(NARROW).matches && (window.scrollY || vv.offsetTop)) window.scrollTo(0, 0)
  }
  vv.addEventListener('resize', fit)
  vv.addEventListener('scroll', fit)
  fit()
}
