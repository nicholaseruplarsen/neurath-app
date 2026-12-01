import type { NeurathApi } from '../../../preload'
import { decodeBridge, encodeBridge, type BridgeEvent } from '../../../shared/bridge'
import type { BackendStatus } from '../../../shared/backend'
import type { Preview } from '../../../shared/preview'
import type { AttachmentData, AttachmentRef } from '../../../shared/attachments'
import { tierOf } from '../../../shared/control'

const KEY = 'neurath.bridge'
const SHARED_LANES = 4
const PUBLIC_LANES = 12
const PRELOAD_KEY = 'neurath.phone.preload'
const PRELOAD_WINDOW_MS = 4000
const PRELOAD_MAX = 40
const phoneBuildBridge = import.meta.env.VITE_PHONE_BUILD === '1'
const LANE_HOLD_MS = 300
const OWN_LANE = /^(agent\.(send|sendNow|liveWait|openChat|view)|wsl\.watch)$/
const OWN_SOCKETS = /^agent\.(send|sendNow|stop|retry|discard|update|remove|newChat)$/
const WINDOW_ONLY = (what: string) => new Error(`${what} works only in the Neurath window, not in a browser`)

function token(): string | null {
  const url = new URL(window.location.href)
  const given = url.searchParams.get('bridge')
  if (given) {
    localStorage.setItem(KEY, given)
    url.searchParams.delete('bridge')
    history.replaceState(history.state, '', url)
  }
  return localStorage.getItem(KEY)
}

function install(): void {
  const loggedIn = document.querySelector('meta[name="neurath-phone"]')?.getAttribute('content') === 'public'
  const secret = loggedIn ? null : token()
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) }

  const client = navigator.webdriver ? 'headless' : location.protocol === 'https:' && (loggedIn || location.hostname.endsWith('.ts.net')) ? 'phone' : 'browser'
  let lanes = loggedIn ? PUBLIC_LANES : SHARED_LANES
  const preloaded = (window as { __neurathPreload?: Record<string, Promise<string>> }).__neurathPreload ?? {}
  const kept: string[] = []
  const t0 = performance.now()
  const remember = (method: string, args: unknown[], body: string) => {
    if (!phoneBuildBridge || performance.now() - t0 > PRELOAD_WINDOW_MS || kept.length >= PRELOAD_MAX || kept.includes(body)) return
    const inner = method === 'poll.ifChanged' ? String(args[0]) : method
    if (tierOf(inner, method === 'poll.ifChanged' ? ((args[1] as unknown[]) ?? []) : args) !== 'read' || (method === 'poll.ifChanged' && args[2] !== undefined)) return
    kept.push(body)
  }
  if (phoneBuildBridge) setTimeout(() => { try { localStorage.setItem(PRELOAD_KEY, JSON.stringify(kept)) } catch {} }, PRELOAD_WINDOW_MS + 100)
  const waiting: (() => void)[] = []
  const post = async (method: string, args: unknown[]): Promise<Response> => {
    if (secret && OWN_SOCKETS.test(method)) return fetch('/__bridge/call', { method: 'POST', headers, credentials: 'omit', body: encodeBridge({ method, args, client }) })
    if (OWN_LANE.test(method === 'poll.ifChanged' ? String(args[0]) : method)) return fetch('/__bridge/call', { method: 'POST', headers, body: encodeBridge({ method, args, client }) })
    if (lanes > 0) lanes--
    else await new Promise<void>((r) => waiting.push(r))
    let given = false
    const release = () => {
      if (given) return
      given = true
      const next = waiting.shift()
      if (next) next()
      else lanes++
    }
    const timer = setTimeout(release, LANE_HOLD_MS)
    try {
      const held = (window as { __neurathLoopHeld?: (m: string, a: unknown[]) => string | null }).__neurathLoopHeld?.(method, args)
      if (held) throw new Error(held)
      return await fetch('/__bridge/call', { method: 'POST', headers, body: encodeBridge({ method, args, client }) })
    } finally {
      clearTimeout(timer)
      release()
    }
  }
  const call = async <T = unknown>(method: string, ...args: unknown[]): Promise<T> => {
    const body = encodeBridge({ method, args, client })
    remember(method, args, body)
    const early = preloaded[body]
    if (early) {
      delete preloaded[body]
      const text = await early.catch(() => null)
      const reply = text === null ? null : (decodeBridge(text) as { ok: true; value: T } | { ok: false; error: string })
      if (reply?.ok) {
        ;(window as { __neurathPreloadUsed?: number }).__neurathPreloadUsed = ((window as { __neurathPreloadUsed?: number }).__neurathPreloadUsed ?? 0) + 1
        return reply.value
      }
    }
    const res = await post(method, args)
    if (res.status === 401 && loggedIn) {
      location.assign('/__auth/login')
      throw new Error('Signed out: sign in again with Face ID or your password')
    }
    if (res.status === 401) throw new Error('This page has no key to Neurath’s backend. Open the address from Settings → Copy browser link, or `url` in ~/.neurath/bridge.json')
    if (res.status === 404) throw new Error('This server doesn’t reach Neurath’s backend. Run `npm run browser -- dev` and open the address it prints')
    if (!res.ok) throw new Error(`The backend bridge answered ${res.status}: ${(await res.text()) || res.statusText}`)
    const reply = decodeBridge(await res.text()) as { ok: true; value: T } | { ok: false; error: string }
    if (!reply.ok) throw new Error(reply.error)
    return reply.value
  }
  const forward =
    (method: string) =>
    (...args: unknown[]) =>
      call(method, ...args)

  const listeners = { status: new Set<(s: BackendStatus) => void>(), preview: new Set<(p: Preview | null) => void>() }
  let status: BackendStatus = 'ready'
  let preview: Preview | null = null
  let streaming = false
  const setStatus = (s: BackendStatus) => {
    if (s === status) return
    status = s
    for (const fn of listeners.status) fn(s)
  }
  const stream = async () => {
    if (streaming) return
    streaming = true
    for (;;) {
      try {
        const res = await fetch('/__bridge/events', { method: 'POST', headers })
        if (!res.ok || !res.body) throw new Error(String(res.status))
        setStatus('ready')
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buf = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buf += value
          const lines = buf.split('\n')
          buf = lines.pop() ?? ''
          for (const line of lines) {
            if (!line) continue
            const e = JSON.parse(line) as BridgeEvent
            if (e.type === 'preview') for (const fn of listeners.preview) fn((preview = e.value))
          }
        }
      } catch {
      }
      setStatus('restarting')
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  const on =
    <T>(set: Set<(v: T) => void>) =>
    (fn: (v: T) => void) => {
      set.add(fn)
      void stream()
      return () => void set.delete(fn)
    }

  const download = (name: string, blob: Blob) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  }
  const blobOf = (d: AttachmentData) => new Blob([Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0))], { type: d.mediaType })
  const attachment = async (ref: AttachmentRef, source?: { provider: string; id: string }) => {
    const d = (await call<AttachmentData | null>('attachments.read', ref.id)) ?? (source ? await call<AttachmentData | null>('sessions.attachment', source.provider, source.id, ref.id) : null)
    if (!d) throw new Error(`${ref.name} is no longer on this machine`)
    return d
  }
  const openTab = (blob: Blob) => {
    if (!window.open(URL.createObjectURL(blob), '_blank')) throw new Error('The browser blocked the new tab')
  }

  const api: NeurathApi = {
    platform: 'darwin' as NodeJS.Platform,
    call,
    capture: async () => {
      throw new Error('Only the Neurath window can capture itself (ui.screenshot); a browser page has no window to capture')
    },
    config: forward('config') as NeurathApi['config'],
    sessions: {
      list: forward('sessions.list'),
      read: forward('sessions.read'),
      item: forward('sessions.item'),
      search: forward('sessions.search'),
      export: async (provider, id, suggested) => {
        const markdown = await call<string | null>('sessions.export', provider, id)
        if (markdown === null) throw new Error('That session is no longer on this machine')
        download(suggested, new Blob([markdown], { type: 'text/markdown' }))
        return suggested
      },
      activity: forward('sessions.activity'),
      attachment: forward('sessions.attachment')
    } as NeurathApi['sessions'],
    attachments: {
      add: forward('attachments.add'),
      read: forward('attachments.read'),
      save: async (ref, source) => {
        download(ref.name, blobOf(await attachment(ref, source)))
        return ref.name
      },
      open: async (ref, source) => {
        const d = await attachment(ref, source)
        if (d.mediaType.startsWith('text/')) throw new Error('Text files are only shown inside Neurath, so nothing in them can run')
        openTab(blobOf(d))
        return ref.name
      },
      previewPdf: async (ref, source) => {
        const d = await attachment(ref, source)
        if (d.mediaType !== 'application/pdf') throw new Error(`${ref.name} is not a PDF`)
        openTab(blobOf(d))
        return ref.name
      }
    } as NeurathApi['attachments'],
    backend: {
      status: async () => status,
      restart: async () => {
        throw WINDOW_ONLY('Restarting the backend')
      },
      pid: async () => undefined,
      onStatus: on(listeners.status)
    },
    runlog: { status: forward('runlog.status'), experiments: forward('runlog.experiments') } as NeurathApi['runlog'],
    tern: {
      status: async () => ({ state: 'off', reason: 'Tern’s workspace runs only in the Neurath window' }),
      retry: async () => ({ state: 'off', reason: 'Tern’s workspace runs only in the Neurath window' }),
      mode: async () => 'shared',
      setMode: async () => {
        throw WINDOW_ONLY('Tern’s workspace')
      }
    },
    agents: { list: forward('agents.list') } as NeurathApi['agents'],
    agent: {
      view: forward('agent.view'),
      send: forward('agent.send'),
      remove: forward('agent.remove'),
      update: forward('agent.update'),
      sendNow: forward('agent.sendNow'),
      commands: forward('agent.commands'),
      retry: forward('agent.retry'),
      discard: forward('agent.discard'),
      chats: forward('agent.chats'),
      newChat: forward('agent.newChat'),
      openChat: forward('agent.openChat'),
      renameChat: forward('agent.renameChat'),
      archiveChat: forward('agent.archiveChat'),
      openInClaudeApp: async () => {
        throw WINDOW_ONLY('Opening a chat in the Claude app')
      },
      searchChats: forward('agent.searchChats'),
      live: forward('agent.live'),
      stop: forward('agent.stop')
    } as NeurathApi['agent'],
    files: {
      list: forward('files.list'),
      read: forward('files.read'),
      write: forward('files.write'),
      trash: async () => {
        throw WINDOW_ONLY('Moving files to the Trash')
      },
      search: forward('files.search'),
      git: forward('files.git'),
      image: forward('files.image'),
      openImage: async (path) => {
        openTab(blobOf(await call<AttachmentData>('files.image', path)))
        return path
      },
      saveCopy: async () => {
        throw WINDOW_ONLY('Saving a copy')
      },
      pick: async () => window.prompt('Folder to open (its full path)')?.trim() || null
    } as NeurathApi['files'],
    preview: {
      state: async () => {
        void stream()
        return preview
      },
      onChange: on(listeners.preview),
      stop: async () => {
        throw WINDOW_ONLY('Stopping the preview')
      }
    },
    follow: {
      state: async () => ({ state: 'off', reason: 'Following the release is the Neurath window’s own' }),
      onState: () => () => undefined
    }
  }
  window.neurath = api
}

function newTabOnModClick(): void {
  let click: MouseEvent | null = null
  window.addEventListener('click', (e) => (click = e.button === 0 && (e.metaKey || e.ctrlKey) ? e : null), true)
  window.addEventListener('hashchange', (e) => {
    const c = click
    click = null
    if (!c || performance.now() - c.timeStamp > 600) return
    e.stopImmediatePropagation()
    history.replaceState(history.state, '', e.oldURL)
    const link = (c.target as Element | null)?.closest?.('a[href]')
    if (!link || c.defaultPrevented) window.open(e.newURL, '_blank')
  })
}

export const inBrowser = !window.neurath
if (inBrowser) {
  install()
  newTabOnModClick()
}
